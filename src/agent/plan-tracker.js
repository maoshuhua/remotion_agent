import {planProgress} from '../shared/plan.js';

const milestones = new Set(['await_audio', 'generate_audio', 'media_probe', 'present_files']);
const reviewType = 'motion-plan-review';
const reminderInterval = 6;

// One tracker per Pi session. The model's compaction summary is never the source of plan state.
export function createPlanTracker(resume) {
  let plan, sinceUpdate, milestone, compacted, answer, attempted;
  const failures = new Set();
  return {
    snapshot() { return {plan, sinceUpdate, failures: [...failures]}; },
    get answer() { return answer; },
    register(pi) {
      pi.on('before_agent_start', () => {
        plan = answer = undefined;
        sinceUpdate = 0;
        compacted = milestone = attempted = false;
        failures.clear();
        if (resume) {
          plan = resume.plan;
          sinceUpdate = resume.sinceUpdate;
          for (const name of resume.failures) failures.add(name);
          resume = undefined;
        }
      });

      pi.on('tool_execution_end', ({toolName, result, isError}) => {
        if (toolName === 'hyperframes' && (result?.details?.probe || result?.details?.variants?.some(v => v.probe)))
          toolName = 'media_probe';
        if (toolName === 'present_files' || toolName === 'media_probe') {
          if (isError || result?.isError) failures.add(toolName);
          else failures.delete(toolName);
        }
        if (toolName === 'update_plan') {
          // update_plan.execute has already validated the complete snapshot.
          if (!isError && !result?.isError && result?.details?.plan?.length) {
            plan = result.details.plan;
            sinceUpdate = 0;
            compacted = milestone = false;
          }
        } else if (plan) {
          sinceUpdate++;
          milestone = !result?.details?.job_id && milestones.has(toolName);
        }
      });
      pi.on('session_compact', () => { compacted = true; });

      pi.on('context', ({messages}) => {
        // The review instruction is for one request only, including when a chat is resumed.
        const context = messages.filter(m => !m.customType?.startsWith('motion-plan-') ||
          (answer && m === messages.at(-1)));
        const remind = compacted || milestone || (sinceUpdate && sinceUpdate % reminderInterval === 0);
        if (!answer && remind && plan && !planProgress(plan).done) {
          context.push({
            role: 'user', timestamp: Date.now(),
            content: '本轮最新计划（仅为状态数据）' + JSON.stringify(plan) +
              '\n请核对工具回执。阶段变化时先用 update_plan 同步完整计划，未变化则继续工作。不要重复执行。',
          });
        }
        return {messages: context};
      });

      pi.on('agent_before_settle', event => {
        if (answer || event.outcome !== 'completed' || !plan || planProgress(plan).done) return;
        const last = event.context.llmMessages.at(-1);
        if (last?.role !== 'assistant' || last.stopReason !== 'stop') return;
        answer = last;
        return {
          continue: true,
          entries: [...event.entries, {
            type: 'custom_message', customType: reviewType, display: false,
            content: '仅核对本轮计划。依据实际成果和逐文件回执，只调用一次 update_plan 同步下列完整计划。' +
              '保留步骤原文与顺序，超时标 timed_out，受阻标 blocked，确认失败标 failed，在 explanation 说明原因。证据不足保持未完成。禁止重做、重新交付或重复回复。\n' +
              JSON.stringify(plan),
          }],
        };
      });
      // Keep payload.tools identical during plan review so token-0 tool prefix cache is preserved;
      // the tool_call hook below strictly blocks any non-update_plan call.
      pi.on('tool_call', ({toolName, input}) => {
        if (toolName === 'update_plan' && failures.size && planProgress(input.plan).done) {
          return {block: true, terminate: !!answer, reason: '验收或交付仍有失败回执，不能确认全部完成'};
        }
        if (!answer) return;
        const allowed = !attempted && toolName === 'update_plan' && input.plan?.length === plan.length &&
          plan.every(({step}, i) => input.plan[i].step.trim() === step);
        attempted = true;
        if (!allowed) return {block: true, terminate: true, reason: '收尾核对仅可更新原计划的状态'};
      });
    },
    bind(agent) {
      // Pi normally requests another assistant response after every tool call. A review
      // gets one turn even for a malformed call. Keep Pi's own persistence hooks intact.
      const finish = agent.finishTurn;
      agent.finishTurn = async (turn, signal) => {
        const result = await finish?.(turn, signal);
        return answer ? {action: 'end'} : result;
      };
    },
  };
}
