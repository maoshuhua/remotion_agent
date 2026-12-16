import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { createPiAgent } from '../src/agent/agent-session.js';
import { createChatApi } from '../src/http/chat-api.js';
import { formTool, normalizeForm, formResult, pendingForm, waiting } from '../src/shared/info-form.js';

const question = {
  title: '创意方向确认',
  fields: [
    {
      type: 'radio',
      label: '方向',
      options: ['古今', { label: '科技', description: '快切' }],
      allow_custom: true,
    },
    { type: 'checkbox', label: '元素', options: ['山', '水'], allow_custom: true },
    { type: 'input', label: '标题' },
    { type: 'textarea', label: '补充' },
  ],
};
const data = {
  方向: { selected: '科技' },
  元素: { selected: ['山', '水'], customValue: '城墙' },
  标题: { selected: '南京' },
  补充: { selected: '留白' },
};
const call = (name, args) => ({ name, arguments: JSON.stringify(args) });
const ask = call(formTool, question);

test('form data validates choices, required fields, duplicate labels and custom text', () => {
  const form = normalizeForm(question);
  assert.deepEqual(formResult(form, { action: 'confirm', data }).data, data);
  assert.deepEqual(formResult(form, { action: 'skip' }).data, {});
  const invalid = [
    {},
    { x: {} },
    { 方向: { selected: '未知' } },
    { 元素: { selected: ['山', '山'] } },
    { 方向: { selected: '科技', customValue: '另选' } },
    { 补充: { selected: 'x'.repeat(501) } },
    { 方向: null },
  ];
  for (const data of invalid) assert.throws(() => formResult(form, { action: 'confirm', data }));
  assert.throws(() => normalizeForm({ ...question, fields: [...question.fields, question.fields[0]] }));
  assert.throws(() =>
    normalizeForm({ ...question, fields: [{ ...question.fields[0], options: ['A', ' A'] }] }),
  );
  const must = normalizeForm({ ...question, fields: [{ ...question.fields[0], required: true }] });
  assert.throws(() => formResult(must, { action: 'skip' }));
  assert.throws(() => formResult(must, { action: 'confirm', data: {} }));
  assert.equal(
    formResult(must, { action: 'confirm', data: { 方向: { customValue: ' 漫游 ' } } }).data.方向.customValue,
    '漫游',
  );
});

async function fixture(t, script) {
  const root = await mkdtemp(join(import.meta.dirname, 'form-fixture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function serve(handler) {
    const server = createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    return 'http://127.0.0.1:' + server.address().port;
  }
  const requests = [];
  const gateway = await serve(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const i = requests.push(body);
    const item = script[i - 1] ?? 'unexpected';
    const delta =
      typeof item === 'string'
        ? { content: item }
        : {
            tool_calls: [item].flat().map((fn, index) => ({
              index,
              type: 'function',
              id: 'call_' + i + '_' + index,
              function: fn,
            })),
          };
    const chunk = {
      id: 'test' + i,
      object: 'chat.completion.chunk',
      created: 1,
      model: 'test',
      usage: {
        prompt_tokens: 100, completion_tokens: 20, total_tokens: 120,
        prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 10 },
        completion_tokens_details: { reasoning_tokens: 5 },
      },
      choices: [
        {
          index: 0,
          delta: { role: 'assistant', ...delta },
          finish_reason: delta.content ? 'stop' : 'tool_calls',
        },
      ],
    };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
  });
  await writeFile(join(root, '.env'), 'AI_MODEL=test\nAI_AUTH_MODE=none\nAI_BASE_URL=' + gateway);
  let api;
  const restart = async () => {
    api = await createChatApi(root, (opts) => createPiAgent({ ...opts, modelEnv: {}, audioEnv: {} }));
  };
  await restart();
  const base = (await serve((req, res) => api(req, res))) + '/api/chats';
  let url = base;
  const send = (path, body) =>
    fetch(url + path, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    });
  const initial = await (
    await send('', { text: '南京宣传片', generationArgs: { aspectRatio: '9:16', durationMs: 23000 } })
  ).json();
  url += '/' + initial.id;
  const chat = async () => (await fetch(url)).json();
  const settle = async () => {
    const stream = await (await fetch(url + '/events?delta=1')).text();
    const live = JSON.parse(stream.trim().split('\n').at(-1).slice(6));
    const state = await chat();
    assert.equal(state.turns.length, 1);
    assert.equal(state.turns[0].status, live.status);
    assert.equal(state.entries, undefined);
    assert.equal(state.resumePlan, undefined);
    return state.turns[0];
  };
  const pending = async () => {
    const turn = await settle();
    assert.equal(turn.status, waiting, JSON.stringify(turn.parts));
    const card = pendingForm(turn);
    return { requestId: card.requestId, toolCallId: card.id };
  };
  return { root, requests, restart, send, settle, pending, chat };
}

