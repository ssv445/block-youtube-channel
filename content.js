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
    'ytd-compact-video-renderer',       // Recommended videos on watch page
    'ytd-video-renderer',               // Search results, history
    'ytd-grid-video-renderer',          // Channel page videos
    'ytd-playlist-video-renderer',      // Playlist videos
    'ytd-reel-item-renderer',           // Shorts on home page
    'ytd-rich-grid-slim-media'          // Some grid layouts
  ].join(', ');

  // Load blocked channels from storage
  async function getBlockedChannels() {
    return new Promise((resolve) => {
      chrome.storage.local.get([BLOCKED_CHANNELS_KEY], (result) => {
        resolve(result[BLOCKED_CHANNELS_KEY] || {});
      });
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
    // Try to find channel link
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

  // Create block button element
  function createBlockButton(channelInfo) {
    const button = document.createElement('button');
    button.className = 'ytcb-block-btn';
    button.title = `Block ${channelInfo.name}`;
    button.innerHTML = `
      <svg viewBox="0 0 24 24" width="16" height="16">
        <path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.42 0-8-3.58-8-8 0-1.85.63-3.55 1.69-4.9L16.9 18.31C15.55 19.37 13.85 20 12 20zm6.31-3.1L7.1 5.69C8.45 4.63 10.15 4 12 4c4.42 0 8 3.58 8 8 0 1.85-.63 3.55-1.69 4.9z"/>
      </svg>
      <span>Block</span>
    `;

    button.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();

      await blockChannel(channelInfo, button);
    });

    return button;
  }

  // Block a channel
  async function blockChannel(channelInfo, button) {
    const channels = await getBlockedChannels();

    if (channels[channelInfo.key]) {
      // Already blocked, unblock it
      delete channels[channelInfo.key];
      await saveBlockedChannels(channels);
      button.classList.remove('ytcb-blocked');
      button.querySelector('span').textContent = 'Block';
      button.title = `Block ${channelInfo.name}`;
      showNotification(`Unblocked: ${channelInfo.name}`);
    } else {
      // Block the channel
      channels[channelInfo.key] = {
        ...channelInfo,
        blockedAt: Date.now()
      };
      await saveBlockedChannels(channels);
      button.classList.add('ytcb-blocked');
      button.querySelector('span').textContent = 'Blocked';
      button.title = `Unblock ${channelInfo.name}`;
      showNotification(`Blocked: ${channelInfo.name}`);

      // Hide videos from this channel
      hideBlockedVideos();
    }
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

    // Find a suitable container for the button
    const thumbnail = videoElement.querySelector('#thumbnail, ytd-thumbnail, .ytd-thumbnail');
    const metaContainer = videoElement.querySelector('#meta, #metadata, .metadata');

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
      await addBlockButton(video);
    }

    // Hide blocked videos
    await hideBlockedVideos();
  }

  // Set up mutation observer to handle dynamically loaded content
  function setupObserver() {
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
      setTimeout(processVideos, 500);
    });

    // Also handle popstate for browser back/forward
    window.addEventListener('popstate', () => {
      setTimeout(processVideos, 500);
    });
  }

  // Initialize
  function init() {
    console.log('YouTube Channel Blocker: Initializing...');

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
