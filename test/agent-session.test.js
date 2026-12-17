import test from 'node:test';
import assert from 'node:assert/strict';
import {link, mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {createServer} from 'node:http';
import {createPiAgent} from '../src/agent/agent-session.js';
import {planProgress} from '../src/shared/plan.js';

async function fixture(t) {
  const dir = await mkdtemp(join(import.meta.dirname, 'fixture-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const session = await createPiAgent({projectDir: dir, modelEnv: {}});
  t.after(() => session.dispose());
  const tools = Object.fromEntries(session.agent.state.tools.map(tool => [tool.name, tool]));
  const call = (name, args) => session.agent.state.tools.find(tool => tool.name === name).execute('test', args);
  return {dir, session, tools, call};
}

test('Pi starts without skills and ignores legacy directories even after reload', async t => {
  const {dir, session, call} = await fixture(t);
  assert.deepEqual(session.resourceLoader.getSkills().skills, []);
  const folder = join(dir, 'skills/hyperframes');
  await mkdir(folder, {recursive: true});
  const path = join(folder, 'SKILL.md');
  await writeFile(path, '---\nname: hyperframes\ndescription: stale description\n---\nprivate body');
  await session.reload();
  assert.deepEqual(session.resourceLoader.getSkills().skills, []);
  assert.doesNotMatch(session.systemPrompt, /available_skills|SKILL.md|stale description|private body/);
  await assert.rejects(call('read', {path}), /outside workspace/);
  await assert.rejects(call('write', {path, content:'bad'}), /outside workspace/);
});

test('Pi exposes only the project tools', async t => {
  const {session, tools} = await fixture(t);
  assert.equal(session.agent.toolExecution, 'parallel');
  assert.equal(tools.blender.executionMode, 'parallel');
  assert.deepEqual(Object.keys(tools).sort(), [
    'await_audio', 'bash', 'blender', 'edit', 'generate_audio', 'hyperframes', 'inspect_video', 'media_probe', 'prepare_assets', 'present_files', 'read', 'read_many', 'update_plan', 'write', 'write_many',
  ]);
  assert.deepEqual(Object.keys(tools.bash.parameters.properties), ['command', 'timeout']);
  assert.deepEqual(Object.keys(tools.edit.parameters.properties), ['path', 'edits']);
  assert.deepEqual(tools.present_files.parameters.required, ['filepaths']);
  assert.deepEqual(tools.update_plan.parameters.required, ['plan']);
});

test('Pi file tools preserve line numbers and reject ambiguous or fuzzy edits', async t => {
  const {call, dir} = await fixture(t);
  const path = 'drafts/text.txt';
  const content = 'same\n标题 “A”\nsame\n';
  await call('write', {path, content});
  for (const oldText of ['same', '标题 "A"', 'missing']) {
    await assert.rejects(call('edit', {path, edits: [{oldText, newText: 'X'}]}), /literal match/);
  }
  assert.equal(await readFile(join(dir, 'workspace', path), 'utf8'), content);
  await call('edit', {path, edits: [{oldText: '标题 “A”', newText: '标题 B'}]});
  const result = await call('read', {path, offset: 2, limit: 1});
  assert.match(result.content[0].text, /^标题 B/);
  assert.doesNotMatch(result.content[0].text, /same/);
});

test('reject paths outside the workspace and linked files', async t => {
  const {call, dir} = await fixture(t);
  const outside = join(dir, 'outside.txt');
  await writeFile(outside, 'original');
  await symlink(outside, join(dir, 'workspace', 'link.txt'));
  for (const path of ['../outside.txt', outside, 'link.txt']) {
    await assert.rejects(call('read', {path}), /outside workspace|Links/);
    await assert.rejects(call('write', {path, content: 'updated'}), /outside workspace|Links/);
    await assert.rejects(call('edit', {path, edits: [{oldText: 'original', newText: 'x'}]}), /outside workspace|Links/);
  }
  assert.equal(await readFile(outside, 'utf8'), 'original');
});

test('local Bash uses host commands, home and filesystem from the workspace', async t => {
  const {call, dir} = await fixture(t);
  const run = command => call('bash', {command, timeout: 4});
  await writeFile(join(dir, 'outside.txt'), 'original');
  const ok = await run('tr a-z A-Z < ../outside.txt > result.txt');
  assert.equal(ok.structuredContent.exit_code, 0);
  assert.equal(await readFile(join(dir, 'workspace/result.txt'), 'utf8'), 'ORIGINAL');
  const home = await run(`node -p "require('node:os').homedir()"`);
  assert.equal(home.structuredContent.output.trim(), homedir());
  const failed = await run('exit 7');
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent.exit_code, 7);
});

test('local Bash can access a local HTTP service without inheriting provider keys', async t => {
  const {call} = await fixture(t);
  const server = createServer((_req, res) => res.end('local-ok'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const command = `node -e "if (process.env.AI_API_KEY || process.env.AUDIO_API_KEY) process.exit(1); fetch('${url}').then(r => r.text()).then(console.log)"`;
  const result = await call('bash', {command, timeout: 5});
  assert.equal(result.structuredContent.output.trim(), 'local-ok');
});

test('Bash can probe, sample and archive local media', {skip: process.platform !== 'darwin' || process.arch !== 'arm64'}, async t => {
  const {call} = await fixture(t);
  const run = async command => {
    const {structuredContent: result} = await call('bash', {command, timeout: 10});
    assert.equal(result.exit_code, 0, result.output);
    return result.output.trim();
  };
  await run('ffmpeg -v error -f lavfi -i color=c=blue:s=320x180:r=10:d=1 -c:v libx264 sample.mp4');
  assert.equal(await run('ffprobe -v error -show_entries stream=width,height -of csv=p=0 sample.mp4'), '320,180');
  await run('ffmpeg -v error -ss 0.5 -i sample.mp4 -frames:v 1 frame.png');
  await run('zip -q frames.zip frame.png');
  assert.equal(await run('unzip -Z1 frames.zip'), 'frame.png');
});

test('present_files rejects empty input and preserves successes in a mixed batch', async t => {
  const {call} = await fixture(t);
  for (const filepaths of [undefined, [], 'note.txt', [''], ['  '], ['ok', null]]) {
    await assert.rejects(call('present_files', {filepaths}), /filepaths/);
  }
  await call('write', {path: 'note.unknown', content: '你好'});
  const result = await call('present_files', {filepaths: ['missing', './note.unknown']});
  assert.equal(result.isError, true);
  assert.equal(result.details.success, false);
  const [missing, file] = result.details.files;
  assert.deepEqual(missing, {status: 'error', error: '文件不存在'});
  assert.equal(file.path, 'note.unknown');
  assert.equal(file.mime_type, 'application/octet-stream');
  assert.equal(file.size, 6);
  assert.match(result.content[0].text, /1\/2/);
  assert.ok(result.content[0].text.includes(file.url));
});

test('present_files rejects traversal, absolute paths, directories and links without leaking paths', async t => {
  const {call, dir} = await fixture(t);
  const root = join(dir, 'workspace');
  const secret = join(dir, 'secret.txt');
  await writeFile(secret, 'private-data');
  await writeFile(join(root, 'local'), 'available');
  await mkdir(join(root, 'folder'));
  await symlink(secret, join(root, 'soft'));
  await symlink(dir, join(root, 'parent'));
  await link(secret, join(root, 'hard'));
  const filepaths = ['../secret.txt', secret, join(root, 'local'), 'folder', 'soft', 'parent/secret.txt',
    'hard', 'folder/../local', 'file\nname', 'bad\0path'];
  const result = await call('present_files', {filepaths});
  assert.equal(result.isError, true);
  assert.equal(result.details.files.length, filepaths.length);
  for (const file of result.details.files) {
    assert.equal(file.status, 'error');
    assert.ok(file.error && !file.url);
  }
  assert.ok(!JSON.stringify(result).includes(dir));
  assert.doesNotMatch(JSON.stringify(result), /private-data|secret\.txt/);
});

test('update_plan replays the four observed snapshots including a skipped active state', async t => {
  const {call} = await fixture(t);
  const steps = ['Inspect template runtime and tagline slots', 'Generate electronic BGM and configure tagline',
    'Check project and review preview frames', 'Render and verify final MP4 video'];
  for (const [completed, progress] of [[0, 1], [1, 2], [2, 3], [4, 4]]) {
    const plan = steps.map((step, i) => ({
      step, status: i < completed ? 'completed' : i === completed ? 'in_progress' : 'pending',
    }));
    const result = await call('update_plan', {plan});
    assert.deepEqual(result.content, [{type: 'text', text: 'Plan updated'}]);
    assert.deepEqual(result.details, {plan});
    assert.deepEqual(planProgress(result.details.plan), {
      current: plan[progress - 1], completed, progress, done: completed === 4,
    });
  }
});

test('update_plan trims descriptions, accepts pending-only plans and rejects invalid snapshots', async t => {
  const {call} = await fixture(t);
  const active = {step: 'a', status: 'in_progress'};
  const pending = {step: 'b', status: 'pending'};
  const result = await call('update_plan', {explanation: ' 准备 ', plan: [{...pending, step: ' b '}]});
  assert.deepEqual(result.details, {explanation: '准备', plan: [pending]});
  assert.deepEqual(planProgress(result.details.plan), {completed: 0, current: pending, progress: 0, done: false});
  for (const plan of [null, [], {}, [null], [{...active, step: '  '}], [{...active, status: 'complete'}],
    [active, {...active, step: 'b'}]]) {
    await assert.rejects(call('update_plan', {plan}), /plan|step|status|in_progress/);
  }
  await assert.rejects(call('update_plan', {explanation: 1, plan: [active]}), /explanation/);
});

test('offline Pi loop accepts tool calls and returns tool results across seven turns', async t => {
  const {session} = await fixture(t);
  const agent = session.agent;
  const steps = [
    ['hyperframes', {action: 'init', project: 'demo'}],
    ['write', {path: 'note.txt', content: 'before'}],
    ['edit', {path: 'note.txt', edits: [{oldText: 'before', newText: 'after'}]}],
    ['read', {path: 'note.txt'}],
    ['bash', {command: 'cat note.txt'}],
    ['present_files', {filepaths: ['note.txt']}],
    ['update_plan', {plan: [{step: '交付文稿', status: 'completed'}]}],
  ];
  // Exercise the actual Pi agent loop and executors, replacing only the provider stream.
  agent.state.model = session.modelRuntime.getModels('openai')[0];
  agent.getApiKey = () => 'offline';
  let index = 0;
  agent.streamFunction = model => {
    const step = steps[index++];
    const content = step ? [{type: 'toolCall', id: 'call_' + index, name: step[0], arguments: step[1]}]
      : [{type: 'text', text: 'done'}];
    const message = {
      role: 'assistant', content, api: model.api, provider: model.provider, model: model.id,
      stopReason: step ? 'toolUse' : 'stop', timestamp: Date.now(),
      usage: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0}},
    };
    return {
      async *[Symbol.asyncIterator]() { yield {type: 'done', message}; },
      result: async () => message,
    };
  };
  await agent.prompt('Run the seven steps');
  const results = agent.state.messages.filter(m => m.role === 'toolResult');
  assert.deepEqual(results.map(m => m.toolName), steps.map(s => s[0]));
  for (const r of results) assert.ok(!r.isError, r.content[0].text);
  assert.equal(results[4].content[0].text.trim(), 'after');
  assert.equal(results[5].details.files[0].size, 5);
  assert.deepEqual(results[6].details, steps[6][1]);
  assert.match(results[5].content[0].text, /\/api\/files\?path=note.txt/);
  assert.equal(agent.state.messages.at(-1).content[0].text, 'done');
});

test('parallel reads preserve input order and per-item errors',async t=>{
  const {tools,call} = await fixture(t);
  assert.equal(tools.read.executionMode,'parallel');
  await call('write',{path:'note',content:'value'});
  const batch = await call('read_many',{files:[{path:'note'},{path:'../bad'},{path:'note'}]});
  assert.equal(batch.isError,true);
  assert.match(batch.content[1].text,/value/);
  assert.match(batch.content[3].text,/outside/);
  assert.match(batch.content[5].text,/value/);
});

test('batch writes preflight aliases and preserve unrelated files',async t=>{
  const {call} = await fixture(t);
  const files = [{path:'a',content:'A'},{path:'b',content:'B'}];
  assert.equal((await call('write_many',{files})).isError,false);
  await assert.rejects(call('write_many',{files:[files[0],{path:'./a',content:'overwrite'}]}),/重复/);
  assert.equal((await call('read',{path:'a'})).content[0].text,'A');
  assert.equal((await call('read',{path:'b'})).content[0].text,'B');
});
