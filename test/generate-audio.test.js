import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {createServer} from 'node:http';
import dns from 'node:dns/promises';
import https from 'node:https';
import {withRuntime} from '../src/render/render-runtime.js';
import {createTools} from '../src/tools/tool-registry.js';
import {fitAudio} from '../src/audio/audio-wav.js';
import {createChatApi} from '../src/http/chat-api.js';
import {createPiAgent} from '../src/agent/agent-session.js';

const args = {type: 'music', prompt: '明亮的电子乐，四拍节奏', duration: 2};
const secret = 'offline-modelark-key';
const media = 'https://cdn.example.test/result.wav?signature=secret';
const response = () => ({content: {audios: [{url: media}]}, output_format: 'wav'});

function tone(seconds, channels = 2) {
  const rate = 48000;
  const frames = Math.round(seconds * rate);
  const wav = Buffer.alloc(44 + 2 * frames * channels);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(channels, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * channels * 2, 28);
  wav.writeUInt16LE(channels * 2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      wav.writeInt16LE(Math.round(2400 * Math.sin(2 * Math.PI * (330 + c * 110) * i / rate)), 44 + (i * channels + c) * 2);
    }
  }
  return wav;
}

async function setup(t) {
  const dir = await mkdtemp(join(import.meta.dirname, 'audio-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const root = join(dir, 'workspace');
  await mkdir(root);
  const tools = createTools(root, {audioEnv: {}});
  const tool = tools.find(tool => tool.name === 'generate_audio');
  return {dir, root, call: (input = args, signal) => tool.execute('audio', input, signal)};
}

function mockArk(t, result = response(), data = tone(1)) {
  const calls = [];
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (String(url).startsWith('http://127.0.0.1:')) return original(url, options);
    calls.push({url: String(url), ...options});
    return typeof result === 'function' ? result(options) : Response.json(result);
  });
  t.mock.method(dns, 'lookup', async host => ({address: host === 'private.test' ? '127.0.0.1' : '203.0.113.12', family: 4}));
  t.mock.method(https, 'get', (url, options, done) => {
    calls.push({url: String(url), ...options});
    const res = Readable.from([typeof data === 'function' ? data(url) : data]);
    res.statusCode = 200;
    done(res);
    return res;
  });
  return calls;
}

test('WAV duration follows sample count, preserves channels, crossfades loops and fades cuts', () => {
  for (const channels of [1, 2]) {
    const source = tone(2, channels);
    assert.deepEqual(fitAudio(source, args).output, source);
    for (const seconds of [1, 5]) {
      const result = fitAudio(source, {type: 'music', duration: seconds});
      assert.equal(result.adjustment, seconds === 1 ? 'trim' : 'loop');
      assert.equal(result.source_duration_ms, 2000);
      assert.equal(result.channels, channels);
      assert.equal(result.output.length, 44 + 48000 * seconds * channels * 2);
      assert.equal(result.output.readInt16LE(result.output.length - 2), 0);
      assert.ok(result.output.subarray(-4800).some(b => b !== 0));
      assert.equal(fitAudio(result.output, {type: 'music', duration: seconds}).adjustment, 'none');
    }
    assert.throws(() => fitAudio(source.subarray(0, 2048), args), /WAV/);
  }
});

test('invalid input, missing credentials, cancellation and linked paths never submit', async t => {
  const {call, root, dir} = await setup(t);
  const calls = mockArk(t);
  for (const input of [{duration: 0}, {duration: 361}, {duration: NaN}, {duration: 0.0001},
    {duration: '2'}, {type: 'voice'}, {type: undefined}, {prompt: ' '}, {language: 'x!'}, {subtitles: 'yes'},
    {references: {}}, {prompt: 'x'.repeat(9999)}, {subtitles: true}, {language: 'zh'}]) {
    await assert.rejects(call({...args, ...input}), /音频|提示词|人声/);
  }
  await writeFile(join(dir, '.env'), 'AI_API_KEY=chat-only');
  await assert.rejects(call(), /AUDIO_API_KEY/);
  await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
  await assert.rejects(call(args, AbortSignal.abort()), {name: 'AbortError'});
  await symlink(dir, join(root, 'assets', 'audio-link'));
  await rm(join(root, 'assets', 'audio'), {recursive: true});
  await symlink(dir, join(root, 'assets', 'audio'));
  await assert.rejects(call(), /Links/);
  assert.equal(calls.length, 0);
});

