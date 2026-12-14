import { getBookmarkData, getIndex } from "./background.js";
import { browseBookmarks } from "./folder-search.js";
import { appendBookmarkTag, describeBookmarkMatch, searchBookmarks, splitMatches } from "./search.js";
import { defaults } from "./preferences.js";
import { searchTabs } from "./tab-search.js";

const panelUrl = chrome.runtime.getURL("launcher.html");
let stylesheet;

async function openLauncher(tab) {
  if (tab?.url?.startsWith(`${panelUrl}?`)) {
    await chrome.runtime.sendMessage({ type: "bm-dismiss", tabId: tab.id }).catch(() => {});
    return;
  }
  const settings = await chrome.storage.local.get({ defaultMode: defaults.defaultMode, size: defaults.size });
  const mode = settings.defaultMode === "tabs" ? "tabs" : "bookmarks";
  if (tab?.id != null) {
    try {
      stylesheet ??= fetch(chrome.runtime.getURL("launcher.css")).then((response) => response.text()).catch((error) => {
        stylesheet = undefined;
        throw error;
      });
      const css = await stylesheet;
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["launcher.js"] });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (mode, css) => { globalThis.bmLauncher.open(mode, css); },
        args: [mode, css],
      });
      return;
    } catch {
      // Browser-owned pages and some protected sites do not allow injection.
    }
  }
  const source = tab?.id != null ? tab : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  const compact = settings.size === "compact";
  const width = compact ? 580 : 700;
  const height = compact ? 420 : 510;
  const owner = source ? await chrome.windows.get(source.windowId).catch(() => null) : null;
  const query = new URLSearchParams({ mode, origin: String(source?.id ?? "") });
  await chrome.windows.create({
    url: `${panelUrl}?${query}`,
    type: "popup",
    focused: true,
    width,
    height,
    ...(owner && {
      left: Math.round((owner.left ?? 0) + ((owner.width ?? width) - width) / 2),
      top: Math.round((owner.top ?? 0) + ((owner.height ?? height) - height) / 2),
      incognito: owner.incognito,
    }),
  });
}

function showLauncher(tab) {
  void openLauncher(tab).catch((error) => console.error("Couldn't open BookMark Launcher", error));
}

chrome.action.onClicked.addListener(showLauncher);
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "search-bookmarks") showLauncher(tab);
});

async function handleMessage(message, sender) {
  if (message.type === "bm-settings") return chrome.storage.local.get(defaults);
  if (message.type === "bm-add-tag" || message.type === "bm-delete-bookmark") {
    const [bookmark] = await chrome.bookmarks.get(message.id);
    if (!bookmark?.url || bookmark.unmodifiable) throw new Error("This bookmark can’t be edited.");
    if (message.type === "bm-delete-bookmark") {
      await chrome.bookmarks.remove(bookmark.id);
    } else {
      const title = appendBookmarkTag(bookmark.title, message.tag);
      if (title !== bookmark.title) await chrome.bookmarks.update(bookmark.id, { title });
    }
    return;
  }
  if (message.type === "bm-options") return chrome.runtime.openOptionsPage();
  if (message.type === "bm-folder") return browseBookmarks((await getBookmarkData()).tree, message.path, message.query);
  if (message.type === "bm-favicon") {
    if (!/^https?:\/\//i.test(message.url)) return;
    const icon = new URL(chrome.runtime.getURL("/_favicon/"));
    icon.searchParams.set("pageUrl", message.url);
    icon.searchParams.set("size", "32");
    const response = await fetch(icon);
    if (!response.ok) return;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
  }

  const fallback = sender.url?.startsWith(`${panelUrl}?`);
  const panelTab = sender.tab?.id;
  const originId = fallback ? Number(new URL(sender.url).searchParams.get("origin")) : panelTab;
  const origin = originId > 0 ? await chrome.tabs.get(originId).catch(() => null) : null;
  const incognito = origin?.incognito ?? sender.tab?.incognito ?? false;

  if (message.type === "bm-search") {
    if (message.mode === "bookmarks") {
      return searchBookmarks(await getIndex(), message.query, 30).map((item) => ({
        id: item.id,
        url: item.url,
        ...describeBookmarkMatch(item, message.query, true),
      }));
    }
    const tabs = await chrome.tabs.query({});
    const openTabs = tabs.filter((tab) => tab.incognito === incognito && !tab.url?.startsWith(`${panelUrl}?`));
    const terms = message.query.toLowerCase().match(/\S+/g) ?? [];
    return searchTabs(openTabs, message.query, originId).map((tab) => ({
      id: tab.id,
      url: tab.url,
      title: splitMatches(tab.title || tab.url || "Untitled tab", terms),
      detail: splitMatches(tab.url || (tab.id === originId ? "Current tab" : ""), terms),
    }));
  }

  if (message.type === "bm-activate") {
    if (message.mode === "tabs") {
      const tab = await chrome.tabs.get(message.id);
      if (tab.incognito !== incognito) throw new Error("That tab is unavailable.");
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
    const [bookmark] = await chrome.bookmarks.get(message.id);
    if (!bookmark?.url) throw new Error("That bookmark is no longer available.");
    if (!origin) throw new Error("The original tab is no longer available. Reopen BookMark Launcher from another tab.");
    if (message.newTab) {
      await chrome.tabs.create({ url: bookmark.url, windowId: origin.windowId, active: true });
    } else {
      await chrome.tabs.update(origin.id, { url: bookmark.url });
    }
    if (fallback) await chrome.windows.update(origin.windowId, { focused: true });
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0 || !message?.type?.startsWith("bm-")) return;
  handleMessage(message, sender).then((data) => reply({ data }), (error) => reply({ error: error.message }));
  return true;
});
