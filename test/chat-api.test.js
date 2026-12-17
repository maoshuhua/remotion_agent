import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createChatApi } from '../src/http/chat-api.js';
import { createTools } from '../src/tools/tool-registry.js';
import { presentFiles } from '../src/tools/present-files.js';
import { latestPlan } from '../src/shared/plan.js';

async function fixture(t, { emitText = true } = {}) {
  const dir = await mkdtemp(join(import.meta.dirname, 'chat-fixture-'));
  await writeFile(
    join(dir, '.env'),
    'AI_MODEL=test-model\nAI_BASE_URL=http://localhost:1/v1\nAI_API_KEY=fake-test-key\nAI_SUPPORTS_VISION=true',
  );
  let handler;
  const calls = [];
  const restart = async () => {
    handler = await createChatApi(dir, async (options) => {
      const call = { options };
      calls.push(call);
      return {
        model: { provider: 'model-gateway' },
        subscribe(fn) {
          call.emit = fn;
        },
        prompt(text, opts) {
          call.text = text;
          call.images = opts.images;
          if (emitText)
            call.emit({
              type: 'message_update',
              assistantMessageEvent: { type: 'text_delta', delta: '你好' },
            });
          return new Promise((resolve) => {
            call.finish = resolve;
          });
        },
        async abort() {
          call.finish();
        },
        sessionManager: {
          getHeader: () => ({ type: 'session' }),
          getEntries: () => [{ type: 'message', private: true }],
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
  const get = (path = 'chats') => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path);
  const send = (path, data = {}, method = 'POST') =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data),
    });
  return { get, send, calls, dir, restart, port: server.address().port };
}

test('plan snapshots stream, replace previous steps and survive rejected calls and reload', async (t) => {
  const { send, get, calls, restart } = await fixture(t, { emitText: false });
  const { id } = await (await send('chats', { text: '计划' })).json();
  const path = 'chats/' + id;
  const call = calls[0];
  const tool = createTools('.').find((t) => t.name === 'update_plan');
  const first = {
    plan: [
      { step: 'a', status: 'in_progress' },
      { step: 'b', status: 'pending' },
    ],
  };
  const final = { plan: [{ step: 'c', status: 'completed' }], explanation: 'ok' };
  for (const [toolCallId, args] of [
    ['a', first],
    ['b', final],
  ]) {
    call.emit({ type: 'tool_execution_start', toolName: 'update_plan', toolCallId, args });
    call.emit({ type: 'tool_execution_end', toolCallId, result: await tool.execute(toolCallId, args) });
    const turn = (await (await get(path)).json()).turns[0];
    assert.deepEqual(latestPlan(turn).plan, args.plan);
  }
  call.emit({ type: 'tool_execution_start', toolName: 'update_plan', toolCallId: 'c', args: first });
  call.emit({ type: 'tool_execution_end', toolCallId: 'c', result: { details: first }, isError: true });
  const stream = await get(path + '/events');
  call.finish();
  const events = await stream.text();
  const live = JSON.parse(events.split('\n')[0].slice(6));
  assert.equal(live.status, 'running');
  assert.equal(latestPlan(live).id, 'b');
  assert.equal(latestPlan(live).explanation, 'ok');
  await restart();
  const saved = (await (await get(path)).json()).turns[0];
  assert.equal(saved.status, 'done');
  assert.deepEqual(saved.parts, live.parts);
  await send(path, { text: '下一轮' });
  assert.equal(latestPlan((await (await get(path)).json()).turns.at(-1)), undefined);
  await send(path + '/stop');
});

test('a stopped plan keeps confirmed steps and remains isolated from another chat', async (t) => {
  const { send, get, calls } = await fixture(t);
  const paths = [];
  for (const text of ['one', 'two']) {
    const { id } = await (await send('chats', { text })).json();
    paths.push('chats/' + id);
    const args = { plan: [{ step: text, status: 'in_progress' }] };
    const call = calls.at(-1);
    call.emit({ type: 'tool_execution_start', toolName: 'update_plan', toolCallId: 'same', args });
    call.emit({ type: 'tool_execution_end', toolCallId: 'same', result: { details: args } });
    call.emit({ type: 'tool_execution_start', toolName: 'update_plan', toolCallId: 'later', args });
  }
  for (const [i, path] of paths.entries()) {
    await send(path + '/stop');
    const turn = (await (await get(path)).json()).turns[0];
    assert.equal(turn.status, 'stopped');
    assert.equal(turn.parts.at(-1).status, 'stopped');
    assert.deepEqual(latestPlan(turn).plan, [{ step: ['one', 'two'][i], status: 'in_progress' }]);
  }
});

test('present_files links download the original bytes and return 404 after deletion', async (t) => {
  const { dir, port } = await fixture(t);
  const originalPort = process.env.PORT;
  process.env.PORT = String(port);
  t.after(() => {
    if (originalPort === undefined) delete process.env.PORT;
    else process.env.PORT = originalPort;
  });
  const root = join(dir, 'workspace');
  // This fixture exercises download transport with arbitrary bytes. Media validation has separate tests.
  const tool = presentFiles(root, false, async () => true);
  const path = 'out/片头 #1+&?.MP4';
  const bytes = Buffer.from([0, 1, 2, 255, 0, 128]);
  await mkdir(join(root, 'out'));
  await writeFile(join(root, path), bytes);
  const result = await tool.execute('test', { filepaths: [path] });
  assert.equal(result.isError, false);
  assert.equal(result.details.success, true);
  const [file] = result.details.files;
  assert.equal(file.mime_type, 'video/mp4');
  assert.equal(file.file_name, '片头 #1+&?.MP4');
  assert.equal(file.size, bytes.length);
  assert.equal(new URL(file.url).searchParams.get('path'), path);
  const response = await fetch(file.url);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  await rm(join(root, path));
  assert.equal((await fetch(file.url)).status, 404);
});

test('a file card completes a turn without model text, but a blank answer still fails', async (t) => {
  const { send, calls, get } = await fixture(t, { emitText: false });
  for (const withFile of [true, false]) {
    const { id } = await (await send('chats', { text: '交付视频' })).json();
    const call = calls.at(-1);
    const stream = await get('chats/' + id + '/events');
    if (withFile) {
      call.emit({ type: 'tool_execution_start', toolName: 'present_files', toolCallId: 'a1' });
      call.emit({
        type: 'tool_execution_end',
        toolCallId: 'a1',
        result: { details: { files: [{ status: 'success', size: 15, path: 'clip.mp4' }] } },
      });
    }
    call.finish();
    await stream.text();
    const turn = (await (await get('chats/' + id)).json()).turns[0];
    assert.equal(turn.status, withFile ? 'done' : 'error');
    if (withFile) assert.equal(turn.error, undefined);
    else assert.match(turn.error, /没有返回文本/);
  }
});

test('generated tracks and snapshots stream without present_files and restore from old receipts', async (t) => {
  const { send, calls, get, restart, dir } = await fixture(t, { emitText: false });
  const { id } = await (await send('chats', { text: '制作配乐和图片' })).json();
  const url = 'chats/' + id;
  const stream = await get(url + '/events?delta=1');
  const call = calls[0];
  function emit(toolCallId, toolName, args, details, isError = false) {
    call.emit({ type: 'tool_execution_start', toolCallId, toolName, args });
    const content = [{ type: 'text', text: JSON.stringify(details) }];
    if (['review', 'preview', 'preview_range'].includes(args.action)) content.push({ type: 'image', data: 'private-base64' });
    call.emit({ type: 'tool_execution_end', toolCallId, result: { details, content }, isError });
  }
  const audio = { success: true, data: { local_path: '配乐.wav', size: 5, duration_ms: 890 } };
  emit('start', 'generate_audio', { background: true }, { job_id: 'a', status: 'running' });
  emit('track', 'await_audio', { job_id: 'a' }, audio);
  emit('review', 'hyperframes', { action: 'review' }, {
    ok: true, sheet: 'sheet.png', sheetSize: 4, frames: [
      { path: 'frame.png', time: 0, size: 7 }, { path: '../bad.png', time: 1, size: 5 },
      { path: 'bad.svg', time: 2, size: 8 }, { path: 'bad.mp4', time: 3, size: 9 },
    ],
  });
  emit('3d', 'blender', { action: 'preview' }, {
    ok: true, sheet: 'model.png', sheetSize: 11, frames: [{ path: 'shot.png', time: 0.5, size: 7 }],
  });
  emit('trial', 'blender', { action: 'preview_range' }, {
    ok: true, path: 'trial.mp4', size: 6, sheet: 'sheet.png', sheetSize: 4,
  });
  emit('failed', 'generate_audio', {}, audio, true);
  emit('read', 'read', {}, audio);
  call.finish();
  const events = await stream.text();
  assert.doesNotMatch(events, /private-base64/);
  const last = JSON.parse(events.trim().split('\n').at(-1).slice(6));
  assert.equal(last.status, 'done');
  const parts = last.changes.map(([, part]) => part);
  assert.deepEqual(parts.map((part) => part.files?.map((file) => file.preview)),
    [undefined, ['audio'], ['image', 'image'], ['image', 'image'], ['video', 'image'], undefined, undefined]);
  assert.equal(parts[2].files[1].frameTime, 0);
  assert.equal(parts[3].files[1].frameTime, 0.5);
  await restart();
  assert.deepEqual((await (await get(url)).json()).turns[0].parts, parts);

  // Legacy chats lack sizes for the sheet and frames. Only restore files still in the workspace.
  const path = join(dir, '.pi-state/chats', id + '.json');
  const history = JSON.parse(await readFile(path, 'utf8'));
  const saved = history.turns[0].parts;
  delete saved[1].files;
  delete saved[2].files;
  delete saved[4].files;
  await writeFile(join(dir, 'workspace/trial.mp4'), 'sample');
  saved[2].output = '{"ok":true,"sheet":"sheet.png","frames":[{"path":"gone.png","time":0}]}\n[图片]';
  await writeFile(path, JSON.stringify(history));
  await writeFile(join(dir, 'workspace/配乐.wav'), 'sound');
  await writeFile(join(dir, 'workspace/sheet.png'), 'test');
  const restored = (await (await get(url)).json()).turns[0].parts;
  assert.deepEqual(restored[1].files, parts[1].files);
  assert.deepEqual(restored[2].files, [parts[2].files[0]]);
  assert.deepEqual(restored[4].files, parts[4].files);
  assert.equal(await readFile(path, 'utf8'), JSON.stringify(history));
});

test('present_files retains mixed receipts in the live stream and restored history', async (t) => {
  const { get, send, dir, calls, restart } = await fixture(t);
  const root = join(dir, 'workspace');
  await writeFile(join(root, 'clip.mp4'), 'movie');
  const args = { filepaths: ['clip.mp4', 'missing'] };
  const result = await presentFiles(root, true, async () => true).execute('id', args);
  result.details.files[0].url = 'https://example.invalid/tracking.mp4';
  result.details.files[0].private = 'internal-only';
  const { id } = await (await send('chats', { text: '交付文件' })).json();
  const path = 'chats/' + id;
  assert.equal(calls[0].options.fileCards, true);
  calls[0].emit({ type: 'tool_execution_start', toolCallId: 'id', toolName: 'present_files', args });
  calls[0].emit({ type: 'tool_execution_end', toolCallId: 'id', result, isError: true });
  const stream = await get(path + '/events');
  calls[0].finish();
  const events = await stream.text();
  assert.doesNotMatch(events, /tracking\.mp4|internal-only/);
  const first = JSON.parse(events.split('\n')[0].slice(6));
  assert.equal(first.status, 'running');
  const part = first.parts.at(-1);
  assert.equal(part.status, 'error');
  assert.deepEqual(part.files, [
    {
      status: 'success',
      path: 'clip.mp4',
      file_name: 'clip.mp4',
      size: 5,
      mime_type: 'video/mp4',
      preview: 'video',
    },
    { status: 'error', error: '文件不存在' },
  ]);
  await restart();
  const restored = await (await get(path)).json();
  assert.deepEqual(restored.turns[0].parts.at(-1), part);
  assert.equal(calls.length, 1);
});

test('media previews support seeking, HEAD, suffix ranges and invalid range handling', async (t) => {
  const { dir, port } = await fixture(t);
  const path = join(dir, 'workspace', 'clip.mp4');
  await writeFile(path, '0123456789');
  const url = 'http://127.0.0.1:' + port + '/api/files?path=clip.mp4&preview=1';
  const head = await fetch(url, { method: 'HEAD' });
  assert.equal(head.headers.get('content-type'), 'video/mp4');
  assert.equal(head.headers.get('content-disposition'), 'inline');
  assert.equal(head.headers.get('accept-ranges'), 'bytes');
  assert.equal(head.headers.get('content-length'), '10');
  assert.equal(await head.text(), '');
  for (const [range, expected, span] of [
    ['bytes=0-1', '01', '0-1'],
    ['bytes=7-', '789', '7-9'],
    ['bytes=-4', '6789', '6-9'],
    ['bytes=8-100', '89', '8-9'],
  ]) {
    const response = await fetch(url, { headers: { range } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), 'bytes ' + span + '/10');
    assert.equal(await response.text(), expected);
  }
  for (const range of ['bytes=10-', 'bytes=3-1', 'bytes=-0', 'bytes=0-2,6-8']) {
    const response = await fetch(url, { headers: { range } });
    assert.equal(response.status, 416);
    assert.equal(response.headers.get('content-range'), 'bytes */10');
  }
  await rm(path);
  assert.equal((await fetch(url, { method: 'HEAD' })).status, 404);
});

test('preview limits inline content to supported media and rechecks paths', async (t) => {
  const { dir, get } = await fixture(t);
  const root = join(dir, 'workspace');
  for (const [ext, mime] of [
    ['png', 'image/png'],
    ['wav', 'audio/wav'],
    ['webm', 'video/webm'],
  ]) {
    await writeFile(join(root, 'a.' + ext), 'bytes');
    const response = await get('files?path=a.' + ext + '&preview=1');
    assert.equal(response.headers.get('content-type'), mime);
    assert.equal(await response.text(), 'bytes');
  }
  for (const ext of ['html', 'svg', 'js', 'pdf']) {
    await writeFile(join(root, 'a.' + ext), 'test');
    const path = 'files?path=a.' + ext;
    assert.equal((await get(path + '&preview=1')).status, 415);
    assert.match((await get(path)).headers.get('content-disposition'), /^attachment/);
  }
  await symlink(join(dir, '.env'), join(root, 'bad.jpg'));
  for (const path of ['bad.jpg', '..%2F.env', '%2Fetc%2Fpasswd']) {
    assert.equal((await get('files?path=' + path + '&preview=1')).status, 403);
  }
});

test('chat streaming, reconnect, history after restart, cancellation and deletion', async (t) => {
  const { send, get, calls, restart } = await fixture(t);
  const image = 'data:image/png;base64,YWJj';
  const first = await (await send('chats', { text: '首条', images: [image], effort: 'low' })).json();
  const path = 'chats/' + first.id;
  assert.equal(calls[0].options.effort, 'low');
  assert.equal(calls[0].images[0].data, 'YWJj');
  assert.equal((await send(path, { text: '重复提交' })).status, 409);
  const stream = await get(path + '/events');
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const again = await get(path + '/events');
  calls[0].emit({
    type: 'tool_execution_start',
    toolName: 'read',
    toolCallId: 'a1',
    args: { path: 'a.txt' },
  });
  calls[0].emit({
    type: 'tool_execution_end',
    toolCallId: 'a1',
    result: { content: [{ type: 'text', text: 'file data' }] },
  });
  calls[0].finish();
  for (const response of [stream, again]) {
    const events = await response.text();
    assert.match(events, /你好/);
    assert.match(events, /file data/);
    assert.match(events, /"status":"done"/);
  }
  assert.equal(calls.length, 1);
  await restart();
  const history = await (await get(path)).json();
  assert.equal(history.turns[0].parts[1].name, 'read');
  assert.equal(history.entries, undefined);
  assert.equal((await (await get()).json()).chats[0].busy, false);
  await send(path, { text: '继续' });
  assert.equal(calls[1].options.entries[1].private, true);
  await send(path + '/stop');
  assert.equal((await (await get(path)).json()).turns.at(-1).status, 'stopped');
  const renamed = await send(path, { title: '新名称' }, 'PATCH');
  assert.equal(renamed.status, 200);
  const summary = await renamed.json();
  assert.equal(summary.title, '新名称');
  assert.deepEqual((await (await get()).json()).chats[0], summary);
  await send(path, {}, 'DELETE');
  assert.equal((await get(path)).status, 404);
});

test('reject invalid turns and prevent workspace downloads outside the workspace', async (t) => {
  const { send, get, dir, calls } = await fixture(t);
  assert.equal((await send('chats', { text: '   ' })).status, 400);
  assert.equal((await send('chats', { text: 'test', images: ['not an image'] })).status, 400);
  assert.equal(calls.length, 0);
  const root = join(dir, 'workspace');
  await mkdir(join(root, 'example'));
  await writeFile(join(root, 'example/file.md'), 'file ok');
  await symlink(join(dir, '.env'), join(root, 'hidden'));
  assert.deepEqual(await (await get('files?path=')).json(), [{ name: 'example', dir: true }]);
  assert.equal(await (await get('files?path=example%2Ffile.md')).text(), 'file ok');
  assert.equal((await get('files?path=..%2F.env')).status, 403);
  assert.equal((await get('files?path=hidden')).status, 403);
  assert.ok(!(await (await get()).text()).includes('fake-test-key'));
});

test('video settings stay with each turn across streams and reloads without altering user text', async (t) => {
  const { send, get, calls, restart } = await fixture(t);
  const text = '请设计片头';
  const settings = [
    { aspectRatio: 'auto', durationMs: -1 },
    { aspectRatio: '9:16', durationMs: 17000 },
    { aspectRatio: 'auto', durationMs: 5000 },
    { aspectRatio: '21:9', durationMs: -1 },
    { aspectRatio: '1:1', durationMs: 360000 },
  ];
  let path = 'chats';
  for (const [i, args] of settings.entries()) {
    const result = await send(path, { text, generationArgs: i ? args : undefined });
    const chat = await result.json();
    path = 'chats/' + chat.id;
    assert.deepEqual(chat.turns.at(-1).generationArgs, args);
    assert.deepEqual(calls[i].options.generationArgs, args);
    assert.equal(calls[i].text, text);
    calls[i].finish();
    await (await get(path + '/events')).text();
  }
  await restart();
  const saved = await (await get(path)).json();
  assert.deepEqual(saved.turns.map(turn => turn.generationArgs), settings);
  assert.equal(saved.title, text);
});

test('invalid video settings are rejected before saving or starting a session', async (t) => {
  const { send, get, calls } = await fixture(t);
  for (const generationArgs of [
    null, [], 'auto', { aspectRatio: '5:3' }, { aspectRatio: ['auto'] },
    ...[0, 4999, 5001, 361000, -1000, '15000', null, {}].map(durationMs => ({ durationMs })),
  ]) {
    const response = await send('chats', { text: '测试', generationArgs });
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual((await (await get()).json()).chats, []);
});

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function upload(port, name, body = png) {
  return fetch('http://127.0.0.1:' + port + '/api/images?name=' + encodeURIComponent(name), {
    method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body,
  });
}

test('image uploads preserve original files, order, model references and history', {
  skip: process.platform !== 'darwin',
}, async (t) => {
  const { port, send, get, calls, restart, dir } = await fixture(t);
  const a = await (await upload(port, '测试 #1.PNG')).json();
  const b = await (await upload(port, '测试 #1.PNG')).json();
  assert.equal(a.name, '测试 #1.PNG');
  assert.equal(a.size, png.length);
  assert.deepEqual([a.width, a.height], [1, 1]);
  assert.match(a.path, /^assets\/uploads\/[a-f0-9-]{36}\.png$/);
  assert.notEqual(a.path, b.path);
  const original = await get('files?path=' + a.path);
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), png);
  const preview = await get('files?preview=1&path=' + a.thumbnail);
  assert.equal(preview.headers.get('content-type'), 'image/png');
  const refs = [{ id: b.id, path: '../.env' }, { id: a.id }];
  const chat = await (await send('chats', { text: '按顺序展示', images: refs })).json();
  const path = 'chats/' + chat.id;
  assert.equal(chat.turns[0].text, '按顺序展示');
  assert.deepEqual(chat.turns[0].images, [b, a]);
  assert.equal(calls[0].images[1].data, Buffer.from(await preview.arrayBuffer()).toString('base64'));
  assert.ok(calls[0].text.endsWith('\n\n按顺序展示'));
  assert.ok(calls[0].text.includes('图片1（1×1） ' + b.path));
  assert.ok(calls[0].text.includes('图片2（1×1） ' + a.path));
  assert.ok(!calls[0].text.includes('.env'));
  calls[0].finish();
  await (await get(path + '/events')).text();
  await restart();
  assert.deepEqual((await (await get(path)).json()).turns[0].images, [b, a]);
  const batch = Array.from({ length: 30 }, () => ({ id: a.id }));
  assert.equal((await send(path, { images: batch })).status, 200);
  assert.equal(calls[1].images.length, 30);
  assert.match(calls[1].text, /请分析这些图片。$/);
  calls[1].finish();
  await (await get(path + '/events')).text();
  await writeFile(join(dir, 'workspace', a.path), Buffer.alloc(png.length));
  assert.equal((await send(path, { images: refs })).status, 400);
  assert.equal(calls.length, 2);
  assert.equal((await send(path, {}, 'DELETE')).status, 200);
  assert.equal((await get('files?path=' + b.path)).status, 200);
});

