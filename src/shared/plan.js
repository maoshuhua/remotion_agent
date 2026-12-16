export const planStatuses = ['pending', 'in_progress', 'completed', 'timed_out', 'failed', 'blocked'];

export function normalizePlan(input) {
  if (!Array.isArray(input?.plan) || !input.plan.length) throw new Error('plan 必须是非空数组');
  if (input.explanation !== undefined && typeof input.explanation !== 'string') {
    throw new Error('explanation 必须是字符串');
  }
  let active = false;
  const plan = input.plan.map((item, i) => {
    const step = typeof item?.step === 'string' ? item.step.trim() : '';
    if (!step) throw new Error(`第 ${i + 1} 步的 step 不能为空`);
    const { status } = item;
    if (!planStatuses.includes(status))
      throw new Error(`第 ${i + 1} 步的 status 必须为 ${planStatuses.join('、')}`);
    if (status === 'in_progress') {
      if (active) throw new Error('每次计划最多允许一项 in_progress');
      active = true;
    }
    return { step, status };
  });
  const explanation = input.explanation?.trim();
  return explanation ? { plan, explanation } : { plan };
}

export function latestPlan(turn) {
  return turn?.parts.findLast(
    (part) =>
      part.type === 'tool' && part.name === 'update_plan' && part.status === 'done' && part.plan?.length,
  );
}

export function planProgress(plan) {
  const completed = plan.filter((item) => item.status === 'completed').length;
  const active = plan.find((item) => item.status === 'in_progress');
  const current = active ?? plan.find((item) => item.status === 'pending')
    ?? plan.find((item) => item.status !== 'completed') ?? plan.at(-1);
  return {
    completed,
    current,
    progress: completed + Number(!!active),
    done: plan.length > 0 && completed === plan.length,
  };
}
