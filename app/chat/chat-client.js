export async function request(path = '', method = 'GET', input) {
  const res = await fetch('/api/' + path, {
    method,
    cache: 'no-store',
    ...(input ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) } : {}),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || '请求失败');
  return data;
}