test('uploads reject invalid files and references before starting a chat', async (t) => {
  const { port, send, get, calls } = await fixture(t);
  assert.equal((await upload(port, '../bad.png')).status, 400);
  assert.equal((await upload(port, 'bad.svg')).status, 415);
  assert.equal((await upload(port, 'empty.jpg', Buffer.alloc(0))).status, 400);
  assert.equal((await upload(port, 'fake.png', Buffer.from('fake'))).status, 400);
  assert.equal((await upload(port, 'partial.png', png.subarray(0, -1))).status, 400);
  assert.equal((await upload(port, 'partial.jpg', Buffer.from([255,216,255,224]))).status, 400);
  if (process.platform === 'darwin')
    assert.equal((await upload(port, 'mismatch.gif')).status, 400);
  const id = 'b8b9516e-3178-4c09-9483-e391258d5156';
  for (const images of [[{ id }], [{ id: '../.env' }], [null], Array(31).fill({ id })])
    assert.equal((await send('chats', { images })).status, 400);
  assert.equal(calls.length, 0);
  assert.deepEqual((await (await get()).json()).chats, []);
  assert.deepEqual(await (await get('files?path=')).json(), []);
});

test('upload refuses a linked destination', { skip: process.platform !== 'darwin' }, async (t) => {
  const { port, dir } = await fixture(t);
  await symlink(dir, join(dir, 'workspace/assets'));
  assert.equal((await upload(port, 'image.png')).status, 403);
});