test('Seed Audio request matches ModelArk and never persists its key or signed URL', async t => {
  const {dir, root, call} = await setup(t);
  await writeFile(join(dir, '.env'), 'BYTEPLUS_MODELARK_API_KEY=' + secret);
  const calls = mockArk(t);
  const result = await call();
  assert.equal(calls.length, 2);
  const [post, download] = calls;
  assert.equal(post.url, 'https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations');
  assert.equal(post.headers.authorization, 'Bearer ' + secret);
  assert.equal(post.redirect, 'error');
  assert.equal(download.url, media);
  assert.equal(download.headers, undefined);
  const body = JSON.parse(post.body);
  assert.equal(body.model, 'dola-seed-audio-1-5-261128');
  assert.equal(body.output_format, 'wav');
  assert.equal(body.audio_config.sample_rate, 48000);
  assert.match(body.content[0].text, /instrumental.*\n.*2 seconds.*\n明亮/);
  assert.equal(body.include, undefined);
  assert.deepEqual(JSON.parse(result.content[0].text), result.details);
  assert.doesNotMatch(JSON.stringify(result), /signature|offline-modelark|cdn\.example/);
  const {data} = result.details;
  assert.equal(data.adjustment, 'loop');
  assert.equal(data.duration_ms, 2000);
  assert.equal(data.source_duration_ms, 1000);
  assert.equal((await readFile(join(root, data.local_path))).length, data.size);
});

for (const [name, result, wav, expected] of [
  ['provider failure', () => new Response(secret, {status: 429}), null, /HTTP 429/],
  ['missing audio', {content: {audios: []}}, null, /解析/],
  ['private download', {content: {audios: [{url: 'https://private.test/a'}]}}, null, /下载/],
  ['insecure URL', {content: {audios: [{url: 'http://cdn.example.test/a'}]}}, null, /下载/],
  ['invalid WAV', response(), Buffer.from('<html>'), /WAV/],
]) {
  test(name + ' returns no artifact and never resubmits', async t => {
    const {dir, root, call} = await setup(t);
    await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
    const calls = mockArk(t, result, wav);
    await assert.rejects(call(), e => expected.test(e.message) && !e.message.includes(secret));
    assert.equal(calls.filter(c => c.method === 'POST').length, 1);
    assert.deepEqual(await readdir(join(root, 'assets/audio')), []);
  });
}

async function testSession(options, input = args, background) {
  const session = await createPiAgent({...options, modelEnv: {}, audioEnv: {}});
  // Replace the model's decisions only. Pi still validates and executes both tools.
  const agent = session.agent;
  let step = 0;
  agent.streamFunction = model => {
    const last = agent.state.messages.at(-1);
    const call = (name, input) => ({type: 'toolCall', id: 'test_' + step, name, arguments: input});
    step++;
    if (background && step === 2) background.id = last.details?.job_id;
    const part = background && step === 2 ? call('write',{path:'scene.txt',content:'animation'})
      : background && step === 3 ? call('await_audio',{job_id:background.id})
      : step === 1 ? call('generate_audio', input)
      : step === 2 && last.details?.data?.local_path
        ? call('present_files', {filepaths: [last.details.data.local_path, ...Object.values(last.details.data.subtitles ?? {})]})
        : {type: 'text', text: '离线联调完成，音源为测试信号。'};
    const message = {
      role: 'assistant', content: [part], api: model.api, provider: model.provider, model: model.id,
      stopReason: part.type === 'toolCall' ? 'toolUse' : 'stop', timestamp: Date.now(),
      usage: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0}},
    };
    return {
      async *[Symbol.asyncIterator]() { yield {type: 'done', message}; },
      result: async () => message,
    };
  };
  return session;
}

