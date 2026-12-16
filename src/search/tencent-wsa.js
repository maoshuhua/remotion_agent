import { selectPages } from './selection.js';
import { clean, httpUrl, postSearch, SearchError } from './client.js';

export async function searchWeb({ url, key, limit }, query, signal) {
  const body = await postSearch(url, { Authorization: 'Bearer ' + key },
    { Query: query, Cnt: Math.ceil(limit / 10) * 10 }, signal);
  const response = body?.Response;
  if (response?.Error) {
    throw new SearchError(/auth|signature|unauthorized/i.test(response.Error.Code) ? '网页搜索鉴权失败' : '网页搜索服务异常');
  }
  if (!Array.isArray(response?.Pages)) throw new SearchError('网页搜索返回格式异常');
  const results = [], seen = new Set();
  for (let page of response.Pages) {
    if (typeof page === 'string') {
      try { page = JSON.parse(page); } catch { continue; }
    }
    const link = httpUrl(page?.url)?.split('#')[0];
    if (!link || seen.has(link)) continue;
    const text = [page.passage, page.content].map(s => clean(s, 800)).sort((a,b) => b.length - a.length)[0];
    if (!text && !page.title) continue;
    seen.add(link);
    results.push({
      date: clean(page.date || page.publish_time, 32) || undefined, title: clean(page.title, 200), url: link, snippet: text,
      ...(Number.isFinite(page.score) ? { score: page.score } : {}),
    });
  }
  return selectPages(results, query, limit);
}
