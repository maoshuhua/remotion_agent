import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Brain, Clock, Info, LoaderCircle, Minimize2, Search, Settings, Sparkles, Square, User, Wrench, X,
} from 'lucide-react';
import { request as apiRequest } from './chat-client';
import TrajectoryTimeline from './trajectory-timeline';
import {
  deriveTimelineModel,
  formatDuration,
  timelineFocusedIndexes,
} from './trajectory-model';
import TrajectoryInspector from './trajectory-inspector';

const numFmt = new Intl.NumberFormat('zh-CN');
const DEFAULT_INSPECTOR_WIDTH = 420;

const KIND_LABELS = {
  system: '系统',
  user: '用户',
  context: '上下文',
  compacted: '已压缩',
  message: '助手',
  tool: '工具',
  subtool: '子工具',
};

const KIND_ICONS = {
  system: Settings,
  user: User,
  context: Info,
  compacted: Minimize2,
  message: Sparkles,
  tool: Wrench,
  subtool: Wrench,
};

function recordSearchHaystack(rec) {
  const parts = [
    KIND_LABELS[rec.kind],
    rec.kind,
    rec.title,
    rec.argsPreview,
    rec.resultPreview,
    rec.turn != null ? `第 ${rec.turn} 轮 turn ${rec.turn}` : '',
    rec.requestNumber != null ? `请求 #${rec.requestNumber} request ${rec.requestNumber}` : '',
    rec.user?.text,
    rec.assistant?.thinking,
    rec.assistant?.text,
    rec.assistant?.model,
    rec.tool?.callId,
    rec.tool?.name,
    rec.tool?.output,
    rec.tool?.args ? JSON.stringify(rec.tool.args) : '',
    rec.system?.prompt,
    rec.system?.tools?.map((t) => t.name).join(' '),
    rec.compaction?.summary,
  ];
  return parts.filter(Boolean).join('\n').toLowerCase();
}

