import { formTool, waiting } from '../../src/shared/info-form.js';
import { recordVideoProbe } from '../../src/shared/video-receipts.js';

const aliases = { exec_command: 'bash', read_file: 'read', write_file: 'write', edit_file: 'edit' };
const standalone = new Set(['generate_audio', 'await_audio', 'motion_generate_bgm', 'present_files',
  'web_search', 'image_search', 'activate_skill', 'blender', 'hyperframes', 'inspect_video', 'media_probe', 'update_plan', formTool]);

export function toolName(part) {
  return Object.hasOwn(aliases, part.name) ? aliases[part.name] : part.name;
}

// Only group uninterrupted command runs. Narrative and media events keep their place.
function processRows(parts) {
  const rows = [];
  for (const part of parts) {
    if (part.type === 'text' || standalone.has(part.name)) {
      rows.push(part);
      continue;
    }
    let row = rows.at(-1);
    if (row?.type !== 'commands') {
      row = { type: 'commands', id: part.id, runs: [], count: 0 };
      rows.push(row);
    }
    let run = row.runs.at(-1);
    if (!run || toolName(run[0]) !== toolName(part)) {
      run = [];
      row.runs.push(run);
    }
    run.push(part);
    row.count++;
  }
  return rows;
}

export function turnView(turn) {
  const sections = [];
  const deliveries = [];
  const delivered = new Set();
  const hashes = new Map();
  const shownVideos = new Set();
  const successful = new Map();
  for (const [index, part] of turn.parts.entries()) {
    if (part.name !== 'present_files') continue;
    for (const file of part.files ?? []) {
      if (file.status === 'success') successful.set(file.path, index);
    }
  }
  const audio = new Map();
  let process = [];
  function flush(status) {
    if (process.length) sections.push({ type: 'process', status, rows: processRows(process) });
    process = [];
  }

  for (const [index, part] of turn.parts.entries()) {
    if (part.type === 'steer') {
      flush('done');
      sections.push(
        turn.status !== 'running' && part.status === 'pending'
          ? { ...part, status: 'delivered' }
          : part,
      );
      continue;
    }
    if (part.name === formTool && (part.answer || part.status === waiting)) {
      flush('done');
      sections.push(part);
      continue;
    }
    // A server restart can mark a turn stopped while an old tool still says running.
    process.push(turn.status === 'stopped' && part.status === 'running' ? { ...part, status: 'stopped' } : part);
    if (part.output && (part.name === 'media_probe' || (part.name === 'hyperframes' && part.args?.action === 'export'))) {
      // Saved turns retain the probe as JSON in the original tool receipt.
      try { recordVideoProbe(hashes, part.name, part.args, JSON.parse(part.output)); } catch {}
    }
    if (part.name === 'present_files' && part.files?.length) {
      const files = part.files.filter((file, i) => {
        if (file.status !== 'success') {
          const path = part.args?.filepaths?.[i];
          // A failed attempt remains in the process log after a successful retry.
          return (successful.get(path) ?? -1) <= index;
        }
        if (delivered.has(file.path)) return false;
        delivered.add(file.path);
        if (file.preview !== 'video' || file.variant?.id) return true;
        const key = hashes.get(file.path) ?? file.path;
        if (shownVideos.has(key)) return false;
        shownVideos.add(key);
        return true;
      });
      if (files.length) deliveries.push(files);
    } else {
      for (const file of part.files ?? []) {
        if (file.preview === 'audio' && file.status === 'success') audio.set(file.path, file);
      }
    }
  }

  // A trailing plan update can arrive after the final reply.
  const end = process.findLastIndex(p => !p.plan?.length) + 1;
  let start = end;
  while (start > 0 && process[start - 1].type === 'text') start--;
  const answer = process.splice(start, end - start);
  flush(turn.status);
  const generated = [...audio.values()].filter(file => !delivered.has(file.path));
  if (generated.length) deliveries.unshift(generated);
  return { sections, answer, deliveries, delivered };
}