async function chatFixture(t, input = args, result, bytes) {
  const {dir} = await setup(t);
  await writeFile(join(dir, '.env'), 'AI_MODEL=offline\nAI_BASE_URL=http://localhost:1\nAI_API_KEY=test\nAUDIO_API_KEY=' + secret);
  const calls = mockArk(t, result, bytes);
  const api = await createChatApi(dir, opts => testSession(opts, input));
  const server = createServer(api);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {server.closeAllConnections(); server.close();});
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const chat = await (await fetch(base + 'chats', {
    method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({text: input.prompt}),
  })).json();
  const url = base + 'chats/' + chat.id;
  const events = await (await fetch(url + '/events')).text();
  assert.match(events, /generate_audio/);
  const {turns} = await (await fetch(url)).json();
  const [audioTool, delivery] = turns[0].parts;
  assert.equal(turns[0].status, 'done', turns[0].error);
  assert.equal(audioTool.status, 'done', audioTool.output);
  const data = JSON.parse(audioTool.output).data;
  const saved = await readFile(join(dir, '.pi-state/chats', chat.id + '.json'), 'utf8');
  assert.doesNotMatch(saved + events, /signature=secret|offline-modelark-key|cdn\.example/);
  assert.equal(audioTool.audio.durationMs, data.duration_ms);
  assert.equal(audioTool.files[0].preview, 'audio');
  assert.equal(audioTool.files[0].path, data.local_path);
  assert.equal(audioTool.audio.warning, !!data.warnings?.length);
  return {base, data, delivery, calls};
}

test('Pi → music → present_files → saved chat → seekable WAV', {timeout: 8000}, async t => {
  const {base, data, delivery, calls} = await chatFixture(t);
  assert.equal(delivery.files[0].path, data.local_path);
  assert.equal(delivery.files[0].preview, 'audio');
  const file = base + 'files?path=' + encodeURIComponent(data.local_path);
  const audio = await fetch(file + '&preview=1', {headers: {Range: 'bytes=0-43'}});
  assert.equal(audio.status, 206);
  assert.equal(audio.headers.get('content-type'), 'audio/wav');
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), tone(2).subarray(0, 44));
  assert.deepEqual(Buffer.from(await (await fetch(file)).arrayBuffer()), fitAudio(tone(1), args).output);
  assert.equal(calls.length, 2);
});

test('cancelling a submitted generation aborts the request without retry', async t => {
  const {dir, root, call} = await setup(t);
  await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
  const stop = new AbortController();
  const calls = mockArk(t, ({signal}) => {
    stop.abort();
    signal.throwIfAborted();
  });
  await assert.rejects(call(args, stop.signal), {name: 'AbortError'});
  assert.equal(calls.length, 1);
  assert.deepEqual(await readdir(join(root, 'assets/audio')), []);
});

test('Audio generation rejects unrelated model IDs before sending credentials', async t => {
  const {dir, call} = await setup(t);
  const calls = mockArk(t);
  await writeFile(join(dir, '.env'), 'AUDIO_MODEL=other-audio-model\nAUDIO_API_KEY=' + secret);
  await assert.rejects(call(), /Seed Audio 1\.5/);
  assert.equal(calls.length, 0);
});

for (const [message, expected] of [
  ['The API key is forbidden by IP whitelist setting.', /白名单/],
  ["The API key doesn't exist.", /未找到该密钥/],
]) {
  test('ModelArk 401 distinguishes ' + message + ' without exposing provider details', async t => {
    const {dir, call} = await setup(t);
    await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
    const calls = mockArk(t, () => Response.json({
      error: {code: 'AuthenticationError', message: message + ' ' + secret + ' clientIP: 192.0.2.1'},
    }, {status: 401}));
    await assert.rejects(call(), e => expected.test(e.message) && /HTTP 401/.test(e.message) &&
      !e.message.includes(secret) && !e.message.includes('192.0.2.1'));
    assert.equal(calls.length, 1);
  });
}