test('delta SSE starts with a snapshot and sends only changed parts',async t=>{
  const {send,get,calls} = await fixture(t);
  const chat = await (await send('chats',{text:'hello'})).json();
  const path = 'chats/'+chat.id;
  const stream = await get(path+'/events?delta=1');
  calls[0].emit({type:'tool_execution_start',toolName:'read',toolCallId:'a',args:{path:'a'}});
  calls[0].emit({type:'tool_execution_end',toolCallId:'a',result:{content:[]}});
  calls[0].finish();
  const events = (await stream.text()).split('\n').filter(s=>s.startsWith('data:')).map(s=>JSON.parse(s.slice(6)));
  assert.ok(events[0].parts);
  assert.equal(events.at(-1).parts,undefined);
  assert.equal(events.at(-1).changes.at(-1)[1].status,'done');
  assert.equal(events.at(-1).timing.tools.read.calls,1);
});

test('delta SSE reports intermediate Blender frames while the tool is still running', async t => {
  const { send, get, calls } = await fixture(t, { emitText: false });
  const { id } = await (await send('chats', { text: 'render' })).json();
  const call = calls[0];
  const tool = { toolName: 'blender', toolCallId: 'model', args: { action: 'render', shot: 'cap' } };
  call.emit({ type: 'tool_execution_start', ...tool });
  const stream = await get('chats/' + id + '/events?delta=1');
  const progress = { frame: 8, frames: 24 };
  call.emit({ type: 'tool_execution_update', ...tool, partialResult: { details: progress } });
  await new Promise(resolve => setTimeout(resolve, 100));
  call.emit({ type: 'tool_execution_end', ...tool, result: { content: [] } });
  call.finish();
  const events = (await stream.text()).trim().split('\n\n').map(s => JSON.parse(s.slice(6)));
  assert.ok(events.some(event => event.changes?.some(([, part]) =>
    part.status === 'running' && part.renderProgress?.frame === 8)));
  assert.equal(events.at(-1).changes.at(-1)[1].status, 'done');
});

