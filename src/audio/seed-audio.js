import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {BlockList, isIP} from 'node:net';
import dns from 'node:dns/promises';
import https from 'node:https';

const defaultBase = 'https://ark.ap-southeast.bytepluses.com';
const defaultModel = 'dola-seed-audio-1-5-261128';

async function config(project, env) {
  // Keep the audio credential paired with its own provider, independent of AI_*.
  let cfg = env;
  if (!env.AUDIO_API_KEY && !env.BYTEPLUS_MODELARK_API_KEY && !env.AUDIO_BASE_URL && !env.AUDIO_MODEL) {
    const text = await readFile(join(project, '.env'), 'utf8').catch(e => {
      if (e.code !== 'ENOENT') throw new Error('无法读取音频配置');
      return '';
    });
    cfg = parseEnv(text);
  }
  const key = (cfg.AUDIO_API_KEY || cfg.BYTEPLUS_MODELARK_API_KEY)?.trim();
  if (!key) throw new Error('缺少 AUDIO_API_KEY，请在服务端配置 Seed Audio 1.5 的 ModelArk 密钥。无需重试。');
  const model = cfg.AUDIO_MODEL?.trim() || defaultModel;
  if (!/^dola-seed-audio-1-5(?:-[a-zA-Z0-9-]+)?$/.test(model)) {
    throw new Error('AUDIO_MODEL 仅支持 Seed Audio 1.5');
  }
  const base = URL.parse(cfg.AUDIO_BASE_URL?.trim() || defaultBase);
  if (base?.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
      base.pathname !== '/') throw new Error('AUDIO_BASE_URL 应为 HTTPS 服务根地址');
  return {key, model, endpoint: new URL('/api/v3/contents/generations', base)};
}

const blocked = new BlockList();
for (const [ip, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 3],
]) blocked.addSubnet(ip, bits);

async function readLimited(body, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > limit) throw new Error('响应过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function download(url, signal, limit) {
  // Pin a public IPv4 address for this request, preserve TLS hostname validation,
  // and never forward provider credentials or follow a redirect from the CDN.
  const u = URL.parse(url);
  if (u?.protocol !== 'https:' || u.username || u.password || u.port || isIP(u.hostname.replace(/^\[|\]$/g, ''))) {
    throw new Error('无效音频地址');
  }
  const {address} = await dns.lookup(u.hostname, {family: 4});
  if (blocked.check(address)) throw new Error('无效音频地址');
  signal.throwIfAborted();
  const response = await new Promise((resolve, reject) => {
    https.get(u, {
      signal, agent: false, family: 4,
      lookup: (_host, _options, done) => done(null, address, 4),
    }, resolve).on('error', reject);
  });
  if (response.statusCode !== 200) {
    response.destroy();
    throw new Error('音频下载失败');
  }
  return readLimited(response, limit);
}

const instructions = {
  music: 'Create instrumental music only. No speech, vocals, singing, or lyrics. Resolve the ending naturally.',
  speech: 'Dry speech only. Perform the exact dialogue for each speaker. No music, effects or ambience. Do not read speaker labels, directions or timecodes aloud.',
  sfx: 'Isolated sound effect only. Preserve the attack and natural decay. No speech, music or background ambience.',
  ambience: 'Create a continuous ambient soundscape only. No dialogue, narration or music. Keep transitions seamless.',
  mixed: 'Mix the requested sounds into one soundtrack. Follow timing and overlaps. Perform only the specified dialogue verbatim. Never read labels, directions or timecodes aloud.',
};

function scaleTimecodes(text, scale) {
  return text.replace(/\[\s*(\d+(?:\.\d+)?)\s*s\s*:\s*(\d+(?:\.\d+)?)\s*s\s*\]/gi, (_m, a, b) => {
    const start = +(Number(a) * scale).toFixed(1);
    const end = Math.max(+(start + 0.2).toFixed(1), +(Number(b) * scale).toFixed(1));
    return `[${start}s:${end}s]`;
  });
}

