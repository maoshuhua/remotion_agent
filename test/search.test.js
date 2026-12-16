import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { readSearchConfig } from '../src/search/search-config.js';
import { createPiAgent, retainVisualContext } from '../src/agent/agent-session.js';
import { imageSheet, publicAddress, downloadPreview } from '../src/search/image-sheet.js';
import { searchImages } from '../src/search/serper.js';
import { searchTools } from '../src/tools/search.js';
import { handleEvent } from '../src/http/turn-events.js';
import { turnView } from '../app/chat/turn-view.js';
import { withRuntime } from '../src/render/render-runtime.js';

const web = { provider: 'tencent-wsa', key: 'test-only', limit: 5, timeout: 15000, url: 'https://example.org/search' };
const image = { ...web, provider: 'serper', limit: 6 };
async function temporary(t) {
  const root = await mkdtemp(join(import.meta.dirname, 'search-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('separate provider credentials, limits, switches and vision-aware Pi registration', async t => {
  const projectDir = await temporary(t);
  assert.deepEqual(await readSearchConfig(projectDir, {}), { web: undefined, image: undefined });
  await writeFile(join(projectDir, '.env'), 'WEB_SEARCH_API_KEY=private-test-key\nIMAGE_SEARCH_API_KEY=second-key\nWEB_SEARCH_MAX_RESULTS=3');
  const cfg = await readSearchConfig(projectDir, { IMAGE_SEARCH_ENABLED: 'false' });
  assert.equal(cfg.image, undefined);
  assert.equal(cfg.web.limit, 3);
  assert.equal((await readSearchConfig(projectDir, { WEB_SEARCH_BASE_URL: 'https://other.example/' })).web, undefined);
  await assert.rejects(readSearchConfig(projectDir, { WEB_SEARCH_MAX_RESULTS: '0' }), /MAX_RESULTS/);
  await assert.rejects(readSearchConfig(projectDir, { WEB_SEARCH_API_KEY: 'key', WEB_SEARCH_BASE_URL: 'http://unsafe.test' }), /HTTPS/);
  for (const vision of [true, false]) {
    const modelEnv = { AI_BASE_URL: 'https://example.org/v1', AI_MODEL: 'test', AI_API_KEY: 'local', AI_SUPPORTS_VISION: String(vision) };
    const session = await createPiAgent({ projectDir, modelEnv, searchEnv: {} });
    t.after(() => session.dispose());
    assert.equal(session.getActiveToolNames().includes('image_search'), vision);
    assert.ok(session.getActiveToolNames().includes('web_search'));
    assert.doesNotMatch(session.systemPrompt + JSON.stringify(session.agent.state.tools), /private-test-key|second-key/);
  }
});

test('web_search deduplicates concurrent queries and normalizes WSA page formats', async t => {
  let request;
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = options;
    return Response.json({ Response: { Pages: [
      '', { url: 'javascript:bad' }, JSON.stringify({ title: 'Doc', url: 'https://docs.example/x#v', content: 'foo', passage: 'x'.repeat(990) }),
      { url: 'https://docs.example/x', title: 'Duplicate' }, { url: 'https://other.example', content: 'foo' },
    ] } });
  });
  const cache = new Map();
  const [tool] = searchTools('.', { web }, cache);
  const call = query => tool.execute('id', { query });
  const [a,b] = await Promise.all([call('  shader   noise'), call('shader noise')]);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(b.details.cached, true);
  assert.equal(request.headers.Authorization, 'Bearer test-only');
  assert.equal(request.redirect, 'error');
  assert.deepEqual(JSON.parse(request.body), { Query: 'shader noise', Cnt: 10 });
  assert.equal(a.details.results.length, 2);
  assert.equal(a.details.results[0].snippet.length, 800);
  assert.equal(a.details.results[1].ref, 2);
  assert.doesNotMatch(JSON.stringify(a), /test-only/);
  cache.clear();
  await call('shader noise');
  assert.equal(mock.mock.callCount(), 2);
});

test('Serper sends site filters, drops watermarks, duplicates and non-images', async t => {
  let request;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = options;
    const images = ['https://demo.test/a.jpg','https://demo.test/a.jpg','https://gettyimages.com/a.png',
      'https://demo.test/b.html?x=1', 'file:///etc/hosts'].map(imageUrl => ({ imageUrl, link: 'https://example.org/source' }));
    return Response.json([{ images }]);
  });
  const results = await searchImages(image, 'tower');
  assert.equal(request.headers['X-API-KEY'], 'test-only');
  assert.match(JSON.parse(request.body)[0].q, /tower -site:/);
  assert.equal(JSON.parse(request.body)[0].num, 12);
  assert.equal(results.length, 1);
  assert.equal(results[0].source_url, 'https://example.org/source');
});

