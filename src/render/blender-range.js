import { exposureMap } from './exposure.js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { executeBlender } from './blender-runtime.js';
import { inspectMovie } from './media-probe.js';
import { publishFile } from './render-runtime.js';

export function rangeSpec(spec, { startFrame, endFrame, width, longEdge, step = 1, fps = spec.fps }) {
  if (fps !== spec.fps) throw Error('试拍 fps 需与 build 一致');
  const frames = endFrame - startFrame + 1;
  const min = Math.min(spec.frames, fps * 2);
  const max = Math.min(spec.frames, fps * 4, 360);
  if (![startFrame, endFrame].every(Number.isInteger) || startFrame < 1 || endFrame > spec.frames ||
      frames < min || frames > max)
    throw Error('startFrame、endFrame 为 1 起的闭区间，需要 ' + min + '–' + max + ' 帧，不能越界');
  if (width !== undefined && (!Number.isInteger(width) || width < 2 || width > 1280 || width % 2))
    throw Error('试拍 width 须为 2–1280 的偶数');
  if (!Number.isInteger(step) || step < 1 || step > 4 || fps % step || frames % step)
    throw Error('step 为 1–4，须整除 fps 和区间帧数');
  if (longEdge !== undefined && (width !== undefined || !Number.isInteger(longEdge) ||
      longEdge < 2 || longEdge > 1280 || longEdge % 2))
    throw Error('longEdge 须为 2–1280 的偶数，不能与 width 同传');
  const scale = width === undefined
    ? Math.min(1, (longEdge ?? 768) / Math.max(spec.width, spec.height))
    : Math.min(1, 1280 / spec.height, width / spec.width);
  const even = n => Math.max(2, Math.round(n * scale / 2) * 2);
  return { startFrame, endFrame, step, frames: frames / step,
    width: even(spec.width), height: even(spec.height), fps: fps / step };
}

export async function previewRange(runtime, safe, state, input, signal, onUpdate) {
  const { job, encode } = runtime;
  const { spec, folder, revision, candidates } = state;
  const range = rangeSpec(spec, input);
  const { startFrame, endFrame, step, width, height, fps, frames } = range;
  const camera = input.camera ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (!candidates.includes(camera)) throw Error('请选择 preview 已比较的 camera ' + candidates.join(' / '));
  if (!input.choice?.trim()) throw Error('在 choice 中说明两版取舍或固定机位的依据');
  const detailFrame = input.detailFrame ?? Math.floor((startFrame + endFrame) / 2);
  if (!Number.isInteger(detailFrame) || detailFrame < 1 || detailFrame > spec.frames)
    throw Error('detailFrame 超出镜头帧范围');
  const started = Date.now();
  const report = await executeBlender(runtime, {
    ...spec, action: 'preview_range', camera, startFrame, endFrame, step, width, height,
    detailFrame, detailWidth: spec.width, detailHeight: spec.height, detailSamples: spec.samples,
    samples: Math.min(8, spec.samples),
  }, onUpdate);
  const source = ['-framerate', String(fps), '-start_number', String(startFrame), '-i', 'shot_%06d.png'];
  const movie = join(job, 'trial.mp4');
  await encode([...source, '-an', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', movie]);
  const duration = frames / fps;
  const probe = await inspectMovie(movie, { width, height, fps, duration, silent: true }, signal);
  if (!probe.ok) throw Error('试拍解码或帧数不符 ' + JSON.stringify(probe));
  const count = Math.min(12, frames);
  const offsets = Array.from({ length: count }, (_, i) => Math.round(i * (frames - 1) / Math.max(1, count - 1)));
  const select = offsets.map(i => 'eq(n\\,' + i + ')').join('+');
  const columns = Math.min(width >= height ? 3 : 4, count);
  const scale = width >= height ? '384:-2' : '-2:320';
  // Label the sheet in source time, keeping the continuous clip free of annotations.
  const filters = [
    'select=' + select, 'scale=' + scale, 'settb=1/' + spec.fps, 'setpts=PTS+' + (startFrame - 1),
    "drawtext=fontfile=/System/Library/Fonts/Monaco.ttf:text='%{pts\\:flt}s':" +
      'fontsize=13:x=5:y=5:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=3',
    'tile=' + columns + 'x' + Math.ceil(count / columns) + ':padding=2:color=gray',
  ];
  await encode([...source, '-vf', filters.join(','), '-frames:v', '1', 'sheet.png']);
  signal?.throwIfAborted();
  const dir = folder + '/range-' + randomUUID();
  const clip = await publishFile(safe, movie, dir + '/trial.mp4');
  const image = await publishFile(safe, join(job, 'sheet.png'), dir + '/sheet.png');
  const detail = await publishFile(safe, join(job, 'detail.png'), dir + '/detail.png');
  await encode(['-i', 'detail.png', '-vf', 'scale=1280:1280:force_original_aspect_ratio=decrease',
    '-q:v', '2', 'detail.jpg']);
  await encode(['-i', 'detail.png', '-vf', 'scale=160:90,format=gray', '-f', 'rawvideo', 'luma.raw']);
  const exposure = exposureMap(await readFile(join(job, 'luma.raw')));
  const details = {
    detailFrame, detail, exposure, ...report, images: '第一张连续拼图，第二张正式采样细节帧。按 detailFrame 评审并写出最弱点 risk。',
    ok: true, revision, camera, choice: input.choice, ...range, duration, ...clip,
    sheet: image.path, sheetSize: image.size, columns, elapsedMs: Date.now() - started,
    samples: offsets.map(i => ({ frame: startFrame + i * step, time: (startFrame - 1 + i * step) / spec.fps })),
    probe, next: 'assess',
  };
  const png = await readFile(join(job, 'sheet.png'));
  const detailImage = await readFile(join(job, 'detail.jpg'));
  return { details, content: [
    { type: 'text', text: JSON.stringify(details) },
    { type: 'image', mimeType: 'image/png', data: png.toString('base64') },
    { type: 'image', mimeType: 'image/jpeg', data: detailImage.toString('base64') },
  ] };
}
