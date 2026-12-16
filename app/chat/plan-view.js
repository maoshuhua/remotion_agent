import { waiting } from '../../src/shared/info-form.js';
import { latestPlan, planProgress } from '../../src/shared/plan.js';

const audioStep = /环境声|音频|音效|配乐|背景音乐|旁白|配音/;

// Old plans could only leave a timed-out request pending. Require a matching
// receipt and an unambiguous step, without modifying the stored tool result.
export function displayPlan(turn) {
  const snapshot = latestPlan(turn);
  if (turn?.status !== 'done' || !snapshot) return snapshot;
  const candidates = snapshot.plan.filter(item => item.status !== 'completed' && audioStep.test(item.step));
  if (candidates.length !== 1 || candidates[0].status !== 'pending') return snapshot;
  const explainsTimeout = snapshot.explanation?.split(/[。；，,;\n]/)
    .some(clause => audioStep.test(clause) && clause.includes('超时'));
  if (!explainsTimeout && !candidates[0].step.includes('超时')) return snapshot;
  const receipt = turn.parts.findLast(p => p.name === 'await_audio' || p.name === 'generate_audio');
  if (receipt?.status !== 'error' || !receipt.output?.includes('请求超时')) return snapshot;
  return {
    ...snapshot,
    plan: snapshot.plan.map(item => item === candidates[0] ? { ...item, status: 'timed_out' } : item),
  };
}

export function issueLabel(item) {
  if (item.status === 'timed_out') return /生成/.test(item.step) ? '生成超时' : '已超时';
  if (item.status === 'failed') return '已失败';
  if (item.status === 'blocked') return '受阻';
}

function planTitle(status, done, completed) {
  if (status === waiting) return '待你确认';
  if (done) return '任务已完成';
  if (status === 'stopped') return '任务已停止';
  if (status === 'error') return '任务中断';
  if (status === 'running') return '任务执行中';
  return completed ? '部分完成' : '未完成';
}

export function planHeader({ plan, explanation }, status) {
  const { completed, current, progress, done } = planProgress(plan);
  const issue = plan.find(issueLabel);
  const title = planTitle(status, done, completed);
  const summary = status === 'done' && issue
    ? `第 ${plan.indexOf(issue) + 1} 步${issueLabel(issue)} · ${explanation || issue.step}`
    : explanation || current.step;
  return { title, summary, completed, current, done, progress: status === 'done' ? completed : progress };
}
