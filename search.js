// Pure, dependency-free bookmark indexing, ranking, and omnibox XML formatting.

/**
 * @typedef {Object} BookmarkItem
 * @property {string} id
 * @property {string} title
 * @property {string} displayTitle - Title with [alias] and #tags stripped
 * @property {string} displayTitleLower
 * @property {string} url
 * @property {string} alias - Lowercased alias extracted from [alias] in title, or ""
 * @property {string[]} tags - Lowercased tags extracted from #tag tokens in title
 * @property {string[]} folderSegments - Folder path segments (excluding browser root containers)
 * @property {string[]} folderSegmentsLower
 * @property {string} folderPath - Joined folder path, e.g. "az/repos"
 * @property {string} titleLower
 * @property {string} urlLower
 * @property {number} dateAdded
 */

const ALIAS_PATTERN = /\[([a-zA-Z0-9._-]+)\]/;
const TAG_PATTERN = /(?:^|\s)#([a-zA-Z0-9._-]+)/g;

/**
 * Extracts optional [alias] and #tag metadata from a bookmark title.
 * Example: "[azts] Azure TS Repo #az #ts" ->
 *   { alias: "azts", tags: ["az", "ts"], displayTitle: "Azure TS Repo" }
 *
 * @param {string} title
 * @returns {{ alias: string, tags: string[], displayTitle: string }}
 */
export function parseMetadata(title) {
  let working = String(title ?? "");

  let alias = "";
  const aliasMatch = working.match(ALIAS_PATTERN);
  if (aliasMatch) {
    alias = aliasMatch[1].toLowerCase();
    working = working.replace(ALIAS_PATTERN, " ");
  }

  /** @type {string[]} */
  const tags = [];
  const seenTags = new Set();
  working = working.replace(TAG_PATTERN, (_full, tag) => {
    const lower = tag.toLowerCase();
    if (!seenTags.has(lower)) {
      seenTags.add(lower);
      tags.push(lower);
    }
    return " ";
  });

  const displayTitle = working.replace(/\s{2,}/g, " ").trim();
  return {
    alias,
    tags,
    displayTitle: displayTitle || String(title ?? "").trim(),
  };
}

