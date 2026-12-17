import {randomUUID} from 'node:crypto';
import {access, constants, mkdir, realpath, unlink, open} from 'node:fs/promises';
import {dirname} from 'node:path';
import {defineTool} from '@earendil-works/pi-coding-agent';
import {Type} from 'typebox';
import {Value} from 'typebox/value';
import {generateSeedAudio} from '../audio/seed-audio.js';
import {fitAudio} from '../audio/audio-wav.js';
import {workspacePath} from '../workspace/workspace-files.js';

const parameters = Type.Object({
  type: Type.String({enum: ['music', 'speech', 'sfx', 'ambience', 'mixed'],
    description: 'Instrumental score, dry narration/dialogue, isolated effect, continuous ambient bed, or one combined soundtrack.'}),
  prompt: Type.String({minLength: 1, maxLength: 10000, pattern: '\\S',
    description: 'Describe sounds and performance. Supply exact lines for every speaker. Use [0.0s:1.5s] cues for timing and overlaps.'}),
  duration: Type.Optional(Type.Number({minimum: 0.001, maximum: 360,
    description: 'Target seconds. Omit for natural length. Speech is never looped or cut. Check actual duration_ms.'})),
  language: Type.Optional(Type.String({pattern: '^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,2}$',
    description: 'Spoken language code for speech or mixed, e.g. zh, en, ja, pt-BR. Omit for multilingual dialogue.'})),
  subtitles: Type.Optional(Type.Boolean({description: 'Request both SRT and JSONL for speech or mixed.'})),
}, {additionalProperties: false});

async function checkedPath(root, path) {
  if (await realpath(root).catch(() => null) !== root) throw new Error('工作区路径无效');
  return workspacePath(root, path);
}

async function saveFiles(root, files, signal) {
  const created = [];
  try {
    for (const [path, bytes] of files) {
      const target = await checkedPath(root, path);
      signal.throwIfAborted();
      const file = await open(target, 'wx', 0o600);
      created.push(path);
      try {
        await file.writeFile(bytes, {signal});
      } finally {
        await file.close();
      }
    }
    signal.throwIfAborted();
  } catch (error) {
    for (const path of created) await checkedPath(root, path).then(target => unlink(target)).catch(() => {});
    throw error;
  }
}

export function generateAudio(root, env) {
  return defineTool({
    name: 'generate_audio',
    label: '生成音频',
    description: 'Generate one local WAV with Seed Audio 1.5. Prefer separate calls for independently editable tracks. ' +
      'Use mixed for one combined soundtrack. Reuse data.local_path on revisions. Check data.warnings and data.subtitles. ' +
      'Deliver requested files with present_files. Never call for silent video or automatically resubmit a failed or interrupted generation.',
    parameters,
    executionMode: 'sequential',
    async execute(_id, args, signal) {
      if (!Value.Check(parameters, args)) {
        throw new Error('请提供有效的音频类型、非空描述和可选的 0.001–360 秒时长、语言代码及字幕开关');
      }
      const {type} = args;
      if ((args.subtitles || args.language) && type !== 'speech' && type !== 'mixed') {
        throw new Error('仅 speech 和 mixed 可指定人声语言或请求字幕');
      }
      const timeoutMs = Number(env?.AUDIO_TIMEOUT_MS) > 0 ? Number(env.AUDIO_TIMEOUT_MS) : 75_000;
      const timeout = AbortSignal.timeout(timeoutMs);
      const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
      stop.throwIfAborted();
      const base = 'assets/audio/' + type + '-' + randomUUID();
      const path = base + '.wav';
      // Fail before submitting a paid request if the workspace cannot store the result.
      const directory = dirname(await checkedPath(root, path));
      await mkdir(directory, {recursive: true});
      await access(directory, constants.W_OK);
      let generated;
      try {
        generated = await generateSeedAudio(dirname(root), env, args, stop);
      } catch (e) {
        if (timeout.aborted) throw new Error('Seed Audio 请求超时，结果未知，请勿自动重提。');
        throw e;
      }
      stop.throwIfAborted();
      const {output, ...metadata} = fitAudio(generated.wav, args);
      const files = [[path, output]];
      const data = {
        type, local_path: path, model: generated.model, mime_type: 'audio/wav', size: output.length, ...metadata,
      };
      const warnings = [];
      if (metadata.requested_duration_ms !== null && metadata.duration_ms !== metadata.requested_duration_ms) {
        warnings.push('为保留完整声音，实际时长与目标不同，请按 duration_ms 安排时间轴。');
      }
      if (args.subtitles) {
        for (const [format, bytes] of Object.entries(generated.subtitles)) {
          if (!bytes) {
            warnings.push(format.toUpperCase() + ' 字幕未返回或下载校验失败，请勿自动重新生成音频。');
            continue;
          }
          data.subtitles ??= {};
          data.subtitles[format] = base + '.' + format;
          files.push([data.subtitles[format], bytes]);
        }
      }
      if (warnings.length) data.warnings = warnings;
      await saveFiles(root, files, stop);
      const details = {success: true, data};
      return {content: [{type: 'text', text: JSON.stringify(details)}], details};
    },
  });
}
