import {reasoningLevel} from './reasoning-stage.js';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {parseEnv} from 'node:util';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {getApiProvider} from '@earendil-works/pi-ai/compat';

const levels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

function supportedEfforts(id, override, effort) {
  if (override) {
    const options = [...new Set(override.split(',').map(v => v.trim()))];
    if (options.some(v => !levels.includes(v)) || (effort && !options.includes(effort))) {
      throw new Error('AI_REASONING_LEVELS 无效或缺少默认推理级别');
    }
    return options;
  }
  // The gateway's chat endpoint advertises fewer levels than the Codex catalog.
  if (id === 'gpt-6.3-astra') return ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
  if (id === 'deepseek-flash') return ['none', 'low', 'high', 'max'];
  return [];
}

export async function readModelConfig(projectDir, env = process.env) {
  const explicitFile = env.AI_ENV_FILE || env.PAVO_MODEL_ENV_FILE;
  const file = explicitFile ? resolve(explicitFile) : join(projectDir, '.env');
  // Keep the gateway and its credential together. Never merge two providers.
  const hasModel = cfg => cfg.AI_MODEL || cfg.AI_BASE_URL || cfg.CANVAS_AI_MODEL || cfg.CANVAS_AI_BASE_URL;
  let cfg = env;
  if (!hasModel(env)) {
    try {
      cfg = parseEnv(await readFile(file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT' || explicitFile) throw e;
      return null;
    }
  }
  const legacy = !cfg.AI_BASE_URL && !cfg.AI_MODEL;
  const value = name => {
    const field = legacy ? 'CANVAS_AI_' + (name === 'API_KEY' ? 'KEY' : name) : 'AI_' + name;
    return cfg[field]?.trim();
  };
  const id = value('MODEL');
  const url = value('BASE_URL');
  if (!id && !url && !explicitFile) return null;
  if (!id || !url) throw new Error('模型配置缺少 AI_MODEL 或 AI_BASE_URL');
  if (!URL.canParse(url)) throw new Error('AI_BASE_URL 无效');
  const endpoint = new URL(url);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash || /\/chat\/completions\/?$/.test(endpoint.pathname)) {
    throw new Error('AI_BASE_URL 应指向模型 API 根地址');
  }
  function choice(field, allowed, fallback) {
    const setting = value(field) || fallback;
    if (setting && !allowed.includes(setting)) throw new Error('AI_' + field + ' 无效');
    return setting;
  }
  function number(field, fallback, min, max) {
    const n = Number(value(field) || fallback);
    if (!Number.isFinite(n) || n < min || n > max || (field !== 'TEMPERATURE' && !Number.isInteger(n))) {
      throw new Error('AI_' + field + ' 无效');
    }
    return n;
  }
  const effort = choice('REASONING_EFFORT', levels);
  const effortLevels = supportedEfforts(id, value('REASONING_LEVELS'), effort);
  const bearer = choice('AUTH_MODE', ['bearer', 'none'], 'bearer') === 'bearer';
  const key = bearer ? value('API_KEY') : undefined;
  if (bearer && !key) throw new Error('模型配置缺少 AI_API_KEY');
  return {
    id, baseUrl: endpoint.href.replace(/\/$/, ''), key,
    vision: choice('SUPPORTS_VISION', ['true', 'false'], 'false') === 'true',
    temperature: number('TEMPERATURE', 0.2, 0, 2),
    maxTokens: number('MAX_OUTPUT_TOKENS', 8192, 1, 1000000),
    timeoutMs: number('TIMEOUT_MS', 600000, 1000, 1800000),
    effort, effortLevels,
    finishEffort: choice('FINISH_EFFORT', levels),
    dynamicEffort: choice('DYNAMIC_EFFORT', ['auto', 'true', 'false'], 'auto'),
    promptCache: choice('PROMPT_CACHE', ['auto', 'anthropic', 'openai', 'none'], 'auto'),
    parallel: choice('PARALLEL_TOOL_CALLS', ['true','false'], 'true') === 'true',
    tier: choice('SERVICE_TIER', ['auto', 'default', 'flex', 'scale', 'priority']),
  };
}

const EPHEMERAL_REMINDER_RE = /^(后台音频状态 |本轮最新计划（仅为状态数据）|仅核对本轮计划。|尚未通过 present_files 交付经过验收的 MP4 成片。)/;

function messageText(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (!Array.isArray(message.content)) return '';
  return message.content
    .filter((part) => part?.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text)
    .join('\n');
}

function isEphemeralReminder(message) {
  return message?.role === 'user' && EPHEMERAL_REMINDER_RE.test(messageText(message));
}

function takeCacheControl(message) {
  if (!Array.isArray(message?.content)) return undefined;
  let found;
  for (const part of message.content) {
    if (part?.cache_control) {
      found = part.cache_control;
      delete part.cache_control;
    }
  }
  return found;
}

function attachCacheControl(message, cacheControl) {
  if (!message || !['user', 'assistant', 'tool'].includes(message.role)) return false;
  if (typeof message.content === 'string') {
    if (!message.content.length) return false;
    message.content = [{type: 'text', text: message.content, cache_control: cacheControl}];
    return true;
  }
  if (!Array.isArray(message.content)) return false;
  for (let i = message.content.length - 1; i >= 0; i--) {
    const part = message.content[i];
    if (part?.type === 'text' && typeof part.text === 'string' && part.text.length > 0) {
      part.cache_control = cacheControl;
      return true;
    }
  }
  return false;
}

// Keep the conversation cache_control breakpoint on the last persisted history message
// rather than an ephemeral tail reminder that disappears on the very next step.
export function anchorConversationCacheBreakpoint(messages) {
  if (!Array.isArray(messages) || messages.length < 2) return messages;
  let ephemeralStart = messages.length;
  while (ephemeralStart > 1 && isEphemeralReminder(messages[ephemeralStart - 1])) {
    ephemeralStart--;
  }
  if (ephemeralStart === messages.length) return messages;

  let cacheControl;
  for (let i = ephemeralStart; i < messages.length; i++) {
    cacheControl = takeCacheControl(messages[i]) ?? cacheControl;
  }
  if (!cacheControl) return messages;

  for (let i = ephemeralStart - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === 'system' || msg.role === 'developer') break;
    if (attachCacheControl(msg, cacheControl)) return messages;
  }
  attachCacheControl(messages[messages.length - 1], cacheControl);
  return messages;
}

