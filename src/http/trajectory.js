import { waiting } from '../shared/info-form.js';

const count = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : undefined);

function parseTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function previewText(source, limit = 240) {
  if (typeof source !== 'string' || !source) return '';
  const compact = source.slice(0, 2048).replace(/\s+/g, ' ').trim();
  if (!compact) return '';
  return compact.length > limit ? compact.slice(0, limit).trimEnd() + '…' : compact;
}

function normalizeUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const input = count(raw.input);
  const output = count(raw.output);
  const cacheRead = count(raw.cacheRead);
  const cacheWrite = count(raw.cacheWrite);
  const reasoning = count(raw.reasoning);
  const sum = (input ?? 0) + (output ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0);
  const totalTokens = sum || count(raw.totalTokens) || 0;
  if (!totalTokens && input === undefined && output === undefined) return null;
  return {
    ...(input === undefined ? {} : { input }),
    ...(cacheRead === undefined ? {} : { cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWrite }),
    ...(output === undefined ? {} : { output }),
    ...(reasoning === undefined ? {} : { reasoning }),
    totalTokens,
  };
}

function addUsage(acc, usage) {
  if (!usage) return acc;
  const base = acc ?? { totalTokens: 0 };
  const next = { ...base, totalTokens: (base.totalTokens ?? 0) + (usage.totalTokens ?? 0) };
  for (const key of ['input', 'cacheRead', 'cacheWrite', 'output', 'reasoning']) {
    if (usage[key] !== undefined) next[key] = (base[key] ?? 0) + usage[key];
  }
  return next;
}

function sanitizeTools(toolsAdded) {
  if (!Array.isArray(toolsAdded)) return [];
  return toolsAdded
    .filter((tool) => tool && typeof tool.name === 'string')
    .map((tool) => ({
      name: tool.name,
      description: typeof tool.description === 'string' ? tool.description : '',
      parameters: tool.parameters && typeof tool.parameters === 'object' ? tool.parameters : {},
    }));
}

function composeSystemPrompt(message) {
  if (typeof message?.content === 'string' && message.content.trim()) return message.content.trim();
  if (message?.sections && typeof message.sections === 'object') {
    return Object.values(message.sections)
      .filter((v) => typeof v === 'string' && v.trim())
      .map((v) => v.trim())
      .join('\n\n');
  }
  return '';
}

function describeSystemChange(previous, prompt, tools) {
  if (!previous) return '初始系统提示词';
  const promptChanged = previous.prompt !== prompt;
  const prevNames = new Set(previous.tools.map((t) => t.name));
  const nextNames = new Set(tools.map((t) => t.name));
  const added = tools.filter((t) => !prevNames.has(t.name)).map((t) => t.name);
  const removed = previous.tools.filter((t) => !nextNames.has(t.name)).map((t) => t.name);
  const toolsChanged =
    added.length > 0 ||
    removed.length > 0 ||
    JSON.stringify(previous.tools) !== JSON.stringify(tools);
  if (!promptChanged && !toolsChanged) return null;
  if (promptChanged && toolsChanged) return '系统提示词和工具已更新';
  if (promptChanged) return '系统提示词已更新';
  if (added.length === 1 && removed.length === 0) return `已添加工具：${added[0]}`;
  if (removed.length === 1 && added.length === 0) return `已移除工具：${removed[0]}`;
  if (added.length || removed.length) return `新增 ${added.length} 个，移除 ${removed.length} 个`;
  return '工具已更新';
}

