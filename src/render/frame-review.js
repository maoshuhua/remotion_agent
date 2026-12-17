import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exposureMap } from './exposure.js';

// Reserve the opening and keep both extremes of the requested range when
// a full 16-frame sheet needs to be resampled. Never alter the caller's array.
export function reviewTimes(requested, duration, fps = 30) {
  const end = Math.max(0, duration - 1 / fps);
  const opening = [0, Number(Math.min(0.5, end).toFixed(6))];
  const times = [...new Set([...opening, ...requested])].sort((a, b) => a - b);
  if (times.length <= 16) return times;
  const rest = times.filter(t => !opening.includes(t));
  const n = 16 - new Set(opening).size;
  const samples = Array.from({length: n}, (_, i) => rest[Math.round(i * (rest.length - 1) / (n - 1))]);
  return [...new Set([...opening, ...samples])].sort((a, b) => a - b);
}

// Sparse frames describe states. A still interval may be an intentional hold.
export function reviewSignals(pixels, times) {
  const stride = 160 * 90;
  if (pixels.length !== times.length * stride) throw Error('评审帧数与抽帧回执不一致');
  const samples = times.map((time, i) => ({
    time, data: pixels.subarray(i * stride, (i + 1) * stride),
  })).sort((a, b) => a.time - b.time);
  return samples.map(({ time, data }, i) => {
    const { shadowPct, highlightPct } = exposureMap(data);
    const sample = { time, shadowPct, highlightPct };
    if (!i) return sample;
    const prev = samples[i - 1].data;
    let changed = 0, left = 160, top = 90, right = 0, bottom = 0;
    for (let j = 0; j < stride; ++j) {
      if (Math.abs(prev[j] - data[j]) < 12) continue;
      changed++;
      const x = j % 160, y = Math.floor(j / 160);
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
    sample.changedPct = Math.round(1000 * changed / stride) / 10;
    if (changed) sample.boundsPct = [left, top, right, bottom].map((v, k) => Math.round(100 * v / (k % 2 ? 90 : 160)));
    return sample;
  });
}

export async function makeReviewSheet({ job, encode }, frames) {
  const header = await readFile(join(job, 'frame-0.png'));
  const vertical = header.readUInt32BE(20) > header.readUInt32BE(16);
  const cols = Math.min(vertical ? 4 : 3, frames.length);
  const tile = cols + 'x' + Math.ceil(frames.length / cols);
  const filter = 'scale=' + (vertical ? '-2:484' : '480:-2') + ',tile=' + tile + ':padding=2:color=gray';
  await encode(['-i', 'frame-%d.png', '-vf', filter, '-frames:v', '1', 'sheet.png',
    '-vf', 'scale=160:90,format=gray', '-f', 'rawvideo', 'review.raw']);
  const signals = reviewSignals(await readFile(join(job, 'review.raw')), frames.map(f => f.time));
  const png = await readFile(join(job, 'sheet.png'));
  let image = png, mimeType = 'image/png';
  if (png.length > 350000) {
    await encode(['-i', 'sheet.png', '-q:v', '2', '-pix_fmt', 'yuvj444p', 'inline.jpg']);
    const jpeg = await readFile(join(job, 'inline.jpg'));
    if (jpeg.length < png.length) {
      image = jpeg;
      mimeType = 'image/jpeg';
    }
  }
  return { cols, signals, inline: { type: 'image', mimeType, data: image.toString('base64') } };
}