test('turn usage streams without text deltas, survives reconnect and stops at the turn boundary', async t => {
  const { send, get, calls, restart } = await fixture(t);
  const { id, turns } = await (await send('chats', { text: 'test' })).json();
  assert.ok(turns[0].startedAt > 0);
  const path = 'chats/' + id;
  const stream = await get(path + '/events?delta=1');
  const end = usage => calls[0].emit({ type: 'message_end', message: { role: 'assistant', usage } });
  end({ input: 50, output: 25, cacheRead: 200, cacheWrite: 7, reasoning: 10, totalTokens: 282 });
  const reconnect = await get(path + '/events?delta=1');
  end({ input: 10, output: 2, cacheRead: 100, cost: { total: 99 } });
  end(undefined);
  calls[0].emit({ type: 'message_end', message: { role: 'toolResult', usage: { input: 999 } } });
  await send(path + '/stop');
  const events = async response => (await response.text()).trim().split('\n\n').map(s => JSON.parse(s.slice(6)));
  const first = (await events(reconnect))[0];
  assert.equal(first.usage.totalTokens, 282);
  assert.equal(first.startedAt, turns[0].startedAt);
  const last = (await events(stream)).at(-1);
  assert.equal(last.status, 'stopped');
  assert.equal(last.startedAt, undefined);
  assert.ok(last.timing.totalMs >= 0);
  assert.deepEqual(last.usage, {
    input: 60, output: 27, cacheRead: 300, cacheWrite: 7,
    totalTokens: 394, missing: 1, compactionTokens: 0,
  });
  await restart();
  const { turns: next } = await (await send(path, { text: 'next' })).json();
  assert.deepEqual(next[0].usage, last.usage);
  assert.equal(next[1].usage, undefined);
  await send(path + '/stop');
});

