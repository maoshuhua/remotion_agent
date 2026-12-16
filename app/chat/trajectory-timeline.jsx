import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { formatClockTime, formatDuration } from './trajectory-model';

const MIN_DRAG_PX = 4;

const KIND_LABELS = {
  system: '系统',
  user: '用户',
  context: '上下文',
  compacted: '已压缩',
  message: '助手',
  tool: '工具',
  subtool: '子工具',
};

function buildTooltip(rec) {
  const heading = `${KIND_LABELS[rec.kind] || rec.kind}${rec.kind === 'tool' || rec.kind === 'subtool' ? ` · ${rec.title}` : ''}`;
  const lines = [heading];
  if (rec.startedAt != null) {
    if (rec.durationMs != null && rec.durationMs > 0 && rec.status !== 'running') {
      lines.push(`${formatClockTime(rec.startedAt)} → ${formatClockTime(rec.startedAt + rec.durationMs)}`);
    } else {
      lines.push(`开始于 ${formatClockTime(rec.startedAt)}`);
    }
  }
  if (rec.durationMs != null && rec.status !== 'running') {
    const parts = [`总计 ${formatDuration(rec.durationMs)}`];
    if (
      rec.kind === 'message' &&
      rec.firstTokenAt != null &&
      rec.startedAt != null &&
      rec.completedAt != null &&
      rec.firstTokenAt >= rec.startedAt &&
      rec.completedAt >= rec.firstTokenAt
    ) {
      parts.push(`首 token ${formatDuration(rec.firstTokenAt - rec.startedAt)}`);
      parts.push(`解码 ${formatDuration(rec.completedAt - rec.firstTokenAt)}`);
    }
    lines.push(parts.join(' · '));
  } else if (rec.status === 'running') {
    lines.push('进行中');
  }
  return lines.join('\n');
}

