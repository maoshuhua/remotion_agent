import { createServer } from 'node:http';
import next from 'next';
import { createPiAgent } from './src/agent/agent-session.js';
import { createChatApi } from './src/http/chat-api.js';

// Capture explicit overrides before Next merges .env into process.env.
const searchEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(WEB|IMAGE)_SEARCH_/.test(key)));
const dev = process.argv.includes('--dev');
if (dev) process.env.MOTION_DEV = '1';
const hostname = '127.0.0.1';
const port = Number(process.env.PORT || 3100);
const hosts = new Set([hostname + ':' + port, 'localhost:' + port]);
let handle;
let api;
const server = createServer(async (req, res) => {
  const host = req.headers.host;
  const origin = req.headers.origin;
  // A link from another app may open the home page as a cross-site navigation.
  const homeNavigation = req.method === 'GET' && req.url.split('?')[0] === '/' &&
    req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
  if (
    !hosts.has(host) ||
    (origin && origin !== 'http://' + host) ||
    (req.headers['sec-fetch-site'] === 'cross-site' && !homeNavigation)
  ) {
    res.writeHead(403).end();
    return;
  }
  if (!api || !handle) {
    res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '服务正在启动，请稍候重试' }));
    return;
  }
  if (req.url.startsWith('/api/')) return api(req, res);
  return handle(req, res);
});
// Bind the socket before preparing Next.js or sweeping chat state so duplicate launches fail fast.
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, hostname, () => {
    server.removeListener('error', reject);
    resolve();
  });
});
const app = next({ dev, hostname, port, webpack: true, dir: import.meta.dirname });
handle = app.getRequestHandler();
await app.prepare();
api = await createChatApi(import.meta.dirname, options => createPiAgent({ ...options, searchEnv }));
console.log('Motion Agent http://' + hostname + ':' + port);
