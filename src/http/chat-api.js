import { pendingForm, waiting } from '../shared/info-form.js';
import { resolveForm } from './form-response.js';
import { videoStore } from './video-uploads.js';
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
import { buildTrajectory, createLiveTrajectory, trackLiveTrajectory } from './trajectory.js';
import { recordUsage, restoreUsage } from './turn-usage.js';
import { body, fail, json, parseTurn } from './chat-request.js';

export async function createChatApi(projectDir, createSession = createPiAgent) {
  const config = await readModelConfig(projectDir);
  const workspace = join(realpathSync(projectDir), 'workspace');
  mkdirSync(workspace, { recursive: true });
  const store = createChatStore(projectDir);
  const videoUploads = videoStore(projectDir, workspace);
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

  function cleanQueue(chat) {
    if (Array.isArray(chat.queue) && !chat.queue.length) delete chat.queue;
  }

  function formatPrompt(turn, materials) {
    const videoMode = turn.videos?.[0]?.mode;
    const defaultVideoText =
      videoMode === 'ab'
        ? '基于参考视频构建参数化动效母版，结合上传素材裂变生成 A/B 两个差异化测试版本并一并交付同屏对比。'
        : videoMode === 'generalize'
          ? '继承参考视频的分镜节奏与动效骨架，结合上传图片与需求完成自适应泛化复刻并交付成片。'
          : '按所选视频用途直接制作可编辑动效并交付成片。';
    const prompt = turn.text || (turn.videos ? defaultVideoText : '请分析这些图片。');
    const references = materials.paths.length
      ? [
          '本轮图片素材：附图按编号排列，可直接查看。以下是制作时使用的工作区原图路径。',
          ...materials.paths,
          '',
          '',
        ].join('\n')
      : '';
    return references + (materials.videoPrompt ?? '') + prompt;
  }

  async function resolveTurnMaterials(turn) {
    const materials = await uploads.resolve(turn.images ?? []);
    turn.images = materials.attachments;
    if (turn.videos?.length) {
      const { video, prompt, part } = await videoUploads.resolve(turn.videos[0]);
      turn.videos = [video];
      materials.parts.push(part);
      materials.videoPrompt = prompt + '\n\n';
    }
    return materials;
  }

  function toQueueItem(turn) {
    return {
      id: randomUUID(),
      text: turn.text,
      images: turn.images,
      ...(turn.videos?.length ? { videos: turn.videos } : {}),
      effort: turn.effort,
      generationArgs: turn.generationArgs,
      createdAt: Date.now(),
    };
  }

  function itemToTurn(item) {
    return {
      text: item.text ?? '',
      images: item.images ?? [],
      ...(item.videos?.length ? { videos: item.videos } : {}),
      effort: item.effort,
      generationArgs: item.generationArgs,
      parts: [],
      status: 'running',
    };
  }

  async function steerIntoJob(job, item, materials) {
    const turn = job.turn;
    const canSteer =
      !job.stop &&
      job.session &&
      !job.session.planTracker?.answer &&
      typeof job.session.steer === 'function';
    if (!canSteer) return false;
    const resolved = materials ?? (await resolveTurnMaterials(item));
    turn.parts.push({
      type: 'steer',
      id: item.id || randomUUID(),
      text: item.text ?? '',
      images: resolved.attachments,
      ...(item.videos?.length ? { videos: item.videos } : {}),
      ...(item.generationArgs ? { generationArgs: item.generationArgs } : {}),
      effort: turn.effort,
      status: 'pending',
      timestamp: Date.now(),
    });
    await job.session.steer(
      formatPrompt(item, resolved),
      resolved.parts.length ? resolved.parts : undefined,
    );
    job.publish();
    return true;
  }

  function start(chat, turn, materials) {
    const began = performance.now();
    turn.startedAt = Date.now();
    const timing = turn.timing ?? { modelCalls: 0, modelMs: 0, tools: Object.create(null) };
    timing.tools = Object.assign(Object.create(null), timing.tools);
    const resumePlan = chat.resumePlan;
    delete chat.resumePlan;
    const starts = new Map();
    const liveTrajectory = createLiveTrajectory();
    const job = { chat, turn, listeners: new Set(), stop: false, liveTrajectory };
    jobs.set(chat.id, job);
    // A browser refresh reconnects to this job; it never submits the prompt twice.
    const publish = (extra) => {
      job.timer = null;
      for (const listener of job.listeners) listener(extra);
    };
    job.publish = publish;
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
          trackLiveTrajectory(liveTrajectory, turn, e);
          let steerDelivered = false;
          if (e.type === 'message_start' && e.message?.role === 'user') {
            const pendingSteer = turn.parts.find((p) => p.type === 'steer' && p.status === 'pending');
            if (pendingSteer) {
              pendingSteer.status = 'delivered';
              steerDelivered = true;
            }
          }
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
          const changed = steerDelivered || assistant || compacted || handleEvent(turn, e);
          if (changed && !job.timer) job.timer = setTimeout(publish, 45);
          // Keep completed shots recoverable even while siblings are still rendering.
          if (changed && e.toolName === 'blender' &&
              (e.type === 'tool_execution_end' || e.partialResult?.details?.phase === 'queued')) {
            store.save(chat);
          }
        });
        if (materials) {
          await session.prompt(formatPrompt(turn, materials), { images: materials.parts });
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
        // Rescue any undelivered pending steers back to the front of the queue so nothing is lost.
        const undelivered = turn.parts.filter((p) => p.type === 'steer' && p.status === 'pending');
        if (undelivered.length) {
          turn.parts = turn.parts.filter((p) => !(p.type === 'steer' && p.status === 'pending'));
          chat.queue = [
            ...undelivered.map((s) => ({
              id: s.id,
              text: s.text,
              images: s.images ?? [],
              ...(s.videos?.length ? { videos: s.videos } : {}),
              effort: s.effort ?? turn.effort,
              generationArgs: s.generationArgs ?? turn.generationArgs,
              createdAt: s.timestamp ?? Date.now(),
            })),
            ...(chat.queue ?? []),
          ];
        }
        for (const p of turn.parts) if (p.status === 'running') p.status = 'stopped';
        turn.timing = { ...timing, totalMs: (timing.totalMs ?? 0) + Math.round(performance.now() - began) };
        delete turn.startedAt;
        jobs.delete(chat.id);
        clearTimeout(job.timer);

        let nextTurn = null;
        let nextMaterials = null;
        if (!job.stop && turn.status === 'done' && chat.queue?.length) {
          const nextItem = chat.queue.shift();
          cleanQueue(chat);
          const candidate = itemToTurn(nextItem);
          try {
            nextMaterials = await resolveTurnMaterials(candidate);
            nextTurn = candidate;
          } catch (err) {
            nextTurn = {
              ...candidate,
              status: 'error',
              error: String(err.message || '排队消息素材不可用').slice(0, 400),
            };
          }
          chat.updated = Date.now();
          chat.turns.push(nextTurn);
          if (nextTurn.status === 'running') start(chat, nextTurn, nextMaterials);
        } else {
          cleanQueue(chat);
        }

        try {
          store.save(chat);
        } finally {
          publish(nextTurn ? { nextTurn } : undefined);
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
      if (route === 'videos' && req.method === 'POST' && !id) {
        if (!config?.vision) fail(400, '视频参考需要启用图片输入');
        if (req.headers['content-type'] !== 'application/octet-stream') fail(415, '请上传视频文件');
        const name = new URL(req.url, 'http://localhost').searchParams.get('name');
        return json(res, await videoUploads.upload(req, name), 201);
      }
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
          effortLevels: config?.effortLevels,
          chats: store.list(),
        });
      }
      if (req.method === 'GET' && action === 'events') {
        const job = jobs.get(id);
        const currentChat = load(id);
        const turn = currentChat.turns.at(-1);
        if (!job) await restoreGeneratedMedia([turn], workspace);
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' });
        const tick = setInterval(() => res.write(': keep-alive\n\n'), 15000);
        const delta = new URL(req.url, 'http://localhost').searchParams.get('delta') === '1';
        const version = (part) =>
          part.type === 'steer'
            ? 'steer/' + part.status
            : part.renderJobId || part.renderProgress
              ? [part.status, part.renderJobId, part.renderPhase, part.renderProgress?.frame].join('/')
              : part.status ?? part.text?.length;
        let previous;
        let sawQueue = Boolean(currentChat.queue?.length);
        const send = (extra) => {
          const state = {
            status: turn.status, error: turn.error, timing: turn.timing,
            startedAt: turn.startedAt, usage: turn.usage,
          };
          if (currentChat.queue?.length || sawQueue) {
            state.queue = currentChat.queue ?? [];
            sawQueue = Boolean(currentChat.queue?.length);
          }
          if (extra?.nextTurn) state.nextTurn = extra.nextTurn;
          if (delta && previous) {
            state.changes = [];
            for (const [i, part] of turn.parts.entries()) {
              if (previous[i] !== version(part)) state.changes.push([i, part]);
            }
          } else state.parts = turn.parts;
          if (delta) previous = turn.parts.map(version);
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
      if (req.method === 'GET' && id && action === 'trajectory') {
        const job = jobs.get(id);
        const current = load(id);
        await restoreGeneratedMedia(current.turns, workspace);
        const entries = job?.session
          ? [job.session.sessionManager.getHeader(), ...job.session.sessionManager.getEntries()]
          : current.entries;
        return json(
          res,
          buildTrajectory(current, {
            entries,
            live: job?.liveTrajectory ?? null,
            model: config?.id ?? null,
            redactKey: config?.key ?? null,
          }),
        );
      }
      if (req.method === 'GET' && id && !action) return json(res, await view(load(id)));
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
      if (req.method === 'POST' && id && action === 'queue') {
        const chat = load(id);
        const job = jobs.get(id);
        const queue = chat.queue ?? [];
        if (input.action === 'edit') {
          const item = queue.find((q) => q.id === input.itemId);
          if (!item) fail(409, '编辑失败：这条消息可能已经开始发送。');
          const text = typeof input.text === 'string' ? input.text.trim() : '';
          if (!text && !item.images?.length && !item.videos?.length) fail(400, '排队消息内容不能为空');
          if (text.length > 32000) fail(400, '消息超过 32000 字');
          item.text = text;
          store.save(chat);
          job?.publish();
          return json(res, await view(chat));
        }
        if (input.action === 'remove') {
          const idx = queue.findIndex((q) => q.id === input.itemId);
          if (idx === -1) fail(409, '删除失败：这条消息可能已经开始发送。');
          queue.splice(idx, 1);
          cleanQueue(chat);
          store.save(chat);
          job?.publish();
          return json(res, await view(chat));
        }
        if (input.action === 'steer') {
          if (!config) fail(503, '请先在服务器配置模型');
          const idx = queue.findIndex((q) => q.id === input.itemId);
          if (idx === -1) fail(409, '操作失败：这条消息可能已经开始发送。');
          const [item] = queue.splice(idx, 1);
          cleanQueue(chat);
          if (job) {
            const steered = await steerIntoJob(job, item);
            if (!steered) {
              chat.queue = [item, ...(chat.queue ?? [])];
              job.publish();
            }
            store.save(chat);
            return json(res, await view(chat));
          }
          if (pendingForm(chat.turns.at(-1))) {
            chat.queue = [item, ...(chat.queue ?? [])];
            fail(409, '请先处理待确认的问题');
          }
          const nextTurn = itemToTurn(item);
          const materials = await resolveTurnMaterials(nextTurn);
          chat.updated = Date.now();
          chat.turns.push(nextTurn);
          store.save(chat);
          start(chat, nextTurn, materials);
          return json(res, await view(chat));
        }
        if (input.action === 'steerAll') {
          if (!config) fail(503, '请先在服务器配置模型');
          if (!job || !queue.length) return json(res, await view(chat));
          const items = queue.splice(0, queue.length);
          cleanQueue(chat);
          const remaining = [];
          for (const item of items) {
            if (remaining.length || !(await steerIntoJob(job, item))) remaining.push(item);
          }
          if (remaining.length) chat.queue = [...remaining, ...(chat.queue ?? [])];
          store.save(chat);
          job.publish();
          return json(res, await view(chat));
        }
        fail(400, '不支持的队列操作');
      }
      const appendMode = id && ['queue', 'steer'].includes(input.mode) ? input.mode : null;
      if (id && jobs.has(id) && (!appendMode || action)) fail(409, '这条对话仍在生成中');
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
      const materials = await resolveTurnMaterials(turn);
      // Checking uploaded files yields to other requests, including send and delete.
      if (id && !store.has(id)) fail(404, '对话不存在');
      if (id && jobs.has(id)) {
        if (!appendMode) fail(409, '这条对话仍在生成中');
        const activeJob = jobs.get(id);
        const activeChat = activeJob.chat;
        const item = toQueueItem(turn);
        if (appendMode === 'steer') {
          const steered = await steerIntoJob(activeJob, item, materials);
          if (!steered) {
            activeChat.queue = [item, ...(activeChat.queue ?? [])];
            activeJob.publish();
          }
        } else {
          (activeChat.queue ??= []).push(item);
          activeJob.publish();
        }
        store.save(activeChat);
        return json(res, await view(activeChat));
      }
      const chat = id
        ? load(id)
        : { id: randomUUID(), title: turn.text.replace(/\s+/g, ' ').slice(0, 36) || (turn.videos ? '视频参考' : '图片分析'), turns: [] };
      if (pendingForm(chat.turns.at(-1))) {
        if (appendMode === 'queue') {
          (chat.queue ??= []).push(toQueueItem(turn));
          store.save(chat);
          return json(res, await view(chat));
        }
        fail(409, '请先处理待确认的问题');
      }
      // If preserved queued items exist after a previous stop, wake the queue in FIFO order.
      if (chat.queue?.length) {
        chat.queue.push(toQueueItem(turn));
        const firstItem = chat.queue.shift();
        cleanQueue(chat);
        const firstTurn = itemToTurn(firstItem);
        const firstMaterials = await resolveTurnMaterials(firstTurn);
        chat.updated = Date.now();
        chat.turns.push(firstTurn);
        store.save(chat);
        start(chat, firstTurn, firstMaterials);
        return json(res, await view(chat));
      }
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
