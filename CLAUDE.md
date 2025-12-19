# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

YouTube Channel Blocker is a Chrome extension (Manifest V3) that allows users to block YouTube channels with a single click. Blocked channel videos are hidden from the YouTube feed.

## Development Commands

```bash
# Load extension in Chrome for testing:
# 1. Navigate to chrome://extensions/
# 2. Enable "Developer mode"
# 3. Click "Load unpacked" and select this directory

# No build step required - plain JavaScript
```

## Architecture

### File Structure

- **manifest.json** - Extension configuration (Manifest V3)
- **content.js** - Injected into YouTube pages, handles UI and blocking logic
- **background.js** - Service worker for message handling and badge updates
- **popup.html/popup.js** - Extension popup for managing blocked channels
- **styles.css** - Styles for content script UI elements

### Data Flow

1. **Content Script** (`content.js`):
   - Injects "Block" buttons on video thumbnails via MutationObserver
   - Extracts channel info from video elements (ID, handle, name)
   - Hides videos from blocked channels by setting `display: none`
   - Stores blocked channels in `chrome.storage.local`

2. **Background Service Worker** (`background.js`):
   - Handles cross-component messaging
   - Updates extension badge with blocked channel count
   - Listens for storage changes

3. **Popup** (`popup.js`):
   - Displays list of blocked channels
   - Provides search/filter and unblock functionality
   - Sends refresh messages to content scripts after changes

### Storage Schema

Blocked channels stored in `chrome.storage.local` under key `blockedChannels`:
```javascript
{
  "channelKeyOrHandle": {
    id: "UCxxxxxx",        // YouTube channel ID
    handle: "username",    // @username handle
    name: "Channel Name",
    url: "https://...",
    key: "unique-key",
    blockedAt: 1234567890  // timestamp
  }
}
```

### YouTube Selectors

The extension targets these video container types:
- `ytd-rich-item-renderer` - Home page
- `ytd-compact-video-renderer` - Recommended sidebar (legacy)
- `ytd-video-renderer` - Search results
- `ytd-grid-video-renderer` - Channel pages
- `ytd-playlist-video-renderer` - Playlists
- `ytd-reel-item-renderer` - Shorts
- `yt-lockup-view-model` - Watch page recommendations (2024+ structure)

**Note**: YouTube changed their watch page sidebar structure in 2024. The new `yt-lockup-view-model` elements have a different DOM structure:
- Channel name is in `.yt-content-metadata-view-model__metadata-row span.yt-core-attributed-string`
- No direct channel link (only video links)
- Thumbnail is in `yt-thumbnail-view-model` or `.yt-lockup-view-model__content-image`

### Key Implementation Details

- Uses `WeakSet` to track processed elements and avoid duplicate buttons
- Handles YouTube's SPA navigation via `yt-navigate-finish` event
- Debounces MutationObserver callbacks (100ms) for performance
- Supports both channel IDs (`/channel/UC...`) and handles (`/@username`)
- Dark mode support via `html[dark]` CSS selector
