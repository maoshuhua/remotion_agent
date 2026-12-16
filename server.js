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
const app = next({ dev, hostname, port, webpack: true, dir: import.meta.dirname });
const handle = app.getRequestHandler();
await app.prepare();
const api = await createChatApi(import.meta.dirname, options => createPiAgent({ ...options, searchEnv }));
const hosts = new Set([hostname + ':' + port, 'localhost:' + port]);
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
  if (req.url.startsWith('/api/')) return api(req, res);
  return handle(req, res);
});
server.listen(port, hostname, () => console.log('Motion Agent http://' + hostname + ':' + port));
