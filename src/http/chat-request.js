import { videoModes } from '../shared/video-uploads.js';
import { maxImages } from '../shared/image-uploads.js';
import { automatic, ratios, seconds } from '../shared/generation-args.js';

const maxBytes = 12 * 1024 * 1024;
export const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
export const json = (res, data, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};

export async function readBytes(req, limit, message) {
  if (Number(req.headers['content-length']) > limit) fail(413, message);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) fail(413, message);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, '仅接受 JSON');
  const bytes = await readBytes(req, maxBytes, '附件过大，请压缩后重试');
  try {
    const value = JSON.parse(bytes.toString());
    if (value && typeof value === 'object') return value;
  } catch {}
  fail(400, '请求格式有误');
}

export function parseTurn(data, config) {
  if (!config) fail(503, '请先在服务器配置模型');
  const text = typeof data.text === 'string' ? data.text.trim() : '';
  const images = data.images ?? [];
  if (!Array.isArray(images) || (images.length && !config.vision))
    fail(400, '无法接收这些图片');
  if (images.length > maxImages) fail(400, `每条消息最多可添加 ${maxImages} 张图片`);
  const videos = data.videos === undefined ? [] : data.videos;
  if (!Array.isArray(videos) || videos.length > 1) fail(400, '每条消息可选一条参考视频');
  if (videos.length) {
    const video = videos[0];
    if (!config.vision) fail(400, '视频参考需要启用图片输入');
    if (typeof video?.id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(video.id) ||
        typeof video.mode !== 'string' || !Object.hasOwn(videoModes, video.mode)) fail(400, '视频 ID 或用途无效');
  }
  if (!text && !images.length && !videos.length) fail(400, '请输入内容或添加图片、视频');
  if (text.length > 32000) fail(400, '消息超过 32000 字');
  // Older chats contain inline data URLs. New images are referenced by upload ID.
  for (const image of images) {
    if (typeof image?.id === 'string' && /^[a-f0-9-]{36}$/.test(image.id)) continue;
    if (
      typeof image !== 'string' ||
      !/^data:image\/(png|jpeg|webp|gif);base64,[a-zA-Z0-9+/]+=*$/.test(image)
    ) {
      fail(400, '图片格式不支持');
    }
  }
  const levels = config.effortLevels;
  const effort = levels?.length
    ? data.effort ?? config.effort ?? (levels.includes('medium') ? 'medium' : levels[0])
    : config.effort === 'none' ? 'none' : data.effort || config.effort || 'medium';
  const allowed = levels?.length ? levels : ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  if (!allowed.includes(effort)) fail(400, '当前模型不支持该推理级别');
  const { generationArgs = automatic } = data;
  if (!generationArgs || typeof generationArgs !== 'object' || Array.isArray(generationArgs))
    fail(400, '视频设置无效');
  const { aspectRatio = automatic.aspectRatio, durationMs = automatic.durationMs } = generationArgs;
  if (!ratios.includes(aspectRatio)) fail(400, '画面比例无效');
  if (durationMs !== -1 && (typeof durationMs !== 'number' || !Number.isInteger(durationMs / 1000) ||
      durationMs < seconds.min * 1000 || durationMs > seconds.max * 1000))
    fail(400, `时长应为 ${seconds.min}–${seconds.max} 的整数秒`);
  return { text, images, ...(videos.length ? { videos } : {}), effort, generationArgs: { aspectRatio, durationMs }, parts: [], status: 'running' };
}
