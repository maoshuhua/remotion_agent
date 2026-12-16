import { limiter, mapLimit } from '../shared/concurrency.js';
import { digest } from '../render/source-revision.js';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { imageFormat, imageFormats, maxImageBytes, maxImageMB } from '../shared/image-uploads.js';
import { workspacePath } from '../workspace/workspace-files.js';
import { fail, readBytes } from './chat-request.js';

const decodeSlot = limiter(2);
const run = promisify(execFile);
const hash = (data) => createHash('sha256').update(data).digest('hex');
const maxPreviewBytes = 512 * 1024;
const maxPixels = 64 * 1024 * 1024;
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
const jpegEnd = Buffer.from([0xff, 0xd9]);
const tooLarge = `单张图片不能超过 ${maxImageMB} MB`;

async function sips(args) {
  try {
    const { stdout } = await run('/usr/bin/sips', args, { timeout: 20000, env: { LANG: 'en_US.UTF-8' } });
    return stdout;
  } catch (error) {
    if (error.code === 'ENOENT') fail(503, '图片上传需要 macOS 的 sips');
    fail(400, '无法解码图片，请检查文件是否损坏');
  }
}

// Decode in a private temporary directory. Only validated files enter the workspace.
async function decode(dir, bytes, expected) {
  // ImageIO can return a partial raster for a truncated stream.
  if (
    (expected === 'png' && !bytes.includes(pngEnd)) ||
    (expected === 'jpeg' && !bytes.includes(jpegEnd)) ||
    (expected === 'webp' && (bytes.length < 12 || bytes.readUInt32LE(4) + 8 > bytes.length)) ||
    (expected === 'bmp' && (bytes.length < 6 || bytes.readUInt32LE(2) > bytes.length))
  )
    fail(400, '图片数据不完整，请重新导出');
  const input = join(dir, 'source');
  await writeFile(input, bytes);
  const info = await sips(['-g', 'format', '-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'hasAlpha', input]);
  const format = /format: (\w+)/.exec(info)?.[1];
  const width = Number(/pixelWidth: (\d+)/.exec(info)?.[1]);
  const height = Number(/pixelHeight: (\d+)/.exec(info)?.[1]);
  const heif = (f) => f === 'heic' || f === 'heif';
  if (!width || !height || (format !== expected && !(heif(format) && heif(expected))))
    fail(400, '图片损坏或扩展名与内容不符');
  if (width * height > maxPixels) fail(413, '图片总像素过大，请缩小到 67,108,864 像素以内');
  // Keep fine lines and small type lossless when a PNG already fits the preview budget.
  const alpha = info.includes('hasAlpha: yes');
  const compactPng = format === 'png' && bytes.length <= maxPreviewBytes && Math.max(width, height) <= 1280;
  for (const edge of [1280, 640, 320]) {
    const kind = alpha || (compactPng && edge === 1280) ? 'png' : 'jpeg';
    const output = join(dir, 'preview.' + kind);
    const limit = Math.min(Math.max(width, height), edge);
    await sips(['-s', 'format', kind, '-Z', String(limit), input, '--out', output]);
    const preview = await readFile(output).catch(() => null);
    if (!preview?.length) fail(400, '图片预览生成失败');
    if (preview.length <= maxPreviewBytes) return { width, height, kind, preview };
  }
  fail(413, '图片预览过大，请压缩后重试');
}

export function imageStore(projectDir, workspace) {
  const records = join(projectDir, '.pi-state', 'uploads');
  const record = (id) => join(records, id + '.json');
  async function checkRoot() {
    if ((await realpath(workspace)) !== workspace) fail(403, '工作区不可访问');
  }

  async function upload(req, name) {
    if (!name || name.length > 255 || /[\/\\\x00-\x1f\x7f]/.test(name)) fail(400, '图片文件名无效');
    const format = imageFormat(name);
    if (!format) fail(415, '支持的图片格式为 ' + imageFormats);
    const bytes = await readBytes(req, maxImageBytes, tooLarge);
    if (!bytes.length) fail(400, '不能上传空图片');
    const dir = await mkdtemp(join(tmpdir(), 'motion-image-'));
    try {
      const { width, height, kind, preview } = await decodeSlot(() => decode(dir, bytes, format));
      const id = randomUUID();
      const path = 'assets/uploads/' + id + '.' + format;
      const thumbnail = 'assets/uploads/.previews/' + id + '.' + kind;
      const image = { id, name, width, height, size: bytes.length, path, thumbnail };
      await checkRoot();
      const previews = await workspacePath(workspace, 'assets/uploads/.previews').catch(() => null);
      if (!previews) fail(403, '上传目录不可访问');
      await mkdir(previews, { recursive: true });
      await mkdir(records, { recursive: true, mode: 0o700 });
      const original = await workspacePath(workspace, path);
      const thumb = await workspacePath(workspace, thumbnail);
      const options = { flag: 'wx', mode: 0o600 };
      await writeFile(original, bytes, options);
      try {
        await writeFile(thumb, preview, options);
        await writeFile(
          record(id),
          JSON.stringify({ image, sha: hash(bytes), previewSha: hash(preview) }),
          options,
        );
      } catch (error) {
        await rm(original, { force: true });
        await rm(thumb, { force: true });
        throw error;
      }
      return image;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // Never use client-supplied filenames, paths or metadata to open a file.
  async function resolve(images) {
    const attachments = [],
      parts = [],
      paths = [];
    await mapLimit(images, 3, async (ref, index) => {
      if (typeof ref === 'string') {
        attachments[index] = ref;
        parts[index] = { type: 'image', mimeType: ref.slice(5, ref.indexOf(';')), data: ref.split(',')[1] };
        return;
      }
      await checkRoot();
      try {
        const { image, sha, previewSha } = JSON.parse(await readFile(record(ref.id), 'utf8'));
        const original = await workspacePath(workspace, image.path);
        const thumb = await workspacePath(workspace, image.thumbnail);
        if ((await stat(original)).size !== image.size || (await stat(thumb)).size > maxPreviewBytes)
          throw new Error('size');
        const preview = await readFile(thumb);
        if (hash(preview) !== previewSha || (await digest(original)) !== sha) throw new Error('hash');
        attachments[index] = image;
        parts[index] = {
          type: 'image',
          mimeType: 'image/' + imageFormat(image.thumbnail),
          data: preview.toString('base64'),
        };
        paths[index] = `图片${index + 1}（${image.width}×${image.height}） ${image.path}`;
      } catch {
        fail(400, `图片${index + 1} 不存在或已变更，请重新上传`);
      }
    });
    return { attachments, parts, paths: paths.filter(Boolean) };
  }
  return { upload, resolve };
}
