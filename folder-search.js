import { describeBookmarkMatch, flattenBookmarkTree, searchBookmarks, splitMatches } from "./search.js";

export function browseBookmarks(tree, path, query) {
  const root = tree[0];
  if (!root) return { path: [], results: [] };
  const roots = root.children ?? [];
  // Older Chromium versions don't expose folderType. ID 1 is the legacy bar.
  const bar = roots.find((node) => node.folderType === "bookmarks-bar")
    ?? roots.find((node) => node.id === "1" && !node.folderType);

  const crumb = (node) => ({ id: node.id, title: node.title || "Untitled folder" });
  let folder = root;
  const breadcrumbs = [{ id: root.id, title: "Bookmarks" }];
  // An omitted path starts at the bar. An empty path opens the browser root.
  for (const id of path ?? (bar ? [bar.id] : [])) {
    const child = folder.children?.find((node) => node.id === id && !node.url);
    if (!child) break;
    folder = child;
    breadcrumbs.push(crumb(folder));
  }

  const children = folder.children ?? [];
  const terms = query.toLowerCase().match(/\S+/g) ?? [];
  const folders = children.filter((node) => !node.url && terms.every((term) =>
    (node.title || "Untitled folder").toLowerCase().includes(term)));
  const bookmarks = flattenBookmarkTree(children.filter((node) => node.url));
  const matches = query ? searchBookmarks(bookmarks, query, bookmarks.length) : bookmarks;
  return {
    path: breadcrumbs,
    results: [
      ...folders.map((node) => ({ id: node.id, folder: true, title: splitMatches(crumb(node).title, terms), detail: [] })),
      ...matches.map((item) => ({ id: item.id, url: item.url, ...describeBookmarkMatch(item, query, true) })),
    ],
  };
}
