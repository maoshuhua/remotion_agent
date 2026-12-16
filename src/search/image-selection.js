import { coverage } from './selection.js';

const document = /\b(pdf|pptx?|docx?|github|scribd|spreadsheet)\b|\.md\b|广告文案|广告语|试题|课件|教材|读后感/i;
const noise = /^(?:夕阳|日落|近景|远景|特写|全景|电影感|镜头|航拍|高清|正面|侧面|夜景|塔冠|立面|sunset|close-up|cinematic|aerial)$/i;

// Keep the actual name intact. Strip standalone framing instructions only.
export function subjectQuery(query) {
  const words = query.trim().split(/\s+/);
  return words.filter(w => !noise.test(w)).join(' ') || query;
}

export function rankImages(items, query, alias = '') {
  const scored = items.map(item => {
    const host = item.source_url ? new URL(item.source_url).hostname : '';
    const relevance = Math.max(coverage(query, item.title), coverage(alias, item.title));
    const short = Math.min(item.width || Infinity, item.height || Infinity);
    const reason = short < 140 ? 'small' :
      (document.test(item.title + ' ' + host) && relevance < 0.5 ? 'document' : '');
    return { item, host, reason, relevance, score: relevance * 4 + (short >= 480 && Number.isFinite(short) ? 0.25 : 0) };
  });
  const usable = scored.filter(r => !r.reason).sort((a,b) => b.score - a.score);
  const strong = usable.filter(r => r.relevance >= 0.3);
  // Do not pad an otherwise good sheet with unrelated search results.
  const pool = strong.length ? usable.filter(r => r.relevance > 0) : [];
  const hosts = new Map();
  for (const r of pool) {
    const count = hosts.get(r.host) ?? 0;
    hosts.set(r.host, count + 1);
    r.score -= Math.min(1.5, count * 0.8);
  }
  return {
    items: pool.sort((a,b) => b.score - a.score).map(r => r.item),
    matches: strong.length,
    audit: scored.map(({ item, host, reason, relevance }) => ({
      title: item.title, host, reason: reason || (!strong.length || !relevance ? 'unconfirmed' : undefined),
      relevance: Number(relevance.toFixed(2)),
    })),
  };
}
