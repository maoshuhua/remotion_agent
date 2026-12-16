import { useEffect, useState } from 'react';
import { ChevronDown, Database, Layers } from 'lucide-react';

const tokens = new Intl.NumberFormat('zh-CN');
const fields = [
  ['input', '普通输入'],
  ['cacheRead', '缓存读取'],
  ['cacheWrite', '缓存写入'],
  ['output', '输出'],
];

function elapsed(ms) {
  if (ms < 1000) return '不到 1 秒';
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return (minutes >= 60 ? Math.floor(minutes / 60) + ' 小时 ' : '') +
    (minutes ? minutes % 60 + ' 分 ' : '') + seconds % 60 + ' 秒';
}

export function TurnDuration({ turn }) {
  const totalMs = turn.timing?.totalMs ?? 0;
  const startedAt = turn.status === 'running' && turn.startedAt;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  const ms = totalMs + (startedAt ? Math.max(0, now - startedAt) : 0);
  if (!startedAt && turn.timing?.totalMs == null) return null;
  return <div className="turnDuration">用时 {elapsed(ms)}</div>;
}

export default function TurnUsage({ turn }) {
  const { usage } = turn;
  const running = turn.status === 'running';
  if (!usage) return null;
  if (!usage.totalTokens) {
    return <div className="usageSummary"><span><Layers />Token 用量未返回</span></div>;
  }
  const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
  const detailed = prompt + usage.output === usage.totalTokens;
  const hit = detailed && prompt > 0 ? (usage.cacheRead / prompt * 100).toFixed(1) : null;
  return (
    <details className="turnUsage" onToggle={({ currentTarget }) => {
      if (currentTarget.open) currentTarget.scrollIntoView({ block: 'nearest' });
    }}>
      <summary className="usageSummary">
        <span><Layers />{usage.missing > 0 ? '已统计 ' : ''}{tokens.format(usage.totalTokens)} tokens</span>
        <span>
          {hit != null && <><Database />缓存命中 {hit}%</>}
          <ChevronDown className="usageChevron" />
        </span>
      </summary>
      <div className="usageBreakdown">
        {detailed ? (
          <>
            <div className="usageBar" aria-hidden="true">
              {fields.map(([key]) => <i key={key} style={{ flex: usage[key] }} />)}
            </div>
            <dl>
              {fields.map(([key, name]) => (
                <div key={key}><dt>{name}</dt><dd>{tokens.format(usage[key])}</dd></div>
              ))}
            </dl>
            {hit != null && <p>缓存命中率按缓存读取量占全部输入的比例计算。</p>}
          </>
        ) : <p>模型未返回完整的分类明细。</p>}
        {usage.compactionTokens > 0 && <p>总量已含上下文压缩的 {tokens.format(usage.compactionTokens)} tokens。</p>}
        {usage.missing > 0 && <p>有 {usage.missing} 次调用未返回用量，未计入统计。</p>}
        {running && <p>每次模型调用结束后更新用量。</p>}
      </div>
    </details>
  );
}
