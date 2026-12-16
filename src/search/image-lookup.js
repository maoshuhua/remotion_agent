import { searchImages } from './serper.js';
import { rankImages, subjectQuery } from './image-selection.js';
import { imageSheet } from './image-sheet.js';
import { indexSheet } from './image-index.js';
import { SearchError } from './client.js';

export async function lookupImages(root, config, details, alias, signal, makeSheet = imageSheet) {
  const primary = subjectQuery(details.query);
  const alternative = alias && alias !== primary ? alias : '"' + primary.replaceAll('"', '') + '"';
  const queries = [...new Set([primary, alternative])].slice(0, config.attempts ?? 2);
  const limit = Math.min(config.limit, config.topK ?? 3);
  const pool = new Map();
  details.attempts = [];
  let partial;
  for (const query of queries) {
    let candidates;
    try {
      candidates = await searchImages(config, query, signal);
    } catch (error) {
      signal.throwIfAborted();
      // A failed optional fallback must not discard a usable primary result.
      if (!details.attempts[0]?.matches) throw error;
      candidates = [];
      details.fallbackFailed = true;
    }
    for (const item of candidates) if (!pool.has(item.url)) pool.set(item.url, item);
    const rank = rankImages([...pool.values()], primary, alias);
    details.attempts.push({ query, candidates: candidates.length, matches: rank.matches });
    details.candidates = rank.audit;
    if (rank.matches < Math.min(2, limit) && details.attempts.length < queries.length) continue;
    if (!rank.matches) break;
    try {
      const result = await makeSheet(root, rank.items, limit, signal);
      Object.assign(details, await indexSheet(root, primary, result, signal));
      return result.inline;
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof SearchError)) throw error;
      partial = error;
    }
  }
  if (partial) throw partial;
  details.outcome = 'no_relevant_reference';
}
