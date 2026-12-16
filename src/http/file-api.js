import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { basename } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileMime, validFilePath, workspacePath } from '../workspace/workspace-files.js';

// Never inline active documents, including SVG and HTML, on the chat origin.
function previewKind(mime) {
  return /^(audio|video)\//.test(mime) || /^image\/(png|jpeg|gif|webp|avif)$/.test(mime)
    ? mime.split('/')[0]
    : null;
}

// Keep the tool's order (including errors), but never forward arbitrary URLs or private details.
export function deliveryFiles(files) {
  return files.map((file) => {
    if (file?.status === 'error' && typeof file.error === 'string') {
      return { status: 'error', error: file.error };
    }
    if (
      file?.status !== 'success' ||
      !validFilePath(file.path) ||
      !Number.isSafeInteger(file.size) ||
      file.size < 0
    ) {
      return { status: 'error', error: '文件信息无效' };
    }
    const mime = fileMime(file.path);
    const variant =
      file.variant && typeof file.variant.label === 'string' && file.variant.label.trim()
        ? {
            id: typeof file.variant.id === 'string' ? file.variant.id.slice(0, 24) : '',
            label: file.variant.label.trim().slice(0, 80),
            ...(typeof file.variant.summary === 'string' && file.variant.summary.trim()
              ? { summary: file.variant.summary.trim().slice(0, 240) }
              : {}),
          }
        : null;
    return {
      status: 'success',
      path: file.path,
      file_name: basename(file.path),
      size: file.size,
      mime_type: mime,
      preview: previewKind(mime),
      ...(variant ? { variant } : {}),
    };
  });
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

export async function serveFiles(req, res, workspace) {
  const reject = (status, error) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error }));
  };
  const params = new URL(req.url, 'http://localhost').searchParams;
  const path = params.get('path') || '';
  const preview = params.get('preview') === '1';
  if ((await realpath(workspace).catch(() => null)) !== workspace || (path && !validFilePath(path))) {
    return reject(403, '文件不可访问');
  }
  const local = path ? await workspacePath(workspace, path).catch(() => null) : workspace;
  if (!local) return reject(403, '文件不可访问');
  const stat = await lstat(local).catch(() => null);
  if (!stat) return reject(404, '文件不存在');
  if (stat.isDirectory()) {
    if (preview || req.method === 'HEAD') return reject(404, '文件不存在');
    const files = (await readdir(local, { withFileTypes: true }))
      .filter((e) => !e.name.startsWith('.') && (e.isDirectory() || e.isFile()))
      .map((e) => ({ name: e.name, dir: e.isDirectory() }))
      .sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name));
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(files));
  }
  if (!stat.isFile() || stat.nlink !== 1) return reject(403, '文件不可访问');
  const mime = fileMime(path);
  if (preview && !previewKind(mime)) return reject(415, '此格式仅支持下载');

  const file = await open(local, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (!file) return reject(403, '文件不可访问');
  try {
    const current = await file.stat();
    if (stat.ino !== current.ino || stat.dev !== current.dev || current.nlink !== 1) {
      return reject(403, '文件已变更');
    }
    const { size } = current;
    const range = req.method === 'GET' && req.headers.range;
    const slice = range ? byteRange(range, size) : null;
    res.setHeader('Accept-Ranges', 'bytes');
    if (range && !slice) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size });
      return res.end();
    }
    if (slice) res.setHeader('Content-Range', `bytes ${slice.start}-${slice.end}/${size}`);
    res.writeHead(slice ? 206 : 200, {
      'Content-Type': preview ? mime : 'application/octet-stream',
      'Content-Length': slice ? slice.end - slice.start + 1 : size,
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Disposition': preview
        ? 'inline'
        : "attachment; filename*=UTF-8''" + encodeURIComponent(basename(path)),
    });
    if (req.method === 'HEAD' || !size) return res.end();
    // A seek or closing a player cancels the previous request.
    await pipeline(file.createReadStream(slice || { end: size - 1 }), res).catch(() => res.destroy());
  } finally {
    await file.close();
  }
}
