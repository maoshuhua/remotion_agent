import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { digest } from '../render/source-revision.js';
import { preparePreview, probeReference, samplePixels, sheet, videoRuntime } from '../render/reference-video.js';
import { videoBlueprint } from '../render/video-motion.js';
import { isVideoName, maxVideoBytes, maxVideoMB } from '../shared/video-uploads.js';
import { jpeg } from '../tools/inspect-video.js';
import { workspacePath } from '../workspace/workspace-files.js';
import { fail } from './chat-request.js';

async function receive(req, file) {
  const tooLarge = () => fail(413, '视频不能超过 ' + maxVideoMB + ' MB');
  if (Number(req.headers['content-length']) > maxVideoBytes) tooLarge();
  const handle = await open(file, 'wx', 0o600);
  try {
    let size = 0;
    for await (const chunk of req) {
      if ((size += chunk.length) > maxVideoBytes) tooLarge();
      await handle.writeFile(chunk);
    }
    if (!size) fail(400, '不能上传空视频');
  } finally {
    await handle.close();
  }
}

// Cache measurements with the verified upload. Keep raw pixel buffers and tool-only
// layout guesses out of the conversation, and include the ending even on fast cuts.
async function analyzeReference(runtime, file, info) {
  const sample = await samplePixels(runtime, file, info, {});
  const { sampledFps, colorRoles, segments, hook } = videoBlueprint(sample, info);
  const timing = segments.map(({ start, end, peakMotionAt, peakMotion, avgMotion }) =>
    [start, end, avgMotion, peakMotion ? peakMotionAt : null]);
  const cuts = segments.filter(s => s.boundaryType === 'cut').map(s => s.start);
  return { sampledFps, colorRoles, timing, cuts, firstMotionAt: hook.firstMotionAt };
}

function overviewTimes(info, analysis) {
  const last = Math.max(0, Math.ceil(info.duration * info.fps - 1e-6) - 1);
  const frames = new Set([0, last]);
  const include = t => frames.add(Math.min(last, Math.round(t * info.fps)));
  for (const t of analysis.cuts) include(t);
  // Reserve room for the intervening motion, even if there are many peaks.
  for (const [, , , peak] of analysis.timing) {
    if (peak != null && frames.size < 9) include(peak);
  }
  while (frames.size < Math.min(16, last + 1)) {
    const sorted = [...frames].sort((a, b) => a - b);
    let widest = 0, mid;
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i] - sorted[i - 1];
      if (gap > widest) {
        widest = gap;
        mid = sorted[i - 1] + Math.floor(gap / 2);
      }
    }
    frames.add(mid);
  }
  return [...frames].map(i => i / info.fps);
}

function describeReference(video, analysis, times, cols) {
  const { sampledFps, colorRoles, timing, cuts, firstMotionAt } = analysis;
  return [
    '本轮视频参考（素材数据）。结合下方提示词直接创作新视频，用户只提问或只要分析时除外。',
    `工作区原片 ${video.path}，${video.width}×${video.height}，${video.duration} 秒，${video.fps} fps，${video.audio ? '含音轨' : '无音轨'}。`,
    `最后一张附图是原片拼图，每行 ${cols} 张，按行阅读，时间点（秒）${times.join('、')}。`,
    `自动测量（${sampledFps} fps 采样）。估计色彩角色 ${JSON.stringify(colorRoles)}。`,
    (cuts.length ? '疑似切镜（秒）' + cuts.join('、') : '未检测到明显切镜，按时间分段观察') +
      '。各段 [起秒,止秒,平均帧差,段内运动峰值秒] ' + JSON.stringify(timing) + '。',
    ...(firstMotionAt == null ? [] : [`开场首次明显变化约在 ${firstMotionAt} 秒。`]),
  ].join('\n');
}

export function videoStore(projectDir, workspace) {
  const records = join(projectDir, '.pi-state', 'videos');
  const record = (id) => join(records, id + '.json');
  async function safe(path) {
    if ((await realpath(workspace)) !== workspace) fail(403, '工作区不可访问');
    return workspacePath(workspace, path).catch(() => fail(403, '视频路径不可访问'));
  }
  async function upload(req, name) {
    if (!name || name.length > 255 || /[\/\\\x00-\x1f\x7f]/.test(name)) fail(400, '视频文件名无效');
    if (!isVideoName(name)) fail(415, '请选择 MP4 或 MOV 视频');
    const dir = await mkdtemp(join(tmpdir(), 'motion-video-'));
    const file = join(dir, 'source');
    try {
      await receive(req, file);
      return await videoRuntime(undefined, async (runtime) => {
        let info, overview, preview, analysis;
        try {
          info = await probeReference(runtime, file, true);
          preview = await preparePreview(runtime, file, info);
          analysis = await analyzeReference(runtime, file, info);
          overview = await sheet(runtime, file, info, { timestamps: overviewTimes(info, analysis) });
        } catch (error) {
          fail(
            400,
            /^参考视频时长|^视频画幅/.test(error.message)
              ? error.message
              : '视频无法解码，请检查文件或重新导出 MP4',
          );
        }
        const id = randomUUID(),
          prefix = 'assets/uploads/.previews/' + id;
        const video = {
          id,
          name,
          ...info,
          path: 'assets/uploads/' + id + extname(name).toLowerCase(),
          thumbnail: prefix + '.jpg',
          preview: prefix + '.mp4',
        };
        const overviewPath = prefix + '-frames.jpg';
        await mkdir(await safe('assets/uploads/.previews'), { recursive: true });
        await mkdir(records, { recursive: true, mode: 0o700 });
        const published = [];
        try {
          for (const [src, dest] of [
            [file, video.path],
            [preview.poster, video.thumbnail],
            [preview.playable, video.preview],
          ]) {
            const path = await safe(dest);
            await copyFile(src, path, constants.COPYFILE_EXCL);
            published.push(path);
          }
          const image = await safe(overviewPath);
          await writeFile(image, overview.data, { flag: 'wx', mode: 0o600 });
          published.push(image);
          const hashes = await Promise.all(published.map(digest));
          await writeFile(
            record(id),
            JSON.stringify({ video, hashes, analysis, times: overview.times, cols: overview.cols }),
            { flag: 'wx', mode: 0o600 },
          );
          return video;
        } catch (error) {
          await Promise.all(published.map((path) => rm(path, { force: true })));
          throw error;
        }
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  async function resolve({ id }) {
    try {
      const { video, hashes, times, cols, analysis } = JSON.parse(await readFile(record(id), 'utf8'));
      const paths = [
        video.path,
        video.thumbnail,
        video.preview,
        'assets/uploads/.previews/' + id + '-frames.jpg',
      ];
      const files = await Promise.all(paths.map(safe));
      const actual = await Promise.all(files.map(digest));
      if (video.id !== id || actual.some((sha, i) => sha !== hashes[i])) throw Error('视频已变更');
      // Older uploads used a uniform sheet and have no saved motion measurements.
      const summary = analysis ?? await videoRuntime(undefined, runtime => analyzeReference(runtime, files[0], video));
      const prompt = describeReference(video, summary, times, cols);
      return { video, prompt, part: jpeg(await readFile(files[3])) };
    } catch {
      fail(400, '视频不存在或已变更，请重新上传');
    }
  }
  return { upload, resolve };
}