test('legacy usage follows user messages, includes compactions and does not expose raw entries', async t => {
  const { send, get, dir } = await fixture(t);
  const { id } = await (await send('chats', { text: 'old' })).json();
  const path = 'chats/' + id;
  await send(path + '/stop');
  const file = join(dir, '.pi-state/chats', id + '.json');
  const chat = JSON.parse(await readFile(file, 'utf8'));
  chat.turns.push({ status: 'done', parts: [], images: [] });
  const message = (role, usage) => ({ type: 'message', message: { role, usage } });
  chat.entries = [
    message('user'), message('assistant', { input: 12, output: 8 }),
    { type: 'compaction', usage: { input: 20, output: 2 } },
    { type: 'custom_message', customType: 'motion-form-resume' },
    message('assistant', { cacheRead: 300, output: 50 }),
    message('user'), message('assistant', { input: 0, totalTokens: 0 }),
  ];
  await writeFile(file, JSON.stringify(chat));
  const restored = await (await get(path)).json();
  assert.equal(restored.entries, undefined);
  assert.equal(restored.turns[0].usage.totalTokens, 392);
  assert.equal(restored.turns[0].usage.compactionTokens, 22);
  assert.equal(restored.turns[1].usage.missing, 1);
  assert.equal(restored.turns[1].usage.totalTokens, 0);
  assert.equal(await readFile(file, 'utf8'), JSON.stringify(chat));
  chat.entries.shift();
  await writeFile(file, JSON.stringify(chat));
  assert.equal((await (await get(path)).json()).turns[0].usage, undefined);
});

