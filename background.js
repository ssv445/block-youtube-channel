// YouTube Channel Blocker - Background Service Worker

const BLOCKED_CHANNELS_KEY = 'blockedChannels';

// Listen for messages from content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'getBlockedChannels') {
    chrome.storage.local.get([BLOCKED_CHANNELS_KEY], (result) => {
      sendResponse(result[BLOCKED_CHANNELS_KEY] || {});
    });
    return true; // Keep channel open for async response
  }

  if (message.action === 'blockChannel') {
    chrome.storage.local.get([BLOCKED_CHANNELS_KEY], (result) => {
      const channels = result[BLOCKED_CHANNELS_KEY] || {};
      channels[message.channelKey] = {
        ...message.channelInfo,
        blockedAt: Date.now()
      };
      chrome.storage.local.set({ [BLOCKED_CHANNELS_KEY]: channels }, () => {
        sendResponse({ success: true });
      });
    });
    return true;
  }

  if (message.action === 'unblockChannel') {
    chrome.storage.local.get([BLOCKED_CHANNELS_KEY], (result) => {
      const channels = result[BLOCKED_CHANNELS_KEY] || {};
      delete channels[message.channelKey];
      chrome.storage.local.set({ [BLOCKED_CHANNELS_KEY]: channels }, () => {
        sendResponse({ success: true });
      });
    });
    return true;
  }

  if (message.action === 'getBlockedCount') {
    chrome.storage.local.get([BLOCKED_CHANNELS_KEY], (result) => {
      const channels = result[BLOCKED_CHANNELS_KEY] || {};
      sendResponse({ count: Object.keys(channels).length });
    });
    return true;
  }
});

// Update badge with blocked count
async function updateBadge() {
  const result = await chrome.storage.local.get([BLOCKED_CHANNELS_KEY]);
  const channels = result[BLOCKED_CHANNELS_KEY] || {};
  const count = Object.keys(channels).length;

  if (count > 0) {
    chrome.action.setBadgeText({ text: count.toString() });
    chrome.action.setBadgeBackgroundColor({ color: '#cc0000' });
  } else {
    chrome.action.setBadgeText({ text: '' });
  }
}

// Listen for storage changes to update badge
chrome.storage.onChanged.addListener((changes, namespace) => {
  if (namespace === 'local' && changes[BLOCKED_CHANNELS_KEY]) {
    updateBadge();
  }
});

// Initialize badge on extension load
updateBadge();
