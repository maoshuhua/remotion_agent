import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Circle, CircleCheck, ListChecks, LoaderCircle, PauseCircle, X } from 'lucide-react';
import { waiting } from '../../src/shared/info-form';
import { latestPlan, planProgress } from '../../src/shared/plan';

export function usePlanView(chat) {
  const turn = chat?.turns.at(-1);
  const snapshot = latestPlan(turn);
  const key = snapshot && `motion-plan:${chat.id}:${chat.turns.length}`;
  const [view, setView] = useState();
  const compact = turn?.status === waiting || (snapshot && planProgress(snapshot.plan).done);
  useEffect(() => {
    if (key) setView({ key, mode: sessionStorage.getItem(key) });
  }, [key]);
  const preference = view?.key === key && view?.mode;
  const mode = preference || (compact ? 'collapsed' : 'open');
  function change(next) {
    setView({ key, mode: next });
    sessionStorage.setItem(key, next);
  }
  return { snapshot, status: turn?.status, mode, change };
}

export default function PlanPanel({ snapshot, status, mode, change }) {
  const { plan, explanation } = snapshot;
  const { completed, current, progress, done } = planProgress(plan);
  const expanded = mode === 'open';
  const running = status === 'running';
  const title = status === waiting ? '待你确认' : done
    ? '任务已完成'
    : status === 'stopped'
      ? '任务已停止'
      : status === 'error'
        ? '任务中断'
        : running
          ? '任务执行中'
          : '待继续';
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
          aria-label={`${progress}/${plan.length} ${title}，已完成 ${completed} 步`}
          aria-expanded={expanded}
          aria-controls="planSteps"
          onClick={() => change(expanded ? 'collapsed' : 'open')}
        >
          {done ? <CircleCheck /> : <ListChecks />}
          <span role="status">
            {progress}/{plan.length} {title}
          </span>
          <ChevronDown className="planChevron" />
          {!expanded && !done && <span className="planSummary">{explanation || current.step}</span>}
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
            const active = item.status === 'in_progress';
            const finished = item.status === 'completed';
            const Icon = finished ? CircleCheck : !active ? Circle : running ? LoaderCircle : PauseCircle;
            const label = finished ? '已完成' : !active ? '待处理' : running ? '进行中' : status === waiting ? '待你确认' : '未完成';
            return (
              <li
                key={i}
                data-status={item.status}
                aria-current={!done && current === item ? 'step' : undefined}
              >
                <Icon className={active && running ? 'spin' : undefined} role="img" aria-label={label} />
                <span aria-hidden="true">{i + 1}.</span>
                <span>{item.step}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
