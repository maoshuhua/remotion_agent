import { mkdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { referenceContext } from '../search/reference-context.js';
import { readSearchConfig } from '../search/search-config.js';
import { readModelConfig, modelSessionOptions } from './model-config.js';
import { generationInstructions } from '../render/generation-spec.js';
import { audioJobs } from '../tools/audio-jobs.js';
import { generateAudio } from '../tools/generate-audio.js';
import { isolateForm } from '../tools/generate-form-for-info-collection.js';
import { createTools } from '../tools/tool-registry.js';
import { createPlanTracker } from './plan-tracker.js';

const project = resolve(import.meta.dirname, '../..');
const VISUAL_TOOLS = new Set(['hyperframes', 'blender', 'inspect_video', 'image_search']);
const MAX_CACHED_VISUAL_RESULTS = 4;
const VISUAL_PRUNE_STEP = 3;

function hasImagePart(message) {
  return Array.isArray(message?.content) && message.content.some((c) => c.type === 'image');
}

// Preserve historical message bytes so consecutive requests hit the KV prefix cache.
// Only prune older visual contact sheets in quantized batches when >4 accumulate.
export function retainVisualContext(messages) {
  const visualIndices = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.role === 'toolResult' && VISUAL_TOOLS.has(m.toolName) && hasImagePart(m)) {
      visualIndices.push(i);
    }
  }
  if (visualIndices.length <= MAX_CACHED_VISUAL_RESULTS) return messages;

  const latestPreview = messages.findLast(
    (m) => m.role === 'toolResult' && ['hyperframes', 'blender'].includes(m.toolName) && hasImagePart(m),
  );
  const latestReference = messages.findLast(
    (m) => m.role === 'toolResult' && m.toolName === 'inspect_video' && hasImagePart(m),
  );
  const latestSearch = messages.findLast(
    (m) => m.role === 'toolResult' && m.toolName === 'image_search' && hasImagePart(m),
  );
  const cutoffRank = Math.floor((visualIndices.length - 2) / VISUAL_PRUNE_STEP) * VISUAL_PRUNE_STEP;
  const keepIndices = new Set(visualIndices.slice(cutoffRank));

  return messages.map((m, idx) => {
    if (m.role !== 'toolResult' || !VISUAL_TOOLS.has(m.toolName) || !hasImagePart(m)) return m;
    if (keepIndices.has(idx) || m === latestPreview || m === latestReference || m === latestSearch) return m;
    return { ...m, content: m.content.filter((c) => c.type !== 'image') };
  });
}