const TrajectoryTimeline = memo(function TrajectoryTimeline({
  model,
  range,
  selectedIndex,
  searchMatches,
  onRangeChange,
  onRecordSelect,
}) {
  const rootRef = useRef(null);
  const trackRef = useRef(null);
  const dragRef = useRef(null);
  const panRef = useRef(null);
  const [draft, setDraft] = useState(null);
  const [hover, setHover] = useState(null);
  const [viewport, setViewport] = useState(null);
  const [panning, setPanning] = useState(false);

  useEffect(() => {
    setViewport(null);
  }, [model?.total, model?.spans.length]);

  const fullDuration = model?.total ?? 1;
  const viewDuration = viewport ? Math.min(fullDuration, Math.max(1, viewport.end - viewport.start)) : fullDuration;
  const viewStart =
    !model || !viewport
      ? 0
      : Math.min(Math.max(0, viewport.start), Math.max(0, model.end - viewDuration));

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !model) return;
    const onWheel = (event) => {
      if (Math.abs(event.deltaY) < 1) return;
      event.preventDefault();
      const track = trackRef.current;
      if (!track) return;
      const rect = track.getBoundingClientRect();
      const anchorFrac = Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
      const minWindow = Math.min(fullDuration, Math.max(fullDuration * 0.05, (fullDuration / Math.max(1, model.spans.length)) * 3));
      const nextDuration = Math.min(fullDuration, Math.max(minWindow, viewDuration * Math.exp(event.deltaY * 0.0016)));
      if (nextDuration >= fullDuration * 0.995) {
        setViewport(null);
        return;
      }
      const anchorTime = viewStart + anchorFrac * viewDuration;
      const nextStart = Math.min(Math.max(0, anchorTime - anchorFrac * nextDuration), model.end - nextDuration);
      setViewport({ start: nextStart, end: nextStart + nextDuration });
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, [model, fullDuration, viewDuration, viewStart]);

  const activeRange = draft ?? range;
  const visibleSelection = useMemo(() => {
    if (!model || !activeRange) return null;
    const lo = Math.max(viewStart, Math.min(activeRange.start, activeRange.end));
    const hi = Math.min(viewStart + viewDuration, Math.max(activeRange.start, activeRange.end));
    if (hi < viewStart || lo > viewStart + viewDuration) return null;
    return {
      left: ((lo - viewStart) / viewDuration) * 100,
      width: Math.max(0.4, ((hi - lo) / viewDuration) * 100),
    };
  }, [model, activeRange, viewStart, viewDuration]);

  if (!model) {
    return (
      <section ref={rootRef} className="trajTimeline" aria-label="轨迹时间线">
        <div className="trajTimelinePlot">
          <div className="trajLaneLabels" aria-hidden="true">
            <span>输入</span>
            <span>模型</span>
            <span>工具</span>
          </div>
          <div className="trajTrack">
            <span className="trajTimelineEmpty">暂无计时数据</span>
          </div>
        </div>
      </section>
    );
  }

  const fractionAt = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return Math.min(1, Math.max(0, (event.clientX - rect.left) / Math.max(1, rect.width)));
  };

  const spanAtEvent = (event) => {
    const el = event.target instanceof HTMLElement ? event.target.closest('[data-span-index]') : null;
    if (!el) return null;
    const idx = Number(el.dataset.spanIndex);
    return Number.isFinite(idx) ? model.spans.find((s) => s.index === idx) ?? null : null;
  };

  const onPointerDown = (event) => {
    if (event.button === 2) {
      panRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        anchorStart: viewStart,
        moved: false,
      };
      setPanning(Boolean(viewport));
      event.currentTarget.setPointerCapture?.(event.pointerId);
      return;
    }
    if (event.button !== 0) return;
    const frac = fractionAt(event);
    const anchorTime = viewStart + frac * viewDuration;
    const hit = spanAtEvent(event);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      anchorTime,
      recordIndex: hit?.index ?? null,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const frac = fractionAt(event);
    const hit = spanAtEvent(event);
    setHover({
      fraction: frac,
      clientX: event.clientX,
      top: rect.bottom + 6,
      span: hit,
    });

    const pan = panRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      if (Math.abs(event.clientX - pan.startX) >= MIN_DRAG_PX) pan.moved = true;
      if (viewport) {
        const delta = ((event.clientX - pan.startX) / Math.max(1, rect.width)) * viewDuration;
        const nextStart = Math.min(Math.max(0, pan.anchorStart - delta), model.end - viewDuration);
        setViewport({ start: nextStart, end: nextStart + viewDuration });
      }
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - drag.startX) >= MIN_DRAG_PX) {
      const pointTime = viewStart + frac * viewDuration;
      setDraft({
        start: Math.min(drag.anchorTime, pointTime),
        end: Math.max(drag.anchorTime, pointTime),
      });
    }
  };

  const onPointerUp = (event) => {
    const pan = panRef.current;
    if (pan && pan.pointerId === event.pointerId) {
      const moved = pan.moved || Math.abs(event.clientX - pan.startX) >= MIN_DRAG_PX;
      panRef.current = null;
      setPanning(false);
      if (!moved) onRangeChange(null);
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const isClick = Math.abs(event.clientX - drag.startX) < MIN_DRAG_PX;
    const frac = fractionAt(event);
    const pointTime = viewStart + frac * viewDuration;
    dragRef.current = null;
    setDraft(null);

    if (isClick) {
      if (drag.recordIndex != null) {
        onRangeChange(null);
        onRecordSelect(drag.recordIndex);
        return;
      }
      if (range) {
        onRangeChange(null);
        return;
      }
      const nearest = model.spans.reduce((best, s) => {
        const dBest = pointTime < best.start ? best.start - pointTime : pointTime > best.end ? pointTime - best.end : 0;
        const dCur = pointTime < s.start ? s.start - pointTime : pointTime > s.end ? pointTime - s.end : 0;
        return dCur < dBest ? s : best;
      });
      onRecordSelect(nearest.index);
      return;
    }

    const lo = Math.min(drag.anchorTime, pointTime);
    const hi = Math.max(drag.anchorTime, pointTime);
    onRangeChange({ start: lo, end: hi });
  };

  const domainStyle = {
    left: `${(-(viewStart - model.start) / viewDuration) * 100}%`,
    width: `${(fullDuration / viewDuration) * 100}%`,
  };

  return (
    <section ref={rootRef} className="trajTimeline" aria-label="轨迹时间线">
      <div className="trajTimelinePlot">
        <div className="trajLaneLabels" aria-hidden="true">
          <span>输入</span>
          <span>模型</span>
          <span>工具</span>
        </div>
        <div
          ref={trackRef}
          className="trajTrack"
          data-panning={panning || undefined}
          tabIndex={0}
          aria-label="时间线概览；水平拖动可聚焦事件"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && (range || viewport)) {
              e.preventDefault();
              onRangeChange(null);
              setViewport(null);
            }
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => {
            dragRef.current = null;
            panRef.current = null;
            setDraft(null);
            setPanning(false);
          }}
          onPointerLeave={() => {
            if (!dragRef.current && !panRef.current) setHover(null);
          }}
          onDoubleClick={(e) => {
            e.preventDefault();
            onRangeChange(null);
            setViewport(null);
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {hover && !draft && (
            <div
              className="trajHoverLine"
              aria-hidden="true"
              style={{ left: `${hover.fraction * 100}%` }}
            />
          )}
          {visibleSelection && (
            <div
              className="trajSelection"
              data-dragging={draft ? 'true' : undefined}
              aria-hidden="true"
              style={{
                left: `${visibleSelection.left}%`,
                width: `${visibleSelection.width}%`,
              }}
            />
          )}
          <div className="trajBoundaries" aria-hidden="true" style={domainStyle}>
            {model.boundaries.map((b) => (
              <span
                key={b.turn}
                className="trajBoundary"
                style={{ left: `${((b.time - model.start) / fullDuration) * 100}%` }}
              />
            ))}
          </div>
          <div className="trajLanes" style={domainStyle}>
            {model.spans.map((span) => {
              const leftPct = ((span.start - model.start) / fullDuration) * 100;
              const widthPct = ((span.end - span.start) / fullDuration) * 100;
              const rec = span.record;
              let ttftPct = null;
              if (
                rec.kind === 'message' &&
                rec.firstTokenAt != null &&
                rec.startedAt != null &&
                rec.completedAt != null &&
                rec.completedAt > rec.startedAt
              ) {
                ttftPct = Math.min(
                  100,
                  Math.max(0, ((rec.firstTokenAt - rec.startedAt) / (rec.completedAt - rec.startedAt)) * 100),
                );
              }
              const inRange =
                !activeRange ||
                (span.end >= Math.min(activeRange.start, activeRange.end) &&
                  span.start <= Math.max(activeRange.start, activeRange.end));
              const inSearch = !searchMatches || searchMatches.has(span.index);
              const spanLabel = `${KIND_LABELS[span.kind] || span.kind}${
                rec.turn != null ? ` · 第 ${rec.turn} 轮` : ''
              }${
                rec.status === 'running'
                  ? ' · 进行中'
                  : rec.durationMs != null && rec.durationMs > 0
                    ? ` · ${formatDuration(rec.durationMs)}`
                    : ''
              }`;
              return (
                <span
                  key={span.index}
                  role="button"
                  aria-label={spanLabel}
                  className="trajSpan"
                  data-kind={span.kind}
                  data-lane={span.lane}
                  data-span-index={span.index}
                  data-error={span.isError || undefined}
                  data-running={span.status === 'running' || undefined}
                  data-current={span.index === selectedIndex || undefined}
                  data-hovered={hover?.span?.index === span.index || undefined}
                  data-dimmed={(!inRange || !inSearch) || undefined}
                  data-ttft={ttftPct != null ? 'true' : undefined}
                  style={{
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    ...(ttftPct != null ? { '--traj-ttft': `${ttftPct}%` } : {}),
                  }}
                />
              );
            })}
          </div>
        </div>
      </div>
      {hover?.span && !draft && (
        <div
          className="trajTooltip"
          role="tooltip"
          style={{
            left: `clamp(16px, ${hover.clientX}px, calc(100vw - 240px))`,
            top: `${hover.top}px`,
          }}
        >
          {buildTooltip(hover.span.record)}
        </div>
      )}
    </section>
  );
});

export default TrajectoryTimeline;