test('speech is never padded, looped, faded or truncated, including when duration is omitted', () => {
  const wav = tone(1.125);
  for (const duration of [undefined, 0.5, 2]) {
    const result = fitAudio(wav, {type: 'speech', duration});
    assert.deepEqual(result.output, wav);
    assert.equal(result.duration_ms, 1125);
    assert.equal(result.adjustment, 'none');
    assert.equal(result.requested_duration_ms, duration == null ? null : duration * 1000);
  }
});

test('one-shot effects and mixed audio preserve active tails and pad with digital silence', () => {
  const wav = tone(0.105, 1);
  for (const type of ['sfx', 'mixed']) {
    const padded = fitAudio(wav, {type, duration: 0.8});
    assert.equal(padded.adjustment, 'pad');
    assert.equal(padded.output.length, 44 + 38400 * 2);
    assert.deepEqual(padded.output.subarray(44, wav.length), wav.subarray(44));
    assert.ok(padded.output.subarray(wav.length).every(byte => byte === 0));
    assert.deepEqual(fitAudio(wav, {type, duration: 0.05}).output, wav);
    const shorter = fitAudio(padded.output, {type, duration: 0.105});
    assert.equal(shorter.adjustment, type === 'sfx' ? 'trim' : 'none');
    assert.deepEqual(shorter.output, type === 'sfx' ? wav : padded.output);
  }
});

test('ambience and music round fractional seconds to frames and retain natural length by default', () => {
  const wav = tone(0.5);
  for (const type of ['music', 'ambience']) {
    assert.deepEqual(fitAudio(wav, {type}).output, wav);
    for (const duration of [0.001, 0.10001, 0.84]) {
      const out = fitAudio(wav, {type, duration});
      assert.equal(out.output.length, 44 + Math.round(duration * 48000) * 4);
      assert.equal(out.duration_ms, Math.round(duration * 1000));
      assert.equal(out.adjustment, duration < 0.5 ? 'trim' : 'loop');
    }
  }
});

const srt = Buffer.from('1\r\n00:00:00,000 --> 00:00:00,500\r\n早安。\r\n\r\n2\r\n00:00:00,500 --> 00:00:01,000\r\n你好。\r\n');
const jsonl = Buffer.from('{"start":0,"end":500,"text":"早安。"}\n{"start":500,"end":1000,"text":"你好。"}\n');
const dialogue = {type: 'speech', language: 'zh', subtitles: true,
  prompt: '[0.0s:0.5s] 甲：「早安。」\n[0.5s:1.0s] 乙：「你好。」'};
function withSubtitles() {
  const result = response();
  result.content.subtitles = ['jsonl', 'srt'].map(format => ({format, url: media.replace('wav', format)}));
  return result;
}
const artifact = url => url.pathname.endsWith('.srt') ? srt : url.pathname.endsWith('.jsonl') ? jsonl : tone(1);

test('Pi → multilingual-capable dialogue with timing → persisted WAV, SRT and JSONL downloads', async t => {
  const {base, data, delivery, calls} = await chatFixture(t, dialogue, withSubtitles(), artifact);
  const body = JSON.parse(calls[0].body);
  assert.deepEqual(body.include, ['subtitles.srt', 'subtitles.jsonl']);
  const text = body.content[0].text;
  assert.match(text, /Dry speech only/);
  assert.match(text, /Spoken language: zh/);
  assert.doesNotMatch(text, /instrumental|Target duration/);
  assert.ok(text.endsWith(dialogue.prompt));
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(1).every(call => !call.headers));
  assert.equal(data.type, 'speech');
  assert.equal(data.requested_duration_ms, null);
  assert.equal(data.warnings, undefined);
  assert.deepEqual(delivery.files.map(f => f.mime_type), ['audio/wav', 'application/x-subrip', 'application/jsonl']);
  for (const [format, expected] of Object.entries({srt, jsonl})) {
    const path = data.subtitles[format];
    assert.equal(path, data.local_path.replace(/\.wav$/, '.' + format));
    const file = base + 'files?path=' + encodeURIComponent(path);
    assert.equal((await fetch(file + '&preview=1')).status, 415);
    const response = await fetch(file);
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected);
  }
});

