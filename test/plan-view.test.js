import test from 'node:test';
import assert from 'node:assert/strict';
import { displayPlan, issueLabel, planHeader } from '../app/chat/plan-view.js';
import { normalizePlan } from '../src/shared/plan.js';

const done = step => ({ step, status: 'completed' });
const audio = { step: '生成三段环境声、检查声画同步并交付音频', status: 'pending' };
const snapshot = {
  type: 'tool', name: 'update_plan', status: 'done',
  explanation: '已交付静音成片。环境声生成超时，未取得音频。',
  plan: [done('制作动画'), audio, done('检查分镜'), done('交付静音成片')],
};
const timeout = { type: 'tool', name: 'await_audio', status: 'error', output: 'Seed Audio 请求超时，结果未知' };

test('historical audio timeout is shown on the second step without editing the receipt', () => {
  const view = displayPlan({ status: 'done', parts: [timeout, snapshot] });
  const header = planHeader(view, 'done');
  assert.equal(header.title, '部分完成');
  assert.equal(header.progress, 3);
  assert.equal(header.current, view.plan[1]);
  assert.match(header.summary, /^第 2 步生成超时/);
  assert.equal(issueLabel(view.plan[1]), '生成超时');
  assert.equal(snapshot.plan[1].status, 'pending');
});

test('a voiceover timeout can be recorded directly in the step without a separate explanation', () => {
  const step = '生成并交付有声旁白（请求超时）';
  const plan = [done('编写旁白'), done('交付无声视频'), { step, status: 'pending' }];
  const parts = [timeout, { ...snapshot, plan, explanation: undefined }];
  const view = displayPlan({ status: 'done', parts });
  assert.equal(view.plan[2].status, 'timed_out');
  assert.equal(view.plan[2].step, step);
  assert.equal(planHeader(view, 'done').completed, 2);
});

test('a timeout needs corroboration and must not override a retry or ambiguous plan', () => {
  for (const turn of [
    { status: 'running', parts: [timeout, snapshot] },
    { status: 'done', parts: [snapshot] },
    { status: 'done', parts: [timeout, { name: 'await_audio', status: 'done' }, snapshot] },
    { status: 'done', parts: [timeout, { ...snapshot, explanation: '已交付静音成片' }] },
    { status: 'done', parts: [timeout, { ...snapshot, explanation: '渲染超时，配乐尚未开始' }] },
    { status: 'done', parts: [timeout, { ...snapshot, plan: [audio, { ...audio, step: '生成配乐' }] }] },
  ]) assert.equal(displayPlan(turn).plan[1].status, 'pending');
});

test('explicit exceptions never count as completed or point at the completed last step', () => {
  for (const [status, label] of [['timed_out', '已超时'], ['failed', '已失败'], ['blocked', '受阻']]) {
    const view = normalizePlan({ plan: [{ step: '验收', status }, done('归档')] });
    const header = planHeader(view, 'done');
    assert.equal(header.current, view.plan[0]);
    assert.equal(header.progress, 1);
    assert.equal(header.done, false);
    assert.equal(issueLabel(header.current), label);
  }
});

test('only count verified steps after the turn ends', () => {
  const view = { plan: [{ ...audio, status: 'in_progress' }] };
  assert.equal(planHeader(view, 'running').progress, 1);
  assert.equal(planHeader(view, 'done').progress, 0);
  assert.equal(planHeader(view, 'done').title, '未完成');
  assert.equal(planHeader({ plan: [done('交付')] }, 'done').title, '任务已完成');
});
