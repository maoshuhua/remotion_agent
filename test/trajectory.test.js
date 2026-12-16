import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createChatApi } from '../src/http/chat-api.js';
import { buildTrajectory, createLiveTrajectory, trackLiveTrajectory } from '../src/http/trajectory.js';
import { deriveTimelineModel, timelineFocusedIndexes } from '../app/chat/trajectory-model.js';

test('projects Pi session entries into system, user, assistant, tool and compaction records without leaking base64 or keys', () => {
  const secret = 'sk-super-secret-deepseek-key';
  const chat = {
    id: 'chat-1',
    title: '轨迹测试',
    turns: [
      {
        text: '做一段宣传片',
        images: [{ id: 'img1', name: 'ref.png', path: 'assets/uploads/ref.png', thumbnail: 'assets/uploads/ref.png', width: 100, height: 100, size: 42 }],
        videos: [],
        generationArgs: { aspectRatio: '16:9', durationMs: 10000 },
        status: 'done',
        timing: { totalMs: 9200, modelCalls: 2, modelMs: 8300, tools: { bash: { calls: 1, ms: 55 } } },
        parts: [
          {
            type: 'tool',
            id: 'call_1',
            name: 'bash',
            args: { command: 'ls -la' },
            status: 'done',
            output: 'total 4',
            files: [{ status: 'success', path: 'sheet.png', file_name: 'sheet.png', size: 120, mime_type: 'image/png', preview: 'image' }],
          },
          { type: 'text', text: '宣传片工程已就绪。' },
        ],
      },
    ],
    entries: [
      { type: 'session', version: 3, id: 's1', timestamp: '2026-12-16T01:00:00.000Z' },
      { type: 'model_change', provider: 'model-gateway', modelId: 'deepseek-v4.1-flash-1017', timestamp: '2026-12-16T01:00:00.000Z' },
      { type: 'thinking_level_change', thinkingLevel: 'medium', timestamp: '2026-12-16T01:00:00.000Z' },
      {
        type: 'message',
        timestamp: '2026-12-16T01:00:00.010Z',
        message: {
          role: 'system',
          content: '',
          sections: { preamble: '# 角色\n动效智能体' },
          timestamp: 1797382800010,
          toolsAdded: [{ name: 'bash', description: 'Execute shell command', parameters: { type: 'object' } }],
        },
      },
      {
        type: 'message',
        timestamp: '2026-12-16T01:00:00.020Z',
        message: {
          role: 'user',
          timestamp: 1797382800020,
          content: [
            { type: 'text', text: '本轮图片素材...\n\n做一段宣传片' },
            { type: 'image', mimeType: 'image/png', data: 'RAW_BASE64_IMAGE_DATA_MUST_NOT_LEAK' },
          ],
        },
      },
      {
        type: 'message',
        timestamp: '2026-12-16T01:00:05.020Z',
        message: {
          role: 'assistant',
          timestamp: 1797382800020,
          durationMs: 5000,
          responseId: 'resp-1',
          provider: 'model-gateway',
          model: 'deepseek-v4.1-flash-1017',
          thinkingLevel: 'medium',
          stopReason: 'toolUse',
          usage: { input: 1000, cacheRead: 500, cacheWrite: 0, output: 200, reasoning: 150, totalTokens: 1700 },
          content: [
            { type: 'thinking', thinking: '先查看工作区目录。' },
            { type: 'toolCall', id: 'call_1', name: 'bash', arguments: { command: 'ls -la' } },
          ],
        },
      },
      {
        type: 'message',
        timestamp: '2026-12-16T01:00:05.080Z',
        message: {
          role: 'toolResult',
          toolCallId: 'call_1',
          toolName: 'bash',
          timestamp: 1797382805080,
          durationMs: 55,
          isError: false,
          content: [
            { type: 'text', text: 'total 4' },
            { type: 'image', mimeType: 'image/png', data: 'TOOL_BASE64_IMAGE_DATA_MUST_NOT_LEAK' },
          ],
        },
      },
      {
        type: 'compaction',
        timestamp: '2026-12-16T01:00:06.000Z',
        summary: '已压缩上下文摘要',
        tokensBefore: 12000,
        usage: { input: 800, output: 120, totalTokens: 920 },
        systemMessage: {
          role: 'system',
          content: '',
          sections: { preamble: '# 角色\n动效智能体（更新）' },
          toolsAdded: [
            { name: 'bash', description: 'Execute shell command', parameters: { type: 'object' } },
            { name: 'hyperframes', description: 'Motion tool', parameters: { type: 'object' } },
          ],
          timestamp: 1797382806000,
        },
      },
      {
        type: 'message',
        timestamp: '2026-12-16T01:00:09.200Z',
        message: {
          role: 'assistant',
          timestamp: 1797382806100,
          durationMs: 3100,
          responseId: 'resp-2',
          provider: 'model-gateway',
          model: 'deepseek-v4.1-flash-1017',
          stopReason: 'error',
          errorMessage: '上游错误 ' + secret,
          usage: { input: 600, output: 80, totalTokens: 680 },
          content: [{ type: 'text', text: '宣传片工程已就绪。' }],
        },
      },
    ],
  };

  const traj = buildTrajectory(chat, { redactKey: secret });
  const jsonText = JSON.stringify(traj);
  assert.doesNotMatch(jsonText, /RAW_BASE64_IMAGE_DATA|TOOL_BASE64_IMAGE_DATA/);
  assert.doesNotMatch(jsonText, new RegExp(secret));

  assert.deepEqual(
    traj.records.map((r) => r.kind),
    ['system', 'user', 'message', 'tool', 'compacted', 'system', 'message'],
  );
  assert.equal(traj.records[0].title, '初始系统提示词');
  assert.match(traj.records[1].title, /^图片 ×1 · 做一段宣传片$/);
  assert.equal(traj.records[2].assistant.thinking, '先查看工作区目录。');
  assert.equal(traj.records[2].requestNumber, 1);
  assert.equal(traj.records[2].assistant.toolCalls[0].targetIndex, 4);
  assert.equal(traj.records[3].tool.schema.name, 'bash');
  assert.equal(traj.records[3].tool.files.length, 1);
  assert.equal(traj.records[3].durationMs, 55);
  assert.equal(traj.records[4].requestNumber, 2);
  assert.equal(traj.records[5].title, '系统提示词和工具已更新');
  assert.ok(traj.records[5].system.previousPrompt);
  assert.equal(traj.records[6].requestNumber, 3);
  assert.equal(traj.records[6].status, 'error');
  assert.match(traj.records[6].assistant.error, /\[已隐藏\]/);
  assert.equal(traj.requests.length, 3);
  assert.equal(traj.requests[2].cumulativeUsage.totalTokens, 1700 + 920 + 680);

  // Timeline projection and focus range
  const equalModel = deriveTimelineModel(traj.records, false);
  assert.equal(equalModel.spans.length, 5);
  const actualModel = deriveTimelineModel(traj.records, true);
  assert.equal(actualModel.spans.length, 5);
  const focused = timelineFocusedIndexes(equalModel, { start: 1.1, end: 2.9 });
  assert.deepEqual([...focused], [3, 4]);
});