test('mixed track with partial subtitle failure returns valid files and warning without retry', async t => {
  const result = withSubtitles();
  result.content.subtitles[0].url = 'https://private.test/result.jsonl?signature=secret';
  const {data, calls, delivery} = await chatFixture(t, {...dialogue, type: 'mixed', duration: 0.8}, result, artifact);
  assert.match(JSON.parse(calls[0].body).content[0].text, /Mix the requested.*\nTarget duration: 0.8 seconds/);
  assert.equal(data.duration_ms, 1000);
  assert.equal(data.requested_duration_ms, 800);
  assert.equal(data.adjustment, 'none');
  assert.equal(data.warnings.length, 2);
  assert.match(data.warnings.join(' '), /JSONL/);
  assert.deepEqual(Object.keys(data.subtitles), ['srt']);
  assert.equal(delivery.files.length, 2);
  assert.equal(calls.length, 3);
  assert.equal(calls.filter(c => c.method === 'POST').length, 1);
});

test('missing, malformed and unexpected subtitles are never delivered or followed blindly', async t => {
  const {dir, root, call} = await setup(t);
  await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
  const result = withSubtitles();
  result.content.subtitles.push({format: '../other', url: media});
  const calls = mockArk(t, result, url => url.pathname.endsWith('.wav') ? tone(1) : Buffer.from('<html>error</html>'));
  for (const count of [2, 0]) {
    result.content.subtitles.length = count;
    const {data} = (await call(dialogue)).details;
    assert.equal(data.subtitles, undefined);
    assert.equal(data.warnings.length, 2);
  }
  assert.equal(calls.length, 6);
  assert.ok((await readdir(join(root, 'assets/audio'))).every(path => path.endsWith('.wav')));
});

test('sfx and ambience use specific instructions and ignore unsolicited subtitles', async t => {
  const {dir, call} = await setup(t);
  await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
  const calls = mockArk(t, withSubtitles(), tone(0.4));
  for (const [type, prompt, instruction] of [['sfx', '响指', /Isolated sound effect/], ['ambience', '雨声', /continuous ambient/]]) {
    const {data} = (await call({type, prompt, duration: 0.8})).details;
    const payload = JSON.parse(calls.at(-2).body);
    assert.match(payload.content[0].text, instruction);
    assert.equal(payload.include, undefined);
    assert.equal(data.adjustment, type === 'sfx' ? 'pad' : 'loop');
    assert.ok(data.local_path.startsWith('assets/audio/' + type + '-'));
    assert.equal(data.duration_ms, 800);
    assert.equal(data.subtitles, undefined);
  }
  assert.equal(calls.length, 4);
});

test('60s+ continuous music caps upstream ModelArk duration hint at 28s and crossfade-loops to exact 60s WAV', async t => {
  const {dir, call} = await setup(t);
  await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
  const calls = mockArk(t, response(), tone(4));
  const {data} = (await call({type: 'music', prompt: '宏大电影管弦电子配乐', duration: 60})).details;
  const payload = JSON.parse(calls[0].body);
  assert.match(payload.content[0].text, /Target duration: 28 seconds\./);
  assert.equal(data.duration_ms, 60000);
  assert.equal(data.requested_duration_ms, 60000);
  assert.equal(data.adjustment, 'loop');
});

test('60s+ ambience proportionally scales [start:end] timecodes into 28s window to prevent HTTP 400', async t => {
  const {dir, call} = await setup(t);
  await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
  const calls = mockArk(t, response(), tone(4));
  const {data} = (await call({
    type: 'ambience',
    duration: 60,
    prompt: '[0s:30s] calm river water [30s:60s] evening wind fading softly',
  })).details;
  const text = JSON.parse(calls[0].body).content[0].text;
  assert.match(text, /Target duration: 28 seconds\./);
  assert.match(text, /\[0s:14s\].*\[14s:28s\]/);
  assert.equal(data.duration_ms, 60000);
});

