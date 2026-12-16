import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createChatApi } from '../src/http/chat-api.js';
import { turnView } from '../app/chat/turn-view.js';

async function createQueueFixture(t) {
  const dir = await mkdtemp(join(import.meta.dirname, 'queue-fixture-'));
  await writeFile(
    join(dir, '.env'),
    'AI_MODEL=deepseek-v4.1-flash\nAI_BASE_URL=http://localhost:1/v1\nAI_API_KEY=fake-key\nAI_SUPPORTS_VISION=true',
  );
  const runs = [];
  let handler;
  const restart = async () => {
    handler = await createChatApi(dir, async (options) => {
      const entries = [...(options.entries ?? [])];
      const run = { options, steered: [], entries };
      runs.push(run);
      return {
        model: { provider: 'model-gateway' },
        subscribe(fn) {
          run.emit = fn;
        },
        prompt(text, opts) {
          run.promptText = text;
          run.images = opts?.images;
          entries.push({
            type: 'message',
            timestamp: new Date().toISOString(),
            message: { role: 'user', content: [{ type: 'text', text }], timestamp: Date.now() },
          });
          return new Promise((resolve) => {
            run.finish = resolve;
          });
        },
        async steer(text, images) {
          run.steered.push({ text, images });
        },
        async abort() {
          run.finish?.();
        },
        sessionManager: {
          getHeader: () => ({ type: 'session' }),
          getEntries: () => entries.filter((e) => e?.type !== 'session'),
        },
        agent: { state: { messages: [] } },
        dispose() {},
      };
    });
  };
  await restart();
  const server = createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(dir, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const get = (path) => fetch(base + path);
  const post = (path, body = {}) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { get, post, runs, restart };
}

test('queued messages support edit, delete, and automatic FIFO dequeue when the active turn finishes', async (t) => {
  const { get, post, runs } = await createQueueFixture(t);
  const created = await (await post('chats', { text: '第一轮任务' })).json();
  const id = created.id;

  // Plain POST without mode still rejects accidental duplicate submit with 409
  assert.equal((await post(`chats/${id}`, { text: '误触重复' })).status, 409);

  // Queue two follow-up messages while Turn 1 is running
  const q1 = await (await post(`chats/${id}`, { text: '排队一（待删）', mode: 'queue' })).json();
  assert.equal(q1.queue.length, 1);
  const q2 = await (await post(`chats/${id}`, { text: '排队二（原稿）', mode: 'queue' })).json();
  assert.equal(q2.queue.length, 2);

  // Remove first queued item and edit second queued item
  const afterRemove = await (
    await post(`chats/${id}/queue`, { action: 'remove', itemId: q1.queue[0].id })
  ).json();
  assert.equal(afterRemove.queue.length, 1);
  assert.equal(afterRemove.queue[0].text, '排队二（原稿）');

  const item2Id = afterRemove.queue[0].id;
  const afterEdit = await (
    await post(`chats/${id}/queue`, { action: 'edit', itemId: item2Id, text: '排队二（已修改）' })
  ).json();
  assert.equal(afterEdit.queue[0].text, '排队二（已修改）');

  // Connect SSE to Turn 1, complete Turn 1, and confirm Turn 2 auto-dequeues and starts
  const stream1 = await get(`chats/${id}/events?delta=1`);
  runs[0].emit({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '第一轮回复' },
  });
  runs[0].finish();
  const frames1 = (await stream1.text())
    .trim()
    .split('\n\n')
    .filter((s) => s.startsWith('data:'))
    .map((s) => JSON.parse(s.slice(6)));
  const finalFrame1 = frames1.at(-1);
  assert.equal(finalFrame1.status, 'done');
  assert.deepEqual(finalFrame1.queue, []);
  assert.equal(finalFrame1.nextTurn.text, '排队二（已修改）');
  assert.equal(finalFrame1.nextTurn.status, 'running');

  // Verify Turn 2 is now running on session #2
  assert.equal(runs.length, 2);
  assert.equal(runs[1].promptText, '排队二（已修改）');

  const stream2 = await get(`chats/${id}/events?delta=1`);
  runs[1].emit({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '第二轮完成' },
  });
  runs[1].finish();
  await stream2.text();

  const finished = await (await get(`chats/${id}`)).json();
  assert.equal(finished.turns.length, 2);
  assert.equal(finished.turns[0].status, 'done');
  assert.equal(finished.turns[1].status, 'done');
  assert.equal(finished.turns[1].text, '排队二（已修改）');
  assert.equal(finished.queue, undefined);
});

