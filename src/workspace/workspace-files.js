import {lstat} from 'node:fs/promises';
import {extname, isAbsolute, join, relative, resolve, sep} from 'node:path';

export async function workspacePath(root, path) {
  const target = resolve(root, path);
  const local = relative(root, target);
  if (!local || isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) {
    throw new Error('Path outside workspace');
  }
  let current = root;
  for (const part of local.split(sep)) {
    current = join(current, part);
    const info = await lstat(current).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!info) break;
    if (info.isSymbolicLink() || (!info.isDirectory() && (!info.isFile() || info.nlink > 1))) {
      throw new Error('Links and special files are not allowed');
    }
  }
  return target;
}

// Metadata hints only. The file server separately restricts inline previews.
const mediaTypes = {
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.bmp': 'image/bmp', '.heic': 'image/heic', '.heif': 'image/heif', '.tif': 'image/tiff', '.tiff': 'image/tiff',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif',
  '.pdf': 'application/pdf', '.zip': 'application/zip', '.json': 'application/json',
  '.srt': 'application/x-subrip', '.jsonl': 'application/jsonl',
  '.md': 'text/markdown', '.txt': 'text/plain', '.csv': 'text/csv', '.html': 'text/html',
};

export function fileMime(path) {
  return mediaTypes[extname(path).toLowerCase()] || 'application/octet-stream';
}

export function validFilePath(input) {
  return typeof input === 'string' && !!input.trim() && !isAbsolute(input) &&
    !input.split(sep).includes('..') && !/[\x00-\x1f\x7f]/.test(input);
}
