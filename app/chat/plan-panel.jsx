import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Circle, CircleCheck, CircleAlert, ListChecks, LoaderCircle, PauseCircle, X } from 'lucide-react';
import { waiting } from '../../src/shared/info-form';
import { displayPlan, issueLabel, planHeader } from './plan-view';

export function usePlanView(chat) {
  const turn = chat?.turns.at(-1);
  const snapshot = displayPlan(turn);
  const header = snapshot && planHeader(snapshot, turn.status);
  const key = snapshot && `motion-plan:${chat.id}:${chat.turns.length}`;
  const [view, setView] = useState();
  const settled = turn?.status === 'done';
  const compact = settled || turn?.status === waiting || header?.done;
  useEffect(() => {
    if (key) setView({ key, mode: sessionStorage.getItem(key) });
  }, [key]);
  const preference = view?.key === key && view?.mode;
  // An expansion during generation should not pin the final summary open.
  const openMode = settled ? 'open-done' : 'open';
  const mode = preference === openMode ? 'open'
    : preference === 'hidden' ? 'hidden'
    : preference === 'collapsed' || compact ? 'collapsed' : 'open';
  function change(next) {
    const saved = next === 'open' ? openMode : next;
    setView({ key, mode: saved });
    sessionStorage.setItem(key, saved);
  }
  return { snapshot, header, status: turn?.status, mode, change };
}

function stepIndicator(item, status) {
  const issue = issueLabel(item);
  if (issue) return { Icon: CircleAlert, label: issue, issue };
  if (item.status === 'completed') return { Icon: CircleCheck, label: '已完成' };
  if (item.status === 'pending') return { Icon: Circle, label: '待处理' };
  if (status === 'running') return { Icon: LoaderCircle, label: '进行中', spin: true };
  return { Icon: PauseCircle, label: status === waiting ? '待你确认' : '未完成' };
}

export default function PlanPanel({ snapshot, header, status, mode, change }) {
  const { plan, explanation } = snapshot;
  const { completed, current, progress, done, title, summary } = header;
  const expanded = mode === 'open';
  const list = useRef(null);
  useEffect(() => {
    const container = list.current;
    if (!container) return;
    const row = container.querySelector('[aria-current="step"]');
    if (!row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < container.scrollTop) container.scrollTop = top;
    else if (bottom > container.scrollTop + container.clientHeight)
      container.scrollTop = bottom - container.clientHeight;
  }, [snapshot.id, expanded]);

  return (
    <section className="planPanel" aria-label="任务计划">
      <div className="planHeader">
        <button
          className="planToggle"
          aria-label={`${progress}/${plan.length} ${title}，已完成 ${completed} 步${!expanded && !done ? '，' + summary : ''}`}
          aria-expanded={expanded}
          aria-controls="planSteps"
          onClick={() => change(expanded ? 'collapsed' : 'open')}
        >
          {done ? <CircleCheck /> : <ListChecks />}
          <span role="status">
            {progress}/{plan.length} {title}
          </span>
          <ChevronDown className="planChevron" />
          {!expanded && !done && <span className="planSummary">{summary}</span>}
        </button>
        <button
          className="planExit"
          aria-label="退出计划面板"
          title="隐藏计划，不停止生成"
          onClick={() => change('hidden')}
        >
          退出 <X />
        </button>
      </div>
      <div className="planBody" id="planSteps" hidden={!expanded} ref={list}>
        {explanation && !done && <p>{explanation}</p>}
        <ol>
          {plan.map((item, i) => {
            const { Icon, label, issue, spin } = stepIndicator(item, status);
            return (
              <li
                key={i}
                data-status={item.status}
                className={issue ? 'planIssue' : undefined}
                aria-current={!done && current === item ? 'step' : undefined}
              >
                <Icon className={spin ? 'spin' : undefined} role="img" aria-label={label} />
                <span aria-hidden="true">{i + 1}.</span>
                <span>{item.step}</span>
                {issue && <span className="planIssueLabel" aria-hidden="true">{issue}</span>}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