test('stopping a turn preserves queued items and rescued pending steers across restart', async (t) => {
  const { get, post, runs, restart } = await createQueueFixture(t);
  const { id } = await (await post('chats', { text: '长任务' })).json();

  await post(`chats/${id}`, { text: '停止后保留的排队消息', mode: 'queue' });
  // Steer submitted right before stop (not yet pulled by Pi) is rescued to front of queue
  await post(`chats/${id}`, { text: '未送达的插话', mode: 'steer' });

  await post(`chats/${id}/stop`, {});
  const stopped = await (await get(`chats/${id}`)).json();
  assert.equal(stopped.turns[0].status, 'stopped');
  assert.deepEqual(
    stopped.queue.map((q) => q.text),
    ['未送达的插话', '停止后保留的排队消息'],
  );

  await restart();
  const reloaded = await (await get(`chats/${id}`)).json();
  assert.deepEqual(
    reloaded.queue.map((q) => q.text),
    ['未送达的插话', '停止后保留的排队消息'],
  );

  // Clicking send/steer on the first preserved queue item while idle starts it immediately
  const resumed = await (
    await post(`chats/${id}/queue`, { action: 'steer', itemId: reloaded.queue[0].id })
  ).json();
  assert.equal(resumed.turns.length, 2);
  assert.equal(resumed.turns[1].text, '未送达的插话');
  assert.equal(resumed.turns[1].status, 'running');
  assert.deepEqual(
    resumed.queue.map((q) => q.text),
    ['停止后保留的排队消息'],
  );

  // Cleanly stop remaining run
  await post(`chats/${id}/stop`, {});
  assert.equal(runs.length, 2);
});

test('mid-turn steering injects into the active Pi session, splits turnView, and keeps turn numbering in Trajectory', async (t) => {
  const { get, post, runs } = await createQueueFixture(t);
  const { id } = await (await post('chats', { text: '制作开场动画' })).json();
  const run = runs[0];

  // Step 1: assistant runs a tool
  run.emit({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'echo 1' } });
  run.emit({
    type: 'tool_execution_end',
    toolCallId: 'c1',
    result: { content: [{ type: 'text', text: '1' }] },
  });
  run.entries.push(
    {
      type: 'message',
      timestamp: new Date().toISOString(),
      message: {
        role: 'assistant',
        timestamp: Date.now() - 200,
        durationMs: 200,
        usage: { input: 100, output: 20, totalTokens: 120 },
        content: [{ type: 'toolCall', id: 'c1', name: 'bash', arguments: { command: 'echo 1' } }],
      },
    },
    {
      type: 'message',
      timestamp: new Date().toISOString(),
      message: {
        role: 'toolResult',
        toolCallId: 'c1',
        toolName: 'bash',
        timestamp: Date.now(),
        durationMs: 10,
        isError: false,
        content: [{ type: 'text', text: '1' }],
      },
    },
  );

  // User steers directly + queues another item and promotes via steerAll
  await post(`chats/${id}`, { text: '插话一：改成深蓝星空背景', mode: 'steer' });
  await post(`chats/${id}`, { text: '插话二：标题加发光描边', mode: 'queue' });
  await post(`chats/${id}/queue`, { action: 'steerAll' });

  assert.deepEqual(
    run.steered.map((s) => s.text),
    ['插话一：改成深蓝星空背景', '插话二：标题加发光描边'],
  );

  // Simulate Pi pulling both steered user messages at step boundary
  for (const s of run.steered) {
    run.emit({ type: 'message_start', message: { role: 'user' } });
    run.entries.push({
      type: 'message',
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: [{ type: 'text', text: s.text }], timestamp: Date.now() },
    });
  }

  // Step 2: assistant replies acknowledging both interjections
  run.emit({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '已按深蓝星空和发光描边完成制作。' },
  });
  run.entries.push({
    type: 'message',
    timestamp: new Date().toISOString(),
    message: {
      role: 'assistant',
      timestamp: Date.now() - 300,
      durationMs: 300,
      usage: { input: 160, output: 30, totalTokens: 190 },
      content: [{ type: 'text', text: '已按深蓝星空和发光描边完成制作。' }],
    },
  });
  const stream = await get(`chats/${id}/events`);
  run.finish();
  await stream.text();

  const chat = await (await get(`chats/${id}`)).json();
  assert.equal(chat.turns.length, 1);
  const view = turnView(chat.turns[0]);
  assert.deepEqual(
    view.sections.map((s) => s.type),
    ['process', 'steer', 'steer'],
  );
  assert.equal(view.sections[1].status, 'delivered');
  assert.equal(view.sections[2].text, '插话二：标题加发光描边');
  assert.equal(view.answer[0].text, '已按深蓝星空和发光描边完成制作。');

  // Trajectory keeps all steered user messages inside Turn 1
  const traj = await (await get(`chats/${id}/trajectory`)).json();
  assert.equal(traj.summary.turns, 1);
  assert.equal(traj.summary.requests, 2);
  const userRecords = traj.records.filter((r) => r.kind === 'user');
  assert.equal(userRecords.length, 3);
  assert.ok(userRecords.every((r) => r.turn === 1));
  assert.deepEqual(
    userRecords.map((r) => r.user.source),
    ['用户', '用户（插话）', '用户（插话）'],
  );
});