export default function TrajectoryView({
  chat, inspectTarget, onInspectConsumed, preview, running: isRunningProp, stopping, onStop,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actualDuration, setActualDuration] = useState(false);
  const [collapsedTurns, setCollapsedTurns] = useState(() => new Set());
  const [collapsedCalls, setCollapsedCalls] = useState(() => new Set());
  const [collapsedSubCalls, setCollapsedSubCalls] = useState(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [timelineRange, setTimelineRange] = useState(null);
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [selectedRequestNum, setSelectedRequestNum] = useState(null);
  const [inspectorWidth, setInspectorWidth] = useState(DEFAULT_INSPECTOR_WIDTH);

  const tablePaneRef = useRef(null);
  const splitRef = useRef(null);
  const stickBottomRef = useRef(true);
  const chatId = chat?.id;
  const lastTurn = chat?.turns?.at(-1);
  const running = lastTurn?.status === 'running';
  const partsVersion = lastTurn?.parts?.length ?? 0;
  const totalTokensVersion = lastTurn?.usage?.totalTokens ?? 0;

  const fetchTrajectory = useCallback(async (silent = false) => {
    if (!chatId) return;
    if (!silent) setLoading(true);
    try {
      const next = await apiRequest(`chats/${chatId}/trajectory`);
      setData(next);
      setLoadError('');
    } catch (e) {
      if (!silent) setLoadError(e.message || '加载运行轨迹失败');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [chatId]);

  useEffect(() => {
    setCollapsedTurns(new Set());
    setCollapsedCalls(new Set());
    setCollapsedSubCalls(new Set());
    setTimelineRange(null);
    setSelectedIndex(null);
    setSelectedRequestNum(null);
    stickBottomRef.current = true;
    fetchTrajectory(false);
  }, [chatId, fetchTrajectory]);

  // Refresh whenever SSE updates turns/parts/status/usage.
  useEffect(() => {
    if (!chatId || loading) return;
    fetchTrajectory(true);
  }, [chatId, chat?.turns?.length, lastTurn?.status, partsVersion, totalTokensVersion]);

  // Poll gently while running to capture live thinking deltas and TTFT.
  useEffect(() => {
    if (!chatId || !running) return;
    const timer = setInterval(() => {
      if (!document.hidden) fetchTrajectory(true);
    }, 650);
    return () => clearInterval(timer);
  }, [chatId, running, fetchTrajectory]);

  const records = data?.records ?? [];
  const requests = data?.requests ?? [];

  const recordsByIndex = useMemo(() => new Map(records.map((r) => [r.index, r])), [records]);
  const requestsByNumber = useMemo(() => new Map(requests.map((r) => [r.number, r])), [requests]);

  // Collapsible groups analysis
  const { turnMeta, collapsibleTurns, assistantCallGroups, collapsibleAssistants, toolSubGroups, collapsibleSubTools } =
    useMemo(() => {
      const tMeta = new Map();
      const aGroups = new Map();
      const sGroups = new Map();

      for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        if (rec.turn != null && rec.kind !== 'system') {
          let m = tMeta.get(rec.turn);
          if (!m) {
            m = { turn: rec.turn, firstIndex: rec.index, count: 0, steps: new Set(), calls: 0 };
            tMeta.set(rec.turn, m);
          }
          m.count++;
          if (rec.requestNumber != null) m.steps.add(rec.requestNumber);
          if (rec.kind === 'tool' || rec.kind === 'subtool') m.calls++;
        }
        if (rec.kind === 'message') {
          const calls = [];
          for (let j = i + 1; j < records.length; j++) {
            if (records[j].kind === 'tool' || records[j].kind === 'subtool') calls.push(records[j]);
            else break;
          }
          if (calls.length) aGroups.set(rec.index, calls);
        }
        if (rec.kind === 'tool') {
          const subs = [];
          for (let j = i + 1; j < records.length; j++) {
            if (records[j].kind === 'subtool') subs.push(records[j]);
            else break;
          }
          if (subs.length) sGroups.set(rec.index, subs);
        }
      }

      return {
        turnMeta: tMeta,
        collapsibleTurns: [...tMeta.values()].filter((m) => m.count > 1).map((m) => m.turn),
        assistantCallGroups: aGroups,
        collapsibleAssistants: [...aGroups.keys()],
        toolSubGroups: sGroups,
        collapsibleSubTools: [...sGroups.keys()],
      };
    }, [records]);

  // Search filtering
  const searchTerms = useMemo(
    () => searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean),
    [searchQuery],
  );

  const searchMatches = useMemo(() => {
    if (!searchTerms.length) return null;
    const set = new Set();
    for (const rec of records) {
      const hay = recordSearchHaystack(rec);
      if (searchTerms.every((term) => hay.includes(term))) set.add(rec.index);
    }
    return set;
  }, [records, searchTerms]);

  const timelineModel = useMemo(
    () => deriveTimelineModel(records, actualDuration),
    [records, actualDuration],
  );

  const timelineFocusSet = useMemo(
    () => timelineFocusedIndexes(timelineModel, timelineRange),
    [timelineModel, timelineRange],
  );

  // Build visible table rows (applying search or fold states)
  const visibleRows = useMemo(() => {
    const out = [];
    const seenTurnStart = new Set();
    const isSearching = Boolean(searchMatches);

    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      if (isSearching && !searchMatches.has(rec.index)) continue;

      const tInfo = rec.turn != null ? turnMeta.get(rec.turn) : null;
      const turnFolded = !isSearching && tInfo && tInfo.count > 1 && collapsedTurns.has(rec.turn);
      if (turnFolded && rec.kind !== 'system' && rec.index !== tInfo.firstIndex) continue;

      let turnStart = false;
      if (rec.turn != null && rec.kind !== 'system' && !seenTurnStart.has(rec.turn)) {
        seenTurnStart.add(rec.turn);
        turnStart = true;
      }

      out.push({ type: 'record', record: rec, turnStart });

      if (turnFolded && rec.index === tInfo.firstIndex) {
        out.push({
          type: 'summary',
          summaryKind: 'turn',
          turn: rec.turn,
          anchorIndex: rec.index,
          text: `第 ${rec.turn} 轮 · ${tInfo.steps.size} 个步骤 · ${tInfo.calls} 个工具调用`,
        });
        continue;
      }

      if (!isSearching && rec.kind === 'message' && collapsedCalls.has(rec.index)) {
        const calls = assistantCallGroups.get(rec.index) ?? [];
        if (calls.length) {
          const names = [...new Set(calls.map((c) => c.title))].join(', ');
          out.push({
            type: 'summary',
            summaryKind: 'calls',
            turn: rec.turn,
            anchorIndex: rec.index,
            text: `${calls.length} 个工具调用 · ${names}`,
          });
          i += calls.length;
          continue;
        }
      }

      if (!isSearching && rec.kind === 'tool' && collapsedSubCalls.has(rec.index)) {
        const subs = toolSubGroups.get(rec.index) ?? [];
        if (subs.length) {
          const names = [...new Set(subs.map((c) => c.title))].join(', ');
          out.push({
            type: 'summary',
            summaryKind: 'subcalls',
            turn: rec.turn,
            anchorIndex: rec.index,
            text: `${subs.length} 个子调用 · ${names}`,
          });
          i += subs.length;
        }
      }
    }
    return out;
  }, [
    records,
    searchMatches,
    turnMeta,
    collapsedTurns,
    collapsedCalls,
    collapsedSubCalls,
    assistantCallGroups,
    toolSubGroups,
  ]);

  const revealRecord = useCallback(
    (index) => {
      const rec = recordsByIndex.get(index);
      if (!rec) return;
      if (rec.turn != null && collapsedTurns.has(rec.turn)) {
        setCollapsedTurns((prev) => {
          const next = new Set(prev);
          next.delete(rec.turn);
          return next;
        });
      }
      if (rec.parentIndex != null) {
        setCollapsedCalls((prev) => {
          if (!prev.has(rec.parentIndex)) return prev;
          const next = new Set(prev);
          next.delete(rec.parentIndex);
          return next;
        });
        setCollapsedSubCalls((prev) => {
          if (!prev.has(rec.parentIndex)) return prev;
          const next = new Set(prev);
          next.delete(rec.parentIndex);
          return next;
        });
      }
      setSelectedRequestNum(null);
      setSelectedIndex(index);
      requestAnimationFrame(() => {
        const row = tablePaneRef.current?.querySelector(`[data-record-index="${index}"]`);
        row?.scrollIntoView({ block: 'nearest' });
      });
    },
    [recordsByIndex, collapsedTurns],
  );

  // Handle cross-view inspectTarget ("在轨迹中查看")
  useEffect(() => {
    if (!inspectTarget || !records.length) return;
    let target = null;
    if (inspectTarget.callId) {
      target = records.find((r) => r.tool?.callId === inspectTarget.callId);
    } else if (inspectTarget.turn != null) {
      target = records.find((r) => r.turn === inspectTarget.turn && r.kind !== 'system');
    }
    if (target) {
      stickBottomRef.current = false;
      setSearchQuery('');
      setTimelineRange(null);
      revealRecord(target.index);
      onInspectConsumed?.();
    } else if (!loading) {
      onInspectConsumed?.();
    }
  }, [inspectTarget, records, loading, revealRecord, onInspectConsumed]);

  // Auto-follow tail on initial open and during live streaming
  useEffect(() => {
    if (!records.length || inspectTarget) return;
    if (stickBottomRef.current && tablePaneRef.current) {
      tablePaneRef.current.scrollTop = tablePaneRef.current.scrollHeight;
    }
  }, [records.length, loading, inspectTarget]);

  const allTurnsCollapsed =
    collapsibleTurns.length > 0 && collapsibleTurns.every((t) => collapsedTurns.has(t));
  const allCallsCollapsed =
    collapsibleAssistants.length > 0 && collapsibleAssistants.every((id) => collapsedCalls.has(id));
  const allSubCallsCollapsed =
    collapsibleSubTools.length > 0 && collapsibleSubTools.every((id) => collapsedSubCalls.has(id));

  const toggleTurn = (turn) => {
    setCollapsedTurns((prev) => {
      const next = new Set(prev);
      if (next.has(turn)) next.delete(turn);
      else next.add(turn);
      return next;
    });
  };

  const toggleCalls = (assistantIndex) => {
    setCollapsedCalls((prev) => {
      const next = new Set(prev);
      if (next.has(assistantIndex)) next.delete(assistantIndex);
      else next.add(assistantIndex);
      return next;
    });
  };

  const toggleSubCalls = (toolIndex) => {
    setCollapsedSubCalls((prev) => {
      const next = new Set(prev);
      if (next.has(toolIndex)) next.delete(toolIndex);
      else next.add(toolIndex);
      return next;
    });
  };

  const selectedRecord = selectedRequestNum == null && selectedIndex != null ? recordsByIndex.get(selectedIndex) ?? null : null;
  const selectedRequest = selectedRequestNum != null ? requestsByNumber.get(selectedRequestNum) ?? null : null;
  const activeTurnNumber = selectedRequest?.turn ?? selectedRecord?.turn ?? null;

  const clampWidth = useCallback((w) => {
    const totalW = splitRef.current?.clientWidth ?? 1100;
    const maxW = Math.max(320, Math.min(700, totalW - 280));
    return Math.round(Math.min(Math.max(300, w), maxW));
  }, []);

  const summary = data?.summary;
  const elapsedSec = summary ? (summary.totalDurationMs / 1000).toFixed(1) : '0.0';

  return (
    <section className="trajRoot" aria-label="运行轨迹">
      <div className="trajToolbar" role="toolbar" aria-label="轨迹工具栏">
        <div className="trajToolbarLeft">
          {summary && (
            <span className="trajCounts" aria-live="polite">
              {elapsedSec} 秒 · {summary.turns} 轮 · {summary.toolCalls} 次调用
              {summary.usage?.totalTokens ? ` · ${numFmt.format(summary.usage.totalTokens)} tok` : ''}
            </span>
          )}
          <button
            type="button"
            className="trajToolBtn"
            aria-pressed={actualDuration}
            aria-label="使用实际时长"
            title={actualDuration ? '切换为等宽序列视图' : '使用实际记录时长比例'}
            onClick={() => {
              setActualDuration((v) => !v);
              setTimelineRange(null);
            }}
          >
            <Clock />
            时长
          </button>
          <button
            type="button"
            className="trajToolBtn"
            disabled={!collapsibleTurns.length}
            aria-pressed={allTurnsCollapsed}
            aria-label={allTurnsCollapsed ? '展开所有轮次' : '收起所有轮次'}
            title={allTurnsCollapsed ? '展开所有轮次' : '收起所有轮次'}
            onClick={() => {
              setCollapsedTurns(allTurnsCollapsed ? new Set() : new Set(collapsibleTurns));
            }}
          >
            <span className="trajFoldGlyph" aria-hidden="true">{allTurnsCollapsed ? '⊞' : '⊟'}</span>
            轮次
          </button>
          <button
            type="button"
            className="trajToolBtn"
            disabled={!collapsibleAssistants.length}
            aria-pressed={allCallsCollapsed}
            aria-label={allCallsCollapsed ? '展开所有调用' : '收起所有调用'}
            title={allCallsCollapsed ? '展开所有调用' : '收起所有调用'}
            onClick={() => {
              setCollapsedCalls(allCallsCollapsed ? new Set() : new Set(collapsibleAssistants));
            }}
          >
            <span className="trajFoldGlyph" aria-hidden="true">{allCallsCollapsed ? '⊞' : '⊟'}</span>
            调用
          </button>
          {collapsibleSubTools.length > 0 && (
            <button
              type="button"
              className="trajToolBtn"
              aria-pressed={allSubCallsCollapsed}
              aria-label={allSubCallsCollapsed ? '展开所有子调用' : '收起所有子调用'}
              title={allSubCallsCollapsed ? '展开所有子调用' : '收起所有子调用'}
              onClick={() => {
                setCollapsedSubCalls(allSubCallsCollapsed ? new Set() : new Set(collapsibleSubTools));
              }}
            >
              <span className="trajFoldGlyph" aria-hidden="true">{allSubCallsCollapsed ? '⊞' : '⊟'}</span>
              子调用
            </button>
          )}
          {timelineRange && (
            <button
              type="button"
              className="trajRangeChip"
              title="清除时间线框选区间"
              onClick={() => setTimelineRange(null)}
            >
              已筛选区间 <X />
            </button>
          )}
          {(running || isRunningProp) && onStop && (
            <button
              type="button"
              className="trajStopChip"
              disabled={stopping}
              onClick={onStop}
            >
              <Square fill="currentColor" />停止生成
            </button>
          )}
        </div>

        <label className="trajSearch">
          <Search />
          <input
            type="search"
            aria-label="搜索轨迹"
            placeholder="搜索"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.currentTarget.value)}
          />
        </label>
      </div>

      <TrajectoryTimeline
        model={timelineModel}
        range={timelineRange}
        selectedIndex={selectedRecord?.index ?? selectedRequest?.recordIndex ?? null}
        searchMatches={searchMatches}
        onRangeChange={setTimelineRange}
        onRecordSelect={(idx) => {
          stickBottomRef.current = false;
          revealRecord(idx);
        }}
      />

      <div ref={splitRef} className="trajSplit">
        <div
          ref={tablePaneRef}
          className="trajTablePane"
          onScroll={(e) => {
            const el = e.currentTarget;
            stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          }}
        >
          {loading && !records.length ? (
            <div className="trajStateMsg">
              <LoaderCircle className="spin" />
              <span>正在加载运行轨迹…</span>
            </div>
          ) : loadError && !records.length ? (
            <div className="trajStateMsg errText">{loadError}</div>
          ) : !visibleRows.length ? (
            <div className="trajStateMsg">
              {searchTerms.length ? '没有匹配的轨迹记录' : '暂无运行记录'}
            </div>
          ) : (
            <table className="trajTable" aria-label="运行轨迹记录表">
              <colgroup>
                <col className="colEvent" />
                <col className="colContent" />
                <col className="colMetrics" />
              </colgroup>
              <thead>
                <tr>
                  <th className="colEventHead">事件</th>
                  <th>内容</th>
                  <th className="colMetricsHead">耗时 / Token</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  if (row.type === 'summary') {
                    return (
                      <tr
                        key={`sum-${row.summaryKind}-${row.anchorIndex}`}
                        className="trajSummaryRow"
                        data-summary-kind={row.summaryKind}
                      >
                        <td colSpan={3}>
                          <button
                            type="button"
                            className="trajSummaryBtn"
                            aria-label={`已收起的概述，${row.text}`}
                            onClick={() => {
                              if (row.summaryKind === 'turn') toggleTurn(row.turn);
                              else if (row.summaryKind === 'calls') toggleCalls(row.anchorIndex);
                              else toggleSubCalls(row.anchorIndex);
                            }}
                          >
                            <span className="trajFoldGlyph" aria-hidden="true">⊞</span>
                            <span>{row.text}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  const rec = row.record;
                  const Icon = KIND_ICONS[rec.kind] || Info;
                  const isSelected = selectedRequestNum == null && selectedIndex === rec.index;
                  const isRequestSelected =
                    rec.requestNumber != null && selectedRequestNum === rec.requestNumber;
                  const isActiveTurn =
                    activeTurnNumber != null && rec.turn === activeTurnNumber && rec.kind !== 'system';
                  const outsideTimeline =
                    timelineFocusSet != null && rec.lane !== null && !timelineFocusSet.has(rec.index);
                  const hasCalls = assistantCallGroups.has(rec.index);
                  const outTokens = rec.assistant?.usage?.output;

                  return (
                    <tr
                      key={rec.id}
                      data-record-index={rec.index}
                      data-kind={rec.kind}
                      data-selected={isSelected || undefined}
                      data-active-turn={isActiveTurn || undefined}
                      data-turn-start={row.turnStart || undefined}
                      data-outside-range={outsideTimeline || undefined}
                      tabIndex={0}
                      aria-selected={isSelected}
                      onClick={(e) => {
                        if (window.getSelection()?.toString()) return;
                        if (e.detail > 1 && !searchTerms.length) {
                          if (hasCalls) {
                            toggleCalls(rec.index);
                            return;
                          }
                          if (row.turnStart && rec.turn != null && collapsibleTurns.includes(rec.turn)) {
                            toggleTurn(rec.turn);
                            return;
                          }
                        }
                        if (outsideTimeline) setTimelineRange(null);
                        setSelectedRequestNum(null);
                        setSelectedIndex(rec.index);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedRequestNum(null);
                          setSelectedIndex(rec.index);
                        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                          e.preventDefault();
                          const rows = [...tablePaneRef.current.querySelectorAll('tr[data-record-index]')];
                          const pos = rows.indexOf(e.currentTarget);
                          const nextRow = rows[pos + (e.key === 'ArrowDown' ? 1 : -1)];
                          if (nextRow) {
                            nextRow.focus();
                            setSelectedRequestNum(null);
                            setSelectedIndex(Number(nextRow.dataset.recordIndex));
                          }
                        } else if (e.key === 'Escape') {
                          if (timelineRange) setTimelineRange(null);
                          else {
                            setSelectedIndex(null);
                            setSelectedRequestNum(null);
                          }
                        }
                      }}
                    >
                      <td className="trajEventCell">
                        {isActiveTurn && <span className="trajTurnRail" aria-hidden="true" />}
                        {isSelected && <span className="trajSelectRail" aria-hidden="true" />}
                        {row.turnStart && rec.turn != null && (
                          <span className="trajTurnBadge" title={`双击收起/展开第 ${rec.turn} 轮`}>
                            <span className="full">第 {rec.turn} 轮</span>
                            <span className="short">#{rec.turn}</span>
                          </span>
                        )}
                        {rec.requestNumber != null && (
                          <button
                            type="button"
                            className="trajReqMarker"
                            data-label={`请求 #${rec.requestNumber}${rec.kind === 'compacted' ? ' · 压缩' : ''}`}
                            data-error={rec.isError || undefined}
                            aria-label={`请求 #${rec.requestNumber}${rec.kind === 'compacted' ? ' · 压缩' : ''}`}
                            aria-pressed={isRequestSelected}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedIndex(null);
                              setSelectedRequestNum(rec.requestNumber);
                            }}
                          />
                        )}
                        <span className={'trajBadge ' + rec.kind} title={KIND_LABELS[rec.kind]}>
                          <Icon className="trajBadgeIcon" aria-hidden="true" />
                          <span className="trajBadgeText">{KIND_LABELS[rec.kind]}</span>
                        </span>
                      </td>

                      <td className="trajContentCell">
                        {rec.kind === 'tool' || rec.kind === 'subtool' ? (
                          <div
                            className="trajToolRow"
                            title={`${rec.title}${rec.argsPreview ? ' ' + rec.argsPreview : ''}${rec.resultPreview ? ' → ' + rec.resultPreview : ''}`}
                          >
                            <span className="trajToolCallPart">
                              <strong>{rec.title}</strong>
                              {rec.tool?.renderProgress && (
                                <em className="trajFrameTag">
                                  {rec.tool.renderProgress.frame}/{rec.tool.renderProgress.frames} 帧
                                </em>
                              )}
                              {rec.argsPreview && <span className="trajArgsPreview">{rec.argsPreview}</span>}
                            </span>
                            {rec.resultPreview !== undefined && (
                              <span
                                className="trajToolResultPart"
                                data-error={rec.isError || undefined}
                                data-running={rec.status === 'running' || undefined}
                              >
                                <span className="trajArrow" aria-hidden="true">→</span>
                                <span>{rec.resultPreview}</span>
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="trajTextRow">
                            {rec.kind === 'message' && rec.assistant?.thinking && (
                              <span className="trajThinkChip" title="包含推理思考过程">
                                <Brain />思考
                              </span>
                            )}
                            <span
                              className="trajRowTitle"
                              data-muted={rec.toolCallOnly || undefined}
                              data-error={rec.isError || undefined}
                            >
                              {rec.title}
                            </span>
                            {hasCalls && !searchTerms.length && (
                              <button
                                type="button"
                                className="trajInlineFold"
                                title={
                                  collapsedCalls.has(rec.index)
                                    ? '展开此步骤工具调用'
                                    : '收起此步骤工具调用'
                                }
                                aria-label={
                                  collapsedCalls.has(rec.index)
                                    ? '展开此步骤工具调用'
                                    : '收起此步骤工具调用'
                                }
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleCalls(rec.index);
                                }}
                              >
                                {collapsedCalls.has(rec.index) ? '⊞' : '⊟'}{' '}
                                {assistantCallGroups.get(rec.index).length}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="trajMetricsCell">
                        {outTokens != null && (
                          <span className="trajTokMetric" title="本次输出 Token">
                            {numFmt.format(outTokens)} tok
                          </span>
                        )}
                        {rec.status === 'running' ? (
                          <span className="trajDurMetric running">
                            <LoaderCircle className="spin" />
                          </span>
                        ) : rec.durationMs != null && rec.durationMs > 0 ? (
                          <span className="trajDurMetric">{formatDuration(rec.durationMs)}</span>
                        ) : (
                          <span className="trajDurMetric muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {(selectedRecord || selectedRequest) && (
          <TrajectoryInspector
            record={selectedRecord}
            request={selectedRequest}
            requestsByNumber={requestsByNumber}
            recordsByIndex={recordsByIndex}
            width={inspectorWidth}
            onResizeWidth={(w) => setInspectorWidth(clampWidth(w))}
            onResetWidth={() => setInspectorWidth(DEFAULT_INSPECTOR_WIDTH)}
            onClose={() => {
              setSelectedIndex(null);
              setSelectedRequestNum(null);
            }}
            onSelectRecord={(idx) => revealRecord(idx)}
            onSelectRequest={(num) => {
              setSelectedIndex(null);
              setSelectedRequestNum(num);
            }}
            preview={preview}
          />
        )}
      </div>
    </section>
  );
}
