import {reasoningLevel} from './reasoning-stage.js';
import {readFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {parseEnv} from 'node:util';
import {ModelRuntime} from '@earendil-works/pi-coding-agent';
import {getApiProvider} from '@earendil-works/pi-ai/compat';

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
  const bearer = choice('AUTH_MODE', ['bearer', 'none'], 'bearer') === 'bearer';
  const key = bearer ? value('API_KEY') : undefined;
  if (bearer && !key) throw new Error('模型配置缺少 AI_API_KEY');
  return {
    id, baseUrl: endpoint.href.replace(/\/$/, ''), key,
    vision: choice('SUPPORTS_VISION', ['true', 'false'], 'false') === 'true',
    temperature: number('TEMPERATURE', 0.2, 0, 2),
    maxTokens: number('MAX_OUTPUT_TOKENS', 8192, 1, 1000000),
    timeoutMs: number('TIMEOUT_MS', 300000, 1000, 1200000),
    effort: choice('REASONING_EFFORT', ['none', 'minimal', 'low', 'medium', 'high', 'xhigh']),
    finishEffort: choice('FINISH_EFFORT', ['none','minimal','low','medium','high','xhigh']),
    parallel: choice('PARALLEL_TOOL_CALLS', ['true','false'], 'true') === 'true',
    tier: choice('SERVICE_TIER', ['auto', 'default', 'flex', 'scale', 'priority']),
  };
}

export async function modelSessionOptions(config, agentDir) {
  if (!config) return {};
  const {id, baseUrl, key, vision, maxTokens, temperature, timeoutMs, effort, tier} = config;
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
      compat: {maxTokensField: 'max_tokens', supportsStore: false, supportsDeveloperRole: false},
    }],
    streamSimple(model, context, options) {
      return getApiProvider(api).streamSimple(model, context, {
        ...options, timeoutMs, temperature, maxTokens,
        async onPayload(payload, current) {
          const body = (await options?.onPayload?.(payload, current)) ?? payload;
          const level = reasoningLevel(config, context.messages, body.tools);
          if (level) body.reasoning_effort = level;
          if (level && /^deepseek/i.test(id)) body.thinking = {type: level === 'none' ? 'disabled' : 'enabled'};
          if (tier) body.service_tier = tier;
          if (body.tools) body.parallel_tool_calls = config.parallel ?? true;
          return body;
        },
        fetch(input, init) {
          const headers = new Headers(init?.headers);
          if (!key) headers.delete('authorization');
          return fetch(input, {...init, headers, redirect: 'error'});
        },
      });
    },
  });
  // Pi needs a runtime credential even when the local gateway accepts anonymous requests.
  await modelRuntime.setRuntimeApiKey(provider, key || 'anonymous');
  return {modelRuntime, model: modelRuntime.getModel(provider, id),
    thinkingLevel: !effort || effort === 'none' ? 'off' : effort};
}
