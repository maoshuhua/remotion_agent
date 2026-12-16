import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { maxVideoBytes, maxVideoSeconds } from '../shared/video-uploads.js';
import { limiter } from '../shared/concurrency.js';
import { withRuntime } from './render-runtime.js';

const slots = limiter(2);
export const videoRuntime = (signal, task) => slots(() => withRuntime(signal, false, task), signal);
const input = (path) => ['-protocol_whitelist', 'file', '-f', 'mov', '-threads', '2', '-i', path];
const round = (n) => +n.toFixed(5);

export async function probeReference({ probe }, path, upload = false) {
  const size = (await stat(path)).size;
  if (!size || (upload && size > maxVideoBytes)) throw Error('视频大小无效');
  const { streams, format } = await probe([
    '-protocol_whitelist',
    'file',
    '-f',
    'mov',
    '-show_streams',
    '-show_format',
    '-of',
    'json',
    path,
  ]);
  const stream = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!stream || /^(avif|heic|mif1|heix|avis)/i.test(format.tags?.major_brand)) throw Error('缺少有效视频轨');
  const duration = Number(stream.duration || format.duration);
  const [a, b] = stream.avg_frame_rate.split('/').map(Number);
  const rotation = stream.side_data_list?.find((x) => x.rotation != null)?.rotation ?? stream.tags?.rotate ?? 0;
  let { width, height } = stream;
  if (Math.abs(rotation) % 180 === 90) [width, height] = [height, width];
  if (!(duration > 0 && duration <= maxVideoSeconds && (!upload || duration >= 1)))
    throw Error('参考视频时长应为 1–' + maxVideoSeconds + ' 秒');
  if (!(
    width > 0 &&
    height > 0 &&
    width <= 8192 &&
    height <= 8192 &&
    width * height <= 16777216 &&
    a / b > 0 &&
    a / b <= 240
  ))
    throw Error('视频画幅或帧率超出范围');
  return {
    width,
    height,
    duration,
    fps: a / b,
    size,
    codec: stream.codec_name,
    audio: streams.some((s) => s.codec_type === 'audio'),
    stream: stream.index,
  };
}

// Sample on a constant time grid. For VFR the timestamps describe display time, not decoder frame numbers.
function interval(info, { start = 0, end = info.duration }) {
  if (!(
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 0 &&
    start < end &&
    end <= info.duration + 0.0001
  ))
    throw Error('请给出视频时长内的起止秒数');
  return { start, end: Math.min(end, info.duration) };
}

function frameTimes(info, opts) {
  const { start, end } = interval(info, opts);
  const count = opts.count ?? 16;
  const times =
    opts.timestamps ?? Array.from({ length: count }, (_, i) => start + ((end - start) * (i + 0.5)) / count);
  if (
    !times.length ||
    times.length > 16 ||
    times.some((t) => !Number.isFinite(t) || t < 0 || t >= info.duration)
  )
    throw Error('请提供 1–16 个视频时长内的时间点（秒）');
  return [
    ...new Set(
      times.map((t) =>
        Math.min(Math.ceil(info.duration * info.fps - 1e-6) - 1, Math.floor(t * info.fps + 0.001)),
      ),
    ),
  ].sort((a, b) => a - b);
}

export async function sheet(runtime, path, info, opts = {}, name = 'sheet') {
  const indices = frameTimes(info, opts);
  const cols = Math.ceil(Math.sqrt(indices.length));
  const rows = Math.ceil(indices.length / cols);
  const file = join(runtime.job, name + '.jpg');
  const edge = indices.length === 1 ? 960 : 384;
  const k = Math.min(1, edge / Math.max(info.width, info.height));
  const w = Math.max(2, Math.round((info.width * k) / 2) * 2);
  const h = Math.max(2, Math.round((info.height * k) / 2) * 2);
  const select = indices.map((i) => 'eq(n\\,' + i + ')').join('+');
  const filter = [
    'fps=' + info.fps + ':round=up',
    'select=' + select,
    'scale=' + w + ':' + h,
    'setsar=1',
    'tile=' + cols + 'x' + rows + ':nb_frames=' + indices.length + ':padding=2',
  ].join(',');
  await runtime.encode([
    '-xerror',
    ...input(path),
    '-map',
    '0:' + info.stream,
    '-vf',
    filter,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    file,
  ]);
  const data = await readFile(file);
  return { cols, times: indices.map((i) => round(i / info.fps)), data };
}

