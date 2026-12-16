export function formatDuration(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} 毫秒`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} 秒`;
}

export function formatClockTime(timestamp) {
  if (timestamp == null || !Number.isFinite(timestamp)) return '不可用';
  return new Date(timestamp).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
    hourCycle: 'h23',
  });
}

export function deriveTimelineModel(records, actualDuration) {
  const timelineRecords = records.filter((r) => r.lane !== null);
  if (!timelineRecords.length) return null;

  const spans = [];
  const turnStarts = new Map();
  let cursor = 0;

  if (!actualDuration) {
    for (const rec of timelineRecords) {
      const start = cursor;
      const end = cursor + 1;
      cursor = end;
      if (rec.turn != null && !turnStarts.has(rec.turn)) turnStarts.set(rec.turn, start);
      spans.push({
        index: rec.index,
        kind: rec.kind,
        lane: rec.lane,
        turn: rec.turn,
        start,
        end,
        isError: rec.isError,
        status: rec.status,
        record: rec,
      });
    }
  } else {
    const rawTotal = timelineRecords.reduce((sum, rec) => sum + Math.max(0, rec.durationMs ?? 0), 0);
    const minVisual = Math.max(25, rawTotal > 0 ? rawTotal * 0.006 : 100);
    for (const rec of timelineRecords) {
      const dur = rec.status === 'running' ? minVisual : Math.max(minVisual, rec.durationMs ?? 0);
      const start = cursor;
      const end = cursor + dur;
      cursor = end;
      if (rec.turn != null && !turnStarts.has(rec.turn)) turnStarts.set(rec.turn, start);
      spans.push({
        index: rec.index,
        kind: rec.kind,
        lane: rec.lane,
        turn: rec.turn,
        start,
        end,
        isError: rec.isError,
        status: rec.status,
        record: rec,
      });
    }
  }

  const total = Math.max(1, cursor);
  const boundaries = [];
  for (const [turn, pos] of turnStarts.entries()) {
    if (pos > 0) boundaries.push({ turn, time: pos });
  }

  return { start: 0, end: total, total, spans, boundaries };
}

export function timelineFocusedIndexes(model, range) {
  if (!model || !range) return null;
  const lo = Math.min(range.start, range.end);
  const hi = Math.max(range.start, range.end);
  const set = new Set();
  for (const span of model.spans) {
    if (span.end >= lo && span.start <= hi) set.add(span.index);
  }
  return set;
}
