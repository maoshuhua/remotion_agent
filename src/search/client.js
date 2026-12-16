export class SearchError extends Error {}

export function httpUrl(value) {
  if (typeof value !== 'string' || value.length > 4096 || !URL.canParse(value)) return;
  const url = new URL(value);
  if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
}

export function clean(value, length) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, length) : '';
}

export async function postSearch(url, headers, payload, signal) {
  const response = await fetch(url, {
    method: 'POST', signal, redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    await response.body?.cancel();
    const reason = [401, 403].includes(response.status) ? '鉴权失败' : response.status === 429 ? '请求限流' : '服务异常';
    throw new SearchError(reason + ' (HTTP ' + response.status + ')');
  }
  return response.json();
}