function sanitizeDetails(value, depth = 0) {
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    if (value.length > 16000) return value.slice(0, 16000) + '…';
    return value;
  }
  if (depth > 5) return '[嵌套数据]';
  if (Array.isArray(value)) return value.slice(0, 60).map((item) => sanitizeDetails(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === 'data' && typeof v === 'string' && v.length > 256) continue;
      if (k === 'url' && typeof v === 'string' && /^https?:\/\//i.test(v)) continue;
      if (k === 'private') continue;
      out[k] = sanitizeDetails(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

function formatArgsPreview(args) {
  if (!args || typeof args !== 'object') return '';
  try {
    const raw = JSON.stringify(args);
    if (raw === '{}') return '';
    return raw.length > 220 ? raw.slice(0, 220) + '…' : raw;
  } catch {
    return '';
  }
}

function extractContentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      if (block?.type === 'text') return block.text ?? '';
      if (block?.type === 'image') return '[图片]';
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function sanitizeRawBlocks(content) {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : [];
  if (!Array.isArray(content)) return [];
  return content.map((block) => {
    if (block?.type === 'thinking') {
      return { type: 'thinking', text: block.thinking ?? '' };
    }
    if (block?.type === 'text') {
      return { type: 'text', text: block.text ?? '' };
    }
    if (block?.type === 'toolCall') {
      return {
        type: 'tool-call',
        callId: block.id,
        name: block.name,
        args: sanitizeDetails(block.arguments ?? {}),
      };
    }
    if (block?.type === 'image') {
      const approxBytes = typeof block.data === 'string' ? Math.floor((block.data.length * 3) / 4) : undefined;
      return {
        type: 'image',
        mimeType: block.mimeType ?? 'image/png',
        ...(approxBytes ? { approxBytes } : {}),
      };
    }
    return { type: block?.type ?? 'unknown' };
  });
}

function stripSecret(value, secret) {
  if (!secret || value == null) return value;
  if (typeof value === 'string') return value.replaceAll(secret, '[已隐藏]');
  if (Array.isArray(value)) return value.map((item) => stripSecret(item, secret));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = stripSecret(v, secret);
    return out;
  }
  return value;
}

export function createLiveTrajectory() {
  return {
    partial: null,
    compacting: null,
    retry: null,
    runningTools: new Map(),
    stepTimings: new Map(),
  };
}

export function trackLiveTrajectory(live, turn, e) {
  if (!live || !e) return false;
  if (e.type === 'message_start' && e.message?.role === 'assistant') {
    live.partial = {
      startedAt: Date.now(),
      firstTokenAt: null,
      thinking: '',
      text: '',
      toolCalls: [],
    };
    return true;
  }
  if (e.type === 'message_update') {
    const ev = e.assistantMessageEvent;
    if (!ev) return false;
    live.partial ??= {
      startedAt: Date.now(),
      firstTokenAt: null,
      thinking: '',
      text: '',
      toolCalls: [],
    };
    if (
      !live.partial.firstTokenAt &&
      ['thinking_delta', 'text_delta', 'toolcall_start', 'toolcall_delta'].includes(ev.type)
    ) {
      live.partial.firstTokenAt = Date.now();
    }
    if (ev.type === 'thinking_delta' && typeof ev.delta === 'string') {
      live.partial.thinking += ev.delta;
      return true;
    }
    if (ev.type === 'text_delta' && typeof ev.delta === 'string') {
      live.partial.text += ev.delta;
      return true;
    }
    return false;
  }
  if (e.type === 'message_end' && e.message?.role === 'assistant') {
    if (live.partial) {
      const key = e.message.responseId || String(e.message.timestamp || '');
      const timing = {
        startedAt: live.partial.startedAt,
        firstTokenAt: live.partial.firstTokenAt,
      };
      if (key) {
        live.stepTimings.set(key, timing);
        if (timing.firstTokenAt) {
          turn.stepTimings ??= {};
          turn.stepTimings[key] = timing;
        }
      }
    }
    live.partial = null;
    live.retry = null;
    return true;
  }
  if (e.type === 'compaction_start') {
    live.compacting = { startedAt: Date.now(), reason: e.reason };
    return true;
  }
  if (e.type === 'compaction_end') {
    live.compacting = null;
    return true;
  }
  if (e.type === 'auto_retry_start') {
    live.retry = {
      attempt: e.attempt,
      maxAttempts: e.maxAttempts,
      delayMs: e.delayMs,
      errorMessage: e.errorMessage,
    };
    return true;
  }
  if (e.type === 'tool_execution_start') {
    live.runningTools.set(e.toolCallId, {
      id: e.toolCallId,
      name: e.toolName,
      args: e.args ?? {},
      parentToolCallId: e.parentToolCallId ?? null,
      startedAt: Date.now(),
    });
    return true;
  }
  if (e.type === 'tool_execution_end') {
    live.runningTools.delete(e.toolCallId);
    return true;
  }
  return false;
}

export function buildTrajectory(chat, { entries, live = null, model = null, redactKey = null } = {}) {
  const turns = chat?.turns ?? [];
  const rawEntries = Array.isArray(entries) ? entries : Array.isArray(chat?.entries) ? chat.entries : [];
  const records = [];
  const requests = [];
  let cumulativeUsage = null;
  let currentProvider = 'model-gateway';
  let currentModel = model || undefined;
  let currentThinkingLevel = undefined;
  let activeSystem = null;
  const toolSchemas = new Map();

  // Map all turn parts by toolCallId for generated media, progress, plans, and form answers.
  const partsByTurn = turns.map((turn) => {
    const byId = new Map();
    for (const part of turn.parts ?? []) {
      if (part.type === 'tool' && part.id) byId.set(part.id, part);
    }
    return byId;
  });
  const steersByTurn = turns.map((turn) =>
    (turn.parts ?? []).filter((part) => part.type === 'steer'),
  );

  // Collect persisted step timings across turns (e.g. recorded TTFT).
  const persistedStepTimings = new Map();
  for (const turn of turns) {
    if (turn.stepTimings && typeof turn.stepTimings === 'object') {
      for (const [k, v] of Object.entries(turn.stepTimings)) persistedStepTimings.set(k, v);
    }
  }

  // Index toolResult entries by toolCallId so assistant toolCalls pair cleanly in order.
  const toolResults = new Map();
  for (const entry of rawEntries) {
    if (entry?.type === 'message' && entry.message?.role === 'toolResult' && entry.message.toolCallId) {
      toolResults.set(entry.message.toolCallId, entry);
    }
  }

  const pushRecord = (record) => {
    const index = records.length + 1;
    const item = { index, id: `rec-${index}`, ...record };
    records.push(item);
    return item;
  };

  function emitSystemIfChanged(sysMessage, entryTimestamp, currentTurn) {
    if (!sysMessage) return;
    const prompt = composeSystemPrompt(sysMessage);
    const tools = sanitizeTools(sysMessage.toolsAdded);
    for (const tool of tools) toolSchemas.set(tool.name, tool);
    if (!prompt && !tools.length) return;
    const label = describeSystemChange(activeSystem, prompt, tools);
    if (!label) return;
    const startedAt = parseTime(sysMessage.timestamp) ?? parseTime(entryTimestamp);
    pushRecord({
      kind: 'system',
      lane: null,
      turn: activeSystem ? currentTurn : null,
      step: null,
      status: 'completed',
      isError: false,
      requestNumber: null,
      parentIndex: null,
      startedAt,
      firstTokenAt: null,
      completedAt: startedAt,
      durationMs: 0,
      title: label,
      system: {
        label,
        prompt,
        sections:
          sysMessage.sections && typeof sysMessage.sections === 'object'
            ? Object.fromEntries(
                Object.entries(sysMessage.sections).filter(([, v]) => typeof v === 'string' && v.trim()),
              )
            : {},
        tools,
        ...(activeSystem
          ? {
              previousPrompt: activeSystem.prompt,
              previousTools: activeSystem.tools,
            }
          : {}),
      },
    });
    activeSystem = { prompt, tools };
  }

  let currentTurn = 0;
  let currentStep = 0;
  let steerCursorInTurn = 0;
  let lastTimestamp = null;
  const emittedToolCallIds = new Set();

  const hasUserEntries = rawEntries.some((e) => e?.type === 'message' && e.message?.role === 'user');

  if (hasUserEntries) {
    for (const entry of rawEntries) {
      if (!entry || typeof entry !== 'object') continue;
      const entryTime = parseTime(entry.timestamp);

      if (entry.type === 'model_change') {
        if (entry.provider) currentProvider = entry.provider;
        if (entry.modelId) currentModel = entry.modelId;
        continue;
      }
      if (entry.type === 'thinking_level_change') {
        currentThinkingLevel = entry.thinkingLevel;
        continue;
      }
      if (entry.type === 'compaction') {
        currentStep = Math.max(0, currentStep);
        const usage = normalizeUsage(entry.usage);
        cumulativeUsage = addUsage(cumulativeUsage, usage);
        const completedAt = entryTime ?? lastTimestamp;
        const startedAt = lastTimestamp && completedAt && completedAt >= lastTimestamp ? lastTimestamp : completedAt;
        const durationMs = startedAt != null && completedAt != null ? Math.max(0, completedAt - startedAt) : null;
        const reqNumber = requests.length + 1;
        const summaryText = typeof entry.summary === 'string' ? entry.summary : '';
        const rec = pushRecord({
          kind: 'compacted',
          lane: 1,
          turn: currentTurn > 0 ? currentTurn : null,
          step: 0,
          status: 'completed',
          isError: false,
          requestNumber: reqNumber,
          parentIndex: null,
          startedAt,
          firstTokenAt: null,
          completedAt,
          durationMs,
          title: previewText(summaryText) || '上下文已压缩',
          compaction: {
            summary: summaryText,
            tokensBefore: count(entry.tokensBefore),
            details: sanitizeDetails(entry.details),
            usage,
          },
        });
        requests.push({
          number: reqNumber,
          id: `req-${reqNumber}`,
          purpose: 'compaction',
          turn: currentTurn > 0 ? currentTurn : null,
          step: 0,
          recordIndex: rec.index,
          status: 'completed',
          provider: currentProvider,
          model: currentModel,
          options: {
            provider: currentProvider,
            model: currentModel,
            purpose: 'compaction',
            ...(entry.tokensBefore ? { tokensBefore: entry.tokensBefore } : {}),
          },
          startedAt,
          firstTokenAt: null,
          completedAt,
          durationMs,
          toolCallCount: 0,
          usage,
          cumulativeUsage,
        });
        if (completedAt != null) lastTimestamp = completedAt;
        if (entry.systemMessage) emitSystemIfChanged(entry.systemMessage, entry.timestamp, currentTurn || null);
        continue;
      }

      if (entry.type === 'custom_message' && entry.customType === 'motion-form-resume') {
        const turnObj = turns[currentTurn - 1];
        const answered = turnObj?.parts?.findLast((p) => p.answer);
        if (answered) {
          const ts = entryTime ?? lastTimestamp;
          pushRecord({
            kind: 'context',
            lane: 0,
            turn: currentTurn || 1,
            step: currentStep + 1,
            status: 'completed',
            isError: false,
            requestNumber: null,
            parentIndex: null,
            startedAt: ts,
            firstTokenAt: null,
            completedAt: ts,
            durationMs: 0,
            title:
              answered.answer.action === 'skip'
                ? '跳过信息收集问卷，继续生成'
                : '已提交信息收集问卷',
            user: {
              text: JSON.stringify(answered.answer, null, 2),
              images: [],
              videos: [],
              source: '问卷确认',
            },
          });
        }
        continue;
      }

      if (entry.type !== 'message' || !entry.message) continue;
      const msg = entry.message;

      if (msg.role === 'system') {
        emitSystemIfChanged(msg, entry.timestamp, currentTurn || null);
        const ts = parseTime(msg.timestamp) ?? entryTime;
        if (ts != null) lastTimestamp = ts;
        continue;
      }

      if (msg.role === 'user') {
        const deliveredSteers =
          currentTurn > 0
            ? (steersByTurn[currentTurn - 1] ?? []).filter((s) => s.status !== 'pending')
            : [];
        const isSteer = currentTurn > 0 && steerCursorInTurn < deliveredSteers.length;
        const steerObj = isSteer ? deliveredSteers[steerCursorInTurn++] : null;
        let turnObj;
        if (isSteer) {
          turnObj = steerObj;
        } else {
          turnObj = turns[currentTurn];
          currentTurn++;
          currentStep = 0;
          steerCursorInTurn = 0;
        }
        const startedAt =
          parseTime(msg.timestamp) ??
          entryTime ??
          steerObj?.timestamp ??
          turnObj?.startedAt ??
          lastTimestamp;
        const rawPrompt = extractContentText(msg.content);
        const displayText = turnObj?.text ?? rawPrompt;
        const images = turnObj?.images ?? [];
        const videos = turnObj?.videos ?? [];
        const badges = [
          isSteer ? '插话' : '',
          videos.length ? `视频 ×${videos.length}` : '',
          images.length ? `图片 ×${images.length}` : '',
          previewText(displayText) || (!images.length && !videos.length ? '（空消息）' : ''),
        ].filter(Boolean);
        pushRecord({
          kind: 'user',
          lane: 0,
          turn: currentTurn,
          step: isSteer ? currentStep + 1 : 1,
          status: 'completed',
          isError: false,
          requestNumber: null,
          parentIndex: null,
          startedAt,
          firstTokenAt: null,
          completedAt: startedAt,
          durationMs: 0,
          title: badges.join(' · '),
          user: {
            text: displayText,
            ...(rawPrompt && rawPrompt !== displayText ? { rawPrompt } : {}),
            rawBlocks: sanitizeRawBlocks(msg.content),
            images,
            videos,
            ...(turnObj?.generationArgs ? { generationArgs: turnObj.generationArgs } : {}),
            source: isSteer ? '用户（插话）' : '用户',
          },
        });
        if (startedAt != null) lastTimestamp = startedAt;
        continue;
      }

      if (msg.role === 'assistant') {
        currentStep++;
        const turnObj = turns[currentTurn - 1];
        const partMap = partsByTurn[currentTurn - 1] ?? new Map();
        const content = Array.isArray(msg.content) ? msg.content : [];
        const thinking = content
          .filter((b) => b?.type === 'thinking')
          .map((b) => b.thinking ?? '')
          .join('\n\n')
          .trim();
        const text = content
          .filter((b) => b?.type === 'text')
          .map((b) => b.text ?? '')
          .join('')
          .trim();
        const toolCalls = content
          .filter((b) => b?.type === 'toolCall')
          .map((b) => ({
            callId: b.id,
            name: b.name,
            args: sanitizeDetails(b.arguments ?? {}),
          }));
        const msgTime = parseTime(msg.timestamp);
        const durationMs = typeof msg.durationMs === 'number' && msg.durationMs >= 0 ? msg.durationMs : null;
        let startedAt = msgTime ?? lastTimestamp ?? entryTime;
        let completedAt =
          msgTime != null && durationMs != null
            ? msgTime + durationMs
            : entryTime ?? (startedAt != null && durationMs != null ? startedAt + durationMs : startedAt);
        if (startedAt != null && completedAt != null && completedAt < startedAt) {
          completedAt = startedAt + (durationMs ?? 0);
        }
        const computedDuration =
          durationMs ?? (startedAt != null && completedAt != null ? Math.max(0, completedAt - startedAt) : null);
        const stepKey = msg.responseId || String(msg.timestamp || '');
        const recordedStep = live?.stepTimings?.get(stepKey) ?? persistedStepTimings.get(stepKey);
        let firstTokenAt = recordedStep?.firstTokenAt ?? null;
        if (firstTokenAt != null && startedAt != null && completedAt != null) {
          firstTokenAt = Math.min(completedAt, Math.max(startedAt, firstTokenAt));
        }

        const usage = normalizeUsage(msg.usage);
        cumulativeUsage = addUsage(cumulativeUsage, usage);
        const provider = msg.provider || currentProvider;
        const modelId = msg.model || currentModel;
        const thinkingLevel = msg.thinkingLevel || currentThinkingLevel;
        const aborted = msg.stopReason === 'aborted';
        const errored = Boolean(msg.errorMessage) || msg.stopReason === 'error';
        const status = errored ? 'error' : aborted ? 'stopped' : 'completed';
        const reqNumber = requests.length + 1;
        const toolCallOnly = !text && !thinking && toolCalls.length > 0;
        const summarySource = text || thinking;
        const title = toolCallOnly
          ? '（仅工具调用）'
          : previewText(summarySource) || (errored ? msg.errorMessage || '请求失败' : '无内容');

        const assistantRec = pushRecord({
          kind: 'message',
          lane: 1,
          turn: currentTurn || 1,
          step: currentStep,
          status,
          isError: errored,
          requestNumber: reqNumber,
          parentIndex: null,
          startedAt,
          firstTokenAt,
          completedAt,
          durationMs: computedDuration,
          title,
          toolCallOnly,
          assistant: {
            thinking,
            text,
            blocks: sanitizeRawBlocks(content),
            toolCalls,
            usage,
            model: modelId,
            provider,
            thinkingLevel,
            stopReason: msg.stopReason,
            ...(msg.errorMessage ? { error: msg.errorMessage } : {}),
          },
        });

        requests.push({
          number: reqNumber,
          id: `req-${reqNumber}`,
          purpose: 'assistant',
          turn: currentTurn || 1,
          step: currentStep,
          recordIndex: assistantRec.index,
          status,
          provider,
          model: modelId,
          options: Object.fromEntries(
            Object.entries({
              provider,
              model: modelId,
              api: msg.api,
              thinkingLevel,
              stopReason: msg.stopReason,
              rawStopReason: msg.rawStopReason,
              responseId: msg.responseId,
            }).filter(([, v]) => v !== undefined),
          ),
          startedAt,
          firstTokenAt,
          completedAt,
          durationMs: computedDuration,
          ...(msg.errorMessage ? { error: msg.errorMessage } : {}),
          toolCallCount: toolCalls.length,
          usage,
          cumulativeUsage,
        });

        if (completedAt != null) lastTimestamp = completedAt;

        // Emit paired tool call records right under their parent assistant step.
        for (const call of toolCalls) {
          emittedToolCallIds.add(call.callId);
          const resultEntry = toolResults.get(call.callId);
          const resultMsg = resultEntry?.message;
          const part = partMap.get(call.callId);
          const liveTool = live?.runningTools?.get(call.callId);
          const toolDuration =
            typeof resultMsg?.durationMs === 'number' && resultMsg.durationMs >= 0
              ? resultMsg.durationMs
              : null;
          const resultEnd = parseTime(resultMsg?.timestamp) ?? parseTime(resultEntry?.timestamp);
          const toolStartedAt =
            resultEnd != null && toolDuration != null
              ? Math.max(completedAt ?? 0, resultEnd - toolDuration)
              : liveTool?.startedAt ?? completedAt ?? lastTimestamp;
          const toolCompletedAt = resultEnd ?? (resultMsg ? toolStartedAt : null);
          const isError = Boolean(resultMsg?.isError) || part?.status === 'error';
          let toolStatus = 'running';
          if (part?.status === waiting) toolStatus = 'waiting';
          else if (resultMsg) toolStatus = isError ? 'error' : 'completed';
          else if (part?.status === 'done') toolStatus = 'completed';
          else if (part?.status === 'error') toolStatus = 'error';
          else if (part?.status === 'stopped' || turnObj?.status === 'stopped') toolStatus = 'stopped';
          else if (turnObj && turnObj.status !== 'running') toolStatus = 'completed';

          const output = resultMsg ? extractContentText(resultMsg.content) : part?.output ?? '';
          const argsPreview = formatArgsPreview(call.args);
          const resultPreview = resultMsg || part?.output != null
            ? previewText(output, 180) || (isError ? '失败' : '无输出')
            : toolStatus === 'waiting'
              ? '等待用户确认…'
              : toolStatus === 'running'
                ? '执行中…'
                : undefined;

          const toolRec = pushRecord({
            kind: liveTool?.parentToolCallId ? 'subtool' : 'tool',
            lane: 2,
            turn: currentTurn || 1,
            step: currentStep,
            status: toolStatus,
            isError,
            requestNumber: null,
            parentIndex: assistantRec.index,
            startedAt: toolStartedAt,
            firstTokenAt: null,
            completedAt: toolStatus === 'running' || toolStatus === 'waiting' ? null : toolCompletedAt,
            durationMs:
              toolStatus === 'running' || toolStatus === 'waiting'
                ? null
                : toolDuration ??
                  (toolStartedAt != null && toolCompletedAt != null
                    ? Math.max(0, toolCompletedAt - toolStartedAt)
                    : null),
            title: call.name,
            argsPreview,
            resultPreview,
            tool: {
              callId: call.callId,
              name: call.name,
              args: call.args,
              output,
              details: sanitizeDetails(resultMsg?.details),
              ...(part?.files?.length ? { files: part.files } : {}),
              ...(part?.renderJobId ? { renderJobId: part.renderJobId, renderPhase: part.renderPhase } : {}),
              ...(part?.renderProgress ? { renderProgress: part.renderProgress } : {}),
              ...(part?.plan ? { plan: part.plan } : {}),
              ...(part?.answer ? { answer: part.answer } : {}),
              ...(toolSchemas.has(call.name) ? { schema: toolSchemas.get(call.name) } : {}),
            },
          });
          call.targetIndex = toolRec.index;
          if (toolCompletedAt != null) lastTimestamp = Math.max(lastTimestamp ?? 0, toolCompletedAt);
        }
      }
    }
  }

  // Fallback synthesis for any turns not yet persisted in entries (e.g. legacy/stopped/mock turns).
  for (let tIdx = currentTurn; tIdx < turns.length; tIdx++) {
    const turnObj = turns[tIdx];
    const turnNumber = tIdx + 1;
    const baseTime = turnObj.startedAt ?? lastTimestamp ?? (chat?.updated ? chat.updated - (turnObj.timing?.totalMs ?? 0) : null);
    let cursor = baseTime;
    const images = turnObj.images ?? [];
    const videos = turnObj.videos ?? [];
    const badges = [
      videos.length ? `视频 ×${videos.length}` : '',
      images.length ? `图片 ×${images.length}` : '',
      previewText(turnObj.text) || (!images.length && !videos.length ? '（空消息）' : ''),
    ].filter(Boolean);

    pushRecord({
      kind: 'user',
      lane: 0,
      turn: turnNumber,
      step: 1,
      status: 'completed',
      isError: false,
      requestNumber: null,
      parentIndex: null,
      startedAt: cursor,
      firstTokenAt: null,
      completedAt: cursor,
      durationMs: 0,
      title: badges.join(' · '),
      user: {
        text: turnObj.text ?? '',
        rawBlocks: turnObj.text ? [{ type: 'text', text: turnObj.text }] : [],
        images,
        videos,
        ...(turnObj.generationArgs ? { generationArgs: turnObj.generationArgs } : {}),
        source: '用户',
      },
    });

    const parts = turnObj.parts ?? [];
    let step = 0;
    let pendingText = '';
    let lastAssistantRec = null;

    const flushAssistant = (calls = [], finalUsage = null) => {
      if (!pendingText && !calls.length && !finalUsage) return null;
      step++;
      const reqNumber = requests.length + 1;
      const modelMs =
        step === 1 && turnObj.timing?.modelMs
          ? Math.round(turnObj.timing.modelMs / Math.max(1, turnObj.timing.modelCalls || 1))
          : null;
      const startedAt = cursor;
      const completedAt =
        turnObj.status === 'running' && !calls.length
          ? null
          : startedAt != null && modelMs != null
            ? startedAt + modelMs
            : startedAt;
      if (completedAt != null) cursor = completedAt;
      const usage = finalUsage ? normalizeUsage(finalUsage) : null;
      cumulativeUsage = addUsage(cumulativeUsage, usage);
      const errored = turnObj.status === 'error' && !calls.length;
      const status =
        turnObj.status === 'running' && !calls.length
          ? 'running'
          : errored
            ? 'error'
            : turnObj.status === 'stopped' && !calls.length
              ? 'stopped'
              : 'completed';
      const toolCallOnly = !pendingText.trim() && calls.length > 0;
      const textValue = pendingText;
      pendingText = '';
      const toolCallSummaries = calls.map((p) => ({
        callId: p.id,
        name: p.name,
        args: sanitizeDetails(p.args ?? {}),
      }));
      const rec = pushRecord({
        kind: 'message',
        lane: 1,
        turn: turnNumber,
        step,
        status,
        isError: errored,
        requestNumber: reqNumber,
        parentIndex: null,
        startedAt,
        firstTokenAt: null,
        completedAt,
        durationMs: completedAt != null && startedAt != null ? Math.max(0, completedAt - startedAt) : null,
        title: toolCallOnly ? '（仅工具调用）' : previewText(textValue) || (errored ? turnObj.error || '请求失败' : '无内容'),
        toolCallOnly,
        assistant: {
          thinking: '',
          text: textValue,
          blocks: [
            ...(textValue ? [{ type: 'text', text: textValue }] : []),
            ...toolCallSummaries.map((c) => ({ type: 'tool-call', callId: c.callId, name: c.name, args: c.args })),
          ],
          toolCalls: toolCallSummaries,
          usage,
          model: currentModel,
          provider: currentProvider,
        },
      });
      requests.push({
        number: reqNumber,
        id: `req-${reqNumber}`,
        purpose: 'assistant',
        turn: turnNumber,
        step,
        recordIndex: rec.index,
        status,
        provider: currentProvider,
        model: currentModel,
        options: Object.fromEntries(
          Object.entries({ provider: currentProvider, model: currentModel }).filter(([, v]) => v !== undefined),
        ),
        startedAt,
        firstTokenAt: null,
        completedAt,
        durationMs: completedAt != null && startedAt != null ? Math.max(0, completedAt - startedAt) : null,
        ...(errored && turnObj.error ? { error: turnObj.error } : {}),
        toolCallCount: calls.length,
        usage,
        cumulativeUsage,
      });
      lastAssistantRec = rec;
      return rec;
    };

    for (const part of parts) {
      if (part.type === 'text') {
        pendingText += (pendingText ? '\n' : '') + (part.text ?? '');
        continue;
      }
      if (part.type === 'steer') {
        flushAssistant([]);
        const steerTs = part.timestamp ?? cursor;
        const isPending = part.status === 'pending' && turnObj.status === 'running';
        const sImgs = part.images ?? [];
        const sVids = part.videos ?? [];
        const sBadges = [
          isPending ? '等待插话' : '插话',
          sVids.length ? `视频 ×${sVids.length}` : '',
          sImgs.length ? `图片 ×${sImgs.length}` : '',
          previewText(part.text),
        ].filter(Boolean);
        pushRecord({
          kind: 'user',
          lane: 0,
          turn: turnNumber,
          step: step + 1,
          status: isPending ? 'running' : 'completed',
          isError: false,
          requestNumber: null,
          parentIndex: null,
          startedAt: steerTs,
          firstTokenAt: null,
          completedAt: isPending ? null : steerTs,
          durationMs: isPending ? null : 0,
          title: sBadges.join(' · '),
          user: {
            text: part.text ?? '',
            rawBlocks: part.text ? [{ type: 'text', text: part.text }] : [],
            images: sImgs,
            videos: sVids,
            source: isPending ? '用户（等待插话）' : '用户（插话）',
          },
        });
        continue;
      }
      if (part.type === 'tool') {
        const parent = flushAssistant([part]);
        emittedToolCallIds.add(part.id);
        const key = part.name === 'hyperframes' && part.args?.action ? 'hf.' + part.args.action : part.name;
        const stat = turnObj.timing?.tools?.[key];
        const avgMs = stat?.calls ? Math.round(stat.ms / stat.calls) : null;
        const toolStart = cursor;
        const isRunning = part.status === 'running' && turnObj.status === 'running';
        const isWaiting = part.status === waiting;
        const toolEnd = isRunning || isWaiting ? null : toolStart != null && avgMs != null ? toolStart + avgMs : toolStart;
        if (toolEnd != null) cursor = toolEnd;
        const isError = part.status === 'error';
        const toolStatus = isWaiting
          ? 'waiting'
          : isRunning
            ? 'running'
            : isError
              ? 'error'
              : part.status === 'stopped' || (part.status === 'running' && turnObj.status === 'stopped')
                ? 'stopped'
                : 'completed';
        const toolRec = pushRecord({
          kind: 'tool',
          lane: 2,
          turn: turnNumber,
          step,
          status: toolStatus,
          isError,
          requestNumber: null,
          parentIndex: parent?.index ?? lastAssistantRec?.index ?? null,
          startedAt: toolStart,
          firstTokenAt: null,
          completedAt: toolEnd,
          durationMs: toolEnd != null && toolStart != null ? Math.max(0, toolEnd - toolStart) : null,
          title: part.name,
          argsPreview: formatArgsPreview(part.args),
          resultPreview:
            isRunning
              ? '执行中…'
              : isWaiting
                ? '等待用户确认…'
                : previewText(part.output ?? '', 180) || (isError ? '失败' : '无输出'),
          tool: {
            callId: part.id,
            name: part.name,
            args: sanitizeDetails(part.args ?? {}),
            output: part.output ?? '',
            ...(part.files?.length ? { files: part.files } : {}),
            ...(part.renderJobId ? { renderJobId: part.renderJobId, renderPhase: part.renderPhase } : {}),
            ...(part.renderProgress ? { renderProgress: part.renderProgress } : {}),
            ...(part.plan ? { plan: part.plan } : {}),
            ...(part.answer ? { answer: part.answer } : {}),
          },
        });
        if (parent?.assistant?.toolCalls?.[0]) parent.assistant.toolCalls[0].targetIndex = toolRec.index;
      }
    }

    if (pendingText || (!parts.length && turnObj.status === 'error') || turnObj.usage) {
      if (pendingText || !lastAssistantRec) {
        flushAssistant([], turnObj.usage);
      } else if (turnObj.usage && lastAssistantRec && !lastAssistantRec.assistant.usage) {
        const usage = normalizeUsage(turnObj.usage);
        lastAssistantRec.assistant.usage = usage;
        cumulativeUsage = addUsage(cumulativeUsage, usage);
        const req = requests.at(-1);
        if (req) {
          req.usage = usage;
          req.cumulativeUsage = cumulativeUsage;
        }
      }
    }
    currentTurn = turnNumber;
    currentStep = step;
    if (cursor != null) lastTimestamp = cursor;
  }

  // Append live in-flight compaction, streaming assistant response, pending steers, or running tools not yet in entries.
  const activeTurn = turns.at(-1);
  if (live && activeTurn?.status === 'running') {
    const turnNumber = Math.max(1, turns.length);
    if (hasUserEntries) {
      for (const sPart of activeTurn.parts ?? []) {
        if (sPart.type === 'steer' && sPart.status === 'pending') {
          const sImgs = sPart.images ?? [];
          const sVids = sPart.videos ?? [];
          const sBadges = [
            '等待插话',
            sVids.length ? `视频 ×${sVids.length}` : '',
            sImgs.length ? `图片 ×${sImgs.length}` : '',
            previewText(sPart.text),
          ].filter(Boolean);
          pushRecord({
            kind: 'user',
            lane: 0,
            turn: turnNumber,
            step: currentStep + 1,
            status: 'running',
            isError: false,
            requestNumber: null,
            parentIndex: null,
            startedAt: sPart.timestamp ?? Date.now(),
            firstTokenAt: null,
            completedAt: null,
            durationMs: null,
            title: sBadges.join(' · '),
            user: {
              text: sPart.text ?? '',
              rawBlocks: sPart.text ? [{ type: 'text', text: sPart.text }] : [],
              images: sImgs,
              videos: sVids,
              source: '用户（等待插话）',
            },
          });
        }
      }
    }
    if (live.compacting) {
      const reqNumber = requests.length + 1;
      const rec = pushRecord({
        kind: 'compacted',
        lane: 1,
        turn: turnNumber,
        step: 0,
        status: 'running',
        isError: false,
        requestNumber: reqNumber,
        parentIndex: null,
        startedAt: live.compacting.startedAt,
        firstTokenAt: null,
        completedAt: null,
        durationMs: null,
        title: '正在压缩上下文…',
        compaction: {
          summary: '',
        },
      });
      requests.push({
        number: reqNumber,
        id: `req-${reqNumber}`,
        purpose: 'compaction',
        turn: turnNumber,
        step: 0,
        recordIndex: rec.index,
        status: 'running',
        provider: currentProvider,
        model: currentModel,
        options: { provider: currentProvider, model: currentModel, purpose: 'compaction' },
        startedAt: live.compacting.startedAt,
        firstTokenAt: null,
        completedAt: null,
        durationMs: null,
        toolCallCount: 0,
        usage: null,
        cumulativeUsage,
      });
    }
    if (live.partial && hasUserEntries) {
      const stepNumber = currentStep + 1;
      const reqNumber = requests.length + 1;
      const { thinking, text, startedAt, firstTokenAt } = live.partial;
      const preview = previewText(text || thinking) || '正在生成…';
      const rec = pushRecord({
        kind: 'message',
        lane: 1,
        turn: turnNumber,
        step: stepNumber,
        status: 'running',
        isError: false,
        requestNumber: reqNumber,
        parentIndex: null,
        startedAt,
        firstTokenAt,
        completedAt: null,
        durationMs: null,
        title: preview,
        toolCallOnly: false,
        assistant: {
          thinking,
          text,
          blocks: [
            ...(thinking ? [{ type: 'thinking', text: thinking }] : []),
            ...(text ? [{ type: 'text', text }] : []),
          ],
          toolCalls: [],
          usage: null,
          model: currentModel,
          provider: currentProvider,
          thinkingLevel: currentThinkingLevel,
        },
      });
      requests.push({
        number: reqNumber,
        id: `req-${reqNumber}`,
        purpose: 'assistant',
        turn: turnNumber,
        step: stepNumber,
        recordIndex: rec.index,
        status: 'running',
        provider: currentProvider,
        model: currentModel,
        options: Object.fromEntries(
          Object.entries({
            provider: currentProvider,
            model: currentModel,
            thinkingLevel: currentThinkingLevel,
          }).filter(([, v]) => v !== undefined),
        ),
        startedAt,
        firstTokenAt,
        completedAt: null,
        durationMs: null,
        ...(live.retry ? { retry: live.retry } : {}),
        toolCallCount: 0,
        usage: null,
        cumulativeUsage,
      });
    }
    for (const tool of live.runningTools.values()) {
      if (emittedToolCallIds.has(tool.id)) continue;
      const part = partsByTurn.at(-1)?.get(tool.id);
      const lastMsg = records.findLast((r) => r.kind === 'message' && r.turn === turnNumber);
      pushRecord({
        kind: tool.parentToolCallId ? 'subtool' : 'tool',
        lane: 2,
        turn: turnNumber,
        step: lastMsg?.step ?? Math.max(1, currentStep),
        status: 'running',
        isError: false,
        requestNumber: null,
        parentIndex: lastMsg?.index ?? null,
        startedAt: tool.startedAt,
        firstTokenAt: null,
        completedAt: null,
        durationMs: null,
        title: tool.name,
        argsPreview: formatArgsPreview(tool.args),
        resultPreview: '执行中…',
        tool: {
          callId: tool.id,
          name: tool.name,
          args: sanitizeDetails(tool.args),
          output: '',
          ...(part?.renderJobId ? { renderJobId: part.renderJobId, renderPhase: part.renderPhase } : {}),
          ...(part?.renderProgress ? { renderProgress: part.renderProgress } : {}),
          ...(toolSchemas.has(tool.name) ? { schema: toolSchemas.get(tool.name) } : {}),
        },
      });
    }
  }

  // Compute total elapsed summary across turns (prefer recorded turn timings, fall back to span bounds).
  let totalDurationMs = 0;
  let hasTurnTiming = false;
  for (const turn of turns) {
    if (typeof turn.timing?.totalMs === 'number') {
      totalDurationMs += turn.timing.totalMs;
      hasTurnTiming = true;
    }
  }
  if (!hasTurnTiming) {
    const times = records
      .flatMap((r) => [r.startedAt, r.completedAt])
      .filter((t) => typeof t === 'number' && Number.isFinite(t));
    if (times.length >= 2) {
      totalDurationMs = Math.max(0, Math.max(...times) - Math.min(...times));
    }
  }
  const toolCallsCount = records.filter((r) => r.kind === 'tool' || r.kind === 'subtool').length;

  const payload = {
    chatId: chat?.id ?? '',
    title: chat?.title ?? '',
    status: activeTurn?.status ?? 'done',
    summary: {
      turns: turns.length,
      requests: requests.length,
      toolCalls: toolCallsCount,
      totalDurationMs,
      usage: cumulativeUsage,
    },
    requests,
    records,
  };

  return redactKey ? stripSecret(payload, redactKey) : payload;
}