test('no results, HTTP errors, timeout and cancellation have distinct outcomes without secrets', async t => {
  const [tool] = searchTools('.', { web: { ...web, timeout: 30 } });
  const call = (query, signal) => tool.execute('id', { query }, signal);
  t.mock.method(globalThis, 'fetch', async (url, { body, signal }) => {
    const { Query } = JSON.parse(body);
    if (Query === 'empty') return Response.json({ Response: { Pages: [] } });
    if (Query === 'auth') return new Response('test-only', { status: 401 });
    if (Query === 'provider') return Response.json({ Response: { Error: { Code: 'AuthFailure', Message: 'test-only' } } });
    await wait(5000, null, { signal });
  });
  assert.equal((await call('empty')).details.outcome, 'empty');
  for (const q of ['auth', 'provider']) {
    const failure = await call(q);
    assert.ok(failure.isError);
    assert.match(failure.content[0].text, /鉴权/);
    assert.doesNotMatch(JSON.stringify(failure), /test-only/);
  }
  assert.equal((await call('timeout')).details.outcome, 'timeout');
  const controller = new AbortController();
  const pending = call('cancel', controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('preview downloads reject local addresses, insecure origins, credentials and nonstandard ports', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:192.168.1.1', 'fc00::1']) assert.ok(!publicAddress(ip));
  assert.ok(publicAddress('8.8.8.8'));
  for (const url of ['https://127.0.0.1/a', 'http://foo.test', 'https://a:b@foo.test', 'https://[::1]', 'https://foo.test:8443/']) {
    await assert.rejects(downloadPreview(url), /无效/);
  }
});

test('build and publish only the numbered JPEG, skip bad or duplicate frames, preserve UI numbering', {
  skip: process.platform !== 'darwin' || process.arch !== 'arm64',
}, async t => {
  const root = await temporary(t);
  const signal = AbortSignal.timeout(15000);
  const samples = await withRuntime(signal, false, async ({ job, encode }) => {
    const files = [];
    for (const color of ['red', 'green', 'blue', 'white', 'orange', 'yellow']) {
      await encode(['-f','lavfi','-i','color=c=' + color + ':s=90x160','-frames:v','1', color + '.png']);
      files.push(await readFile(join(job, color + '.png')));
    }
    return files;
  });
  const rows = [-1,0,0,1,2,3,4,5].map((url, i) => ({ url: String(url), title: 'Result ' + i }));
  const { inline, results, sheet } = await imageSheet(root, rows, 6, signal, async url => samples[url] ?? Buffer.from('not an image'));
  assert.equal(results.length, 6);
  assert.equal(results[1].title, 'Result 3');
  assert.equal(results[5].ref, 6);
  assert.equal(inline.mimeType, 'image/jpeg');
  assert.deepEqual(Buffer.from(inline.data,'base64'), await readFile(join(root, sheet.path)));
  assert.equal((await readdir(join(root, 'assets/.search'))).length, 1);
  const turn = { status: 'done', parts: [] };
  for (const name of ['web_search','image_search']) {
    const base = { toolCallId: name, toolName: name };
    handleEvent(turn, { ...base, type: 'tool_execution_start', args: { query: 'test' } });
    handleEvent(turn, { ...base, type: 'tool_execution_end', result: {
      content: [inline], details: { results, sheet, elapsedMs: 100, outcome: 'ok' },
    } });
  }
  const view = turnView(turn);
  assert.deepEqual(view.deliveries, []);
  assert.equal(view.sections[0].rows.length, 2);
  assert.equal(turn.parts[0].files, undefined);
  assert.equal(turn.parts[1].files[0].preview, 'image');
  assert.equal(turn.parts[1].search.results[5].ref, 6);
  assert.equal(turn.parts[1].output, '[图片]');
});

test('prune old search images but retain current references and render results', () => {
  const messages = ['image_search','inspect_video','image_search','blender','hyperframes','hyperframes','blender','blender']
    .map(toolName => ({ role: 'toolResult', toolName, content: [{ type: 'text', text: 'metadata' }, { type: 'image' }] }));
  const pruned = retainVisualContext(messages);
  assert.deepEqual(pruned[0].content, [messages[0].content[0]]);
  for (const i of [1,2,7]) assert.equal(pruned[i].content.length, 2);
  assert.equal(messages[0].content.length, 2);
});
