import { recordVideoProbe } from '../shared/video-receipts.js';

const guardType = 'motion-delivery-guard';

export function registerTurnGuard(pi) {
  const calls = new Map(), pending = new Map(), delivered = new Map();
  const hashes = new Map();
  let active, initialized, truncated, nudges, lastNudge, checkCount, lastCheckOk;
  pi.on('before_agent_start', () => {
    active = initialized = truncated = false;
    nudges = checkCount = 0;
    lastCheckOk = true;
    lastNudge = undefined;
    calls.clear();
    pending.clear();
    delivered.clear();
    hashes.clear();
  });
  // Pi may remove a truncated reply from the projected context before settle.
  // Observe its stop reason without retaining partial code or replaying calls.
  pi.on('message_end', ({ message }) => {
    if (message.role === 'assistant') truncated = message.stopReason === 'length' &&
      !message.content.some(part => part.type === 'toolCall');
  });
  pi.on('tool_call', ({ input, toolCallId }) => {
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
