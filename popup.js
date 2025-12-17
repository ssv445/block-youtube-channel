// YouTube Channel Blocker - Popup Script

const BLOCKED_CHANNELS_KEY = 'blockedChannels';

let allChannels = {};

// Elements
const blockedCountEl = document.getElementById('blocked-count');
const emptyStateEl = document.getElementById('empty-state');
const channelListEl = document.getElementById('channel-list');
const footerEl = document.getElementById('footer');
const clearAllBtn = document.getElementById('clear-all-btn');
const searchInput = document.getElementById('search-input');

// Load and display blocked channels
async function loadBlockedChannels() {
  const result = await chrome.storage.local.get([BLOCKED_CHANNELS_KEY]);
  allChannels = result[BLOCKED_CHANNELS_KEY] || {};

  renderChannels(allChannels);
}

// Render channel list
function renderChannels(channels) {
  const channelKeys = Object.keys(channels);
  const count = channelKeys.length;

  // Update count
  blockedCountEl.textContent = `${count} channel${count !== 1 ? 's' : ''} blocked`;

  // Show/hide empty state
  if (count === 0) {
    emptyStateEl.style.display = 'block';
    channelListEl.style.display = 'none';
    footerEl.style.display = 'none';
    searchInput.style.display = 'none';
    return;
  }

  emptyStateEl.style.display = 'none';
  channelListEl.style.display = 'block';
  footerEl.style.display = 'block';
  searchInput.style.display = 'block';

  // Sort by most recently blocked
  const sortedKeys = channelKeys.sort((a, b) => {
    return (channels[b].blockedAt || 0) - (channels[a].blockedAt || 0);
  });

  // Render list
  channelListEl.innerHTML = sortedKeys.map(key => {
    const channel = channels[key];
    const blockedDate = channel.blockedAt
      ? new Date(channel.blockedAt).toLocaleDateString()
      : 'Unknown';

    return `
      <li class="channel-item" data-key="${escapeHtml(key)}">
        <div class="channel-info">
          <div class="channel-name">${escapeHtml(channel.name)}</div>
          <div class="channel-meta">Blocked on ${blockedDate}</div>
        </div>
        <button class="unblock-btn" data-key="${escapeHtml(key)}">Unblock</button>
      </li>
    `;
  }).join('');
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// Unblock a channel
async function unblockChannel(key) {
  const result = await chrome.storage.local.get([BLOCKED_CHANNELS_KEY]);
  const channels = result[BLOCKED_CHANNELS_KEY] || {};

  delete channels[key];
  await chrome.storage.local.set({ [BLOCKED_CHANNELS_KEY]: channels });

  // Refresh list
  allChannels = channels;
  renderChannels(channels);

  // Notify content script to refresh
  const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
  for (const tab of tabs) {
    try {
      await chrome.tabs.sendMessage(tab.id, { action: 'refresh' });
    } catch (e) {
      // Tab might not have content script loaded
    }
  }
}

// Clear all blocked channels
async function clearAllChannels() {
  if (!confirm('Are you sure you want to unblock all channels?')) {
    return;
  }

  await chrome.storage.local.set({ [BLOCKED_CHANNELS_KEY]: {} });

  allChannels = {};
  renderChannels({});

  // Notify content script to refresh
  const tabs = await chrome.tabs.query({ url: 'https://www.youtube.com/*' });
  for (const tab of tabs) {
    try {
      await chrome.tabs.sendMessage(tab.id, { action: 'refresh' });
    } catch (e) {
      // Tab might not have content script loaded
    }
  }
}

// Search/filter channels
function filterChannels(query) {
  if (!query.trim()) {
    renderChannels(allChannels);
    return;
  }

  const filtered = {};
  const lowerQuery = query.toLowerCase();

  for (const [key, channel] of Object.entries(allChannels)) {
    if (channel.name.toLowerCase().includes(lowerQuery)) {
      filtered[key] = channel;
    }
  }

  renderChannels(filtered);
}

// Event listeners
channelListEl.addEventListener('click', (e) => {
  if (e.target.classList.contains('unblock-btn')) {
    const key = e.target.dataset.key;
    unblockChannel(key);
  }
});

clearAllBtn.addEventListener('click', clearAllChannels);

searchInput.addEventListener('input', (e) => {
  filterChannels(e.target.value);
});

// Initialize
loadBlockedChannels();