test('cancellation during subtitle download leaves no artifacts and does not resubmit', async t => {
  const {dir, root, call} = await setup(t);
  await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
  const stop = new AbortController();
  const calls = mockArk(t, withSubtitles(), url => {
    if (url.pathname.endsWith('.srt')) stop.abort();
    return artifact(url);
  });
  await assert.rejects(call(dialogue, stop.signal), {name: 'AbortError'});
  assert.equal(calls.length, 3);
  assert.deepEqual(await readdir(join(root, 'assets/audio')), []);
});

test('generated audio survives a real video render with audible samples and a silent padded tail',
  {skip: !process.env.HF_SMOKE || process.platform !== 'darwin' || process.arch !== 'arm64'}, async t => {
    const {dir, root, call} = await setup(t);
    await writeFile(join(dir, '.env'), 'AUDIO_API_KEY=' + secret);
    mockArk(t);
    const {data} = (await call({type: 'mixed', duration: 2, prompt: '前一秒响起提示音，末尾留白'})).details;
    const tools = new Map(createTools(root).map(tool => [tool.name, tool]));
    const run = async (name, args) => (await tools.get(name).execute('test', args)).details;
    const hf = (action, args) => run('hyperframes', {action, ...args});
    const spec = {width: 640, height: 360, duration: 2};
    const {project, entry} = await hf('init', {project: 'audio', ...spec});
    await copyFile(join(root, data.local_path), join(root, project, 'assets/track.wav'));
    const file = join(root, entry);
    const html = (await readFile(file, 'utf8')).replace('<!-- scene -->',
      '<div id="box" class="clip" data-start="0" data-duration="2" data-track-index="0" style="background:blue;width:80px;height:80px"></div>' +
      '<audio id="track" class="clip" data-start="0" data-duration="2" data-track-index="1" src="assets/track.wav"></audio>')
      .replace('// animation', 'tl.to("#box", {x:400, duration:2}, 0);');
    await writeFile(file, html);
    const check = await hf('check', {project});
    assert.ok(check.ok, JSON.stringify(check));
    await hf('snapshot', {project, timestamps: [0.5]});
    await hf('assess', {project, assessment});
    const {path} = await hf('render', {project});
    const probe = await run('media_probe', {path, ...spec, fps: 30, silent: false});
    assert.ok(probe.ok, JSON.stringify(probe));
    await withRuntime(undefined, false, async ({job, encode}) => {
      const out = join(job, 'decoded.pcm');
      await encode(['-i', join(root, path), '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', out]);
      const pcm = await readFile(out);
      assert.ok(pcm.length >= 30000);
      const peak = start => {
        let max = 0;
        for (let i = start; i < start + 8000; i += 2) max = Math.max(max, Math.abs(pcm.readInt16LE(i)));
        return max;
      };
      assert.ok(peak(4000) > 100);
      assert.ok(peak(20000) < 10);
    });
  });

test('WAV conversion respects the actual sample rate and preserves 24-bit, 32-bit and float signal levels', () => {
  const values = [-32768, -17000, -1, 0, 1, 9000, 32767];
  for (const [bits, codec] of [[24, 1], [32, 1], [32, 3]]) {
    const bytes = bits / 8;
    const frames = 4410;
    const wav = Buffer.alloc(44 + frames * bytes);
    tone(0.1, 1).copy(wav, 0, 0, 44);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.writeUInt16LE(codec, 20);
    wav.writeUInt32LE(44100, 24);
    wav.writeUInt32LE(44100 * bytes, 28);
    wav.writeUInt16LE(bytes, 32);
    wav.writeUInt16LE(bits, 34);
    wav.writeUInt32LE(frames * bytes, 40);
    for (const [i, n] of values.entries()) {
      if (codec === 3) wav.writeFloatLE(n / 32768, 44 + i * bytes);
      else wav.writeIntLE(n * 2 ** (bits - 16), 44 + i * bytes, bytes);
    }
    const {output, duration_ms, sample_rate} = fitAudio(wav, {type: 'speech'});
    assert.equal(duration_ms, 100);
    assert.equal(sample_rate, 44100);
    assert.equal(output.readUInt16LE(34), 16);
    assert.deepEqual(values.map((_, i) => output.readInt16LE(44 + i * 2)), values);
    if (codec === 3) {
      wav.writeFloatLE(NaN, 44);
      assert.throws(() => fitAudio(wav, {type: 'speech'}), /WAV/);
    }
  }
});

