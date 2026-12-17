import { normalize } from 'node:path';
import { formTool } from '../shared/info-form.js';
import { recordVideoProbe } from '../shared/video-receipts.js';

const guardType = 'motion-delivery-guard';

const textOf = m => typeof m?.content === 'string' ? m.content
  : m?.content?.filter(p => p.type === 'text').map(p => p.text).join('\n') ?? '';

export function registerTurnGuard(pi, entries) {
  const calls = new Map(), pending = new Map(), delivered = new Map();
  const hashes = new Map();
  let active, initialized, truncated, nudges, lastNudge, checkCount, lastCheckOk;
  const projects = new Set();
  function includeNamedProjects(text) {
    for (const id of text.match(/\bhf-[a-z0-9][a-z0-9-]{0,60}\b/g) ?? []) projects.add(id);
  }
  let hasReference;
  let referenceRejections = 0;
  function rejectReferenceCall(reason) {
    return { block: true, terminate: ++referenceRejections >= 3, reason };
  }
  pi.on('before_agent_start', ({ prompt } = {}) => {
    const source = prompt ?? textOf(entries?.findLast(e => e.message?.role === 'user')?.message);
    hasReference = source.startsWith('本轮视频参考');
    projects.clear();
    includeNamedProjects(source);
    referenceRejections = 0;
    active = initialized = truncated = false;
    nudges = checkCount = 0;
    lastCheckOk = true;
    lastNudge = undefined;
    calls.clear();
    pending.clear();
    delivered.clear();
    hashes.clear();
  });
  pi.on('message_start', ({ message }) => {
    if (message.role !== 'user') return;
    const text = textOf(message);
    includeNamedProjects(text);
    hasReference ||= text.startsWith('本轮视频参考');
    referenceRejections = 0;
  });
  // Pi may remove a truncated reply from the projected context before settle.
  // Observe its stop reason without retaining partial code or replaying calls.
  pi.on('message_end', ({ message }) => {
    if (message.role === 'assistant') truncated = message.stopReason === 'length' &&
      !message.content.some(part => part.type === 'toolCall');
  });
  pi.on('tool_call', ({ toolName, input, toolCallId }) => {
    // Optional direction surveys are unnecessary here. Explicitly requested
    // confirmations use the required (allow_skip=false) form contract.
    if (hasReference && toolName === formTool && input.allow_skip !== false)
      return rejectReferenceCall('已有参考视频，按用户提示词直接继续，无需选择创意方向。');
    // A new reference chat shares disk with older chats. A matching directory
    // name is not evidence that the user chose that project as a template.
    if (hasReference && !entries?.length) {
      const otherProject = id => id?.startsWith('hf-') && !projects.has(id);
      const existing = toolName === 'hyperframes' && !['init','prepare','compose','doctor'].includes(input.action)
        && otherProject(input.project);
      const oldMovie = toolName === 'present_files' && input.filepaths?.some(file => {
        const path = normalize(file);
        return /\.(mp4|mov)$/i.test(path) && (path.startsWith('assets/uploads/') || otherProject(path.split('/')[0]));
      });
      if (existing || oldMovie) return rejectReferenceCall(
        '请根据本轮参考素材用 compose 或 prepare 创建新工程，交付新片。不可直接复用其他对话的工程或上传原件。');
    }
    referenceRejections = 0;
    calls.set(toolCallId, { action: input.action, project: input.project, path: input.path });
  });
  pi.on('tool_execution_end', ({ toolCallId, toolName, isError, result }) => {
    const call = calls.get(toolCallId);
    calls.delete(toolCallId);
    if (!call) return;
    const { action } = call;
    const data = result?.details;
    const failed = isError || result?.isError;
    recordVideoProbe(hashes, toolName, call, data);
    if (toolName === 'hyperframes' && action === 'variants') {
      for (const file of data?.variants ?? []) recordVideoProbe(hashes, 'media_probe', file, file.probe);
    }
    const project = data?.project ?? call.project;
    // A failed first review can still return the newly created project for repair.
    if (toolName === 'hyperframes' && ['init','prepare','compose'].includes(action) && data?.project)
      projects.add(data.project);
    if (toolName === 'hyperframes') {
      if (action === 'init' && !failed) initialized = true;
      if (['prepare', 'compose', 'review', 'snapshot', 'render', 'export', 'variants'].includes(action)) active = true;
      if (['compose', 'review', 'check'].includes(action)) {
        checkCount++;
        lastCheckOk = !failed && data?.ok === true;
      }
      if (!failed && ['export', 'variants', 'render'].includes(action)) {
        // A successful newer export replaces this project's older revision.
        pending.set(project ?? data.path, data.variants?.map(v => v.path) ?? [data.path]);
      }
    } else if (toolName === 'blender' && ['build', 'preview', 'preview_range', 'render'].includes(action)) {
      active = true;
    } else if (toolName === 'present_files') {
      // A failed batch can still have successful receipts for some files.
      for (const file of data?.files ?? []) {
        if (file.status === 'success' && /\.mp4$/i.test(file.path))
          delivered.set(file.path, hashes.get(file.path) ?? file.path);
      }
    }
  });
  pi.on('context', ({ messages }) => ({
    messages: messages.filter(m => m.customType !== guardType || m === messages.at(-1)),
  }));
  pi.on('agent_before_settle', event => {
    if (event.outcome !== 'completed' || nudges >= 2) return;
    if (!active && !(initialized && truncated)) return;
    if (checkCount >= 3 && !lastCheckOk) return;
    const last = event.context.llmMessages.at(-1);
    if (truncated ? nudges > 0 : last?.role !== 'assistant' || last.stopReason !== 'stop') return;
    // A renamed export satisfies a single request. One receipt must never
    // hide an undelivered second variant, even if both rendered identically.
    const remaining = new Map(delivered);
    const unmatched = [...pending.values()].flat().filter(path => {
      if (remaining.get(path) !== (hashes.get(path) ?? path)) return true;
      remaining.delete(path);
      return false;
    });
    const missing = unmatched.filter(path => {
      for (const [alias, hash] of remaining) {
        if (hash !== hashes.get(path)) continue;
        remaining.delete(alias);
        return false;
      }
      return true;
    });
    if (!missing.length && delivered.size) return;
    const signature = JSON.stringify(missing);
    if (signature === lastNudge) return;
    lastNudge = signature;
    nudges++;
    const next = missing.length ? '仅补齐缺少的文件 ' + signature : '请在预算内继续制作并验收。';
    return { continue: true, entries: [...event.entries, {
      type: 'custom_message', customType: guardType, display: false,
      content: (truncated ? '上次输出达到长度上限。根据已有回执分段完成，从一个小步骤开始。不要重放已执行或结果未知的操作。' : '') +
        '尚未通过 present_files 交付经过验收的 MP4 成片。' + next +
        '遵守用户最新要求，若已取消导出、仅需工程或遇到无法解决的阻碍则如实说明并结束，不重复交付。',
    }] };
  });
}
