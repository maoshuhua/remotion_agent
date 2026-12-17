import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {createPiAgent} from '../src/agent/agent-session.js';
import {createChatApi} from '../src/http/chat-api.js';
import {latestPlan} from '../src/shared/plan.js';

const initial = [{step: '制作文稿', status: 'in_progress'}, {step: '交付文稿', status: 'pending'}];
const complete = initial.map(item => ({...item, status: 'completed'}));
const call = (name, args) => ({name, arguments: JSON.stringify(args)});
const plan = steps => call('update_plan', {plan: steps});
const write = call('write', {path: 'note.txt', content: '已完成文稿'});
const deliver = call('present_files', {filepaths: ['note.txt']});

// Exercise the real session, tool execution, SSE and persisted history with a scripted gateway.
async function fixture(t, script) {
  const dir = await mkdtemp(join(import.meta.dirname, 'plan-fixture-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  async function serve(handler) {
    const server = createServer(handler);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {server.closeAllConnections(); server.close();});
    return 'http://127.0.0.1:' + server.address().port;
  }
  const requests = [];
  const gateway = await serve(async (req, res) => {
    let json = '';
    req.setEncoding('utf8'); // A multibyte tool description can span HTTP chunks.
    for await (const chunk of req) json += chunk;
    const body = JSON.parse(json);
    if (body.tools?.length) requests.push(body);
    const i = requests.length;
    const response = body.tools?.length ? script[i - 1] ?? 'unexpected' : '摘要故意不保留步骤';
    if (typeof response === 'function') return response();
    const delta = response.truncated ? {content: '准备开始写入'} : typeof response === 'string' ? {content: response}
      : {tool_calls: [{index: 0, id: 'call_' + i, type: 'function', function: response}]};
    const chunk = {id: 'test' + i, object: 'chat.completion.chunk', created: 1, model: 'test',
      choices: [{index: 0, delta: {role: 'assistant', ...delta}, finish_reason: response.truncated ? 'length' : delta.content ? 'stop' : 'tool_calls'}]};
    if (response.arguments?.length > 80000) {
      chunk.usage = {prompt_tokens: 100000, completion_tokens: 24000, total_tokens: 124000};
    } else if (!body.tools?.length) {
      chunk.usage = {prompt_tokens: 200, completion_tokens: 20, total_tokens: 220};
    }
    res.writeHead(200, {'content-type': 'text/event-stream'});
    res.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
  });
  await writeFile(join(dir, '.env'), 'AI_MODEL=test\nAI_AUTH_MODE=none\nAI_BASE_URL=' + gateway);
  const base = await serve(await createChatApi(dir, opts => createPiAgent({...opts, modelEnv: {}, audioEnv: {}}))) + '/api/chats';
  async function run(id, onStart, text = '测试') {
    const chat = await (await fetch(id ? base + '/' + id : base, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({text}),
    })).json();
    const stream = await fetch(base + '/' + chat.id + '/events');
    await onStart?.(base + '/' + chat.id);
    const events = await stream.text();
    const saved = JSON.parse(await readFile(join(dir, '.pi-state/chats', chat.id + '.json')));
    const turn = saved.turns.at(-1);
    assert.equal(turn.status, onStart ? 'stopped' : 'done', turn.error);
    const live = JSON.parse(events.trim().split('\n').at(-1).slice(6));
    assert.deepEqual(live.parts, turn.parts);
    return {turn, id: chat.id, entries: saved.entries};
  }
  return {run, requests, dir};
}

test('one plan-only review reconciles missed delivery progress without repeating work', async t => {
  const {run, requests} = await fixture(t, [plan(initial), write, deliver, '已交付', plan(complete), '新一轮']);
  const {turn, id} = await run();
  assert.equal(requests.length, 5);
  assert.match(JSON.stringify(requests[3].messages.at(-1)), /本轮最新计划/);
  assert.deepEqual(requests[4].tools, requests[3].tools);
  assert.match(JSON.stringify(requests[4].messages.at(-1)), /仅核对本轮计划/);
  assert.deepEqual(latestPlan(turn).plan, complete);
  assert.deepEqual(turn.parts.map(p => p.name ?? p.text), ['update_plan','write','present_files','已交付','update_plan']);
  const next = await run(id);
  assert.equal(requests.length, 6);
  assert.doesNotMatch(JSON.stringify(requests[5].messages), /仅核对本轮计划|本轮最新计划/);
  assert.equal(latestPlan(next.turn), undefined);
});

