function matchScore(field, term) {
  const start = field.indexOf(term);
  if (start === 0) return 100;
  if (start > 0) return 80;

  // Prefer tight subsequences, e.g. "gcal" in "Google Calendar".
  let previous = -1;
  let gaps = 0;
  for (const letter of term) {
    const next = field.indexOf(letter, previous + 1);
    if (next === -1) return 0;
    gaps += next - previous - 1;
    previous = next;
  }
  return Math.max(1, 40 - gaps);
}

export function searchTabs(tabs, query, originId, limit = 30) {
  const terms = query.toLowerCase().match(/\S+/g) ?? [];
  return tabs
    .map((tab) => {
      const title = (tab.title ?? "").toLowerCase();
      const url = (tab.url ?? "").toLowerCase();
      let hostname = "";
      try { hostname = new URL(tab.url).hostname.toLowerCase(); } catch {}
      // Search the full URL literally. Fuzzy matching long URLs creates too many incidental hits.
      const scores = terms.map((term) => Math.max(
        matchScore(title, term), matchScore(hostname, term), url.includes(term) ? 55 : 0,
      ));
      return { tab, score: scores.includes(0) ? -1 : scores.reduce((total, score) => total + score, 0) };
    })
    .filter(({ score }) => score >= 0)
    .sort((a, b) => b.score - a.score || (a.tab.id === originId) - (b.tab.id === originId)
      || (b.tab.lastAccessed ?? 0) - (a.tab.lastAccessed ?? 0))
    .slice(0, limit)
    .map(({ tab }) => tab);
}