test('a reference supplies measured timing and frames for short prompts, images, and legacy uploads', {
  skip: process.platform !== 'darwin' || process.arch !== 'arm64',
}, async t => {
  const {videoRuntime} = await import('../src/render/reference-video.js');
  const {port,send,get,calls,dir,restart} = await fixture(t);
  const post = (name,body) => fetch('http://127.0.0.1:'+port+'/api/videos?name='+encodeURIComponent(name),
    {method:'POST', headers:{'content-type':'application/octet-stream'},body});
  const clip = await videoRuntime(null, async ({job,encode})=>{
    const path = join(job,'test.mp4');
    await encode(['-f','lavfi','-i','color=c=red:size=192x108:rate=15:duration=1.6',
      '-vf',"drawbox=0:0:192:108:blue:t=fill:enable='gte(t,0.4)'",'-c:v','libx264',path]);
    return readFile(path);
  });
  assert.equal((await post('x.exe',clip)).status,415);
  assert.equal((await post('x.mp4',png)).status,400);
  assert.equal((await post('../x.mp4',clip)).status,400);
  const res=await post('参考 #1.MP4',clip);
  assert.equal(res.status,201);
  const video=await res.json();
  assert.equal(video.width,192);
  assert.equal(video.height,108);
  assert.equal(video.fps,15);
  assert.deepEqual(await readFile(join(dir,'workspace',video.path)),clip);
  for (const [path,mime] of [[video.preview,'video/mp4'],[video.thumbnail,'image/jpeg']]) {
    const result=await get('files?preview=1&path='+encodeURIComponent(path));
    assert.equal(result.headers.get('content-type'),mime);
    assert.ok((await result.arrayBuffer()).byteLength>0);
  }
  const recordPath=join(dir,'.pi-state/videos',video.id+'.json');
  const record=JSON.parse(await readFile(recordPath,'utf8'));
  assert.deepEqual(record.analysis.cuts,[0.4]);
  assert.equal(record.times.length,16);
  assert.equal(record.times[0],0);
  assert.ok(record.times.includes(0.4));
  assert.equal(record.times.at(-1),1.53333);
  for (const data of [
    {videos:[{id:video.id}],text:'薄荷气泡水'},
    {videos:[{id:video.id}],text:'换成狐狸',images:['data:image/png;base64,YWJj']},
    {videos:[{id:video.id,mode:'recreate',path:'../secret.mp4',duration:123}]},
  ]) {
    if (!data.text) {
      delete record.analysis;
      await writeFile(recordPath,JSON.stringify(record));
    }
    const chat=await (await send('chats',data)).json();
    const call=calls.at(-1);
    assert.match(call.text,/^本轮视频参考/);
    assert.ok(call.text.includes(video.path));
    assert.ok(call.text.includes('疑似切镜（秒）0.4'));
    assert.ok(call.text.includes(record.times.join('、')));
    assert.doesNotMatch(call.text,/secret.mp4|recreate|复刻|所选视频用途|泛化/);
    assert.ok(call.text.endsWith(data.text ?? '新视频，交付成片。'));
    assert.equal(call.images.length,data.images?2:1);
    assert.ok(call.images.at(-1).data.startsWith('/9j/'));
    assert.deepEqual(chat.turns[0].videos,[video]);
    assert.equal(chat.turns[0].text,data.text??'');
    call.finish();
    await (await get('chats/'+chat.id+'/events')).text();
    await restart();
    assert.deepEqual((await (await get('chats/'+chat.id)).json()).turns[0].videos,chat.turns[0].videos);
  }
  await writeFile(join(dir,'workspace',video.path),Buffer.alloc(clip.length));
  assert.equal((await send('chats',{text:'x',videos:[{id:video.id}]})).status,400);
  assert.equal(calls.length,3);
});