test('generate_audio triggers a plan check even if the audio key is missing', async t => {
  const audio = call('generate_audio', {type: 'speech', prompt: '旁白：「早安。」'});
  const {run, requests} = await fixture(t, [plan(initial), audio, '音频配置缺失', plan(initial)]);
  const {turn} = await run();
  assert.equal(turn.parts[1].name, 'generate_audio');
  assert.equal(turn.parts[1].status, 'error');
  assert.match(turn.parts[1].output, /AUDIO_API_KEY/);
  assert.match(JSON.stringify(requests[2].messages.at(-1)), /本轮最新计划/);
  assert.equal(turn.parts.filter(p => p.name === 'generate_audio').length, 1);
  assert.deepEqual(latestPlan(turn).plan, initial);
});

test('completed plan needs no extra model request', async t => {
  const {run, requests} = await fixture(t, [plan(initial), write, deliver, plan(complete), '结束']);
  assert.deepEqual(latestPlan((await run()).turn).plan, complete);
  assert.equal(requests.length, 5);
});

test('stopping during execution skips review and retains the active step', {timeout: 6000}, async t => {
  const waiting = Promise.withResolvers();
  const {run, requests} = await fixture(t, [plan(initial), waiting.resolve]);
  const {turn} = await run(undefined, async url => {
    await waiting.promise;
    const stop = await fetch(url + '/stop', {method: 'POST', headers: {'Content-Type': 'application/json'}, body:'{}'});
    assert.equal(stop.status, 200);
  });
  assert.equal(requests.length, 2);
  assert.deepEqual(latestPlan(turn).plan, initial);
});

test('a review can record partial progress without marking failed delivery complete', async t => {
  const partial = [complete[0], {step: initial[1].step, status:'in_progress'}];
  const missing = call('present_files', {filepaths: ['note.txt','missing.txt']});
  const {run, requests} = await fixture(t, [plan(initial), write, missing, '部分交付', plan(partial)]);
  const {turn} = await run();
  assert.equal(requests.length, 5);
  assert.deepEqual(latestPlan(turn).plan, partial);
});

test('review persists explicit exception states through the tool, stream and history', async t => {
  const steps = ['timed_out', 'failed', 'blocked'].map((status, i) => ({step: '任务' + i, status}));
  const pending = steps.map(item => ({...item, status: 'pending'}));
  const explanation = '音频生成超时，导出失败，交付受阻';
  const review = call('update_plan', {plan: steps, explanation});
  const {run} = await fixture(t, [plan(pending), '未完成', review]);
  const {turn} = await run();
  assert.deepEqual(latestPlan(turn).plan, steps);
  assert.equal(latestPlan(turn).explanation, explanation);
});

test('Pi restores the latest snapshot after two automatic compactions, then stops reminding', async t => {
  // Force the previous plan outside the 20k-token retained tail of each compaction.
  const longWrite = call('write', {path: 'long.txt', content: 'x'.repeat(96000)});
  const revised = [complete[0], {step: '核对字数', status: 'in_progress'}];
  const final = revised.map(item => ({...item, status: 'completed'}));
  const {run, requests} = await fixture(t, [plan(initial), longWrite, plan(revised), longWrite, plan(final), '结束']);
  const {turn, entries} = await run();
  assert.equal(entries.filter(entry => entry.type === 'compaction').length, 2);
  assert.equal(turn.usage.compactionTokens, 440);
  assert.equal(turn.usage.totalTokens, 248440);
  for (const [i, expected] of [[2, initial], [4, revised]]) {
    const messages = requests[i].messages;
    assert.match(JSON.stringify(messages), /摘要故意不保留步骤/);
    assert.ok(messages.at(-1).content.includes(JSON.stringify(expected)));
    assert.ok(!messages.some(m => m.tool_calls?.some(c => c.function.name === 'update_plan')));
  }
  assert.doesNotMatch(JSON.stringify(requests[5].messages), /本轮最新计划/);
  assert.deepEqual(latestPlan(turn).plan, final);
});