// Filter only the model's copy. Keep persisted receipts and original chat turns intact.
function resumeContext(messages, projectDir) {
  const prefix = join(projectDir, 'skills') + '/';
  const promptRoots = [projectDir, project].map(root => join(root, 'prompts') + '/');
  const retired = path => typeof path === 'string' && (path.startsWith(prefix) ||
    (path.endsWith('/SKILL.md') && promptRoots.some(root => path.startsWith(root))));
  const removed = new Set();
  const batches = new Map();
  const omitted = '旧版制作规则已停用。';
  return messages.map((message) => {
    if (message.role === 'assistant') {
      const content = message.content.map((call) => {
        if (call.type !== 'toolCall') return call;
        if (['read', 'read_file'].includes(call.name) && retired(call.arguments?.path)) {
          removed.add(call.id);
          return null;
        }
        if (call.name === 'read_many' && Array.isArray(call.arguments?.files)) {
          const files = call.arguments.files.filter(file => !retired(file?.path));
          if (files.length === call.arguments.files.length) return call;
          if (!files.length) {
            removed.add(call.id);
            return null;
          }
          batches.set(call.id, call.arguments.files);
          return { ...call, arguments: { ...call.arguments, files } };
        }
        if (call.name !== 'motion_generate_bgm') return call;
        // The former language field described the prompt, not spoken dialogue.
        const { prompt, duration } = call.arguments ?? {};
        return { ...call, name: 'generate_audio', arguments: { type: 'music', prompt, duration } };
      }).filter(Boolean);
      if (content.length < message.content.length && !content.some(part => part.type !== 'thinking')) return null;
      return { ...message, content };
    }
    if (message.role === 'toolResult' && message.toolName === 'motion_generate_bgm') {
      return { ...message, toolName: 'generate_audio' };
    }
    if (message.role === 'toolResult' && removed.has(message.toolCallId)) return null;
    if (message.role === 'toolResult' && message.toolName === 'activate_skill') {
      return { ...message, content: [{ type: 'text', text: omitted }] };
    }
    if (message.role === 'toolResult' && batches.has(message.toolCallId)) {
      // Each read_many item starts with the JSON header emitted by batch-files.js.
      const files = batches.get(message.toolCallId);
      let index = 0;
      const headers = new Map(files.map(({ path }, i) => [
        JSON.stringify({ index: i + 1, path }), retired(path) ? null : JSON.stringify({ index: ++index, path }),
      ]));
      let skip = true;
      const content = message.content.flatMap(part => {
        if (!headers.has(part.text)) return skip ? [] : [part];
        const text = headers.get(part.text);
        skip = !text;
        return skip ? [] : [{ ...part, text }];
      });
      return { ...message, content: content.length ? content : [{ type: 'text', text: omitted }] };
    }
    if (message.role !== 'user') return message;
    const strip = (text) =>
      text.replace(/^<skill name="[^"]+" location="([^"]+)">\n[\s\S]*?\n<\/skill>(?:\n\n|$)/, (body, location) =>
        retired(location) ? '' : body,
      ) || omitted;
    const content =
      typeof message.content === 'string'
        ? strip(message.content)
        : message.content.map((part) => (part.type === 'text' ? { ...part, text: strip(part.text) } : part));
    return { ...message, content };
  }).filter(Boolean);
}

function createVideoDeliveryGuard() {
  const guardType = 'motion-delivery-guard';
  const callArgs = new Map();
  let activeVideoWork = false;
  let deliveredMp4 = false;
  let checkCount = 0;
  let lastCheckOk = true;
  let nudges = 0;
  return {
    register(pi) {
      pi.on('before_agent_start', () => {
        callArgs.clear();
        activeVideoWork = false;
        deliveredMp4 = false;
        checkCount = 0;
        lastCheckOk = true;
        nudges = 0;
      });
      pi.on('tool_execution_start', ({ toolCallId, args }) => {
        callArgs.set(toolCallId, args);
      });
      pi.on('tool_execution_end', ({ toolCallId, toolName, result, isError }) => {
        const args = callArgs.get(toolCallId);
        callArgs.delete(toolCallId);
        if (toolName === 'hyperframes') {
          const action = args?.action;
          if (['prepare', 'compose', 'review', 'snapshot', 'render', 'export', 'variants'].includes(action)) {
            activeVideoWork = true;
          }
          if (['compose', 'review', 'check'].includes(action)) {
            checkCount++;
            lastCheckOk = !isError && !result?.isError && result?.details?.ok === true;
          }
        } else if (toolName === 'blender' && ['build', 'preview', 'preview_range', 'render'].includes(args?.action)) {
          activeVideoWork = true;
        } else if (toolName === 'present_files' && !isError && !result?.isError) {
          const files = result?.details?.files;
          if (Array.isArray(files) && files.some((f) => f?.status === 'success' && /\.mp4$/i.test(f.path || ''))) {
            deliveredMp4 = true;
          }
        }
      });
      pi.on('context', ({ messages }) => ({
        messages: messages.filter((m) => m.customType !== guardType || m === messages.at(-1)),
      }));
      pi.on('agent_before_settle', (event) => {
        if (event.outcome !== 'completed' || !activeVideoWork || deliveredMp4 || nudges >= 2) return;
        if (checkCount >= 3 && !lastCheckOk) return;
        const last = event.context.llmMessages.at(-1);
        if (last?.role !== 'assistant' || last.stopReason !== 'stop') return;
        nudges++;
        return {
          continue: true,
          entries: [
            ...event.entries,
            {
              type: 'custom_message',
              customType: guardType,
              display: false,
              content:
                '尚未通过 present_files 交付经过验收的 MP4 成片。请勿中途停止或发起文字追问，立即在检查预算内完成剩余制作、hyperframes review/export 验收，并调用 present_files 交付最终 MP4 视频后再输出总结。',
            },
          ],
        };
      });
    },
  };
}

export async function createPiAgent({
  projectDir = project,
  model,
  modelEnv,
  audioEnv,
  searchEnv,
  entries,
  effort,
  fileCards,
  forms = false,
  resumePlan,
  generationArgs,
} = {}) {
  projectDir = await realpath(projectDir);
  const workspace = join(projectDir, 'workspace');
  await mkdir(workspace, { recursive: true });
  const cwd = await realpath(workspace);
  if (cwd !== workspace) throw new Error('Expected a real workspace directory');
  const agentDir = join(projectDir, '.pi-state');
  const settingsManager = SettingsManager.inMemory({
    retry: {
      enabled: true,
      maxRetries: 6,
      baseDelayMs: 2500,
      provider: { maxRetries: 3, maxRetryDelayMs: 60000 },
    },
  });
  const jobs = audioJobs(generateAudio(cwd, audioEnv ?? process.env));
  const searchCache = new Map();
  const deliveryGuard = createVideoDeliveryGuard();
  const planTracker = createPlanTracker(resumePlan);
  const loader = new DefaultResourceLoader({
    cwd: projectDir,
    agentDir,
    settingsManager,
    noExtensions: true,
    noContextFiles: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    // Pi appends the model description separately from the prompt template.
    extensionFactories: [
      (pi) => {
        deliveryGuard.register(pi);
        planTracker.register(pi);
        pi.on('before_agent_start', () => {
          jobs.clear();
          searchCache.clear();
        });
        pi.on('context', ({ messages }) => {
          messages = messages.filter(m => m.customType !== 'motion-form-resume');
          const pending = jobs.pending();
          const context = [...retainVisualContext(referenceContext(messages))];
          if (pending.length)
            context.push({
              role: 'user',
              timestamp: Date.now(),
              content:
                '后台音频状态 ' +
                JSON.stringify(pending) +
                '。先完成独立工作，整合或结束前用 await_audio 收取结果，不要轮询或重新提交。',
            });
          return { messages: context };
        });
        if (entries?.length)
          pi.on('context', ({ messages }) => ({
            messages: resumeContext(messages, projectDir),
          }));
        pi.on('before_agent_start', ({ systemPromptOptions: { model, sections } }) => {
          if (generationArgs) sections.video_settings = generationInstructions(generationArgs);
          if (!model) return;
          const label = model.name === model.id ? model.id : `${model.name}（${model.id}）`;
          sections.model = `当前使用的模型是 ${label}，由 ${model.provider} 提供。`;
        });
      },
    ],
    systemPrompt: join(project, 'prompts', 'system.md'),
  });
  await loader.reload();
  const config = model ? null : await readModelConfig(projectDir, modelEnv);
  const search = await readSearchConfig(projectDir, searchEnv);
  if (!(model ? model.input?.includes('image') : config?.vision)) search.image = undefined;
  const customTools = createTools(cwd, { fileCards, forms, jobs, generationArgs, search, searchCache });
  if (config && effort && (config.effort !== 'none' || config.effortLevels.includes(effort))) {
    config.effort = effort;
    if (config.effortLevels.length) config.dynamicEffort = 'false';
  }
  const provider = model ? { model } : await modelSessionOptions(config, agentDir);
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    ...provider,
    settingsManager,
    resourceLoader: loader,
    sessionManager: SessionManager.inMemory(cwd, undefined, entries),
    customTools,
    tools: customTools.map((tool) => tool.name),
  });
  const dispose = session.dispose.bind(session);
  session.dispose = () => {
    jobs.clear();
    searchCache.clear();
    return dispose();
  };
  const abort = session.abort.bind(session);
  session.abort = () => {
    jobs.clear();
    return abort();
  };
  if (forms) {
    isolateForm(session.agent);
    // Enter through Pi's normal lifecycle (settings, retries and plan reconciliation).
    // The marker is filtered from model context. Only the actual tool result is sent.
    session.resumeForm = () => session.sendCustomMessage(
      { customType: 'motion-form-resume', content: '', display: false }, { triggerTurn: true },
    );
  }
  planTracker.bind(session.agent);
  session.planTracker = planTracker;
  return session;
}
