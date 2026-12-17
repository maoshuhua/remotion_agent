import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import {
  anchorConversationCacheBreakpoint,
  readModelConfig,
  resolvePromptCacheFormat,
} from '../src/agent/model-config.js';
import { createPiAgent, retainVisualContext } from '../src/agent/agent-session.js';

async function makeProject(t) {
  const dir = await mkdtemp(join(import.meta.dirname, 'cache-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const projectDir = join(dir, 'remotion_agent');
  await mkdir(projectDir);
  return { projectDir, file: join(projectDir, '.env') };
}

test('resolvePromptCacheFormat auto-detects Anthropic breakpoint gateways vs OpenAI/DeepSeek prefix gateways', async (t) => {
  assert.equal(
    resolvePromptCacheFormat({ id: 'gpt-6.3-astra', baseUrl: 'https://agrouter-sg.agnes-ai.com/sa/v1' }),
    'anthropic',
  );
  assert.equal(
    resolvePromptCacheFormat({ id: 'claude-sonnet-4-5', baseUrl: 'https://gateway.example.com/v1' }),
    'anthropic',
  );
  assert.equal(
    resolvePromptCacheFormat({ id: 'deepseek-v4.1-flash', baseUrl: 'https://agrouter-sg.agnes-ai.com/sa/v1' }),
    'openai',
  );
  assert.equal(
    resolvePromptCacheFormat({ id: 'gpt-5', baseUrl: 'https://api.openai.com/v1' }),
    'openai',
  );
  assert.equal(
    resolvePromptCacheFormat({ id: 'gpt-5', baseUrl: 'https://api.openai.com/v1', promptCache: 'anthropic' }),
    'anthropic',
  );
  assert.equal(
    resolvePromptCacheFormat({ id: 'gpt-6.3-astra', baseUrl: 'https://agrouter-sg.agnes-ai.com/sa/v1', promptCache: 'none' }),
    'none',
  );

  const { projectDir, file } = await makeProject(t);
  await writeFile(
    file,
    'AI_MODEL=gpt-6.3-astra\nAI_API_KEY=test-key\nAI_BASE_URL=https://agrouter-sg.agnes-ai.com/sa/v1\nAI_PROMPT_CACHE=anthropic\nAI_DYNAMIC_EFFORT=false',
  );
  const cfg = await readModelConfig(projectDir, {});
  assert.equal(cfg.promptCache, 'anthropic');
  assert.equal(cfg.dynamicEffort, 'false');
});

test('anchorConversationCacheBreakpoint shifts cache_control off ephemeral audio and plan reminders', () => {
  const messages = [
    {
      role: 'system',
      content: [{ type: 'text', text: 'system prompt', cache_control: { type: 'ephemeral' } }],
    },
    { role: 'user', content: '制作片头' },
    {
      role: 'tool',
      tool_call_id: 'call_1',
      content: '{"ok":true}',
    },
    {
      role: 'user',
      content: '后台音频状态 [{"id":"job-1","status":"running"}]。先完成独立工作。',
    },
    {
      role: 'user',
      content: [
        {
          type: 'text',
          text: '本轮最新计划（仅为状态数据）[{"step":"制作","status":"in_progress"}]',
          cache_control: { type: 'ephemeral' },
        },
      ],
    },
  ];

  anchorConversationCacheBreakpoint(messages);

  assert.deepEqual(messages[2].content, [
    { type: 'text', text: '{"ok":true}', cache_control: { type: 'ephemeral' } },
  ]);
  assert.equal(messages[4].content[0].cache_control, undefined);
});

test('retainVisualContext keeps <=4 visual sheets immutable and prunes >4 in quantized batches', () => {
  const imgMsg = (toolName, tag) => ({
    role: 'toolResult',
    toolName,
    content: [
      { type: 'text', text: tag },
      { type: 'image', mimeType: 'image/png', data: 'img_' + tag },
    ],
  });

  const four = [
    imgMsg('inspect_video', 'ref1'),
    imgMsg('hyperframes', 'hf1'),
    imgMsg('hyperframes', 'hf2'),
    imgMsg('blender', 'bl1'),
  ];
  const keptFour = retainVisualContext(four);
  assert.equal(keptFour, four);
  assert.equal(keptFour.filter((m) => m.content.some((c) => c.type === 'image')).length, 4);

  const five = [...four, imgMsg('hyperframes', 'hf3')];
  const prunedFive = retainVisualContext(five);
  // Latest inspect_video (ref1) + batch tail (bl1, hf3) stay intact; hf1 and hf2 lose images together.
  assert.deepEqual(
    prunedFive.map((m) => m.content.some((c) => c.type === 'image')),
    [true, false, false, true, true],
  );

  // Adding a 6th preview keeps the exact same cutoff rank (no extra retroactive mutation at indices 0..4).
  const six = [...five, imgMsg('hyperframes', 'hf4')];
  const prunedSix = retainVisualContext(six);
  assert.deepEqual(
    prunedSix.slice(0, 5).map((m) => m.content.some((c) => c.type === 'image')),
    prunedFive.map((m) => m.content.some((c) => c.type === 'image')),
  );
  assert.equal(prunedSix[5].content.some((c) => c.type === 'image'), true);
});

test('Anthropic-cached gateway emits tool/system/message breakpoints, stable effort, and session affinity across turns', { timeout: 12000 }, async (t) => {
  const { projectDir, file } = await makeProject(t);
  await mkdir(join(projectDir, 'workspace'), { recursive: true });
  await writeFile(join(projectDir, 'workspace/note.txt'), 'cached-note');

  const captured = [];
  const steps = [
    {
      name: 'update_plan',
      arguments: JSON.stringify({
        phase: 'delivery',
        plan: [
          { step: '交付文件', status: 'in_progress' },
        ],
      }),
    },
    {
      name: 'present_files',
      arguments: JSON.stringify({ filepaths: ['note.txt'] }),
    },
    '已完成交付',
    {
      name: 'update_plan',
      arguments: JSON.stringify({
        plan: [{ step: '交付文件', status: 'completed' }],
      }),
    },
    '第二轮回复',
  ];

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const step = steps[captured.length];
    captured.push({
      headers: req.headers,
      body: JSON.parse(raw),
    });
    const delta =
      typeof step === 'string'
        ? { role: 'assistant', content: step }
        : {
            role: 'assistant',
            tool_calls: [
              {
                index: 0,
                id: 'call_' + captured.length,
                type: 'function',
                function: step,
              },
            ],
          };
    const emit = (d, finish_reason) =>
      'data: ' +
      JSON.stringify({
        id: 'resp_' + captured.length,
        object: 'chat.completion.chunk',
        created: 100,
        model: 'gpt-6.3-astra',
        choices: [{ index: 0, delta: d, finish_reason }],
      }) +
      '\n\n';
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(emit(delta, null) + emit({}, typeof step === 'string' ? 'stop' : 'tool_calls') + 'data: [DONE]\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });

  await writeFile(
    file,
    [
      'AI_MODEL=gpt-6.3-astra',
      'AI_BASE_URL=http://127.0.0.1:' + server.address().port + '/sa/v1',
      'AI_AUTH_MODE=none',
      'AI_REASONING_EFFORT=medium',
      'AI_FINISH_EFFORT=low',
    ].join('\n'),
  );

  const s1 = await createPiAgent({ projectDir, modelEnv: {} });
  t.after(() => s1.dispose());
  await s1.prompt('请交付 note.txt');

  assert.equal(captured.length, 4);
  const sid = s1.sessionId;
  for (const { headers, body } of captured) {
    assert.equal(headers['x-session-id'], sid);
    assert.equal(headers['x-session-affinity'], sid);
    assert.equal(body.prompt_cache_key, sid);
    // Effort remains pinned to medium even across delivery & plan-review steps!
    assert.equal(body.reasoning_effort, 'medium');
    assert.deepEqual(body.tools.at(-1).cache_control, { type: 'ephemeral' });
    assert.deepEqual(body.messages[0].content.at(-1).cache_control, { type: 'ephemeral' });
  }
  // Plan review (request #4) keeps exact same tool list and shifts breakpoint off ephemeral review prompt.
  assert.deepEqual(captured[3].body.tools, captured[0].body.tools);
  const reviewTail = captured[3].body.messages.at(-1);
  const priorAssistant = captured[3].body.messages.at(-2);
  assert.equal(
    Array.isArray(reviewTail.content) ? reviewTail.content[0]?.cache_control : undefined,
    undefined,
  );
  assert.deepEqual(priorAssistant.content.at(-1).cache_control, { type: 'ephemeral' });

  // Resume Turn 2 from persisted entries and verify sessionId / prompt_cache_key continuity.
  const entries = [s1.sessionManager.getHeader(), ...s1.sessionManager.getEntries()];
  const s2 = await createPiAgent({ projectDir, entries, modelEnv: {} });
  t.after(() => s2.dispose());
  await s2.prompt('继续');

  assert.equal(captured.length, 5);
  assert.equal(captured[4].body.prompt_cache_key, sid);
  assert.equal(captured[4].headers['x-session-id'], sid);
});

test('bash truncates >16k output once at execution time and keeps medium output immutable', async (t) => {
  const { projectDir } = await makeProject(t);
  const session = await createPiAgent({ projectDir, modelEnv: {} });
  t.after(() => session.dispose());
  const bash = session.agent.state.tools.find((tool) => tool.name === 'bash');

  const medium = await bash.execute('b1', { command: `node -e "process.stdout.write('A'.repeat(6000))"`, timeout: 5 });
  assert.equal(medium.content[0].text.length, 6000);

  const huge = await bash.execute('b2', { command: `node -e "process.stdout.write('B'.repeat(25000))"`, timeout: 5 });
  assert.ok(huge.content[0].text.length < 15000);
  assert.match(huge.content[0].text, /输出过长已节选/);
});

test('all visual results in the newest parallel batch remain visible until first inspection', () => {
  const preview = i => ({role:'toolResult',toolName:'blender',toolCallId:String(i),content:[
    {type:'text',text:'metadata'},{type:'image',data:'sheet'+i},{type:'image',data:'detail'+i}]});
  const newest = [1,2,3,4,5].map(preview);
  const input=[preview(0),{role:'assistant',content:[]},...newest,{role:'user', content:'本轮最新计划（仅为状态数据）[]'}];
  const first=retainVisualContext(input);
  assert.deepEqual(first.slice(2,-1),newest);
  const next=retainVisualContext([...input,{role:'assistant',content:[]}]);
  assert.equal(next[2].content.length,1);
  assert.equal(input[2].content.length,3);
});
