import { pendingForm, waiting } from '../shared/info-form.js';
import { resolveForm } from './form-response.js';
import { imageStore } from './image-uploads.js';
import { serveFiles } from './file-api.js';
import { restoreGeneratedMedia } from './generated-media.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { createChatStore } from './chat-store.js';
import { join } from 'node:path';
import { createPiAgent } from '../agent/agent-session.js';
import { readModelConfig } from '../agent/model-config.js';
import { latestPlan } from '../shared/plan.js';
import { handleEvent } from './turn-events.js';
import { recordUsage, restoreUsage } from './turn-usage.js';
import { body, fail, json, parseTurn } from './chat-request.js';

export async function createChatApi(projectDir, createSession = createPiAgent) {
  const config = await readModelConfig(projectDir);
  const workspace = join(realpathSync(projectDir), 'workspace');
  mkdirSync(workspace, { recursive: true });
  const store = createChatStore(projectDir);
  const uploads = imageStore(projectDir, workspace);
  const jobs = new Map();
  function load(id) {
    if (jobs.has(id)) return jobs.get(id).chat;
    const chat = store.load(id);
    restoreUsage(chat);
    return chat;
  }
  async function view({ entries, resumePlan, ...chat }) {
    await restoreGeneratedMedia(chat.turns, workspace);
    return chat;
  }

  function start(chat, turn, materials) {
    const began = performance.now();
    turn.startedAt = Date.now();
    const timing = turn.timing ?? { modelCalls: 0, modelMs: 0, tools: Object.create(null) };
    timing.tools = Object.assign(Object.create(null), timing.tools);
    const resumePlan = chat.resumePlan;
    delete chat.resumePlan;
    const starts = new Map();
    const job = { chat, listeners: new Set(), stop: false };
    jobs.set(chat.id, job);
    // A browser refresh reconnects to this job; it never submits the prompt twice.
    const publish = () => {
      job.timer = null;
      for (const listener of job.listeners) listener();
    };
    async function run() {
      let session;
      try {
        session = await createSession({
          projectDir,
          entries: chat.entries,
          effort: turn.effort,
          generationArgs: turn.generationArgs,
          fileCards: true,
          forms: true,
          resumePlan,
        });
        job.session = session;
        if (job.stop) return;
        if (session.model?.provider !== 'model-gateway') throw new Error('未找到已配置的模型');
        session.subscribe((e) => {
          const assistant = e.type === 'message_end' && e.message?.role === 'assistant';
          const compacted = e.type === 'compaction_end' && e.result && !e.aborted;
          if (assistant) {
            timing.modelCalls++;
            timing.modelMs += e.message.durationMs || 0;
            recordUsage(turn, e.message.usage);
          }
          if (compacted) recordUsage(turn, e.result.usage, true);
          if (e.type === 'tool_execution_start') {
            const key = e.toolName === 'hyperframes' ? 'hf.' + e.args.action : e.toolName;
            starts.set(e.toolCallId, { key, at: performance.now() });
          }
          if (e.type === 'tool_execution_end' && starts.has(e.toolCallId)) {
            const { key, at } = starts.get(e.toolCallId);
            const row = (timing.tools[key] ??= { calls: 0, ms: 0 });
            row.calls++;
            row.ms += Math.round(performance.now() - at);
            starts.delete(e.toolCallId);
          }
          if (session.planTracker?.answer && e.type === 'message_update') return;
          if ((assistant || compacted || handleEvent(turn, e)) && !job.timer) job.timer = setTimeout(publish, 45);
        });
        if (materials) {
          const prompt = turn.text || '请分析这些图片。';
          const references = materials.paths.length
            ? ['本轮图片素材：附图按编号排列，可直接查看。以下是制作时使用的工作区原图路径。',
                ...materials.paths, '', ''].join('\n')
            : '';
          await session.prompt(references + prompt, { images: materials.parts });
        } else {
          await session.resumeForm();
        }
        if (turn.parts.at(-1)?.status === waiting) {
          turn.status = waiting;
          chat.resumePlan = session.planTracker?.snapshot();
          return;
        }
        const last = session.planTracker?.answer ?? session.agent.state.messages.at(-1);
        if (last?.stopReason === 'aborted') job.stop = true;
        if (last?.errorMessage) throw new Error(last.errorMessage);
        if (!turn.parts.some((p) => p.type === 'text')) {
          const text = last?.content
            ?.filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('');
          if (text) turn.parts.push({ type: 'text', text });
          // A plan or delivered file can be the entire response.
          else if (!job.stop && !latestPlan(turn) && !turn.parts.some((part) => part.files?.length)) {
            throw new Error('模型没有返回文本，请重试。');
          }
        }
        turn.status = 'done';
      } catch (e) {
        turn.status = 'error';
        turn.error = (config.key ? String(e.message).replaceAll(config.key, '[已隐藏]') : String(e.message)).slice(
          0,
          400,
        );
      } finally {
        if (session) {
          chat.entries = [session.sessionManager.getHeader(), ...session.sessionManager.getEntries()];
          session.dispose();
        }
        if (job.stop) {
          const card = pendingForm(turn);
          if (card) resolveForm(chat, { requestId: card.requestId, toolCallId: card.id }, true);
          turn.status = 'stopped';
          delete turn.error;
        }
        for (const p of turn.parts) if (p.status === 'running') p.status = 'stopped';
        turn.timing = { ...timing, totalMs: (timing.totalMs ?? 0) + Math.round(performance.now() - began) };
        delete turn.startedAt;
        jobs.delete(chat.id);
        clearTimeout(job.timer);
        try {
          store.save(chat);
        } finally {
          publish();
        }
      }
    }
    run().catch(() => console.error('无法保存对话', chat.id));
  }

  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (['GET', 'HEAD'].includes(req.method) && req.url.startsWith('/api/files?')) {
        return await serveFiles(req, res, workspace);
      }
      const [route, id, action] = req.url.split('?')[0].slice(5).split('/');
      if (route === 'images' && req.method === 'POST' && !id) {
        if (!config?.vision) fail(400, '当前模型未启用图片输入');
        if (req.headers['content-type'] !== 'application/octet-stream') fail(415, '请上传图片文件');
        const name = new URL(req.url, 'http://localhost').searchParams.get('name');
        return json(res, await uploads.upload(req, name), 201);
      }
      if (route !== 'chats' || (id && !store.has(id))) fail(404, '对话不存在');
      if (req.method === 'GET' && !id) {
        return json(res, {
          model: config?.id,
          vision: !!config?.vision,
          effort: config?.effort,
          chats: store.list(),
        });
      }
      if (req.method === 'GET' && action === 'events') {
        const job = jobs.get(id);
        const turn = load(id).turns.at(-1);
        if (!job) await restoreGeneratedMedia([turn], workspace);
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' });
        const tick = setInterval(() => res.write(': keep-alive\n\n'), 15000);
        const delta = new URL(req.url, 'http://localhost').searchParams.get('delta') === '1';
        let previous;
        const send = () => {
          const state = {
            status: turn.status, error: turn.error, timing: turn.timing,
            startedAt: turn.startedAt, usage: turn.usage,
          };
          if (delta && previous) {
            state.changes = [];
            for (const [i, part] of turn.parts.entries()) {
              if (previous[i] !== (part.status ?? part.text?.length)) state.changes.push([i, part]);
            }
          } else state.parts = turn.parts;
          if (delta) previous = turn.parts.map((p) => p.status ?? p.text?.length);
          res.write('data: ' + JSON.stringify(state) + '\n\n');
          if (turn.status !== 'running') res.end();
        };
        res.on('close', () => {
          clearInterval(tick);
          job?.listeners.delete(send);
        });
        job?.listeners.add(send);
        return send();
      }
      if (req.method === 'GET' && id) return json(res, await view(load(id)));
      const input = await body(req);
      if (id && !store.has(id)) fail(404, '对话不存在');
      if (req.method === 'POST' && id && action === 'stop') {
        const job = jobs.get(id);
        if (!job) {
          const chat = load(id);
          if (input.requestId || pendingForm(chat.turns.at(-1))) {
            resolveForm(chat, input, true);
            store.save(chat);
            return json(res, await view(chat));
          }
        } else {
          if (input.requestId) fail(409, '此问卷已处理');
          job.stop = true;
          await job.session?.abort();
        }
        return json(res, { ok: true });
      }
      if (id && jobs.has(id)) fail(409, '这条对话仍在生成中');
      if (req.method === 'POST' && id && action === 'respond') {
        if (!config) fail(503, '请先在服务器配置模型');
        const chat = load(id);
        // No await between checking the token, saving the receipt and registering the job.
        const turn = resolveForm(chat, input);
        store.save(chat);
        start(chat, turn);
        return json(res, await view(chat));
      }
      if (req.method === 'DELETE' && id) {
        store.remove(id);
        return json(res, { ok: true });
      }
      if (req.method === 'PATCH' && id) {
        const chat = load(id);
        const title = typeof input.title === 'string' && input.title.trim().slice(0, 80);
        if (!title) fail(400, '请输入标题');
        chat.title = title;
        return json(res, store.save(chat));
      }
      if (req.method !== 'POST' || action) fail(405, '操作不可用');
      const turn = parseTurn(input, config);
      const materials = await uploads.resolve(turn.images);
      turn.images = materials.attachments;
      // Checking image files yields to other requests, including send and delete.
      if (id && !store.has(id)) fail(404, '对话不存在');
      if (id && jobs.has(id)) fail(409, '这条对话仍在生成中');
      const chat = id
        ? load(id)
        : { id: randomUUID(), title: turn.text.replace(/\s+/g, ' ').slice(0, 36) || '图片分析', turns: [] };
      if (pendingForm(chat.turns.at(-1))) fail(409, '请先处理待确认的问题');
      chat.updated = Date.now();
      chat.turns.push(turn);
      store.save(chat);
      start(chat, turn, materials);
      return json(res, await view(chat));
    } catch (e) {
      if (!res.headersSent) json(res, { error: e.status ? e.message : '对话服务暂时不可用' }, e.status || 500);
      else res.end();
    }
  };
}
