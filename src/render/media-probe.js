import {copyFile, lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {withRuntime} from './render-runtime.js';
import {digest} from './source-revision.js';

export async function inspectMovie(file, expected, signal) {
  const info = await lstat(file);
  if (!info.isFile() || info.nlink !== 1 || !info.size || info.size > 1024 ** 3) throw new Error('视频为空、过大或类型无效');
  return withRuntime(signal, false, async ({job, probe, encode}) => {
    const input = join(job, 'input.mp4');
    await copyFile(file, input);
    const data = await probe(['-protocol_whitelist', 'file', '-show_streams', '-show_format', '-of', 'json', input]);
    const videos = data.streams.filter(s => s.codec_type === 'video');
    const audio = data.streams.filter(s => s.codec_type === 'audio');
    const v = videos[0];
    if (!v) throw new Error('缺少视频流');
    const [n, d] = v.avg_frame_rate.split('/').map(Number);
    const brand = data.format.tags?.major_brand?.trim();
    // Count real decoded frames without doing a second decode in ffprobe.
    // Passthrough prevents timestamp gaps from being filled with duplicate frames.
    const measure = !expected.silent && audio.length === 1;
    const {stdout: progress, stderr} = await encode(['-hide_banner', '-nostats',
      '-v', measure ? 'info' : 'error', '-xerror', '-protocol_whitelist', 'file', '-i', input,
      '-map', '0:v', '-map', '0:a?', ...(measure ? ['-af', 'volumedetect'] : []),
      '-vsync', '0', '-progress', 'pipe:1', '-f', 'null', '-'], {includeStderr: true});
    const last = [...progress.matchAll(/^frame=\s*(\d+)$/gm)].at(-1);
    if (!last || !/^progress=end$/m.test(progress)) throw Error('未获得完整解码帧数');
    const actual = {brand, codec: v.codec_name, width: v.width, height: v.height, fps: n/d,
      frames: Number(last[1]), duration: Number(data.format.duration), audio: audio.length};
    if (measure) {
      const peak = stderr.match(/max_volume:\s*(-?[\d.]+) dB/);
      actual.peakDb = peak ? Number(peak[1]) : null;
      actual.audioDuration = Number(audio[0].duration) || null;
    }
    const checks = {
      container: /^(isom|iso[2-9]|mp4[12]|avc1)$/.test(brand),
      video: videos.length === 1 && v.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(v.pix_fmt),
      resolution: v.width === expected.width && v.height === expected.height,
      fps: Math.abs(actual.fps - expected.fps) < 0.001,
      frames: actual.frames === Math.round(expected.duration * expected.fps),
      duration: Math.abs(actual.duration - expected.duration) <= 1/expected.fps,
      audio: expected.silent ? !audio.length : audio.length === 1 && audio[0].codec_name === 'aac',
    };
    // FFmpeg's 16-bit volumedetect reports digital silence at -91 dB.
    // An isolated quiet cue is valid. Loudness and sync are separate judgements.
    if (measure) checks.audioSignal = actual.peakDb !== null && actual.peakDb > -90;
    return {ok: Object.values(checks).every(Boolean), actual, checks, decoded: true, sha256: await digest(input)};
  });
}