export function resolvePromptCacheFormat({id = '', baseUrl = '', promptCache = 'auto'} = {}) {
  if (promptCache === 'none') return 'none';
  if (promptCache === 'anthropic') return 'anthropic';
  if (promptCache === 'openai') return 'openai';
  if (/^deepseek/i.test(id)) return 'openai';
  if (/(claude|anthropic|-astra|-sol)/i.test(id) || /(agrouter|anthropic|bedrock)/i.test(baseUrl)) {
    return 'anthropic';
  }
  return 'openai';
}

export async function modelSessionOptions(config, agentDir) {
  if (!config) return {};
  const {id, baseUrl, key, vision, maxTokens, temperature, timeoutMs, effort, tier} = config;
  const cacheFormat = resolvePromptCacheFormat(config);
  const useDynamicEffort =
    config.dynamicEffort === 'true' || (config.dynamicEffort !== 'false' && cacheFormat !== 'anthropic');
  const provider = 'model-gateway';
  const api = 'openai-completions';
  const modelRuntime = await ModelRuntime.create({authPath: join(agentDir, 'auth.json'), modelsPath: null});
  modelRuntime.registerProvider(provider, {
    name: 'Model Gateway', baseUrl, api,
    models: [{
      id, name: id, maxTokens, contextWindow: Math.max(128000, maxTokens),
      reasoning: Boolean(effort && effort !== 'none'),
      input: vision ? ['text', 'image'] : ['text'],
      cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0},
      compat: {
        maxTokensField: 'max_tokens',
        supportsStore: false,
        supportsDeveloperRole: false,
        ...(cacheFormat === 'anthropic' ? {cacheControlFormat: 'anthropic'} : {}),
        promptCacheKeyMode: cacheFormat === 'none' ? 'disabled' : 'enabled',
      },
    }],
    streamSimple(model, context, options) {
      const sessionId = cacheFormat === 'none' ? undefined : options?.sessionId;
      return getApiProvider(api).streamSimple(model, context, {
        ...options,
        ...(cacheFormat === 'none' ? {cacheRetention: 'none'} : {}),
        timeoutMs, temperature, maxTokens,
        async onPayload(payload, current) {
          const body = (await options?.onPayload?.(payload, current)) ?? payload;
          if (cacheFormat === 'anthropic') anchorConversationCacheBreakpoint(body.messages);
          const level = useDynamicEffort ? reasoningLevel(config, context.messages, body.tools) : effort;
          if (id === 'deepseek-flash' && level === 'none') delete body.reasoning_effort;
          else if (level) body.reasoning_effort = level;
          if (level && /^deepseek/i.test(id)) body.thinking = {type: level === 'none' ? 'disabled' : 'enabled'};
          if (tier) body.service_tier = tier;
          if (body.tools) body.parallel_tool_calls = config.parallel ?? true;
          return body;
        },
        async fetch(input, init) {
          const headers = new Headers(init?.headers);
          if (!key) headers.delete('authorization');
          if (sessionId) {
            if (!headers.has('x-session-id')) headers.set('x-session-id', sessionId);
            if (!headers.has('x-session-affinity')) headers.set('x-session-affinity', sessionId);
          }
          const delays = [350, 1000, 2400];
          for (let attempt = 0; ; attempt++) {
            try {
              return await fetch(input, {...init, headers, redirect: 'error'});
            } catch (err) {
              const causeCode = err?.cause?.code ?? '';
              const msg = `${err?.message ?? ''} ${causeCode} ${err?.cause?.message ?? ''}`;
              const isRefused = /ECONNREFUSED/i.test(msg);
              const transientSocket = !isRefused &&
                /(ECONNRESET|ETIMEDOUT|EPIPE|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|socket hang up|fetch failed)/i.test(msg);
              if (init?.signal?.aborted || !transientSocket || attempt >= delays.length) throw err;
              await new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                  init?.signal?.removeEventListener('abort', onAbort);
                  resolve();
                }, delays[attempt] + Math.floor(Math.random() * 250));
                const onAbort = () => {
                  clearTimeout(timer);
                  reject(init.signal.reason ?? err);
                };
                init?.signal?.addEventListener('abort', onAbort, {once: true});
              });
            }
          }
        },
      });
    },
  });
  // Pi needs a runtime credential even when the local gateway accepts anonymous requests.
  await modelRuntime.setRuntimeApiKey(provider, key || 'anonymous');
  return {modelRuntime, model: modelRuntime.getModel(provider, id),
    thinkingLevel: !effort || effort === 'none' ? 'off' : effort === 'max' ? 'xhigh' : effort};
}