test('restart, validate and consume once, resume original tool + settings and reconcile the plan', async (t) => {
  const plan = (status) => call('update_plan', { plan: [{ step: '选方向', status }] });
  const f = await fixture(t, [plan('in_progress'), ask, '已按选择完成', plan('completed')]);
  const key = await f.pending();
  assert.equal(f.requests.length, 2);
  const paused = (await f.chat()).turns[0];
  assert.equal(paused.usage.totalTokens, 240);
  assert.equal(paused.startedAt, undefined);
  await f.restart();
  assert.deepEqual(await f.pending(), key);
  assert.equal((await f.send('', { text: '重复' })).status, 409);
  const body = { ...key, action: 'confirm', data };
  assert.equal((await f.send('/respond', { ...body, requestId: '旧' })).status, 409);
  assert.equal((await f.send('/respond', { ...body, data: { 方向: { selected: 'abc' } } })).status, 400);
  const responses = await Promise.all([f.send('/respond', body), f.send('/respond', body)]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const turn = await f.settle();
  assert.equal(turn.status, 'done', turn.error);
  assert.equal(turn.timing.modelCalls, 4);
  assert.ok(turn.timing.totalMs >= paused.timing.totalMs);
  assert.deepEqual(turn.usage, {
    input: 120, output: 80, cacheRead: 240, cacheWrite: 40,
    totalTokens: 480, missing: 0, compactionTokens: 0,
  });
  assert.equal(turn.parts.at(-1).plan[0].status, 'completed');
  assert.deepEqual(turn.parts[1].answer.data, data);
  const { messages } = f.requests[2];
  assert.match(JSON.stringify(messages), /固定总时长 23 秒/);
  assert.equal(messages.filter((m) => m.role === 'user').length, 1);
  assert.equal(messages.at(-1).tool_call_id, key.toolCallId);
  assert.deepEqual(JSON.parse(messages.at(-1).content), { action: 'confirm', data });
  assert.equal((await f.send('/respond', body)).status, 409);
});

test('skip, ask again, then stop a persisted form without any further model call', async (t) => {
  const f = await fixture(t, [ask, call(formTool, { ...question, allow_skip: false })]);
  const key = await f.pending();
  assert.equal((await f.send('/respond', { ...key, action: 'skip' })).status, 200);
  const next = await f.pending();
  assert.notEqual(next.requestId, key.requestId);
  assert.deepEqual(JSON.parse(f.requests[1].messages.at(-1).content), { action: 'skip', data: {} });
  assert.equal((await f.send('/respond', { ...next, action: 'skip' })).status, 400);
  assert.equal((await f.send('/stop', key)).status, 409);
  assert.equal((await f.send('/stop', next)).status, 200);
  await f.restart();
  const stopped = await f.settle();
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.parts.at(-1).answer.action, 'cancel');
  assert.equal(f.requests.length, 2);
});

test('block all mixed-batch side effects and recover from a malformed form', async (t) => {
  const f = await fixture(t, [
    [call('write', { path: 'bad.txt', content: 'bad' }), ask],
    call(formTool, { title: '错误', fields: [{ type: 'radio', label: '缺少选项' }] }),
    ask,
  ]);
  await f.pending();
  await assert.rejects(readFile(join(f.root, 'workspace/bad.txt')), { code: 'ENOENT' });
  assert.equal(f.requests.length, 3);
  assert.match(f.requests[2].messages.at(-1).content, /选项/);
});

test('confirmed answer resumes real file tools once, with no replay of the original user text', async (t) => {
  const f = await fixture(t, [
    ask,
    call('write', { path: 'choice.txt', content: '科技' }),
    call('present_files', { filepaths: ['choice.txt'] }),
    '交付完成',
  ]);
  const key = await f.pending();
  const file = join(f.root, 'workspace/choice.txt');
  await assert.rejects(readFile(file), { code: 'ENOENT' });
  assert.equal((await f.send('/respond', { ...key, action: 'confirm', data })).status, 200);
  const turn = await f.settle();
  assert.equal(turn.status, 'done', turn.error);
  assert.equal(await readFile(file, 'utf8'), '科技');
  assert.equal(turn.parts.find((p) => p.name === 'present_files').files[0].status, 'success');
  const messages = f.requests.at(-1).messages;
  assert.equal(messages.filter((m) => m.role === 'user').length, 1);
  assert.equal(messages.filter((m) => m.tool_call_id === key.toolCallId).length, 1);
  assert.equal(f.requests.length, 4);
});

test('uncollected background jobs prevent losing the task when pausing', async () => {
  const { infoForm } = await import('../src/tools/generate-form-for-info-collection.js');
  const form = infoForm({ pending: () => [{ id: 'audio' }] });
  await assert.rejects(form.execute('test', question), /await_audio/);
});