test('live trajectory tracks streaming thinking, TTFT, running tools and serves /api/chats/:id/trajectory', async (t) => {
  const dir = await mkdtemp(join(import.meta.dirname, 'traj-fixture-'));
  await writeFile(
    join(dir, '.env'),
    'AI_MODEL=deepseek-v4.1-flash\nAI_BASE_URL=http://localhost:1/v1\nAI_API_KEY=secret-api-key',
  );
  const entries = [
    {
      type: 'message',
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: [{ type: 'text', text: '测试实时轨迹' }], timestamp: Date.now() },
    },
  ];
  let activeCall;
  const handler = await createChatApi(dir, async () => {
    const call = {};
    activeCall = call;
    return {
      model: { provider: 'model-gateway' },
      subscribe(fn) {
        call.emit = fn;
      },
      prompt() {
        return new Promise((resolve) => {
          call.finish = resolve;
        });
      },
      async abort() {
        call.finish();
      },
      sessionManager: {
        getHeader: () => ({ type: 'session' }),
        getEntries: () => entries,
      },
      agent: { state: { messages: [] } },
      dispose() {},
    };
  });
  const server = createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(dir, { recursive: true, force: true });
  });

  const base = 'http://127.0.0.1:' + server.address().port + '/api/';
  const created = await (
    await fetch(base + 'chats', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '测试实时轨迹' }),
    })
  ).json();

  activeCall.emit({ type: 'message_start', message: { role: 'assistant' } });
  activeCall.emit({
    type: 'message_update',
    assistantMessageEvent: { type: 'thinking_delta', delta: '正在规划分镜…' },
  });
  activeCall.emit({
    type: 'tool_execution_start',
    toolCallId: 'live_tool_1',
    toolName: 'hyperframes',
    args: { action: 'doctor' },
  });

  const liveTraj = await (await fetch(`${base}chats/${created.id}/trajectory`)).json();
  assert.equal(liveTraj.status, 'running');
  const liveAssistant = liveTraj.records.find((r) => r.kind === 'message');
  assert.equal(liveAssistant.status, 'running');
  assert.equal(liveAssistant.assistant.thinking, '正在规划分镜…');
  assert.ok(liveAssistant.firstTokenAt >= liveAssistant.startedAt);
  const liveTool = liveTraj.records.find((r) => r.kind === 'tool');
  assert.equal(liveTool.status, 'running');
  assert.equal(liveTool.tool.name, 'hyperframes');

  // Finish turn and verify persisted trajectory
  activeCall.emit({
    type: 'message_update',
    assistantMessageEvent: { type: 'text_delta', delta: '已完成检查' },
  });
  activeCall.emit({
    type: 'tool_execution_end',
    toolCallId: 'live_tool_1',
    result: { content: [{ type: 'text', text: '{"ok":true}' }] },
  });
  const now = Date.now();
  entries.push(
    {
      type: 'message',
      timestamp: new Date(now).toISOString(),
      message: {
        role: 'assistant',
        responseId: 'r-live-1',
        timestamp: now - 400,
        durationMs: 400,
        usage: { input: 100, output: 30, reasoning: 12, totalTokens: 130 },
        content: [
          { type: 'thinking', thinking: '正在规划分镜…' },
          { type: 'toolCall', id: 'live_tool_1', name: 'hyperframes', arguments: { action: 'doctor' } },
          { type: 'text', text: '已完成检查' },
        ],
      },
    },
    {
      type: 'message',
      timestamp: new Date(now + 20).toISOString(),
      message: {
        role: 'toolResult',
        toolCallId: 'live_tool_1',
        toolName: 'hyperframes',
        timestamp: now + 20,
        durationMs: 18,
        isError: false,
        content: [{ type: 'text', text: '{"ok":true}' }],
      },
    },
  );
  activeCall.emit({
    type: 'message_end',
    message: {
      role: 'assistant',
      responseId: 'r-live-1',
      usage: { input: 100, output: 30, reasoning: 12, totalTokens: 130 },
    },
  });
  activeCall.finish();
  await (await fetch(`${base}chats/${created.id}/events`)).text();

  const doneTraj = await (await fetch(`${base}chats/${created.id}/trajectory`)).json();
  assert.equal(doneTraj.status, 'done');
  assert.equal(doneTraj.summary.toolCalls, 1);
  assert.equal(doneTraj.requests[0].usage.totalTokens, 130);
  assert.ok(doneTraj.requests[0].firstTokenAt != null);

  // Confirm raw entries remain unexposed on GET /api/chats/:id
  const plainChat = await (await fetch(`${base}chats/${created.id}`)).json();
  assert.equal(plainChat.entries, undefined);
});