export function appendBookmarkTag(title, input) {
  const tag = input.trim().replace(/^#/, "").toLowerCase();
  if (!/^[a-z0-9._-]+$/.test(tag)) throw new Error("Enter one tag using letters, numbers, dots, underscores, or hyphens.");
  return parseMetadata(title).tags.includes(tag) ? title : `${title.trimEnd()} #${tag}`.trimStart();
}

/**
 * Flattens chrome.bookmarks.getTree() output into a searchable array.
 * Skips the invisible root (depth 0) and browser-built-in roots like
 * "Bookmarks Bar" / "Other Bookmarks" (depth 1) so user folders sit at top level.
 *
 * @param {Array<any>} treeNodes
 * @returns {BookmarkItem[]}
 */
export function flattenBookmarkTree(treeNodes) {
  /** @type {BookmarkItem[]} */
  const items = [];

  /**
   * @param {any} node
   * @param {string[]} folders
   * @param {number} depth
   */
  function walk(node, folders, depth) {
    if (!node) return;

    if (typeof node.url === "string" && node.url.length > 0) {
      const rawTitle = typeof node.title === "string" ? node.title : "";
      const { alias, tags, displayTitle } = parseMetadata(rawTitle);
      const finalDisplayTitle = displayTitle || node.url;

      items.push({
        id: String(node.id ?? ""),
        title: rawTitle,
        displayTitle: finalDisplayTitle,
        displayTitleLower: finalDisplayTitle.toLowerCase(),
        url: node.url,
        alias,
        tags,
        folderSegments: folders,
        folderSegmentsLower: folders.map((f) => f.toLowerCase()),
        folderPath: folders.join("/"),
        titleLower: rawTitle.toLowerCase(),
        urlLower: node.url.toLowerCase(),
        dateAdded: typeof node.dateAdded === "number" ? node.dateAdded : 0,
      });
      return;
    }

    if (Array.isArray(node.children)) {
      const nextFolders =
        depth >= 2 && typeof node.title === "string" && node.title.trim().length > 0
          ? [...folders, node.title.trim()]
          : folders;

      for (const child of node.children) {
        walk(child, nextFolders, depth + 1);
      }
    }
  }

  for (const root of treeNodes ?? []) {
    walk(root, [], 0);
  }

  return items;
}

/**
 * Separates explicit #tag filters from ordinary search terms.
 *
 * @param {string} rawQuery
 * @returns {{ terms: string[], tags: string[] }}
 */
function parseQuery(rawQuery) {
  const terms = new Set();
  const tags = new Set();
  for (const token of (rawQuery ?? "").toLowerCase().match(/\S+/g) ?? []) {
    if (token.startsWith("#")) tags.add(token.replace(/^#+/, ""));
    else terms.add(token);
  }
  return { terms: [...terms], tags: [...tags] };
}

/**
 * Scores a single bookmark against tokenized query terms.
 * Returns 0 if the bookmark does not match all tokens.
 *
 * @param {BookmarkItem} item
 * @param {ReturnType<typeof parseQuery>} query
 * @param {boolean} allowWeakMatches - Allow short terms inside a word
 * @param {(field: string, term: string, value?: string) => void} [record]
 * @returns {number}
 */
function scoreBookmark(item, { terms, tags }, allowWeakMatches, record) {
  let score = 0;
  for (const tag of tags) {
    const match = item.tags.includes(tag) ? tag : item.tags.find((candidate) => candidate.startsWith(tag));
    if (match === undefined) return 0;
    score += match === tag ? 900 : 700;
    record?.("tag", tag || match, match);
  }
  if (terms.length === 0) return score;

  const firstTerm = terms[0];
  // 1. Exact alias match (highest priority: behaves like Firefox bookmark keywords)
  if (terms.length === 1 && item.alias === firstTerm) {
    record?.("alias", firstTerm);
    return score + 10000;
  }

  // 2. Alias prefix match for single-token queries
  if (terms.length === 1 && item.alias.startsWith(firstTerm)) {
    score += 5000 - (item.alias.length - firstTerm.length);
    record?.("alias", firstTerm);
  }

  // 3. Check if the first token matches a folder group (exact or prefix)
  let matchedFolderIndex = -1;
  let folderExact = false;

  for (let i = 0; i < item.folderSegmentsLower.length; i++) {
    const seg = item.folderSegmentsLower[i];
    if (seg === firstTerm) {
      matchedFolderIndex = i;
      folderExact = true;
      break;
    }
    if (matchedFolderIndex === -1 && seg.startsWith(firstTerm)) {
      matchedFolderIndex = i;
    }
  }

  // If the first token matched a folder, evaluate remaining tokens against title/tags/alias/url
  const tokensToMatch = matchedFolderIndex !== -1 ? terms.slice(1) : terms;

  if (matchedFolderIndex !== -1) {
    record?.("folder", firstTerm, item.folderSegmentsLower[matchedFolderIndex]);
    // Exact folder + exact short title (e.g. folder "az", bookmark "ts", query "az ts")
    if (folderExact && tokensToMatch.length === 1 && item.displayTitleLower === tokensToMatch[0]) {
      record?.("title", tokensToMatch[0]);
      return score + 9500 - matchedFolderIndex * 50;
    }
    score += (folderExact ? 2000 : 1200) - matchedFolderIndex * 50;
  }

  // Every remaining token must match somewhere in alias, #tags, title, folder, or url
  for (const token of tokensToMatch) {
    if (item.alias && item.alias === token) {
      score += 950;
      record?.("alias", token);
    } else if (item.tags.includes(token)) {
      score += 900;
      record?.("tag", token, token);
    } else if (item.displayTitleLower === token) {
      score += 850;
      record?.("title", token);
    } else if (item.alias && item.alias.startsWith(token)) {
      score += 750;
      record?.("alias", token);
    } else {
      const tag = item.tags.find((candidate) => candidate.startsWith(token));
      if (tag !== undefined) {
        score += 700;
        record?.("tag", token, tag);
      } else if (containsSearchTerm(item.displayTitleLower, token, allowWeakMatches)) {
        score += item.displayTitleLower.startsWith(token) ? 600 : hasWordStart(item.displayTitleLower, token) ? 500 : 350;
        record?.("title", token);
      } else {
        const folder = item.folderSegmentsLower.find((segment) => containsSearchTerm(segment, token, allowWeakMatches));
        if (folder !== undefined) {
          score += 250;
          record?.("folder", token, folder);
        } else if (containsSearchTerm(item.urlLower, token, allowWeakMatches)) {
          score += 150;
          record?.("url", token);
        } else return 0;
      }
    }
  }

  return score;
}

function hasWordStart(text, term) {
  for (let index = text.indexOf(term); index !== -1; index = text.indexOf(term, index + 1)) {
    if (index === 0 || !/[\p{L}\p{N}]/u.test(text[index - 1])) return true;
  }
  return false;
}

function containsSearchTerm(text, term, allowWeakMatches) {
  return term.length > 2 || allowWeakMatches ? text.includes(term) : hasWordStart(text, term);
}

/**
 * Searches the bookmark index and returns deduplicated top matches.
 *
 * @param {BookmarkItem[]} index
 * @param {string} rawQuery
 * @param {number} [limit=6]
 * @returns {BookmarkItem[]}
 */
export function searchBookmarks(index, rawQuery, limit = 6) {
  if (limit <= 0) return [];
  const query = parseQuery(rawQuery);

  /** @type {BookmarkItem[]} */
  let ranked;

  if (query.terms.length === 0 && query.tags.length === 0) {
    ranked = [...index].sort((a, b) => b.dateAdded - a.dateAdded);
  } else {
    const scored = [];
    const fallback = [];
    const hasShortTerm = query.terms.some((term) => term.length <= 2);

    for (const item of index) {
      const score = scoreBookmark(item, query, false);
      if (score > 0) {
        scored.push({ item, score });
      } else if (hasShortTerm) {
        const weakScore = scoreBookmark(item, query, true);
        if (weakScore > 0) fallback.push({ item, score: weakScore });
      }
    }

    const matches = scored.length ? scored : fallback;
    matches.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.item.dateAdded - a.item.dateAdded;
    });

    ranked = matches.map((entry) => entry.item);
  }

  // Deduplicate by URL because chrome.omnibox.suggest requires unique content values
  /** @type {BookmarkItem[]} */
  const results = [];
  const seenUrls = new Set();

  for (const item of ranked) {
    if (seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    results.push(item);
    if (results.length >= limit) break;
  }

  return results;
}

/**
 * Escapes XML special characters required by Chrome's omnibox description parser.
 *
 * @param {string} str
 * @returns {string}
 */
export function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Splits text into alternating plain and matching parts, starting with plain text.
 *
 * @param {string} text
 * @param {string[]} tokens
 * @returns {string[]}
 */
export function splitMatches(text, tokens) {
  const escapedTokens = tokens
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

  if (!escapedTokens.length) return [text];

  const regex = new RegExp(`(${escapedTokens.join("|")})`, "gi");
  return text.split(regex);
}

export function highlightMatches(text, tokens) {
  return splitMatches(text, tokens)
    .map((part, i) => (i % 2 === 1 ? `<match>${escapeXml(part)}</match>` : escapeXml(part)))
    .join("");
}

export function describeBookmarkMatch(item, rawQuery, includeFields = false) {
  const query = parseQuery(rawQuery);
  const hits = [];
  const record = (field, term, value) => hits.push({ field, term, value });
  if (!scoreBookmark(item, query, false, record)) {
    hits.length = 0;
    if (!scoreBookmark(item, query, true, record)) hits.length = 0;
  }
  const termsFor = (field, value) => hits.filter((hit) => hit.field === field && hit.value === value).map((hit) => hit.term);
  const metadata = [];
  if (item.alias) metadata.push({ kind: "alias", parts: splitMatches(item.alias, termsFor("alias")) });
  for (const tag of item.tags) {
    // Tag labels show what the query matches, even when a folder ranked higher.
    const terms = [...query.terms, ...query.tags]
      .filter((term) => tag.startsWith(term))
      .map((term) => term || tag);
    metadata.push({ kind: "tag", parts: splitMatches(tag, terms) });
  }

  const urlTerms = termsFor("url");
  const detail = [""];
  // Join independently highlighted segments without letting query tokens spill into other fields.
  function appendDetail(parts, separator = "") {
    detail[detail.length - 1] += separator + parts[0];
    detail.push(...parts.slice(1));
  }
  if (includeFields || !urlTerms.length || hits.some(({ field }) => field === "folder")) {
    item.folderSegments.forEach((segment, index) => {
      appendDetail(splitMatches(segment, termsFor("folder", item.folderSegmentsLower[index])), index ? "/" : "");
    });
  }
  const folderDetail = [...detail];
  if (urlTerms.length) {
    const firstHit = Math.min(...urlTerms.map((term) => item.urlLower.indexOf(term)));
    const start = Math.max(0, firstHit - 16);
    appendDetail(splitMatches(item.url.slice(start), urlTerms), `${detail.join("") ? " · " : ""}URL · ${start ? "…" : ""}`);
  } else if (!item.folderPath) detail[0] = item.url;

  return {
    title: splitMatches(item.displayTitle, termsFor("title")),
    detail,
    ...(includeFields && { folderDetail, urlDetail: splitMatches(item.url, urlTerms) }),
    metadata,
  };
}

/**
 * Formats a bookmark as a valid Chrome omnibox XML description string.
 *
 * @param {BookmarkItem} item
 * @param {string} rawQuery
 * @returns {string}
 */
export function formatDescription(item, rawQuery) {
  const { terms, tags } = parseQuery(rawQuery);
  const parts = [];

  if (item.folderPath) {
    parts.push(`<dim>[${highlightMatches(item.folderPath, terms)}]</dim>`);
  }

  if (item.alias) {
    parts.push(`<dim>[${highlightMatches(item.alias, terms)}]</dim>`);
  }

  parts.push(highlightMatches(item.displayTitle, terms));

  if (item.tags.length > 0) {
    const formattedTags = item.tags
      .map((tag) => {
        const matchingFilters = tags.filter((filter) => tag.startsWith(filter));
        return `#${highlightMatches(tag, [...terms, ...matchingFilters])}`;
      })
      .join(" ");
    parts.push(`<dim>${formattedTags}</dim>`);
  }

  parts.push(`<dim>—</dim> <url>${escapeXml(item.url)}</url>`);

  return parts.join(" ");
}