export async function preparePreview(runtime, path, info) {
  const { job, encode } = runtime;
  const poster = join(job, 'cover.jpg');
  const playable = join(job, 'preview.mp4');
  // Proxy keeps HEVC/MOV and portrait uploads playable without touching the reference.
  await encode([
    '-xerror',
    ...input(path),
    '-map',
    '0:' + info.stream,
    '-map',
    '0:a:0?',
    '-t',
    String(info.duration),
    '-vf',
    "scale='if(gt(iw,ih),min(720,iw),-2)':'if(gt(iw,ih),-2,min(720,ih))',pad=ceil(iw/2)*2:ceil(ih/2)*2",
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '2',
    '-preset',
    'veryfast',
    '-crf',
    '24',
    '-c:a',
    'aac',
    '-movflags',
    '+faststart',
    playable,
  ]);
  await encode([
    '-ss',
    String(info.duration * 0.35),
    ...input(playable),
    '-frames:v',
    '1',
    '-q:v',
    '4',
    poster,
  ]);
  return { poster, playable };
}

export async function audioPeaks(runtime, path, info, opts) {
  if (!info.audio) return { audio: false };
  const { start, end } = interval(info, opts);
  const file = join(runtime.job, 'sound.pcm');
  await runtime.encode([
    '-ss',
    String(start),
    ...input(path),
    '-t',
    String(end - start),
    '-map',
    '0:a:0',
    '-ac',
    '1',
    '-ar',
    '8000',
    '-f',
    's16le',
    file,
  ]);
  const bytes = await readFile(file);
  const rms = [];
  for (let i = 0; i < bytes.length; i += 800) {
    let energy = 0;
    const limit = Math.min(bytes.length, i + 800);
    for (let j = i; j < limit; j += 2) energy += (bytes.readInt16LE(j) / 32768) ** 2;
    rms.push(Math.sqrt(energy / ((limit - i) / 2)));
  }
  const peaks = rms.flatMap((v, i) =>
    v > 0.005 && v > (rms[i - 1] ?? 0) * 1.5 && v >= (rms[i + 1] ?? 0)
      ? [[round(start + i * 0.05), Math.round(20 * Math.log10(v))]]
      : [],
  );
  return {
    audio: true,
    note: '50ms 单声道能量突增候选 [秒,dBFS]，不等同于节拍',
    peaks: peaks
      .sort((a, b) => b[1] - a[1])
      .slice(0, 80)
      .sort((a, b) => a[0] - b[0]),
  };
}

// Bounded working set independent of the source resolution and length.
export async function samplePixels(runtime, path, info, opts, name = 'sample') {
  const { start, end } = interval(info, opts);
  const rate = Math.min(info.fps, 60, 480 / (end - start));
  const w = 160,
    h = 90,
    stride = w * h * 3;
  const file = join(runtime.job, name + '.rgb');
  await runtime.encode([
    '-ss',
    String(start),
    ...input(path),
    '-map',
    '0:' + info.stream,
    '-t',
    String(end - start),
    '-vf',
    'fps=' + rate + ':round=up,scale=' + w + ':' + h + ':flags=area',
    '-frames:v',
    '480',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    file,
  ]);
  const data = await readFile(file);
  if (!data.length) throw Error('该时段没有可解码的画面');
  const frames = [];
  for (let i = 0; i < data.length; i += stride) frames.push(data.subarray(i, i + stride));
  return { start, rate, w, h, frames };
}
