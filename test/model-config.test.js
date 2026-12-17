import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {readModelConfig} from '../src/agent/model-config.js';
import {createPiAgent} from '../src/agent/agent-session.js';
import {createChatApi} from '../src/http/chat-api.js';

async function makeProject(t) {
  const dir = await mkdtemp(join(import.meta.dirname, 'model-fixture-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const projectDir = join(dir, 'remotion_agent');
  await mkdir(projectDir);
  return {projectDir, file: join(projectDir, '.env')};
}

test('Pavo frontend-only config is not a model provider', async t => {
  const {projectDir, file} = await makeProject(t);
  await writeFile(file, 'PAVO_API_BASE_URL=http://localhost:8200\nPAVO_ACCESS_TOKEN=not-a-model-key');
  assert.equal(await readModelConfig(projectDir, {}), null);
  await assert.rejects(readModelConfig(projectDir, {AI_MODEL: 'example', AI_BASE_URL: 'https://example.org/v1'}), /AI_API_KEY/);
  await assert.rejects(readModelConfig(projectDir, {AI_ENV_FILE: file}), /AI_MODEL/);
});

test('generic names support vision and medium reasoning without mixing credentials', async t => {
  const {projectDir, file} = await makeProject(t);
  await writeFile(file, 'AI_MODEL=gpt-6.1-sol\nAI_API_KEY=test-only\nAI_BASE_URL=https://example.com/sa/v1/\nAI_SUPPORTS_VISION=true\nAI_REASONING_EFFORT=medium');
  const cfg = await readModelConfig(projectDir, {});
  assert.equal(cfg.baseUrl, 'https://example.com/sa/v1');
  assert.equal(cfg.id, 'gpt-6.1-sol');
  assert.equal(cfg.vision, true);
  assert.equal(cfg.effort, 'medium');
  await assert.rejects(readModelConfig(projectDir, {AI_BASE_URL:'https://other.example',AI_MODEL:'another'}), /AI_API_KEY/);
  await writeFile(file, 'CANVAS_AI_MODEL=old\nCANVAS_AI_BASE_URL=https://legacy.example/v1\nCANVAS_AI_KEY=legacy-test');
  assert.equal((await readModelConfig(projectDir, {AI_ENV_FILE:file})).id, 'old');
});

for (const auth of ['bearer','none']) {
  test('Model gateway ' + auth + ' sends a real Pi request and handles a read call', {timeout: 12000}, async t => {
    const {projectDir, file} = await makeProject(t);
    const requests = [];
    const server = createServer(async (req, res) => {
      let json = '';
      for await (const chunk of req) json += chunk;
      requests.push({path: req.url, auth: req.headers.authorization, body: JSON.parse(json)});
      const first = requests.length === 1;
      const delta = first
        ? {role: 'assistant', tool_calls: [{index: 0, id: 'test_read', type: 'function',
            function: {name: 'read', arguments: '{"path":"hello.txt"}'}},
          {index: 1, id:'test_second',type:'function',function:{name:'read',arguments:'{"path":"second.txt"}'}}]}
        : {role: 'assistant', content: 'verified'};
      res.writeHead(200, {'content-type':'text/event-stream'});
      const chunk = (delta, finish_reason) => 'data: ' + JSON.stringify({
        id: 'test', object: 'chat.completion.chunk', created: 100,
        model: 'deepseek-local', choices: [{index: 0, delta, finish_reason}],
      }) + '\n\n';
      res.end(chunk(delta, null) + chunk({}, first ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {server.closeAllConnections(); server.close();});
    await writeFile(file, [
      'AI_MODEL=deepseek-local',
      'AI_BASE_URL=http://127.0.0.1:' + server.address().port + '/v1/',
      'AI_AUTH_MODE=' + auth, 'AI_API_KEY=local-test-only',
      'AI_TEMPERATURE=0.35','AI_MAX_OUTPUT_TOKENS=2048',
      'AI_REASONING_EFFORT=none','AI_SUPPORTS_VISION=true',
    ].join('\n'));
    const session = await createPiAgent({projectDir, modelEnv: {}, effort: 'high'});
    assert.equal(session.agent.state.thinkingLevel, 'off');
    t.after(() => session.dispose());
    assert.equal(session.model.id, 'deepseek-local');
    assert.deepEqual(session.model.input, ['text', 'image']);
    await writeFile(join(projectDir, 'workspace/hello.txt'), 'tool-verified');
    await writeFile(join(projectDir,'workspace/second.txt'),'second-verified');
    await session.prompt('read hello.txt');
    const last = session.agent.state.messages.at(-1);
    assert.equal(last.content[0]?.text, 'verified', last.errorMessage);
    assert.equal(requests.length, 2);
    for (const {auth: header, path, body} of requests) {
      assert.equal(path, '/v1/chat/completions');
      assert.equal(header, auth === 'bearer' ? 'Bearer local-test-only' : undefined);
      assert.equal(body.model, 'deepseek-local');
      const system = body.messages.filter(message => message.role === 'system');
      assert.equal(system.length, 1);
      assert.match(system[0].content, /^# 角色\s+你是动效智能体/);
      assert.doesNotMatch(system[0].content, /activate_skill|<available_skills>/);
      assert.doesNotMatch(system[0].content, /\{\{AVAILABLE_SKILLS\}\}/);
      assert.match(system[0].content, /<model>\s+当前使用的模型是 deepseek-local，由 model-gateway 提供。/);
      assert.doesNotMatch(system[0].content, /You are powered by the model/);
      assert.ok(system[0].content.includes(join(projectDir, 'workspace')));
      assert.equal(body.temperature, 0.35);
      assert.equal(body.max_tokens, 2048);
      assert.equal(body.reasoning_effort, 'none');
      assert.deepEqual(body.thinking, {type: 'disabled'});
      assert.deepEqual(body.tools.map(t => t.function.name).sort(),
        ['await_audio', 'bash', 'blender', 'edit', 'generate_audio', 'hyperframes', 'inspect_video', 'media_probe', 'prepare_assets', 'present_files', 'read', 'read_many', 'update_plan', 'write', 'write_many']);
      assert.match(system[0].content, /逐镜头选择制作方式/);
      const blender = body.tools.find(tool => tool.function.name === 'blender');
      assert.match(system[0].content, /正式渲染优先 EEVEE 16 采样/);
      assert.match(blender.function.description, /普通金属反光.*EEVEE 16/);
      assert.deepEqual(blender.function.parameters.properties.cyclesReason.enum,
        ['indirect_light', 'multiple_reflections', 'complex_refraction', 'user_request']);
      assert.deepEqual(blender.function.parameters.properties.action.anyOf.map(option => option.const),
        ['doctor', 'build', 'preview', 'preview_range', 'assess', 'render']);
      const hf = body.tools.find(tool => tool.function.name === 'hyperframes');
      assert.deepEqual(hf.function.parameters.properties.assessment, blender.function.parameters.properties.assessment);
      assert.match(system[0].content, /两种真正不同的构图/);
      assert.match(system[0].content, /preview_range/);
      const audio = body.tools.find(tool => tool.function.name === 'generate_audio');
      assert.deepEqual(audio.function.parameters.required.sort(), ['prompt', 'type']);
      const props = audio.function.parameters.properties;
      assert.deepEqual(props.type.enum, ['music', 'speech', 'sfx', 'ambience', 'mixed']);
      assert.equal(props.duration.type, 'number');
      assert.equal(props.subtitles.type, 'boolean');
      assert.match(system[0].content, /generate_audio/);
      assert.doesNotMatch(system[0].content, /motion_generate_bgm/);
      const plan = body.tools.find(tool => tool.function.name === 'update_plan');
      assert.deepEqual(plan.function.parameters.properties.plan.items.required.sort(), ['status', 'step']);
      const delivery = body.tools.find(tool => tool.function.name === 'present_files');
      assert.equal(delivery.function.parameters.properties.filepaths.items.type, 'string');
      assert.equal(body.parallel_tool_calls, true);
    }
    assert.match(JSON.stringify(requests[1].body.messages), /tool-verified/);
    assert.match(JSON.stringify(requests[1].body.messages), /second-verified/);
    const creds = await readFile(join(projectDir, '.pi-state/auth.json'), 'utf8');
    assert.ok(!creds.includes('local-test-only'));
  });
}

test('Web keeps /skill:name literal and omits stale instructions from resumed model context', async t => {
  const {projectDir, file} = await makeProject(t);
  const skillDir = join(projectDir, 'skills', 'manual');
  await mkdir(skillDir, {recursive:true});
  await writeFile(join(skillDir, 'SKILL.md'),
    '---\nname: manual\ndescription: manual only\ndisable-model-invocation: true\n---\n只做检查。');
  let payload;
  const gateway = createServer(async (req, res) => {
    let json = '';
    for await (const chunk of req) json += chunk;
    payload = JSON.parse(json);
    const chunk = {id: 'test', object: 'chat.completion.chunk', created: 1, model: 'test',
      choices: [{index: 0, delta: {role: 'assistant', content: '完成'}, finish_reason: 'stop'}]};
    res.writeHead(200, {'content-type': 'text/event-stream'});
    res.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
  t.after(() => {gateway.closeAllConnections(); gateway.close();});
  await writeFile(file, 'AI_MODEL=test\nAI_AUTH_MODE=none\nAI_BASE_URL=http://127.0.0.1:' + gateway.address().port);
  const api = await createChatApi(projectDir, opts => createPiAgent({...opts, modelEnv: {}}));
  const server = createServer(api);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {server.closeAllConnections(); server.close();});
  const url = 'http://127.0.0.1:' + server.address().port + '/api/chats';
  const text = '/skill:manual 汇总目录';
  const chat = await (await fetch(url, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({text}),
  })).json();
  await (await fetch(url + '/' + chat.id + '/events')).text();
  const [turn] = (await (await fetch(url + '/' + chat.id)).json()).turns;
  assert.equal(turn.status, 'done', turn.error);
  assert.equal(turn.text, text);
  assert.doesNotMatch(payload.messages[0].content, /manual only|只做检查|activate_skill|<available_skills>/);
  const user = payload.messages.find(m => m.role === 'user');
  const content = typeof user.content === 'string' ? user.content : user.content[0].text;
  assert.equal(content, text);
  assert.match(payload.messages[0].content, /<video_settings>[\s\S]*智能比例[\s\S]*智能时长/);
  const followup = url + '/' + chat.id;
  await fetch(followup, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({text:'继续', generationArgs:{aspectRatio:'3:4', durationMs:17000}}),
  });
  await (await fetch(followup + '/events')).text();
  assert.match(payload.messages[0].content, /固定画面比例 3:4[\s\S]*固定总时长 17 秒/);
  assert.doesNotMatch(payload.messages[0].content, /智能比例|智能时长/);
  const prior = await createPiAgent({projectDir, modelEnv: {}});
  t.after(() => prior.dispose());
  const manager = prior.sessionManager;
  const path = join(skillDir, 'SKILL.md');
  manager.appendMessage({role:'user', content:'<skill name="manual" location="' + path +
    '">\nold rules\n</skill>\n\nkeep user brief', timestamp:1});
  manager.appendMessage({role:'assistant', content:[{type:'toolCall', id:'legacy', name:'read', arguments:{path}}],
    api:'openai-completions', provider:'model-gateway', model:'test', stopReason:'toolUse', timestamp:2});
  manager.appendMessage({role:'toolResult', toolCallId:'legacy',toolName:'read',
    content:[{type:'text',text:'stale tool instructions'}],isError:false,timestamp:3});
  const retired = join(projectDir, 'prompts', 'old', 'SKILL.md');
  const files = [{path: retired}, {path: 'project.txt'}];
  manager.appendMessage({role:'assistant', content:[{type:'toolCall', id:'batch', name:'read_many', arguments:{files}}],
    api:'openai-completions', provider:'model-gateway', model:'test', stopReason:'toolUse', timestamp:3});
  manager.appendMessage({role:'toolResult', toolCallId:'batch',toolName:'read_many',
    content:files.flatMap(({path}, i) => [
      {type:'text', text:JSON.stringify({index:i + 1, path})},
      {type:'text', text:i ? 'keep project notes' : 'removed batch instructions'},
    ]),isError:false,timestamp:3});
  manager.appendMessage({role:'assistant', content:[{type:'toolCall', id:'old_music', name:'motion_generate_bgm',
    arguments:{prompt:'钢琴',duration:12,language:'ZH'}}],
    api:'openai-completions', provider:'model-gateway', model:'test', stopReason:'toolUse', timestamp:4});
  manager.appendMessage({role:'toolResult', toolCallId:'old_music', toolName:'motion_generate_bgm',
    content:[{type:'text',text:'{"data":{"local_path":"assets/audio/existing.wav"}}'}],isError:false,timestamp:5});
  const entries = [manager.getHeader(), ...manager.getEntries()];
  const resumed = await createPiAgent({projectDir, entries, modelEnv:{}, forms:true});
  t.after(() => resumed.dispose());
  await resumed.prompt('continue here');
  const sent = JSON.stringify(payload.messages);
  assert.match(sent, /continue here/);
  assert.match(sent, /keep user brief/);
  assert.match(sent, /keep project notes/);
  assert.doesNotMatch(sent, /old rules|stale tool instructions|removed batch instructions|motion_generate_bgm/);
  const music = payload.messages.flatMap(m => m.tool_calls ?? []).find(c => c.function.name === 'generate_audio');
  assert.deepEqual(JSON.parse(music.function.arguments), {type:'music', prompt:'钢琴', duration:12});
  assert.match(sent, /existing\.wav/);
  assert.match(JSON.stringify(resumed.sessionManager.getEntries()), /motion_generate_bgm/);
  assert.match(JSON.stringify(resumed.sessionManager.getEntries()), /stale tool instructions/);
});

test('Web sends actual attachment pixels through Pi with the question next to the image', {
  skip: process.platform !== 'darwin',
}, async (t) => {
  const { projectDir, file } = await makeProject(t);
  let payload;
  const gateway = createServer(async (req, res) => {
    let json = '';
    for await (const chunk of req) json += chunk;
    payload = JSON.parse(json);
    const chunk = { id: 'vision', object: 'chat.completion.chunk', created: 1, model: 'test',
      choices: [{ index: 0, delta: { role: 'assistant', content: '收到' }, finish_reason: 'stop' }] };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify(chunk) + '\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => gateway.listen(0, '127.0.0.1', resolve));
  t.after(() => { gateway.closeAllConnections(); gateway.close(); });
  await writeFile(file, 'AI_MODEL=test\nAI_AUTH_MODE=none\nAI_SUPPORTS_VISION=true\nAI_BASE_URL=http://127.0.0.1:' + gateway.address().port);
  const api = await createChatApi(projectDir, opts => createPiAgent({ ...opts, modelEnv: {} }));
  const server = createServer(api);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  // A small opaque RGB image should keep lossless PNG pixels, even without alpha.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAFUlEQVR4nGP4w8BAEiJN9aiGEaQBANoDvQHci1GoAAAAAElFTkSuQmCC', 'base64');
  const image = await (await fetch(base + 'images?name=sample.png', {
    method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: png,
  })).json();
  const text = '附图中是什么颜色？';
  const chat = await (await fetch(base + 'chats', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, images: [{ id: image.id }] }),
  })).json();
  await (await fetch(base + 'chats/' + chat.id + '/events')).text();
  const content = payload.messages.find(message => message.role === 'user').content;
  assert.deepEqual(content.map(part => part.type), ['text', 'image_url']);
  assert.ok(content[0].text.includes(image.path));
  assert.ok(content[0].text.endsWith(text));
  const preview = await readFile(join(projectDir, 'workspace', image.thumbnail));
  assert.equal(content[1].image_url.url, 'data:image/png;base64,' + preview.toString('base64'));
});

test('Pi switches reasoning at file, creative and delivery boundaries', {timeout:10000}, async t=>{
  const {projectDir} = await makeProject(t);
  const requests = [];
  const plan = (phase,step)=>['update_plan',{phase,plan:[{step,status:'in_progress'}]}];
  const steps = [plan('files','复制素材'),['bash',{command:'mkdir assets'}],
    plan('creative','编写动画'),['write',{path:'scene.txt',content:'scene'}],
    plan('delivery','交付'),['present_files',{filepaths:['scene.txt']}],
    ['update_plan',{plan:[{step:'交付',status:'completed'}]}]];
  const server = createServer(async(req,res)=>{
    let json='';
    for await(const chunk of req) json+=chunk;
    const step=steps[requests.length];
    requests.push(JSON.parse(json));
    const delta=step?{role:'assistant',tool_calls:[{index:0,id:'step_'+requests.length,type:'function',
      function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{role:'assistant',content:'done'};
    const emit=(delta,finish_reason)=>'data: '+JSON.stringify({id:'reply',model:'deepseek-local',object:'chat.completion.chunk',created:100,
      choices:[{index:0,delta,finish_reason}]})+'\n\n';
    res.writeHead(200,{'content-type':'text/event-stream'});
    res.end(emit(delta,null)+emit({},step?'tool_calls':'stop')+'data: [DONE]\n\n');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const session=await createPiAgent({projectDir,modelEnv:{AI_MODEL:'deepseek-local',AI_REASONING_EFFORT:'medium',
    AI_AUTH_MODE:'none',AI_BASE_URL:'http://127.0.0.1:'+server.address().port}});
  t.after(()=>session.dispose());
  await session.prompt('test');
  assert.deepEqual(requests.map(r=>r.reasoning_effort),['medium','none','medium','medium','medium','low','low','low']);
  assert.ok(requests.every(r=>r.thinking.type===(r.reasoning_effort==='none'?'disabled':'enabled')));
});

test('errors and visual inspection restore creative reasoning', async ()=>{
  const {reasoningLevel}=await import('../src/agent/reasoning-stage.js');
  const level=(action,extra={})=>reasoningLevel({effort:'medium'},[
    {role:'assistant',content:[{type:'toolCall',id:'1',arguments:{action}}]},
    {role:'toolResult',toolName:'hyperframes',toolCallId:'1',...extra}
  ]);
  assert.equal(level('review'),'medium');
  assert.equal(level('export',{isError:true}),'medium');
  assert.equal(level('export'),'low');
});

test('Model gateway transparently recovers from transient ECONNRESET socket drops', {timeout: 12000}, async t => {
  const {projectDir, file} = await makeProject(t);
  let attempts = 0;
  const server = createServer((req, res) => {
    attempts++;
    if (attempts === 1) {
      req.socket.destroy();
      return;
    }
    req.resume();
    req.on('end', () => {
      res.writeHead(200, {'content-type': 'text/event-stream'});
      const chunk = JSON.stringify({
        id: 'ok', object: 'chat.completion.chunk', created: 1, model: 'test-model',
        choices: [{index: 0, delta: {role: 'assistant', content: 'recovered'}, finish_reason: 'stop'}],
      });
      res.end('data: ' + chunk + '\n\ndata: [DONE]\n\n');
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {server.closeAllConnections(); server.close();});
  await writeFile(file, [
    'AI_MODEL=test-model',
    'AI_BASE_URL=http://127.0.0.1:' + server.address().port + '/v1',
    'AI_AUTH_MODE=none',
    'AI_REASONING_EFFORT=none',
  ].join('\n'));
  const session = await createPiAgent({projectDir, modelEnv: {}});
  t.after(() => session.dispose());
  await session.prompt('ping');
  const last = session.agent.state.messages.at(-1);
  assert.equal(last.content[0]?.text, 'recovered', last.errorMessage);
  assert.ok(attempts >= 2);
});
