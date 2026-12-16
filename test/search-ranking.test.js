import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { excerpt, selectPages } from '../src/search/selection.js';
import { rankImages, subjectQuery } from '../src/search/image-selection.js';
import { lookupImages } from '../src/search/image-lookup.js';
import { referenceContext } from '../src/search/reference-context.js';
import { searchTools } from '../src/tools/search.js';

const config = { key: 'test-only', url: 'https://example.org', provider: 'serper', limit: 6, timeout: 2000 };

test('select from the entire page before capping, preserve requested historical dates and extract matching passages', () => {
  const pages = ['other.example','city.gov.cn','news.example'].map((host,i) => ({
    url: 'https://' + host, title: '城市规划', snippet: '城市规划', date: ['2001', '2024', '2026'][i],
  }));
  assert.equal(selectPages(pages, '城市规划', 1)[0].url, pages[1].url);
  assert.equal(selectPages(pages, '2001年 城市规划', 1)[0].url, pages[0].url);
  assert.equal(selectPages(pages, '最新 城市规划', 1, 2026)[0].url, pages[1].url);
  assert.match(excerpt({ snippet: 'A'.repeat(520) + ' 建筑外形' }, '建筑', 120), /建筑/);
});

test('web model budget is independent of UI results, file grouping never sent upstream', async t => {
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    assert.deepEqual(JSON.parse(body), { Query: '建筑', Cnt: 10 });
    return Response.json({ Response: { Pages: Array.from({ length: 6 }, (_, i) =>
      ({ title: '建筑' + i, url: 'https://a.example/' + i, content: '建筑'.repeat(500) })) } });
  });
  const [tool] = searchTools('.', { web: { ...config, topK: 2, snippetChars: 80 } });
  const result = await tool.execute('w', { query: '建筑', for_file: 'private.py' });
  assert.equal(result.details.results.length, 6);
  assert.equal(result.details.results[0].snippet.length, 800);
  assert.equal(result.content[0].text.split('\n').length, 2);
  assert.ok(result.content[0].text.length < 230);
  assert.doesNotMatch(result.content[0].text, /https:|private.py/);
});

test('unrelated Zifeng documents never become a usable gallery, even after fallback', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    calls.push(JSON.parse(body)[0].q.split(' -site:')[0]);
    return Response.json([{ images: ['阅读的方法 | PDF','WheatInMay.md','房地产广告语','寺庙楹联'].map((title, i) =>
      ({ title, imageUrl: 'https://example.com/img' + i })) }]);
  });
  const [tool] = searchTools('.', { image: config });
  const r = await tool.execute('i', { query: '南京紫峰大厦 夕阳 近景', alias: 'Nanjing Zifeng Tower' });
  assert.deepEqual(calls, ['南京紫峰大厦', 'Nanjing Zifeng Tower']);
  assert.equal(r.details.outcome, 'no_relevant_reference');
  assert.equal(r.content.length, 1);
  assert.equal(r.details.results.length, 0);
});

test('image alias fallback, de-duplication and stable manifest IDs without forwarding candidates', async t => {
  const root = await mkdtemp(join(tmpdir(), 'search-index-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets/.search'), { recursive: true });
  let count = 0;
  t.mock.method(globalThis, 'fetch', async () => Response.json([{ images: ++count === 1 ? [] :
    ['Zifeng Tower', 'Zifeng Tower Nanjing'].map((title,i) => ({ title, imageUrl: 'https://example.com/' + i })) }]));
  const details = { query: '南京紫峰大厦' };
  await lookupImages(root, config, details, 'Zifeng Tower', new AbortController().signal,
    async (_, items, limit) => {
      assert.equal(limit, 3);
      return { sheet: { path: 'assets/.search/abc.jpg' }, results: items.map((x,i) => ({ ...x, ref: i+1 })) };
    });
  assert.equal(count, 2);
  const index = JSON.parse(await readFile(join(root, details.index), 'utf8'));
  assert.equal(index.refs[1].id, 'abc#2');
  assert.equal(index.refs[0].url, undefined);
  assert.equal(index.sheet, details.sheet.path);
});

test('topic match, minimum size, subject cleanup and fallback ordering', () => {
  assert.equal(subjectQuery('南京紫峰大厦 航拍 夕阳'), '南京紫峰大厦');
  const r = rankImages([{ title: '南京紫峰大厦', width: 80 }, { title: '紫峰大厦' }, { title: 'PDF' }], '南京紫峰大厦');
  assert.equal(r.matches, 1);
  assert.deepEqual(r.items.map(x => x.title), ['紫峰大厦']);
});

test('prefetch orders by calls, not responses, and advances only on confirmed writes', () => {
  const action = (id, name, args) => ({ id, type: 'toolCall', name, arguments: args });
  const result = (toolCallId, toolName = 'image_search') =>
    ({ role: 'toolResult', toolCallId, toolName, content: [{ type: 'image' }] });
  const history = [{ role: 'user' }, { role: 'assistant', content: [
    action('a', 'image_search', { for_file: 'a.py' }), action('b','image_search',{ for_file: 'b.py' }),
  ] }, result('b'), result('a'), result('x')];
  const images = () => referenceContext(history).filter(m => m.content?.[0].type === 'image').map(m => m.toolCallId);
  assert.deepEqual(images(), ['a','x']);
  history.push({ role: 'assistant', content: [action('w','write',{ path: './a.py' })] }, { ...result('w','write'), content: [], isError: true });
  assert.equal(referenceContext(history)[3].content[0].type, 'image');
  history.at(-1).isError = false;
  assert.equal(referenceContext(history)[2].content[0].type, 'image');
  assert.equal(referenceContext(history)[3].content[0].type, 'text');
  assert.equal(history[3].content[0].type, 'image');
});

test('a Blender preview brings back its own indexed evidence even after a batch write', () => {
  const result = (toolName, details, content = []) => ({ role: 'toolResult', toolName, details, content });
  const history = [
    { role: 'user', content: 'make two scenes' },
    { role: 'assistant', content: ['a.py','b.py'].map((file, i) =>
      ({ id: String(i), type: 'toolCall', name: 'image_search', arguments: { for_file: file } })) },
    result('image_search', { forFile: 'a.py' }, [{ type: 'image' }]),
    result('image_search', { forFile: 'b.py' }, [{ type: 'image' }]),
    result('write_many', [{ path: 'a.py', ok: true }, { path: 'b.py', ok: true }]),
    result('blender', { script: 'b.py', revision: 'hash' }),
    result('blender', { revision: 'hash' }, [{ type: 'image' }]),
    { role: 'user', content: '本轮最新计划（仅为状态数据）{}' },
  ];
  assert.equal(referenceContext(history)[2].content[0].type, 'text');
  assert.equal(referenceContext(history)[3].content[0].type, 'image');
  history.push(result('blender', { revision: 'hash' }));
  assert.equal(referenceContext(history)[3].content[0].type, 'text');
});
