// Decide before sampling. Never infer a file-only task from a read or a write:
// the next response may need to design a scene or diagnose a failed check.
export function reasoningLevel(config, messages, tools) {
  const base = config.effort;
  if (!base || base === 'none') return base;
  const finish = config.finishEffort ?? 'low';
  if (tools?.length === 1 && tools[0].function?.name === 'update_plan') return finish;
  const tail = messages.at(-1);
  const tailText = typeof tail?.content === 'string' ? tail.content : tail?.content?.[0]?.text;
  if (typeof tailText === 'string' && tailText.startsWith('仅核对本轮计划。')) return finish;

  let end = messages.length;
  while (
    end &&
    messages[end - 1].role === 'user' &&
    typeof messages[end - 1].content === 'string' &&
    /^(本轮最新计划（仅为状态数据）|后台音频状态 )/.test(messages[end - 1].content)
  )
    end--;
  let start = end;
  while (start && messages[start - 1].role === 'toolResult') start--;
  if (start === end) return base;
  const results = messages.slice(start, end);
  const calls = messages[start - 1]?.content;
  if (!Array.isArray(calls)) return base;
  const actions = results.map((result) => {
    const call = calls.find((c) => c.type === 'toolCall' && c.id === result.toolCallId);
    return { result, name: result.toolName, args: call?.arguments ?? {} };
  });
  if (
    actions.some(
      ({ result, name, args }) =>
        result.isError ||
        result.content?.some?.((p) => p.type === 'image') ||
        (name === 'hyperframes' && !['export', 'render', 'variants'].includes(args.action)),
    )
  )
    return base;
  const plan = actions.findLast((a) => a.name === 'update_plan')?.args;
  const step = plan?.plan?.find((p) => p.status === 'in_progress')?.step ?? '';
  if (plan?.phase === 'creative' || /创作|编写|设计|分镜|构图|修复|视觉|画面检查|检查画面/.test(step)) return base;
  if (actions.some((a) => a.name === 'present_files' || a.name === 'media_probe' || a.name === 'hyperframes'))
    return finish;
  // A file-only handoff expires after a single model response.
  if (
    actions.length === 1 &&
    step &&
    (plan.phase === 'files' ||
      (!plan.phase && /^(复制|移动|重命名|归档|打包|整理文件|创建目录|copy |move |rename |archive )/i.test(step)))
  )
    return 'none';
  if (
    plan?.phase === 'delivery' ||
    /^(渲染|验收|导出|交付)/.test(step) ||
    plan?.plan?.every((p) => p.status === 'completed')
  )
    return finish;
  return base;
}