test('concurrent Blender jobs keep their IDs, progress and MP4s through out-of-order completion and reload', async t => {
  const { send, get, calls, restart, dir } = await fixture(t);
  const { id } = await (await send('chats', { text: 'two shots' })).json();
  const path = 'chats/' + id;
  const call = calls[0];
  const tools = ['a', 'b'].map(shot => ({
    toolName: 'blender', toolCallId: 'call-' + shot, args: { project: 'hf-film', shot, action: 'render' },
  }));
  const update = (i, phase, frame, renderJobId = 'job-' + i) => call.emit({
    ...tools[i], type: 'tool_execution_update',
    partialResult: { details: { ...tools[i].args, renderJobId, phase, frame, frames: 12 } },
  });
  const end = i => {
    const details = { ...tools[i].args, renderJobId: 'job-' + i, frames: 12, ok: true,
      path: 'hf-film/assets/3d/' + tools[i].args.shot + '-job-' + i + '.mp4', size: 9 };
    call.emit({ ...tools[i], type: 'tool_execution_end',
      result: { details, content: [{ type: 'text', text: JSON.stringify(details) }] } });
  };
  tools.forEach((tool,i) => {
    call.emit({ ...tool, type: 'tool_execution_start' });
    update(i, 'queued');
  });
  const stream = await get(path + '/events?delta=1');
  update(0, 'running', 3);
  update(1, 'running', 8);
  update(0, 'running', 11, 'job-1');
  update(1, 'running', 2);
  await new Promise(resolve => setTimeout(resolve, 100));
  const parts = async () => (await (await get(path)).json()).turns[0].parts.filter(p => p.name === 'blender');
  assert.deepEqual((await parts()).map(p => [p.renderJobId, p.renderProgress.frame]), [['job-0',3],['job-1',8]]);
  end(1);
  const checkpoint = JSON.parse(await readFile(join(dir, '.pi-state/chats', id + '.json')));
  assert.equal(checkpoint.turns[0].parts.at(-1).files[0].path, 'hf-film/assets/3d/b-job-1.mp4');
  update(0, 'running', 10);
  end(0);
  call.finish();
  const events = (await stream.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
  assert.ok(events[0].parts.some(p => p.renderPhase === 'queued'));
  assert.ok(events.some(e => e.changes?.some(([,p]) => p.renderJobId === 'job-1' && p.renderProgress?.frame === 8)));
  await restart();
  assert.deepEqual((await parts()).map(p => [p.renderJobId,p.renderProgress.frame,p.files[0].path]), [
    ['job-0',12,'hf-film/assets/3d/a-job-0.mp4'], ['job-1',12,'hf-film/assets/3d/b-job-1.mp4'],
  ]);
});
