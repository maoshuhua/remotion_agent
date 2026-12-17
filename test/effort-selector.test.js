import assert from 'node:assert/strict';
import test from 'node:test';
import {readModelConfig} from '../src/agent/model-config.js';
import {parseTurn} from '../src/http/chat-request.js';

const env = {AI_MODEL:'gpt-6.3-astra', AI_BASE_URL:'http://localhost:1', AI_AUTH_MODE:'none', AI_REASONING_EFFORT:'high'};
test('Astra uses the gateway levels and defaults to high', async () => {
  const config = await readModelConfig('.', env);
  assert.deepEqual(config.effortLevels, ['none','low','medium','high','xhigh','max']);
  assert.equal(parseTurn({text:'test'}, config).effort, 'high');
  for (const effort of config.effortLevels)
    assert.equal(parseTurn({text:'test', effort}, config).effort, effort);
  assert.throws(() => parseTurn({text:'test', effort:'ultra'}, config), /不支持/);
});
test('Other models advertise only configured options', async () => {
  const other = {...env, AI_MODEL:'other'};
  assert.deepEqual((await readModelConfig('.', other)).effortLevels, []);
  const config = await readModelConfig('.', {...other, AI_REASONING_LEVELS:'medium,high'});
  assert.deepEqual(config.effortLevels, ['medium','high']);
  assert.throws(() => parseTurn({text:'test', effort:'low'}, config), /不支持/);
  await assert.rejects(readModelConfig('.', {...other, AI_REASONING_LEVELS:'low'}), /默认/);
});

test('Pi forwards max unchanged to the gateway', async t => {
  const {createServer} = await import('node:http');
  const {mkdtemp, rm} = await import('node:fs/promises');
  const {createPiAgent} = await import('../src/agent/agent-session.js');
  const projectDir = await mkdtemp(import.meta.dirname + '/effort-fixture-');
  t.after(() => rm(projectDir, {recursive:true, force:true}));
  const requests = [];
  const server = createServer(async (req,res) => {
    let data = '';
    for await (const chunk of req) data += chunk;
    requests.push(JSON.parse(data).reasoning_effort);
    res.writeHead(200, {'content-type':'text/event-stream'});
    res.end('data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => {server.closeAllConnections(); server.close();});
  const session = await createPiAgent({projectDir, effort:'max', modelEnv:{
    ...env, AI_BASE_URL:'http://127.0.0.1:' + server.address().port
  }});
  t.after(() => session.dispose());
  await session.prompt('test');
  assert.deepEqual(requests, ['max']);
});

test('official DeepSeek Flash exposes its native thinking modes and defaults to high', async () => {
  const config = await readModelConfig('.', {...env, AI_MODEL:'deepseek-flash'});
  assert.deepEqual(config.effortLevels, ['none','low','high','max']);
  assert.equal(parseTurn({text:'test'}, config).effort, 'high');
  assert.equal(parseTurn({text:'test', effort:'none'}, config).effort, 'none');
  assert.throws(() => parseTurn({text:'test', effort:'xhigh'}, config), /不支持/);
});
