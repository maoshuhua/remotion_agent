// Adapted from Agnes search/selection.py. Match Han bigrams as well as words.
function terms(text) {
  const words = text.normalize('NFKC').toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.flatMap(word => /^\p{Script=Han}/u.test(word) && word.length > 1
    ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2)) : [word]));
}

export function coverage(query, text) {
  const tokens = terms(query), found = terms(text);
  return [...tokens].filter(t => found.has(t)).length / Math.max(1, tokens.size);
}

export function selectPages(pages, query, limit, year = new Date().getFullYear()) {
  const queryTerms = terms(query);
  const requested = query.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  const current = /最新|现在|当前|latest|current/i.test(query);
  const scored = pages.map(page => {
    const host = new URL(page.url).hostname;
    const official = /\.(gov|edu|ac)(\.[a-z]{2})?$/.test(host) ||
      host.split('.').some(label => label.length >= 4 && queryTerms.has(label) &&
        !/^(blog|docs|github|baidu|medium|wikipedia|csdn)$/.test(label));
    const date = Number(String(page.date ?? '').match(/(?:19|20)\d{2}/)?.[0]);
    const age = date && current && year - date >= 2 ? -1 : 0;
    const period = requested.includes(String(date)) ? 2 : 0;
    const hit = coverage(query, page.title) * 2 + coverage(query, page.snippet);
    return { page, score: hit + (hit && official ? 1 : 0) + period + age };
  });
  return scored.sort((a,b) => b.score - a.score).slice(0, limit)
    .map(({ page }, i) => ({ ...page, ref: i + 1 }));
}

// Extract the most relevant passage without another model request.
export function excerpt(page, query, budget) {
  const text = page.snippet;
  if (text.length <= budget) return text;
  let best = '', score = -1;
  for (let i = 0; i < text.length; i += Math.ceil(budget / 2)) {
    const part = text.slice(i, i + budget);
    const value = coverage(query, part);
    if (value > score) { best = part; score = value; }
  }
  return best;
}
