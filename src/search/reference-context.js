import { normalize } from 'node:path';

// Project one file's prefetched evidence at a time. Do not change the session
// history, which retains the complete tool receipts for replay and review.
export function referenceContext(messages) {
  const calls = new Map(), pending = new Set(), groups = new Map();
  const builds = new Map();
  let previewFile;
  const start = messages.findLastIndex(m => m.role === 'user' &&
    !(typeof m.content === 'string' && /^(本轮最新计划（仅为状态数据）|后台音频状态 )/.test(m.content)));
  for (const m of messages.slice(Math.max(0, start))) {
    if (m.role === 'assistant' && Array.isArray(m.content)) {
      for (const part of m.content) {
        if (part.type !== 'toolCall') continue;
        calls.set(part.id, part);
        if (['image_search','web_search'].includes(part.name) && part.arguments?.for_file)
          pending.add(normalize(part.arguments.for_file));
      }
    }
    if (m.role !== 'toolResult') continue;
    previewFile = undefined;
    const args = calls.get(m.toolCallId)?.arguments;
    if (m.toolName === 'write' && !m.isError && args?.path) pending.delete(normalize(args.path));
    if (m.toolName === 'write_many' && Array.isArray(m.details)) {
      for (const result of m.details) if (result.ok && result.path) pending.delete(normalize(result.path));
    }
    // The renderer's revision links a turn's preview to the exact build script.
    if (m.toolName === 'blender' && !m.isError && m.details?.revision) {
      if (m.details.script) builds.set(m.details.revision, normalize(m.details.script));
      if (m.content?.some?.(p => p.type === 'image')) previewFile = builds.get(m.details.revision);
    }
    if (!['image_search','web_search'].includes(m.toolName)) continue;
    const path = args?.for_file ?? m.details?.forFile;
    if (path) groups.set(m, normalize(path));
  }
  const active = previewFile && [...groups.values()].includes(previewFile)
    ? previewFile : pending.values().next().value;
  return messages.map((m, i) => {
    if (m.role !== 'toolResult' || m.isError || !['image_search','web_search'].includes(m.toolName)) return m;
    const file = groups.get(m);
    if (i >= start && (!file || file === active)) return m;
    const text = [file, m.details?.query, m.details?.sheet?.path, pending.has(file) ? '已预取，按文件顺序展示' : '已归档']
      .filter(Boolean).join(' ');
    return { ...m, content: [{ type: 'text', text }] };
  });
}
