// YouTube Channel Blocker - Content Script

(function() {
  'use strict';

  // Storage key for blocked channels
  const BLOCKED_CHANNELS_KEY = 'blockedChannels';

  // Track processed elements to avoid duplicates
  const processedElements = new WeakSet();

  // Selectors for different video container types on YouTube
  const VIDEO_SELECTORS = [
    'ytd-rich-item-renderer',           // Home page videos
    'ytd-compact-video-renderer',       // Recommended videos on watch page (legacy)
    'ytd-video-renderer',               // Search results, history
    'ytd-grid-video-renderer',          // Channel page videos
    'ytd-playlist-video-renderer',      // Playlist videos
    'ytd-reel-item-renderer',           // Shorts on home page
    'ytd-rich-grid-slim-media',         // Some grid layouts
    'yt-lockup-view-model'              // New watch page recommendations (2024+)
  ].join(', ');

  // Selectors for channel cards in search results
  const CHANNEL_SELECTORS = [
    'ytd-channel-renderer'              // Channel cards in search results
  ].join(', ');

  // Load blocked channels from storage
  async function getBlockedChannels() {
    return new Promise((resolve) => {
      try {
        // Check if extension context is still valid
        if (!chrome?.storage?.local || !chrome?.runtime?.id) {
          resolve({});
          return;
        }
        chrome.storage.local.get([BLOCKED_CHANNELS_KEY], (result) => {
          if (chrome.runtime.lastError) {
            resolve({});
            return;
          }
          resolve(result[BLOCKED_CHANNELS_KEY] || {});
        });
      } catch (err) {
        // Extension context invalidated (e.g., during reload)
        resolve({});
      }
    });
  }

  // Save blocked channels to storage
  async function saveBlockedChannels(channels) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [BLOCKED_CHANNELS_KEY]: channels }, resolve);
    });
  }

  // Extract channel info from a video element
  function extractChannelInfo(videoElement) {
    const tagName = videoElement.tagName.toLowerCase();

    // Handle new yt-lockup-view-model structure (2024+ watch page recommendations)
    if (tagName === 'yt-lockup-view-model') {
      return extractChannelInfoFromLockup(videoElement);
    }

    // Try to find channel link (legacy ytd-* elements)
    const channelLink = videoElement.querySelector('a[href*="/channel/"], a[href*="/@"]');
    const channelName = videoElement.querySelector('#channel-name a, ytd-channel-name a, .ytd-channel-name a');

    if (!channelLink && !channelName) {
      return null;
    }

    const link = channelLink || channelName;
    const href = link?.href || '';

    // Extract channel ID or handle
    let channelId = null;
    let channelHandle = null;

    const channelIdMatch = href.match(/\/channel\/([^/?]+)/);
    const handleMatch = href.match(/\/@([^/?]+)/);

    if (channelIdMatch) {
      channelId = channelIdMatch[1];
    }
    if (handleMatch) {
      channelHandle = handleMatch[1];
    }

    const name = channelName?.textContent?.trim() ||
                 link?.textContent?.trim() ||
                 'Unknown Channel';

    return {
      id: channelId,
      handle: channelHandle,
      name: name,
      url: href,
      key: channelId || channelHandle || name // Unique key for storage
    };
  }

  // Extract channel info from new yt-lockup-view-model structure
  function extractChannelInfoFromLockup(lockupElement) {
    // Channel name is in the metadata row
    const metadataRow = lockupElement.querySelector('.yt-content-metadata-view-model__metadata-row');
    const channelSpan = metadataRow?.querySelector('span.yt-core-attributed-string');

    // Fallback: try other possible selectors
    const channelName = channelSpan?.textContent?.trim() ||
                        lockupElement.querySelector('[aria-label="Go to channel"]')?.closest('yt-lockup-metadata-view-model')?.querySelector('span')?.textContent?.trim();

    if (!channelName) {
      return null;
    }

    // New structure doesn't have direct channel links, so we use the channel name as key
    return {
      id: null,
      handle: null,
      name: channelName,
      url: '', // No direct channel URL available in this structure
      key: channelName // Use channel name as unique key
    };
  }

  // Create block button element
  function createBlockButton(channelInfo) {
    const button = document.createElement('button');
    button.className = 'ytcb-block-btn';
    button.title = `Block ${channelInfo.name}`;
    button.innerHTML = `
      <svg viewBox="0 0 24 24" width="16" height="16">
        <path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8 0-1.85.63-3.55 1.69-4.9L16.9 18.31C15.55 19.37 13.85 20 12 20zm6.31-3.1L7.1 5.69C8.45 4.63 10.15 4 12 4c4.42 0 8 3.58 8 8 0 1.85-.63 3.55-1.69 4.9z"/>
      </svg>
      <span>Block Channel</span>
    `;

    button.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();

      await blockChannel(channelInfo, button);
    });

    return button;
  }

  // Block a channel - uses multiple YouTube methods for maximum blocking
  async function blockChannel(channelInfo, button) {
    showNotification(`Blocking ${channelInfo.name}...`);

    // Find the parent video element
    const videoElement = button.closest(VIDEO_SELECTORS.split(', ').join(', '));

    let actionsCompleted = [];

    // STEP 1 & 2: Try "Don't recommend channel" and "Not interested" from video menu
    if (videoElement) {
      const menuResult = await tryVideoMenuActions(videoElement, channelInfo.name);
      actionsCompleted = actionsCompleted.concat(menuResult);
    }

    // STEP 3: Open channel page for "Block channel for children"
    let channelUrl = channelInfo.url;

    if (!channelUrl || channelUrl === '') {
      // Try to construct URL from handle or ID
      if (channelInfo.handle) {
        channelUrl = `https://www.youtube.com/@${channelInfo.handle}`;
      } else if (channelInfo.id) {
        channelUrl = `https://www.youtube.com/channel/${channelInfo.id}`;
      } else if (channelInfo.name) {
        // No direct URL - try to find channel by clicking avatar in the element
        const clickedUrl = await tryGetChannelUrlFromElement(button, channelInfo.name);
        if (clickedUrl) {
          channelUrl = clickedUrl;
        } else {
          // Last resort: Search YouTube for the channel
          if (actionsCompleted.length === 0) {
            showNotification(`Searching for "${channelInfo.name}" channel...`);
          }
          const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(channelInfo.name)}&sp=EgIQAg%3D%3D&ytcb_search=1&ytcb_name=${encodeURIComponent(channelInfo.name)}`;
          window.open(searchUrl, '_blank');
          return;
        }
      } else {
        if (actionsCompleted.length > 0) {
          showNotification(`Partially blocked ${channelInfo.name}: ${actionsCompleted.join(', ')}`);
        } else {
          showNotification(`Cannot block: No channel info found`);
        }
        return;
      }
    }

    // Add query param to trigger auto-block on channel page
    const blockUrl = new URL(channelUrl);
    blockUrl.searchParams.set('ytcb_block', '1');
    blockUrl.searchParams.set('ytcb_name', channelInfo.name);

    // Show progress
    if (actionsCompleted.length > 0) {
      showNotification(`${actionsCompleted.join(' ✓ ')} ✓ - Opening channel page for final step...`);
    } else {
      showNotification(`Opening ${channelInfo.name} to block...`);
    }

    // Open channel page in new tab with blocking param
    await delay(500);
    window.open(blockUrl.toString(), '_blank');
  }

  // Try to execute "Don't recommend channel" and "Not interested" from video menu
  async function tryVideoMenuActions(videoElement, channelName) {
    const completed = [];

    // Find the three-dot menu button
    const menuButton = videoElement.querySelector(
      'button[aria-label="Action menu"], ' +
      'button[aria-label="More actions"], ' +
      'ytd-menu-renderer button, ' +
      'yt-icon-button#button'
    );

    if (!menuButton) {
      return completed;
    }

    // ACTION 1: "Don't recommend channel"
    try {
      menuButton.click();
      await delay(500);

      const dontRecommend = await findMenuItemByText(['Don\'t recommend channel', 'Dont recommend channel']);
      if (dontRecommend) {
        dontRecommend.click();
        completed.push("Don't recommend");
        await delay(800);
      } else {
        document.body.click();
        await delay(300);
      }
    } catch (e) {
      document.body.click();
    }

    // ACTION 2: "Not interested"
    try {
      menuButton.click();
      await delay(500);

      const notInterested = await findMenuItemByText(['Not interested']);
      if (notInterested) {
        notInterested.click();
        completed.push('Not interested');
        await delay(800);
      } else {
        document.body.click();
        await delay(300);
      }
    } catch (e) {
      document.body.click();
    }

    return completed;
  }

  // Find menu item by text
  async function findMenuItemByText(textOptions) {
    const menuItems = document.querySelectorAll(
      'ytd-menu-service-item-renderer, ' +
      'tp-yt-paper-item, ' +
      'ytd-menu-navigation-item-renderer, ' +
      'yt-formatted-string'
    );

    for (const text of textOptions) {
      for (const item of menuItems) {
        const itemText = item.textContent?.trim().toLowerCase();
        if (itemText === text.toLowerCase()) {
          // Return the clickable parent if needed
          return item.closest('ytd-menu-service-item-renderer, tp-yt-paper-item, ytd-menu-navigation-item-renderer') || item;
        }
      }
    }
    return null;
  }

  // Try to get channel URL by finding clickable avatar in the video element
  async function tryGetChannelUrlFromElement(button, channelName) {
    // Find the parent video element
    const videoElement = button.closest('yt-lockup-view-model, ytd-video-renderer, ytd-rich-item-renderer');
    if (!videoElement) return null;

    // Look for avatar button with "Go to channel" label
    const avatarBtn = videoElement.querySelector('[aria-label="Go to channel"]');
    if (avatarBtn) {
      // Try to find a link nearby or simulate click to get URL
      const parentLink = avatarBtn.closest('a[href]');
      if (parentLink && (parentLink.href.includes('/@') || parentLink.href.includes('/channel/'))) {
        return parentLink.href;
      }
    }

    // Try to find any channel link we might have missed
    const allLinks = videoElement.querySelectorAll('a[href*="/@"], a[href*="/channel/"]');
    for (const link of allLinks) {
      // Skip video links
      if (!link.href.includes('/watch') && !link.href.includes('/shorts')) {
        return link.href;
      }
    }

    return null;
  }

  // Show notification toast
  function showNotification(message) {
    // Remove existing notification
    const existing = document.querySelector('.ytcb-notification');
    if (existing) {
      existing.remove();
    }

    const notification = document.createElement('div');
    notification.className = 'ytcb-notification';
    notification.textContent = message;
    document.body.appendChild(notification);

    // Trigger animation
    requestAnimationFrame(() => {
      notification.classList.add('ytcb-show');
    });

    // Remove after 3 seconds
    setTimeout(() => {
      notification.classList.remove('ytcb-show');
      setTimeout(() => notification.remove(), 300);
    }, 3000);
  }

  // Hide videos from blocked channels
  async function hideBlockedVideos() {
    const channels = await getBlockedChannels();
    const blockedKeys = Object.keys(channels);

    if (blockedKeys.length === 0) return;

    const videos = document.querySelectorAll(VIDEO_SELECTORS);

    videos.forEach((video) => {
      const channelInfo = extractChannelInfo(video);
      if (channelInfo && blockedKeys.includes(channelInfo.key)) {
        video.style.display = 'none';
        video.classList.add('ytcb-hidden');
      }
    });
  }

  // Add block button to a video element
  async function addBlockButton(videoElement) {
    if (processedElements.has(videoElement)) {
      return;
    }
    processedElements.add(videoElement);

    const channelInfo = extractChannelInfo(videoElement);
    if (!channelInfo) {
      return;
    }

    const tagName = videoElement.tagName.toLowerCase();

    // Find a suitable container for the button
    let thumbnail;
    if (tagName === 'yt-lockup-view-model') {
      // New structure: thumbnail is in yt-thumbnail-view-model or the content-image link
      thumbnail = videoElement.querySelector('yt-thumbnail-view-model, .yt-lockup-view-model__content-image');
    } else {
      // Legacy structure
      thumbnail = videoElement.querySelector('#thumbnail, ytd-thumbnail, .ytd-thumbnail');
    }
    const metaContainer = videoElement.querySelector('#meta, #metadata, .metadata, .yt-lockup-view-model__metadata');

    const targetContainer = thumbnail || metaContainer || videoElement;

    // Check if button already exists
    if (targetContainer.querySelector('.ytcb-block-btn')) {
      return;
    }

    const button = createBlockButton(channelInfo);

    // Check if channel is already blocked
    const channels = await getBlockedChannels();
    if (channels[channelInfo.key]) {
      button.classList.add('ytcb-blocked');
      button.querySelector('span').textContent = 'Blocked';
      button.title = `Unblock ${channelInfo.name}`;
    }

    // Position button appropriately
    if (thumbnail) {
      // Create wrapper for thumbnail overlay
      let wrapper = thumbnail.querySelector('.ytcb-btn-wrapper');
      if (!wrapper) {
        wrapper = document.createElement('div');
        wrapper.className = 'ytcb-btn-wrapper';
        thumbnail.style.position = 'relative';
        thumbnail.appendChild(wrapper);
      }
      wrapper.appendChild(button);
    } else {
      targetContainer.appendChild(button);
    }
  }

  // Process all videos on the page
  async function processVideos() {
    const videos = document.querySelectorAll(VIDEO_SELECTORS);

    for (const video of videos) {
      try {
        await addBlockButton(video);
      } catch (err) {
        // Silently handle errors
      }
    }

    // Process channel cards in search results
    const channelCards = document.querySelectorAll(CHANNEL_SELECTORS);

    for (const channelCard of channelCards) {
      try {
        await addBlockButtonToChannelCard(channelCard);
      } catch (err) {
        // Silently handle errors
      }
    }

    // Hide blocked videos
    await hideBlockedVideos();
  }

  // Add block button to channel card in search results
  async function addBlockButtonToChannelCard(channelCard) {
    if (processedElements.has(channelCard)) return;
    processedElements.add(channelCard);

    // Get channel info from the card
    const channelLink = channelCard.querySelector('a[href*="/@"], a[href*="/channel/"]');
    const channelNameEl = channelCard.querySelector('#channel-title, #text.ytd-channel-name, yt-formatted-string#text');
    const channelName = channelNameEl?.textContent?.trim() || 'Unknown Channel';
    const channelUrl = channelLink?.href || '';

    if (!channelName || channelName === 'Unknown Channel') {
      return;
    }

    // Check if button already exists
    if (channelCard.querySelector('.ytcb-channel-card-btn')) return;

    // Extract channel handle or ID from URL
    let channelHandle = null;
    let channelId = null;
    if (channelUrl) {
      const handleMatch = channelUrl.match(/\/@([^/?]+)/);
      const idMatch = channelUrl.match(/\/channel\/([^/?]+)/);
      if (handleMatch) channelHandle = handleMatch[1];
      if (idMatch) channelId = idMatch[1];
    }

    const channelInfo = {
      id: channelId,
      handle: channelHandle,
      name: channelName,
      url: channelUrl,
      key: channelHandle || channelId || channelName
    };

    // Create block button
    const blockBtn = document.createElement('button');
    blockBtn.className = 'ytcb-channel-card-btn';
    blockBtn.innerHTML = `
      <svg viewBox="0 0 24 24" width="16" height="16" style="margin-right: 6px;">
        <path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8 0-1.85.63-3.55 1.69-4.9L16.9 18.31C15.55 19.37 13.85 20 12 20zm6.31-3.1L7.1 5.69C8.45 4.63 10.15 4 12 4c4.42 0 8 3.58 8 8 0 1.85-.63 3.55-1.69 4.9z"/>
      </svg>
      Block Channel
    `;
    blockBtn.style.cssText = `
      display: inline-flex;
      align-items: center;
      padding: 8px 14px;
      margin-left: 12px;
      border: none;
      border-radius: 18px;
      background: #cc0000;
      color: white;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      font-family: 'Roboto', Arial, sans-serif;
    `;

    blockBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await blockChannel(channelInfo, blockBtn);
    });

    // Find subscribe button area to insert our button
    const subscribeBtn = channelCard.querySelector('#subscribe-button, ytd-subscribe-button-renderer');
    const buttonsContainer = channelCard.querySelector('#buttons, .ytd-channel-renderer #buttons');

    if (subscribeBtn) {
      subscribeBtn.parentElement?.appendChild(blockBtn);
    } else if (buttonsContainer) {
      buttonsContainer.appendChild(blockBtn);
    } else {
      // Fallback: add to the metadata area
      const metaArea = channelCard.querySelector('#info, #channel-info, .ytd-channel-renderer');
      if (metaArea) {
        metaArea.appendChild(blockBtn);
      }
    }
  }

  // Set up mutation observer to handle dynamically loaded content
  function setupObserver() {
    if (!document.body) return;

    const observer = new MutationObserver((mutations) => {
      let shouldProcess = false;

      for (const mutation of mutations) {
        if (mutation.addedNodes.length > 0) {
          shouldProcess = true;
          break;
        }
      }

      if (shouldProcess) {
        // Debounce processing
        clearTimeout(window.ytcbProcessTimeout);
        window.ytcbProcessTimeout = setTimeout(processVideos, 100);
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  // Handle page navigation (YouTube is a SPA)
  function setupNavigationListener() {
    // Listen for YouTube's navigation events
    document.addEventListener('yt-navigate-finish', () => {
      // Check for auto-block on new page (important for SPA navigation)
      checkAutoBlock();
      // Add block button if on channel page
      addBlockButtonToChannelPage();
      setTimeout(processVideos, 500);
    });

    // Also handle popstate for browser back/forward
    window.addEventListener('popstate', () => {
      setTimeout(processVideos, 500);
    });
  }

  // ========== AUTO-BLOCK FLOW FOR CHANNEL PAGES ==========

  // Add "Block Channel" button on channel pages
  function addBlockButtonToChannelPage() {
    const url = new URL(window.location.href);
    const isChannelPage = url.pathname.startsWith('/@') || url.pathname.startsWith('/channel/');

    if (!isChannelPage) return;

    // Check if button already exists
    if (document.querySelector('.ytcb-channel-block-btn')) return;

    // Wait for the subscribe button to load
    setTimeout(() => {
      const subscribeBtn = document.querySelector('#subscribe-button, ytd-subscribe-button-renderer, [id*="subscribe"]');
      const channelHeader = document.querySelector('#channel-header, ytd-c4-tabbed-header-renderer, #inner-header-container');

      if (!subscribeBtn && !channelHeader) {
        return;
      }

      // Get channel name
      const channelNameEl = document.querySelector('#channel-name yt-formatted-string, #text.ytd-channel-name, ytd-channel-name yt-formatted-string');
      const channelName = channelNameEl?.textContent?.trim() || 'this channel';

      // Create block button
      const blockBtn = document.createElement('button');
      blockBtn.className = 'ytcb-channel-block-btn';
      blockBtn.innerHTML = `
        <svg viewBox="0 0 24 24" width="18" height="18" style="margin-right: 6px;">
          <path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8 0-1.85.63-3.55 1.69-4.9L16.9 18.31C15.55 19.37 13.85 20 12 20zm6.31-3.1L7.1 5.69C8.45 4.63 10.15 4 12 4c4.42 0 8 3.58 8 8 0 1.85-.63 3.55-1.69 4.9z"/>
        </svg>
        Block Channel
      `;
      blockBtn.style.cssText = `
        display: inline-flex;
        align-items: center;
        padding: 10px 16px;
        margin-left: 12px;
        border: none;
        border-radius: 20px;
        background: #cc0000;
        color: white;
        font-size: 14px;
        font-weight: 500;
        cursor: pointer;
        font-family: 'Roboto', Arial, sans-serif;
      `;

      blockBtn.addEventListener('click', async () => {
        // Check if logged in first
        if (!isLoggedIn()) {
          showNotification('Please sign in to YouTube to block channels.');
          return;
        }
        // Run the auto-block flow directly without page reload
        showNotification(`Starting block for ${channelName}...`);
        await startAutoBlockFlow(channelName);
      });

      // Insert after subscribe button or in header
      const targetContainer = subscribeBtn?.parentElement || channelHeader;
      if (targetContainer) {
        targetContainer.appendChild(blockBtn);
      }
    }, 2000);
  }

  // Check if user is logged in to YouTube
  function isLoggedIn() {
    // Check for avatar button or sign-in button
    const avatarBtn = document.querySelector('button#avatar-btn, ytd-topbar-menu-button-renderer img.yt-core-image');
    const signInBtn = document.querySelector('a[href*="accounts.google.com/ServiceLogin"], ytd-button-renderer a[href*="ServiceLogin"]');

    return !!avatarBtn && !signInBtn;
  }

  // Check if we should auto-block on this channel page
  function checkAutoBlock() {
    const url = new URL(window.location.href);
    const shouldBlock = url.searchParams.get('ytcb_block') === '1';
    const channelName = url.searchParams.get('ytcb_name') || 'this channel';

    if (!shouldBlock) {
      // Check if this is a search results page (fallback when no direct channel URL)
      if (url.searchParams.get('ytcb_search') === '1') {
        setTimeout(() => {
          showNotification(`Click on "${channelName}" channel from the search results, then click "Block Channel" again on their channel page.`);
          // Clean up URL params
          const cleanUrl = new URL(window.location.href);
          cleanUrl.searchParams.delete('ytcb_search');
          cleanUrl.searchParams.delete('ytcb_name');
          window.history.replaceState({}, '', cleanUrl.toString());
        }, 1500);
      }
      return;
    }

    // Check if we're on a channel page
    const isChannelPage = url.pathname.startsWith('/@') || url.pathname.startsWith('/channel/');
    if (!isChannelPage) {
      return;
    }

    // Wait for page to load, then check login status
    setTimeout(() => {
      if (!isLoggedIn()) {
        showNotification('Please sign in to YouTube to block channels for children. This feature requires a Google account.');
        // Clean up URL params
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('ytcb_block');
        cleanUrl.searchParams.delete('ytcb_name');
        window.history.replaceState({}, '', cleanUrl.toString());
        return;
      }

      showNotification(`Starting auto-block for ${channelName}...`);
      startAutoBlockFlow(channelName);
    }, 2000);
  }

  // Automated flow to block channel for children
  async function startAutoBlockFlow(channelName) {
    try {
      // Step 1: Click description area to open the channel about modal
      // Retry up to 3 times with 2 second delays
      let modalOpened = false;

      for (let attempt = 0; attempt < 3 && !modalOpened; attempt++) {
        if (attempt > 0) {
          showNotification(`Retrying to open modal (attempt ${attempt + 1})...`);
          await delay(2000);
        }

        // Try to find clickable description area
        let descArea = document.querySelector('yt-description-preview-view-model');

        // Fallback selectors
        if (!descArea) {
          descArea = document.querySelector(
            '#description-container, ytd-channel-tagline-renderer, #channel-tagline'
          );
        }

        // Try to find "...more" button
        if (!descArea) {
          const allButtons = document.querySelectorAll('button, span, yt-formatted-string');
          for (const btn of allButtons) {
            const text = btn.textContent?.trim().toLowerCase();
            if (text === '...more' || text === 'more' || text.includes('tap for more')) {
              descArea = btn;
              break;
            }
          }
        }

        if (!descArea) {
          continue; // Retry
        }

        descArea.click();
        await delay(2000);

        // Check if modal opened by looking for the modal container or Report user button
        const modal = document.querySelector(
          'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-structured-description"], ' +
          'tp-yt-paper-dialog, ' +
          'ytd-popup-container yt-about-channel-renderer'
        );
        const reportBtn = document.querySelector('button[aria-label="Report user"]');

        if (modal || reportBtn) {
          modalOpened = true;
        }
      }

      if (!modalOpened) {
        throw new Error('Could not open channel description modal after 3 attempts');
      }

      await delay(1000);

      // Step 2: Click "Report user" button in the modal
      // Wait for the modal to fully load and find the button
      let reportBtn = null;

      // Try multiple times with increasing delays
      for (let attempt = 0; attempt < 5; attempt++) {
        // Try aria-label selector first
        reportBtn = document.querySelector('button[aria-label="Report user"]');

        // Try finding by text content
        if (!reportBtn) {
          const allButtons = document.querySelectorAll('button, yt-button-renderer, ytd-button-renderer, yt-button-shape');
          for (const btn of allButtons) {
            const text = btn.textContent?.trim().toLowerCase();
            if (text === 'report user' || text === 'report') {
              reportBtn = btn.querySelector('button') || btn;
              break;
            }
          }
        }

        if (reportBtn) break;
        await delay(500);
      }

      if (!reportBtn) {
        throw new Error('Could not find "Report user" button. Make sure the channel description modal is open.');
      }

      reportBtn.click();

      await delay(2500);

      // Step 3: Click "Block channel for children" option
      const blockOption = await findElementByText(
        ['Block channel for children', 'Block channel', 'Hide user from my channel'],
        'yt-formatted-string, span, div, button, tp-yt-paper-item'
      );

      if (!blockOption) {
        throw new Error('Could not find "Block channel for children" option. Make sure you are logged in with a parent/Family Link account.');
      }

      blockOption.click();
      await delay(2500);

      // Step 4: Click "Submit" button
      const submitBtn = await findElementByText(
        ['Submit', 'Confirm', 'Block'],
        'button, yt-button-renderer button, tp-yt-paper-button'
      );

      if (!submitBtn) {
        throw new Error('Could not find "Submit" button');
      }

      submitBtn.click();
      await delay(1500);

      showNotification(`Successfully blocked ${channelName}! Closing tab in 3 seconds...`);

      // Clean up URL params if any
      const cleanUrl = new URL(window.location.href);
      if (cleanUrl.searchParams.has('ytcb_block')) {
        cleanUrl.searchParams.delete('ytcb_block');
        cleanUrl.searchParams.delete('ytcb_name');
        window.history.replaceState({}, '', cleanUrl.toString());
      }

      // Close the tab after success
      setTimeout(() => {
        window.close();
      }, 3000);

    } catch (error) {
      console.error('[YTCB] Auto-block failed:', error.message);
      showNotification(`Auto-block failed: ${error.message}. Please block manually.`);
    }
  }

  // Helper: Wait for an element to appear
  function waitForElement(selector, timeout = 5000) {
    return new Promise((resolve) => {
      const element = document.querySelector(selector);
      if (element) {
        resolve(element);
        return;
      }

      const observer = new MutationObserver(() => {
        const element = document.querySelector(selector);
        if (element) {
          observer.disconnect();
          resolve(element);
        }
      });

      observer.observe(document.body, { childList: true, subtree: true });

      setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, timeout);
    });
  }

  // Helper: Find element by text content
  async function findElementByText(textOptions, selectors) {
    await delay(500);

    const elements = document.querySelectorAll(selectors);

    for (const text of textOptions) {
      for (const el of elements) {
        const elText = el.textContent?.trim().toLowerCase();
        if (elText === text.toLowerCase() || elText?.includes(text.toLowerCase())) {
          // Return the clickable parent if needed
          const clickable = el.closest('button, [role="button"], [role="menuitem"], tp-yt-paper-item, ytd-menu-service-item-renderer') || el;
          return clickable;
        }
      }
    }

    return null;
  }

  // Helper: Delay
  function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ========== END AUTO-BLOCK FLOW ==========

  // Initialize
  function init() {
    // Check if we need to auto-block on this channel page
    checkAutoBlock();

    // Add block button on channel pages
    addBlockButtonToChannelPage();

    // Wait for page to be ready
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        processVideos();
        setupObserver();
        setupNavigationListener();
      });
    } else {
      processVideos();
      setupObserver();
      setupNavigationListener();
    }

    // Process videos after a short delay to catch lazy-loaded content
    setTimeout(processVideos, 1000);
    setTimeout(processVideos, 3000);
  }

  init();
})();
