# BM (Bookmark Omnibox)

Keyboard launcher for bookmarks and open tabs in Chromium-based browsers (Helium, Chrome, Brave, Edge).

## Launcher

In **Settings → Bookmark details**, choose whether results show the folder path, URL, and tags. These settings affect display only; search still matches hidden details. Press **⌘K** (**Ctrl+K** on Windows and Linux) for actions on the selected bookmark or tab. Copy URL is available for both. Bookmarks also support Add tag and Delete bookmark, which asks for confirmation.

In Bookmarks, press **⌥F** (**Ctrl+Shift+F** on Windows and Linux) to start at the Bookmarks Bar. Go up from there to reach the browser’s other top-level bookmark folders. Search only filters the current folder’s direct children. Enter opens a folder or bookmark. To go up one level, select `..`, type `..` and press Enter, or press Backspace with an empty query. Click a folder in the bottom path to jump back to it. Toggle off to return to your previous quick-search query.

Press **⌘J** on Mac (**Alt+Shift+B** on Windows and Linux), or click the toolbar icon, to open BM in the mode chosen under **Settings → Launcher → Default mode**. Press the shortcut again to close BM from either mode. With search focused, press Tab to switch modes without clearing the query, ↑ and ↓ to move, or Esc to close.

In Bookmarks, Enter opens the selected bookmark here and ⌘Enter (Ctrl+Enter on Windows and Linux) opens it in a new tab. In Tabs, Enter focuses the selected tab and its window.

BM opens in the center of the current page. On restricted pages, such as `chrome://settings`, it opens in a separate window. Open Settings with ⌘, (Ctrl+, on Windows and Linux). Rebind the launcher shortcut at `chrome://extensions/shortcuts`.

## Features
- **Compact omnibox badge:** Named `BM` so typing `b ` keeps the address bar clean.
- **Folder groups + short names:** Put bookmarks named `ts`, `nex`, `gws` inside a folder named `az`. Type `b az ` to browse them or `b az ts` + `Enter` to jump straight to `ts`.
- **Hashtag filters (`#tag`):** Add tags to a bookmark title (e.g. `Azure Nexus #az #nex`). `b #az #nex` requires both filters to match tags; `b #az nex` combines a tag filter with an ordinary search term. Tags are case-insensitive, and tag prefixes work while typing (`#ne` finds `#nex`). A bare `#` finds tagged bookmarks.
- **Exact keyword aliases (`[alias]`):** Add `[azts]` to a bookmark title, then `b azts` + `Enter` jumps straight to it.
- **Native tab shortcuts:** `Enter` opens in the current tab; `Cmd + Enter` opens in a new tab.
- **Local search:** Reads bookmarks and tab titles/URLs on your device. Page access is limited to the active tab when you invoke BM. No background polling or external network calls.

## Install / Reload (Load Unpacked)
1. Open `chrome://extensions` (or Helium's extensions page).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (or click the **Reload** icon on the existing extension card after updates).
4. Press `Cmd + L`, type `b` followed by `Space`, and start typing.

If the `BM` chip doesn't appear, try `b` then `Tab` to enter keyword mode. The extension supplies bookmark rows only. Chromium controls the address bar, can show its own rows alongside the extension's, and may display the extension's icon in monochrome there.

## Run Tests
```bash
node --test
```
