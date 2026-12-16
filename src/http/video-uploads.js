import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { digest } from '../render/source-revision.js';
import { preparePreview, probeReference, sheet, videoRuntime } from '../render/reference-video.js';
import { isVideoName, maxVideoBytes, maxVideoMB, videoModes } from '../shared/video-uploads.js';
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
        let info, overview, preview;
        try {
          info = await probeReference(runtime, file, true);
          preview = await preparePreview(runtime, file, info);
          overview = await sheet(runtime, file, info);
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
            JSON.stringify({ video, hashes, times: overview.times, cols: overview.cols }),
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
  async function resolve({ id, mode }) {
    try {
      const { video, hashes, times, cols } = JSON.parse(await readFile(record(id), 'utf8'));
      const paths = [
        video.path,
        video.thumbnail,
        video.preview,
        'assets/uploads/.previews/' + id + '-frames.jpg',
      ];
      const files = await Promise.all(paths.map(safe));
      const actual = await Promise.all(files.map(digest));
      if (video.id !== id || actual.some((sha, i) => sha !== hashes[i])) throw Error('视频已变更');
      const modeGuide = {
        recreate:
          '用 inspect_video blueprint / motion 测量分段、动作和细节，用 MotionKit.variant(defaults) 构建参数化可编辑图层，严格对齐时间轴并替换指定素材。',
        generalize:
          '用 inspect_video blueprint 提取分段节奏、色彩角色与 0–1 归一化布局槽位；用 prepare_assets 读取上传图片宽高比、透明通道与主色，结合 MotionKit.variant 与 fitContain/fitCover 自适应泛化，导出后用 inspect_video compare 核查动效节奏 rhythmScore。',
        ab:
          '用 inspect_video blueprint 提取原片动效骨架，用 MotionKit.variant(defaults) 编写共用时间轴的参数化母版，一次 review 通过后调用 hyperframes variants 批量导出 A/B 差异化测试版本（如不同前3秒钩子、主图、核心文案或配色），并用 present_files 一并交付同屏对比。',
        style: '用 inspect_video 分析色彩角色、字重比例与运动规律，按新主题重新设计分镜。',
      }[mode];
      const prompt = [
        '本轮视频参考 · ' + videoModes[mode] + '（' + mode + '）。参考片本身已确定视觉方向。',
        '工作区原片 ' +
          video.path +
          '，' +
          video.width +
          '×' +
          video.height +
          '，' +
          video.duration +
          ' 秒，' +
          video.fps +
          ' fps，' +
          (video.audio ? '含音轨' : '无音轨') +
          '。',
        '最后一张附图为原片抽帧总览，每行 ' +
          cols +
          ' 张，按行阅读，时间点（秒）' +
          times.join('、') +
          '。' +
          (modeGuide || '用 inspect_video 测量运动和细节。'),
      ].join('\n');
      return { video: { ...video, mode }, prompt, part: jpeg(await readFile(files[3])) };
    } catch {
      fail(400, '视频不存在或已变更，请重新上传');
    }
  }
  return { upload, resolve };
}