for (const [name, response] of [
  ['uncooperative model', '重复回答'],
  ['attempted side effect', write],
  ['false completion', plan(complete)],
  ['deleted pending step', plan(complete.slice(0,1))],
  ['invalid status', plan(initial.map(i => ({...i, status:'in_progress'})))],
]) {
  test('failed delivery retains unfinished plan after bounded review: ' + name, async t => {
    const {run, requests, dir} = await fixture(t, [plan(initial), deliver, '缺少文件', response]);
    const {turn} = await run();
    assert.equal(requests.length, 4);
    assert.deepEqual(latestPlan(turn).plan, initial);
    assert.deepEqual(turn.parts.filter(p => p.type === 'text').map(p => p.text), ['缺少文件']);
    await assert.rejects(readFile(join(dir, 'workspace/note.txt')), {code: 'ENOENT'});
  });
}

test('video delivery guard prevents premature text stop after hyperframes prepare until MP4 is delivered', async t => {
  const prep = call('hyperframes', {action: 'prepare', project: 'guard', width: 640, height: 360, duration: 2});
  const movie = call('bash', {command: 'ffmpeg -v error -f lavfi -i color=c=blue:s=640x360:r=24:d=2 -c:v libx264 custom-final.mp4'});
  const probe = call('media_probe', {path:'custom-final.mp4',width:640,height:360,duration:2,fps:24,silent:true});
  const presentMp4 = call('present_files', {filepaths: ['custom-final.mp4']});
  const {run, requests} = await fixture(t, [
    plan(initial),
    prep,
    '我已创建工程，接下来准备交付',
    movie,
    probe,
    presentMp4,
    '成片已正式交付',
    plan(complete),
  ]);
  const {turn} = await run(undefined, undefined, '制作视频，交付 MP4');
  assert.equal(turn.status, 'done', turn.error);
  assert.equal(requests.length, 8);
  assert.match(JSON.stringify(requests[3].messages.at(-1)), /尚未通过 present_files 交付经过验收的 MP4 成片/);
  assert.ok(turn.parts.some(p => p.name === 'present_files' && p.files?.[0]?.path === 'custom-final.mp4'));
  assert.deepEqual(latestPlan(turn).plan, complete);
});

test('an explicit project-only request ends after creation without asking for MP4', async t => {
  const init = call('hyperframes', {action:'init', project:'draft', width:640, height:360, duration:2});
  const {run,requests} = await fixture(t,[init,'工程已创建']);
  const {turn} = await run(undefined, undefined, '只创建可编辑工程，不导出视频');
  assert.equal(turn.parts[0].status,'done');
  assert.equal(requests.length,2);
});

test('ordinary plan updates cannot clear a failed receipt by marking it complete', async t => {
  const {run} = await fixture(t,[plan(initial),deliver,plan(complete),'未交付',plan(initial)]);
  const {turn} = await run();
  assert.deepEqual(latestPlan(turn).plan,initial);
  assert.ok(!turn.parts.some(p => p.plan?.every(i => i.status === 'completed')));
});

test('a truncated video turn resumes once after project creation, with no unbounded retries', async t => {
  const init=call('hyperframes',{action:'init',project:'short',width:640,height:360,duration:3});
  const {run,requests}=await fixture(t,[init,{truncated:true},{truncated:true}]);
  await run(undefined,undefined,'请做一支视频');
  assert.equal(requests.length,3);
  assert.match(JSON.stringify(requests[2].messages.at(-1)),/长度上限/);
});

test('a length stop after the project can recover and deliver once via a real media probe', async t => {
  const init = call('hyperframes',{action:'init',project:'resume',width:320,height:180,duration:1});
  const movie = call('bash',{command:'ffmpeg -v error -f lavfi -i color=c=blue:s=320x180:r=24:d=1 -c:v libx264 video.mp4'});
  const probe = call('media_probe',{path:'video.mp4',width:320,height:180,duration:1,fps:24,silent:true});
  const present = call('present_files',{filepaths:['video.mp4']});
  const {run,requests} = await fixture(t,[init,{truncated:true},movie,probe,present,'完成']);
  const {turn} = await run(undefined,undefined,'无需确认，直接生成视频');
  assert.equal(requests.length,6);
  assert.equal(turn.parts.filter(p=>p.name==='present_files' && p.files?.[0]?.path==='video.mp4').length,1);
  assert.doesNotMatch(JSON.stringify(requests[3].messages),/上次输出达到长度上限/);
});
