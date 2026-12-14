import {
  flattenBookmarkTree,
  searchBookmarks,
  formatDescription,
  escapeXml,
} from "./search.js";

let bookmarkDataPromise = null;
let inputRevision = 0;
const searchHint = "Search bookmarks by name, #tag, folder, or alias";

/**
 * Lazily builds and caches the flattened bookmark index.
 * Coalesces concurrent calls during MV3 service worker cold starts.
 */
export async function getBookmarkData() {
  const request = (bookmarkDataPromise ??= chrome.bookmarks.getTree().then((tree) => ({ tree, index: flattenBookmarkTree(tree) })));
  try {
    const data = await request;
    return request === bookmarkDataPromise ? data : getBookmarkData();
  } catch (error) {
    if (request === bookmarkDataPromise) bookmarkDataPromise = null;
    throw error;
  }
}

export async function getIndex() {
  return (await getBookmarkData()).index;
}

function invalidateCache() {
  bookmarkDataPromise = null;
}

// Keep the in-memory index in sync whenever bookmarks change.
chrome.bookmarks.onCreated.addListener(invalidateCache);
chrome.bookmarks.onRemoved.addListener(invalidateCache);
chrome.bookmarks.onChanged.addListener(invalidateCache);
chrome.bookmarks.onMoved.addListener(invalidateCache);
chrome.bookmarks.onChildrenReordered.addListener(invalidateCache);
chrome.bookmarks.onImportEnded.addListener(invalidateCache);

/**
 * Opens a URL respecting the user's omnibox disposition (Enter, Cmd+Enter, etc.).
 *
 * @param {string} url
 * @param {chrome.omnibox.OnInputEnteredDisposition} disposition
 */
async function navigate(url, disposition) {
  switch (disposition) {
    case "newForegroundTab":
      await chrome.tabs.create({ url, active: true });
      break;
    case "newBackgroundTab":
      await chrome.tabs.create({ url, active: false });
      break;
    case "currentTab":
    default:
      await chrome.tabs.update({ url });
      break;
  }
}

/**
 * Checks whether a string is a direct navigable URL (e.g. from a selected suggestion).
 *
 * @param {string} value
 * @returns {boolean}
 */
function isDirectUrl(value) {
  try {
    const parsed = new URL(value);
    return ["http:", "https:", "file:", "chrome:", "edge:", "brave:"].includes(parsed.protocol);
  } catch {
    return false;
  }
}

chrome.omnibox.onInputStarted.addListener(() => {
  inputRevision++;
  chrome.omnibox.setDefaultSuggestion({ description: searchHint });
});

chrome.omnibox.onInputCancelled.addListener(() => {
  inputRevision++;
});

chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const revision = ++inputRevision;
  const query = text.trim();
  try {
    const index = await getIndex();
    if (revision !== inputRevision) return;
    const matches = searchBookmarks(index, query, 6);
    const [first, ...rest] = matches;
    let description = searchHint;
    if (query) {
      description = first
        ? formatDescription(first, query)
        : `No bookmarks match <match>${escapeXml(query)}</match>`;
    }
    chrome.omnibox.setDefaultSuggestion({ description });

    // Enter on a nonempty query already opens the first result.
    suggest((query ? rest : matches).map((item) => ({
      content: item.url,
      description: formatDescription(item, query),
    })));
  } catch (error) {
    if (revision !== inputRevision) return;
    chrome.omnibox.setDefaultSuggestion({ description: "Couldn't read bookmarks. Try again." });
    suggest([]);
    console.error("Couldn't read bookmarks", error);
  }
});

chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  inputRevision++;
  const trimmed = text.trim();
  if (!trimmed) return;

  if (isDirectUrl(trimmed)) {
    await navigate(trimmed, disposition);
    return;
  }

  const index = await getIndex();
  const matches = searchBookmarks(index, trimmed, 1);
  if (matches.length > 0) {
    await navigate(matches[0].url, disposition);
  }
});
