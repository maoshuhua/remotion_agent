import { mkdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { readModelConfig, modelSessionOptions } from './model-config.js';
import { generationInstructions } from '../render/generation-spec.js';
import { audioJobs } from '../tools/audio-jobs.js';
import { generateAudio } from '../tools/generate-audio.js';
import { isolateForm } from '../tools/generate-form-for-info-collection.js';
import { createTools } from '../tools/tool-registry.js';
import { createPlanTracker } from './plan-tracker.js';

const project = resolve(import.meta.dirname, '../..');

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

export async function createPiAgent({
  projectDir = project,
  model,
  modelEnv,
  audioEnv,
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
  const settingsManager = SettingsManager.inMemory();
  const jobs = audioJobs(generateAudio(cwd, audioEnv ?? process.env));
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
        planTracker.register(pi);
        pi.on('before_agent_start', () => {
          jobs.clear();
        });
        pi.on('context', ({ messages }) => {
          messages = messages.filter(m => m.customType !== 'motion-form-resume');
          const pending = jobs.pending();
          const latest = messages.findLast(
            (m) =>
              m.role === 'toolResult' && m.toolName === 'hyperframes' && m.content.some((c) => c.type === 'image'),
          );
          const context = messages.map((m, i) => {
            if (m.role !== 'toolResult') return m;
            if (
              latest &&
              m !== latest &&
              m.toolName === 'hyperframes' &&
              m.content.some((c) => c.type === 'image')
            )
              return { ...m, content: m.content.filter((c) => c.type !== 'image') };
            if (
              m.toolName === 'bash' &&
              i < messages.length - 8 &&
              !m.isError &&
              m.content.some((c) => c.text?.length > 4000)
            )
              return {
                ...m,
                content: m.content.map((c) =>
                  c.text?.length > 4000
                    ? { ...c, text: c.text.slice(0, 1600) + '...[历史输出节选]...' + c.text.slice(-800) }
                    : c,
                ),
              };
            return m;
          });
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
  const customTools = createTools(cwd, { fileCards, forms, jobs, generationArgs });
  const config = model ? null : await readModelConfig(projectDir, modelEnv);
  if (config && config.effort !== 'none' && effort) config.effort = effort;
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
