import { lstat } from 'node:fs/promises';
import { mapLimit } from '../shared/concurrency.js';
import { validFilePath, workspacePath } from '../workspace/workspace-files.js';
import { deliveryFiles } from './file-api.js';

function mediaKind(part) {
  if (part.status !== 'done') return;
  if (['generate_audio', 'await_audio', 'motion_generate_bgm'].includes(part.name)) return 'audio';
  if (part.name === 'blender' && part.args?.action === 'render' && part.renderJobId) return 'video';
  if (part.name === 'blender' && part.args?.action === 'preview_range') return 'trial';
  if (part.name === 'blender' && part.args?.action === 'preview') return 'image';
  if (part.name === 'hyperframes' && ['review', 'snapshot', 'compose', 'variants'].includes(part.args?.action)) return 'image';
}

function outputs(kind, details) {
  if (kind === 'audio' && details?.success && details.data) {
    return [{ path: details.data.local_path, size: details.data.size }];
  }
  if (kind === 'video' && details?.ok) return [{ path: details.path, size: details.size }];
  if (kind === 'trial' && details?.ok) {
    return [
      { path: details.path, size: details.size, kind: 'video' },
      { path: details.sheet, size: details.sheetSize, kind: 'image' },
      ...(details.detail ? [{ path: details.detail.path, size: details.detail.size, kind: 'image' }] : []),
    ];
  }
  if (kind === 'image' && details?.ok && details.sheet) {
    const frames = Array.isArray(details.frames) ? details.frames.slice(0, 16) : [];
    return [
      { path: details.sheet, size: details.sheetSize },
      ...frames.map((frame) => ({ path: frame?.path, size: frame?.size, time: frame?.time })),
    ];
  }
  return [];
}

function attach(part, kind, items) {
  const files = deliveryFiles(items.map(({ path, size }) => ({ status: 'success', path, size })));
  const cards = [];
  for (const [index, file] of files.entries()) {
    if (file.preview !== (items[index].kind ?? kind) || !file.size) continue;
    const { time } = items[index];
    if (Number.isFinite(time)) file.frameTime = time;
    cards.push(file);
  }
  if (cards.length) part.files = cards;
}

export function addGeneratedMedia(part, details) {
  const kind = mediaKind(part);
  if (!kind) return;
  if (kind === 'audio' && details?.success && details.data) {
    const { duration_ms, warnings } = details.data;
    part.audio = { durationMs: duration_ms, warning: !!warnings?.length };
  }
  attach(part, kind, outputs(kind, details));
}

// Older turns saved the tool JSON and an optional trailing image marker, without card metadata.
export async function restoreGeneratedMedia(turns, workspace) {
  const pending = [];
  for (const { parts } of turns) {
    for (const part of parts) {
      if (part.files || !part.output) continue;
      const kind = mediaKind(part);
      if (!kind) continue;
      let details;
      try {
        details = JSON.parse(part.output.replace(/(?:\n\[图片\])+$/, ''));
      } catch {
        continue;
      }
      const items = outputs(kind, details).filter(({ path }) => validFilePath(path));
      if (items.length) pending.push({ part, kind, items });
    }
  }
  await mapLimit(pending.flatMap(({ items }) => items), 6, async (item) => {
    try {
      const stat = await lstat(await workspacePath(workspace, item.path));
      item.size = stat.isFile() && stat.nlink === 1 ? stat.size : 0;
    } catch {
      item.size = 0;
    }
  });
  for (const { part, kind, items } of pending) attach(part, kind, items);
}