function audioPrompt({type, prompt, duration, language}) {
  const capContinuous = (type === 'music' || type === 'ambience') && duration > 28;
  const targetDuration = capContinuous ? 28 : duration;
  const bodyText = capContinuous ? scaleTimecodes(prompt.trim(), 28 / duration) : prompt.trim();
  const text = [
    instructions[type],
    targetDuration === undefined ? '' : 'Target duration: ' + targetDuration + ' seconds.',
    language ? 'Spoken language: ' + language + '.' : '',
    bodyText,
  ].filter(Boolean).join('\n');
  // ModelArk silently truncates overlong prompts, potentially dropping final lines.
  if (Array.from(text).length > 10000) throw new Error('含音频类型和时长说明的提示词超过 10000 字符，请缩短描述');
  return text;
}

const subtitleFormats = ['srt', 'jsonl'];

function validSubtitle(bytes, format) {
  const text = new TextDecoder('utf-8', {fatal: true}).decode(bytes).trim();
  if (!text || text.includes('\0')) return false;
  if (format === 'srt') {
    return text.replaceAll('\r\n', '\n').split(/\n[ \t]*\n+/).every(cue =>
      /^(?:\d+[ \t]*\n)?\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}.*\n\s*\S/.test(cue));
  }
  return text.split('\n').every(line => {
    const row = JSON.parse(line);
    return row && typeof row === 'object' && !Array.isArray(row) && !row.error && Object.keys(row).length > 0;
  });
}

async function downloadSubtitles(items, signal) {
  const subtitles = {};
  await Promise.all(subtitleFormats.map(async format => {
    subtitles[format] = null;
    const item = Array.isArray(items) && items.find(entry => entry?.format === format);
    if (typeof item?.url !== 'string') return;
    try {
      const stop = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
      const bytes = await download(item.url, stop, 4 * 1024 * 1024);
      if (validSubtitle(bytes, format)) subtitles[format] = bytes;
    } catch {
      // Preserve a paid WAV even if an optional subtitle is missing or malformed.
      signal.throwIfAborted();
    }
  }));
  return subtitles;
}

export async function generateSeedAudio(project, env, args, signal) {
  const text = audioPrompt(args);
  const {key, model, endpoint} = await config(project, env);
  const payload = {
    model, content: [{type: 'text', text}], output_format: 'wav',
    audio_config: {sample_rate: 48000, speech_rate: 0, loudness_rate: 0, pitch_rate: 0},
    watermark: false,
  };
  if (args.subtitles) payload.include = subtitleFormats.map(format => 'subtitles.' + format);
  let stage = '提交生成请求';
  let status;
  let reason = '';
  try {
    const response = await fetch(endpoint, {
      method: 'POST', signal, redirect: 'error',
      headers: {'content-type': 'application/json', authorization: 'Bearer ' + key},
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      status = response.status;
      // Only map known authentication errors. Never forward the raw vendor message.
      if (status === 401 && response.body) {
        const {error} = JSON.parse((await readLimited(response.body, 64 * 1024)).toString('utf8'));
        if (error?.code === 'AuthenticationError' && typeof error.message === 'string') {
          if (/forbidden by IP whitelist setting/i.test(error.message)) {
            reason = '，当前出口 IP 未获 ModelArk 密钥白名单授权';
          } else if (/API key doesn.t exist/i.test(error.message)) {
            reason = '，ModelArk 未找到该密钥';
          }
        }
      } else {
        await response.body?.cancel();
      }
      throw new Error();
    }
    stage = '解析生成结果';
    const result = JSON.parse((await readLimited(response.body, 1024 * 1024)).toString('utf8'));
    const audios = result.content?.audios;
    if (result.error || (result.output_format && result.output_format !== 'wav') ||
        !Array.isArray(audios) || audios.length !== 1 || !audios[0] || 'type' in audios[0] ||
        typeof audios[0].url !== 'string') throw new Error();
    stage = '下载音频';
    const wav = await download(audios[0].url, signal, 144 * 1024 * 1024);
    const subtitles = args.subtitles ? await downloadSubtitles(result.content.subtitles, signal) : undefined;
    return {wav, model, subtitles};
  } catch {
    // Never return vendor response text, signed URLs, or credentials to the model.
    if (signal.aborted) throw signal.reason;
    throw new Error('Seed Audio ' + stage + '失败' + (status ? ' (HTTP ' + status + ')' : '') + reason + '，请勿自动重提。');
  }
}