test('background audio overlaps local edits and deduplicates until collection', async t=>{
  const {dir,root} = await setup(t);
  await writeFile(join(dir,'.env'),'AUDIO_API_KEY='+secret);
  const gate = Promise.withResolvers(), started = Promise.withResolvers();
  const calls = mockArk(t,async ()=>{started.resolve(); await gate.promise; return Response.json(response());});
  const tools = new Map(createTools(root,{audioEnv:{}}).map(t=>[t.name,t]));
  const run = (name,input)=> tools.get(name).execute('id',input);
  const input = {...args,background:true};
  const first = await run('generate_audio',input);
  await started.promise;
  const job_id = first.details.job_id;
  assert.equal((await run('generate_audio',input)).details.job_id,job_id);
  await run('write',{path:'note.txt',content:'ready'});
  assert.equal(await readFile(join(root,'note.txt'),'utf8'),'ready');
  gate.resolve();
  const result = await run('await_audio',{job_id});
  assert.equal(result.details.success,true);
  assert.equal(calls.length,2);
  const assets = await run('prepare_assets',{files:[{path:result.details.data.local_path,target:'music.wav'},{path:'../bad'}]});
  assert.equal(assets.details[0].streams[0].codec_name,'pcm_s16le');
  assert.ok(assets.details[1].error);
  const again = await run('prepare_assets',{files:[{path:'music.wav',target:'music.wav'}]});
  assert.equal(again.isError,true);
});

test('background failure is collected once and never retried',async t=>{
  const {dir,root} = await setup(t);
  await writeFile(join(dir,'.env'),'AUDIO_API_KEY='+secret);
  const calls = mockArk(t,()=>new Response('',{status:400}));
  const tools = new Map(createTools(root,{audioEnv:{}}).map(t=>[t.name,t]));
  const start = ()=>tools.get('generate_audio').execute('id',{...args,background:true});
  const {job_id} = (await start()).details;
  const answer = await tools.get('await_audio').execute('id',{job_id});
  assert.equal(answer.isError,true);
  assert.match(answer.details.error,/HTTP 400/);
  assert.equal((await start()).details.job_id,job_id);
  assert.equal(calls.length,1);
});

for (const cancel of [false,true]) test('Pi background audio '+(cancel?'cancels cleanly':'overlaps scene creation'),{timeout:5000},async t=>{
  const {dir,root} = await setup(t);
  await writeFile(join(dir,'.env'),'AI_MODEL=offline\nAI_BASE_URL=http://localhost:1\nAI_API_KEY=test\nAUDIO_API_KEY='+secret);
  const gate = Promise.withResolvers(), started = Promise.withResolvers(), waiting = Promise.withResolvers();
  const calls = mockArk(t,async ({signal})=>{
    signal.addEventListener('abort',()=>gate.reject(signal.reason),{once:true});
    started.resolve();
    await gate.promise;
    return Response.json(response());
  });
  const session = await testSession({projectDir:dir},{...args,background:true},{});
  t.after(()=>session.dispose());
  session.subscribe(e=>{
    if (e.type==='tool_execution_start' && e.toolName==='await_audio') waiting.resolve();
  });
  const work = session.prompt('offline');
  await Promise.all([started.promise,waiting.promise]);
  assert.equal(await readFile(join(root,'scene.txt'),'utf8'),'animation');
  if (cancel) await session.abort();
  else gate.resolve();
  await work;
  assert.equal(calls.length,cancel?1:2);
  if (cancel) assert.equal(calls[0].signal.aborted,true);
  else assert.equal(session.agent.state.messages.find(m=>m.toolName==='await_audio').details.success,true);
});

const assessment = {
  decision: 'pass', composition: '方块在左侧', depth: '背景无干扰', materials: '表面清楚',
  lighting: '轮廓可见', motion: '方块沿横轴平移', camera: '固定', narrative: '展示位移', sound: '合成音轨后另验有声段与静音尾段',
};
