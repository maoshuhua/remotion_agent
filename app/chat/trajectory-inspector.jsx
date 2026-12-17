import { useEffect, useMemo, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check, ChevronRight, Code2, Copy, WrapText, X,
} from 'lucide-react';
import { durationLabel, ratioLabel } from '../../src/shared/generation-args';
import Delivery from './delivery';
import { ImageButton, VideoCard } from './image-uploads';
import { formatDuration } from './trajectory-model';

const numFmt = new Intl.NumberFormat('zh-CN');

const KIND_NAMES = {
  system: '系统',
  user: '用户',
  context: '上下文',
  compacted: '已压缩',
  message: '助手',
  tool: '工具',
  subtool: '子工具',
};

const STATUS_NAMES = {
  completed: '已完成',
  running: '等待中',
  waiting: '等待确认',
  error: '失败',
  stopped: '已停止',
};

function CopyInline({ getText, label = '复制' }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="trajMiniBtn"
      title={done ? '已复制' : label}
      aria-label={done ? '已复制' : label}
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(typeof getText === 'function' ? getText() : String(getText ?? ''));
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        } catch {}
      }}
    >
      {done ? <Check /> : <Copy />}
    </button>
  );
}

function TimestampValue({ timestamp }) {
  const [unix, setUnix] = useState(false);
  if (timestamp == null || !Number.isFinite(timestamp)) return <dd>不可用</dd>;
  const d = new Date(timestamp);
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  const local = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  return (
    <dd>
      <button
        type="button"
        className="trajTimestampBtn"
        title={unix ? '显示本地时间' : '显示 Unix 时间戳'}
        onClick={() => setUnix((v) => !v)}
      >
        {unix ? (timestamp / 1000).toFixed(3) : local}
      </button>
    </dd>
  );
}

function JsonNode({ name, value, path, depth = 0, defaultOpen = false, wrap }) {
  const isObj = value !== null && typeof value === 'object';
  const entries = isObj ? Object.entries(value) : [];
  const [open, setOpen] = useState(defaultOpen || depth < 1);
  const [expandStr, setExpandStr] = useState(false);

  if (!isObj) {
    const str = typeof value === 'string';
    const longStr = str && (value.length > 160 || value.includes('\n'));
    return (
      <div className="trajJsonRow" role="treeitem">
        {name !== null && <span className="trajJsonKey">{name}:</span>}
        {longStr && expandStr ? (
          <div className="trajJsonExpanded">
            <div className="trajJsonExpandedBar">
              <button type="button" className="trajChipBtn" onClick={() => setExpandStr(false)}>
                折叠
              </button>
              <CopyInline getText={() => value} label="复制值" />
            </div>
            <pre data-wrap={wrap || undefined}>{value}</pre>
          </div>
        ) : (
          <>
            <span
              className={'trajJsonVal ' + (str ? 'str' : typeof value)}
              data-wrap={wrap || undefined}
            >
              {JSON.stringify(value)}
            </span>
            {longStr && (
              <button
                type="button"
                className="trajChipBtn"
                aria-label="展开长文本"
                onClick={() => setExpandStr(true)}
              >
                …
              </button>
            )}
            <CopyInline
              getText={() => (str ? value : JSON.stringify(value))}
              label={`复制 ${path}`}
            />
          </>
        )}
      </div>
    );
  }

  const summary = Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`;
  if (!entries.length) {
    return (
      <div className="trajJsonRow" role="treeitem">
        {name !== null && <span className="trajJsonKey">{name}:</span>}
        <span className="trajJsonVal">{Array.isArray(value) ? '[]' : '{}'}</span>
      </div>
    );
  }

  return (
    <div className="trajJsonBranch" role="treeitem" aria-expanded={open}>
      <div className="trajJsonRow">
        <button
          type="button"
          className="trajJsonToggle"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronRight className={'chev' + (open ? ' open' : '')} />
          {name !== null && <span className="trajJsonKey">{name}:</span>}
          <span className="trajJsonMeta">{summary}</span>
        </button>
        <CopyInline getText={() => JSON.stringify(value, null, 2)} label="复制格式化 JSON" />
      </div>
      {open && (
        <div className="trajJsonGroup" role="group">
          {entries.map(([k, v]) => {
            const nextPath = Array.isArray(value)
              ? `${path}[${k}]`
              : /^[A-Za-z_$][\w$]*$/.test(k)
                ? `${path}.${k}`
                : `${path}[${JSON.stringify(k)}]`;
            return <JsonNode key={k} name={k} value={v} path={nextPath} depth={depth + 1} wrap={wrap} />;
          })}
        </div>
      )}
    </div>
  );
}

function JsonTree({ value, label = 'JSON', wrap = false }) {
  if (value === undefined) return <p className="trajEmpty">无数据</p>;
  if (value === null || typeof value !== 'object') {
    return <pre className="trajPre" data-wrap={wrap || undefined}>{JSON.stringify(value, null, 2)}</pre>;
  }
  const entries = Object.entries(value);
  if (!entries.length) return <pre className="trajPre">{Array.isArray(value) ? '[]' : '{}'}</pre>;
  return (
    <div className="trajJsonTree" role="tree" aria-label={label}>
      {entries.map(([k, v]) => (
        <JsonNode
          key={k}
          name={k}
          value={v}
          path={Array.isArray(value) ? `$[${k}]` : `$.${k}`}
          depth={0}
          defaultOpen={entries.length <= 8}
          wrap={wrap}
        />
      ))}
    </div>
  );
}

function computeLineDiff(before = '', after = '') {
  if (before === after) return [];
  const a = before.split('\n');
  const b = after.split('\n');
  // Bounded Myers/LCS fallback for readable hunks.
  if (a.length * b.length > 250000) {
    const out = [];
    const max = Math.max(a.length, b.length);
    for (let i = 0; i < max; i++) {
      if (a[i] === b[i]) continue;
      if (i < a.length) out.push({ type: 'del', text: `- ${a[i]}` });
      if (i < b.length) out.push({ type: 'add', text: `+ ${b[i]}` });
    }
    return out.slice(0, 400);
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const raw = [];
  let i = 0,
    j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      raw.push({ type: 'ctx', text: `  ${a[i]}` });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ type: 'del', text: `- ${a[i++]}` });
    } else {
      raw.push({ type: 'add', text: `+ ${b[j++]}` });
    }
  }
  while (i < a.length) raw.push({ type: 'del', text: `- ${a[i++]}` });
  while (j < b.length) raw.push({ type: 'add', text: `+ ${b[j++]}` });

  const keep = new Uint8Array(raw.length);
  for (let idx = 0; idx < raw.length; idx++) {
    if (raw[idx].type !== 'ctx') {
      for (let c = Math.max(0, idx - 2); c <= Math.min(raw.length - 1, idx + 2); c++) keep[c] = 1;
    }
  }
  const lines = [];
  let skipping = false;
  for (let idx = 0; idx < raw.length; idx++) {
    if (keep[idx]) {
      lines.push(raw[idx]);
      skipping = false;
    } else if (!skipping) {
      lines.push({ type: 'meta', text: '@@ … @@' });
      skipping = true;
    }
  }
  return lines;
}

function CompactMarkdown({ text, compact = false }) {
  if (!text) return null;
  return (
    <div className={'trajMarkdown' + (compact ? ' compact' : '')}>
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) =>
            /^https?:\/\//.test(href || '') ? (
              <a href={href} target="_blank" rel="noreferrer">{children}</a>
            ) : (
              <span>{children}</span>
            ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

function UsageBreakdownCard({ title, usage }) {
  if (!usage || !usage.totalTokens) {
    return (
      <section className="trajCard">
        {title && <h4>{title}</h4>}
        <p className="trajEmpty">未报告用量</p>
      </section>
    );
  }
  const prompt = (usage.input ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
  const hit = prompt > 0 && usage.cacheRead != null ? ((usage.cacheRead / prompt) * 100).toFixed(1) : null;
  const contentTokens =
    usage.output != null && usage.reasoning != null ? Math.max(0, usage.output - usage.reasoning) : undefined;
  const rows = [
    ['输入', usage.input, 'in'],
    ['缓存读取', usage.cacheRead, 'cache'],
    ['缓存写入', usage.cacheWrite, 'write'],
    ['输出', usage.output, 'out'],
    ['推理', usage.reasoning, 'think'],
    ['内容', contentTokens, 'content'],
    ['总计', usage.totalTokens, 'total'],
  ].filter(([, val]) => val !== undefined);

  return (
    <section className="trajCard">
      {title && (
        <div className="trajCardHead">
          <h4>{title}</h4>
          {hit != null && <small>缓存命中 {hit}%</small>}
        </div>
      )}
      <div className="trajUsageBar" aria-hidden="true">
        <i style={{ flex: usage.input || 0 }} className="in" />
        <i style={{ flex: usage.cacheRead || 0 }} className="cache" />
        <i style={{ flex: usage.cacheWrite || 0 }} className="write" />
        <i style={{ flex: usage.output || 0 }} className="out" />
      </div>
      <dl className="trajKv">
        {rows.map(([label, val, cls]) => (
          <div key={label}>
            <dt>
              <span className={'trajDot ' + cls} />
              {label}
            </dt>
            <dd>{numFmt.format(val)} tok</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function RequestTimingList({ startedAt, firstTokenAt, completedAt, durationMs, usage, status }) {
  const running = status === 'running';
  const totalText = running
    ? '等待中'
    : durationMs != null
      ? formatDuration(durationMs)
      : startedAt != null && completedAt != null
        ? formatDuration(Math.max(0, completedAt - startedAt))
        : '未记录';
  const ttftMs =
    startedAt != null && firstTokenAt != null && firstTokenAt >= startedAt
      ? firstTokenAt - startedAt
      : null;
  const genMs =
    !running && firstTokenAt != null && completedAt != null && completedAt >= firstTokenAt
      ? completedAt - firstTokenAt
      : null;
  const effectiveGenMs = genMs ?? (!running && durationMs != null ? durationMs : null);
  let speedText = '用量不可用';
  if (running) speedText = '等待中';
  else if (!usage || usage.output == null) speedText = '输出 token 数不可用';
  else if (effectiveGenMs == null) speedText = '时长不可用';
  else if (effectiveGenMs <= 0) speedText = '时长过短';
  else speedText = `${((usage.output * 1000) / effectiveGenMs).toFixed(1)} tok/s`;

  return (
    <dl className="trajKv">
      <div>
        <dt>开始时间</dt>
        <TimestampValue timestamp={startedAt} />
      </div>
      <div>
        <dt>总时长</dt>
        <dd>{totalText}</dd>
      </div>
      <div>
        <dt>首 token 延迟</dt>
        <dd>{ttftMs != null ? formatDuration(ttftMs) : '首 token 时间不可用'}</dd>
      </div>
      <div>
        <dt>生成</dt>
        <dd>{running ? '等待中' : genMs != null ? formatDuration(genMs) : totalText}</dd>
      </div>
      <div>
        <dt>吞吐量</dt>
        <dd>{speedText}</dd>
      </div>
    </dl>
  );
}

function ToolCodePayload({ tool, wrap, onToggleWrap }) {
  const args = tool.args || {};
  const codeField =
    tool.name === 'bash' && typeof args.command === 'string'
      ? { lang: 'bash', code: args.command, title: '命令' }
      : (tool.name === 'write' || tool.name === 'write_file') && typeof args.content === 'string'
        ? { lang: args.path?.split('.').pop() || 'text', code: args.content, title: args.path || '文件内容' }
        : null;
  const [rawJson, setRawJson] = useState(false);

  if (!codeField || rawJson) {
    return (
      <div className="trajSectionStack">
        <div className="trajSubToolbar">
          <span>参数 JSON</span>
          <div className="spacer" />
          {codeField && (
            <button
              type="button"
              className="trajChipBtn"
              aria-pressed={!rawJson}
              onClick={() => setRawJson(false)}
            >
              <Code2 />代码视图
            </button>
          )}
          <button
            type="button"
            className="trajChipBtn"
            aria-pressed={wrap}
            onClick={onToggleWrap}
          >
            <WrapText />自动换行
          </button>
          <CopyInline getText={() => JSON.stringify(args, null, 2)} label="复制参数 JSON" />
        </div>
        <JsonTree value={args} label={`${tool.name} 参数 JSON`} wrap={wrap} />
      </div>
    );
  }

  const lines = codeField.code.split('\n');
  return (
    <div className="trajSectionStack">
      <div className="trajSubToolbar">
        <strong>{codeField.title}</strong>
        <small className="trajLangTag">{codeField.lang}</small>
        <div className="spacer" />
        <button
          type="button"
          className="trajChipBtn"
          title="切换原始 JSON 参数"
          onClick={() => setRawJson(true)}
        >
          {'{}'} JSON
        </button>
        <button
          type="button"
          className="trajChipBtn"
          aria-pressed={wrap}
          onClick={onToggleWrap}
        >
          <WrapText />自动换行
        </button>
        <CopyInline getText={() => codeField.code} label="复制代码" />
      </div>
      <div className="trajCodeBox" data-wrap={wrap || undefined}>
        {lines.map((line, idx) => (
          <div key={idx} className="trajCodeLine">
            <span className="trajLineNo">{idx + 1}</span>
            <span className="trajLineCode">{line || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function TrajectoryInspector({
  record,
  request,
  requestsByNumber,
  recordsByIndex,
  width,
  onResizeWidth,
  onResetWidth,
  onClose,
  onSelectRecord,
  onSelectRequest,
  preview,
}) {
  const [tab, setTab] = useState(null);
  const [wrap, setWrap] = useState(true);

  const tabs = useMemo(() => {
    if (request) {
      return [
        { id: 'overview', label: '概述' },
        { id: 'options', label: '选项' },
        { id: 'usage', label: '用量' },
        { id: 'timing', label: '计时' },
      ];
    }
    if (!record) return [];
    if (record.kind === 'system') {
      const list = [
        { id: 'prompt', label: '系统提示词' },
        { id: 'tools', label: `工具 (${record.system?.tools?.length ?? 0})` },
      ];
      if (record.system?.previousPrompt !== undefined || record.system?.previousTools !== undefined) {
        list.unshift({ id: 'diff', label: '差异' });
      }
      return list;
    }
    if (record.kind === 'tool' || record.kind === 'subtool') {
      return [
        { id: 'overview', label: '概述' },
        { id: 'payload', label: '参数' },
        { id: 'result', label: '结果' },
        { id: 'schema', label: 'Schema' },
        { id: 'timing', label: '计时' },
      ];
    }
    if (record.kind === 'compacted') {
      return [
        { id: 'overview', label: '概述' },
        { id: 'raw', label: '原始输出' },
      ];
    }
    if (record.kind === 'message') {
      return [
        { id: 'overview', label: '概述' },
        { id: 'preview', label: '预览' },
        { id: 'raw', label: '原始内容' },
      ];
    }
    return [
      { id: 'overview', label: '概述' },
      { id: 'raw', label: '原始内容' },
    ];
  }, [record, request]);

  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) setTab(tabs[0]?.id ?? null);
  }, [record?.index, request?.number]);

  if (!record && !request) return null;

  const startResize = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const move = (ev) => {
      onResizeWidth(startW + (startX - ev.clientX));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const title = request
    ? `请求 #${request.number}${request.purpose === 'compaction' ? ' · 压缩' : ''}`
    : `${KIND_NAMES[record.kind] || record.kind}${
        record.turn != null
          ? ` · 第 ${record.turn} 轮${record.step ? ` · 第 ${record.step} 步` : ''}`
          : ''
      }`;
  const status = request ? request.status : record.status;
  const linkedRequest = !request && record?.requestNumber ? requestsByNumber.get(record.requestNumber) : null;
  const parentRec = !request && record?.parentIndex ? recordsByIndex.get(record.parentIndex) : null;

  return (
    <div
      role="complementary"
      className="trajInspector"
      aria-label="事件详情"
      style={width ? { '--traj-inspector-w': `${width}px` } : undefined}
    >
      <div
        className="trajResizeHandle"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整事件详情宽度"
        title="拖动调整大小；双击恢复默认宽度"
        tabIndex={0}
        onPointerDown={startResize}
        onDoubleClick={onResetWidth}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') onResizeWidth(width + 20);
          if (e.key === 'ArrowRight') onResizeWidth(width - 20);
        }}
      />
      <header className="trajInspectorHead">
        <div className="trajInspectorTitle">
          {!request && <span className={'trajBadge ' + record.kind}>{KIND_NAMES[record.kind]}</span>}
          <strong>{title}</strong>
          <span className={'trajState ' + status}>{STATUS_NAMES[status] || status}</span>
        </div>
        <button
          type="button"
          className="icon trajCloseBtn"
          aria-label="关闭详情"
          title="关闭详情"
          onClick={onClose}
        >
          <X />
        </button>
      </header>

      <div className="trajTabs" role="tablist" aria-label="事件详情标签页">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={activeTab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="trajInspectorBody" role="tabpanel">
        {request && activeTab === 'overview' && (
          <div className="trajSectionStack">
            <dl className="trajKv">
              <div><dt>状态</dt><dd>{STATUS_NAMES[request.status] || request.status}</dd></div>
              <div><dt>用途</dt><dd>{request.purpose === 'compaction' ? '上下文压缩' : '助手生成'}</dd></div>
              <div><dt>提供方</dt><dd>{request.provider || '—'}</dd></div>
              <div><dt>模型</dt><dd>{request.model || '—'}</dd></div>
              {request.purpose !== 'compaction' && (
                <div><dt>工具调用</dt><dd>{request.toolCallCount ?? 0}</dd></div>
              )}
              {request.error && (
                <div><dt>错误</dt><dd className="errText">{request.error}</dd></div>
              )}
              {request.retry && (
                <>
                  <div><dt>重试</dt><dd>{request.retry.attempt}/{request.retry.maxAttempts}</dd></div>
                  <div><dt>重试延迟</dt><dd>{formatDuration(request.retry.delayMs)}</dd></div>
                </>
              )}
              {request.recordIndex && (
                <div>
                  <dt>结果</dt>
                  <dd>
                    <button
                      type="button"
                      className="trajLinkBtn"
                      onClick={() => onSelectRecord(request.recordIndex)}
                    >
                      {request.purpose === 'compaction' ? '已压缩记录' : '助手消息'} ›
                    </button>
                  </dd>
                </div>
              )}
            </dl>
            <UsageBreakdownCard title="本次请求用量" usage={request.usage} />
            <section className="trajCard">
              <div className="trajCardHead">
                <h4>计时摘要</h4>
                <button type="button" className="trajLinkBtn" onClick={() => setTab('timing')}>
                  计时详情 ›
                </button>
              </div>
              <RequestTimingList {...request} />
            </section>
          </div>
        )}

        {request && activeTab === 'options' && (
          <JsonTree value={request.options} label="请求选项 JSON" wrap={wrap} />
        )}

        {request && activeTab === 'usage' && (
          <div className="trajSectionStack">
            <UsageBreakdownCard title="本次请求" usage={request.usage} />
            <UsageBreakdownCard title="会话累计" usage={request.cumulativeUsage} />
          </div>
        )}

        {request && activeTab === 'timing' && (
          <section className="trajCard">
            <RequestTimingList {...request} />
          </section>
        )}

        {!request && record.kind === 'system' && activeTab === 'diff' && (
          <div className="trajSectionStack">
            {record.system.previousPrompt !== record.system.prompt && (
              <section className="trajCard">
                <h4>系统提示词变更</h4>
                <pre className="trajDiff">
                  {computeLineDiff(record.system.previousPrompt || '', record.system.prompt || '').map((line, i) => (
                    <span key={i} className={'diff-' + line.type}>{line.text + '\n'}</span>
                  ))}
                </pre>
              </section>
            )}
            {JSON.stringify(record.system.previousTools) !== JSON.stringify(record.system.tools) && (
              <section className="trajCard">
                <h4>工具目录变更</h4>
                <pre className="trajDiff">
                  {computeLineDiff(
                    JSON.stringify(record.system.previousTools || [], null, 2),
                    JSON.stringify(record.system.tools || [], null, 2),
                  ).map((line, i) => (
                    <span key={i} className={'diff-' + line.type}>{line.text + '\n'}</span>
                  ))}
                </pre>
              </section>
            )}
          </div>
        )}

        {!request && record.kind === 'system' && activeTab === 'prompt' && (
          <div className="trajSectionStack">
            <div className="trajSubToolbar">
              <span>{record.system?.label || '系统提示词'}</span>
              <div className="spacer" />
              <CopyInline getText={() => record.system?.prompt || ''} label="复制系统提示词" />
            </div>
            {record.system?.prompt ? (
              <CompactMarkdown text={record.system.prompt} compact />
            ) : (
              <p className="trajEmpty">本次请求没有系统提示词</p>
            )}
          </div>
        )}

        {!request && record.kind === 'system' && activeTab === 'tools' && (
          <div className="trajToolCatalog">
            {!record.system?.tools?.length ? (
              <p className="trajEmpty">本次请求没有工具</p>
            ) : (
              record.system.tools.map((tool) => (
                <details key={tool.name} className="trajCatalogItem">
                  <summary>
                    <strong>{tool.name}</strong>
                    <span>{tool.description}</span>
                  </summary>
                  <div className="trajCatalogBody">
                    {tool.description && <p>{tool.description}</p>}
                    <JsonTree value={tool.parameters} label={`${tool.name} 参数 Schema`} wrap={wrap} />
                  </div>
                </details>
              ))
            )}
          </div>
        )}

        {!request && (record.kind === 'user' || record.kind === 'context') && activeTab === 'overview' && (
          <div className="trajSectionStack">
            <dl className="trajKv">
              <div><dt>来源</dt><dd>{record.user?.source || '用户'}</dd></div>
              <div><dt>开始时间</dt><TimestampValue timestamp={record.startedAt} /></div>
              {record.user?.generationArgs &&
                (record.user.generationArgs.aspectRatio !== 'auto' ||
                  record.user.generationArgs.durationMs !== -1) && (
                  <div>
                    <dt>视频规格</dt>
                    <dd>
                      {ratioLabel(record.user.generationArgs.aspectRatio)} ·{' '}
                      {durationLabel(record.user.generationArgs.durationMs)}
                    </dd>
                  </div>
                )}
            </dl>
            {!!record.user?.videos?.length && (
              <div className="trajMediaRow">
                {record.user.videos.map((video) => (
                  <VideoCard key={video.id} video={video} preview={preview} />
                ))}
              </div>
            )}
            {!!record.user?.images?.length && (
              <div className="pictures trajPictures">
                {record.user.images.map((img, n) => (
                  <ImageButton key={n} image={img} index={n} preview={preview} />
                ))}
              </div>
            )}
            {record.user?.text ? (
              <section className="trajCard">
                <div className="trajCardHead">
                  <h4>内容</h4>
                  <CopyInline getText={() => record.user.text} label="复制内容" />
                </div>
                <CompactMarkdown text={record.user.text} />
              </section>
            ) : (
              <p className="trajEmpty">仅含附件，无文本内容</p>
            )}
          </div>
        )}

        {!request && (record.kind === 'user' || record.kind === 'context') && activeTab === 'raw' && (
          <div className="trajSectionStack">
            {(record.user?.rawBlocks?.length ? record.user.rawBlocks : [{ type: 'text', text: record.user?.text || '' }]).map(
              (blk, idx) => (
                <section key={idx} className="trajCard">
                  <div className="trajCardHead">
                    <h4>块 #{idx + 1} {blk.type}</h4>
                    {blk.text && <CopyInline getText={() => blk.text} />}
                  </div>
                  <pre className="trajPre" data-wrap="true">
                    {blk.type === 'text' ? blk.text : JSON.stringify(blk, null, 2)}
                  </pre>
                </section>
              ),
            )}
          </div>
        )}

        {!request && record.kind === 'message' && activeTab === 'overview' && (
          <div className="trajSectionStack">
            <dl className="trajKv">
              {linkedRequest && (
                <div>
                  <dt>来源</dt>
                  <dd>
                    <button
                      type="button"
                      className="trajLinkBtn"
                      onClick={() => onSelectRequest(linkedRequest.number)}
                    >
                      请求 #{linkedRequest.number} ›
                    </button>
                  </dd>
                </div>
              )}
              <div><dt>状态</dt><dd>{STATUS_NAMES[record.status] || record.status}</dd></div>
              {record.assistant?.model && (
                <div><dt>模型</dt><dd>{record.assistant.model}</dd></div>
              )}
              {record.assistant?.thinkingLevel && (
                <div><dt>推理强度</dt><dd>{record.assistant.thinkingLevel}</dd></div>
              )}
              {record.durationMs != null && (
                <div><dt>耗时</dt><dd>{formatDuration(record.durationMs)}</dd></div>
              )}
            </dl>

            {record.assistant?.thinking && (
              <details className="trajThinking" open>
                <summary>
                  <span>思考</span>
                  {record.assistant?.usage?.reasoning != null && (
                    <small>{numFmt.format(record.assistant.usage.reasoning)} tok</small>
                  )}
                </summary>
                <div className="trajThinkingBody">
                  <CompactMarkdown text={record.assistant.thinking} compact />
                </div>
              </details>
            )}

            {record.assistant?.text && (
              <section className="trajCard">
                <div className="trajCardHead">
                  <h4>助手回复</h4>
                  <CopyInline getText={() => record.assistant.text} label="复制回复" />
                </div>
                <CompactMarkdown text={record.assistant.text} />
              </section>
            )}

            {!!record.assistant?.toolCalls?.length && (
              <section className="trajCard">
                <h4>工具调用 ({record.assistant.toolCalls.length})</h4>
                <ul className="trajCallLinks">
                  {record.assistant.toolCalls.map((call) => (
                    <li key={call.callId}>
                      <button
                        type="button"
                        title="打开工具调用概述"
                        onClick={() => call.targetIndex && onSelectRecord(call.targetIndex)}
                      >
                        <strong>{call.name}</strong>
                        <span>{JSON.stringify(call.args)}</span>
                        <ChevronRight className="chev" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {record.assistant?.usage && (
              <UsageBreakdownCard title="Token 用量" usage={record.assistant.usage} />
            )}

            {linkedRequest && (
              <section className="trajCard">
                <div className="trajCardHead">
                  <h4>请求计时</h4>
                  <button
                    type="button"
                    className="trajLinkBtn"
                    onClick={() => onSelectRequest(linkedRequest.number)}
                  >
                    请求 #{linkedRequest.number} ›
                  </button>
                </div>
                <RequestTimingList {...linkedRequest} />
              </section>
            )}
          </div>
        )}

        {!request && record.kind === 'message' && activeTab === 'preview' && (
          <div className="trajSectionStack">
            {record.assistant?.thinking && (
              <details className="trajThinking" open>
                <summary>思考</summary>
                <div className="trajThinkingBody">
                  <CompactMarkdown text={record.assistant.thinking} compact />
                </div>
              </details>
            )}
            {record.assistant?.text ? (
              <CompactMarkdown text={record.assistant.text} />
            ) : (
              !record.assistant?.thinking && <p className="trajEmpty">（仅工具调用，无文本输出）</p>
            )}
          </div>
        )}

        {!request && record.kind === 'message' && activeTab === 'raw' && (
          <div className="trajSectionStack">
            {!record.assistant?.blocks?.length ? (
              <p className="trajEmpty">无原始块</p>
            ) : (
              record.assistant.blocks.map((blk, idx) => {
                const matchedCall =
                  blk.type === 'tool-call'
                    ? record.assistant.toolCalls?.find((c) => c.callId === blk.callId)
                    : null;
                return (
                  <section key={idx} className="trajCard">
                    <div className="trajCardHead">
                      {matchedCall?.targetIndex ? (
                        <button
                          type="button"
                          className="trajLinkBtn"
                          onClick={() => onSelectRecord(matchedCall.targetIndex)}
                        >
                          块 #{idx + 1} tool-call · {blk.name} ›
                        </button>
                      ) : (
                        <h4>块 #{idx + 1} {blk.type}</h4>
                      )}
                      <CopyInline
                        getText={() =>
                          blk.type === 'tool-call' ? JSON.stringify(blk.args, null, 2) : blk.text || ''
                        }
                      />
                    </div>
                    <pre className="trajPre" data-wrap="true">
                      {blk.type === 'tool-call' ? JSON.stringify(blk.args, null, 2) : blk.text || ''}
                    </pre>
                  </section>
                );
              })
            )}
          </div>
        )}

        {!request && (record.kind === 'tool' || record.kind === 'subtool') && activeTab === 'overview' && (
          <div className="trajSectionStack">
            <dl className="trajKv">
              <div><dt>工具名</dt><dd><code>{record.tool.name}</code></dd></div>
              {parentRec && (
                <div>
                  <dt>层级</dt>
                  <dd>
                    <button
                      type="button"
                      className="trajLinkBtn"
                      onClick={() => onSelectRecord(parentRec.index)}
                    >
                      助手消息 #{parentRec.index} ›
                    </button>
                  </dd>
                </div>
              )}
              <div><dt>状态</dt><dd>{STATUS_NAMES[record.status] || record.status}</dd></div>
              <div>
                <dt>耗时</dt>
                <dd>{record.status === 'running' ? '执行中…' : formatDuration(record.durationMs)}</dd>
              </div>
              {record.tool?.renderJobId && (
                <div><dt>渲染任务 ID</dt><dd>{record.tool.renderJobId}</dd></div>
              )}
              {record.tool?.renderProgress && (
                <div>
                  <dt>渲染进度</dt>
                  <dd>{record.tool.renderProgress.frame} / {record.tool.renderProgress.frames} 帧</dd>
                </div>
              )}
            </dl>

            <section className="trajCard">
              <div className="trajCardHead">
                <button type="button" className="trajLinkBtn" onClick={() => setTab('payload')}>
                  参数 ›
                </button>
                <CopyInline getText={() => JSON.stringify(record.tool.args ?? {}, null, 2)} label="复制参数" />
              </div>
              <JsonTree value={record.tool.args} label="参数 JSON" wrap={wrap} />
            </section>

            <section className="trajCard">
              <div className="trajCardHead">
                <button type="button" className="trajLinkBtn" onClick={() => setTab('result')}>
                  结果 ›
                </button>
                {record.tool.output && <CopyInline getText={() => record.tool.output} label="复制输出" />}
              </div>
              {!!record.tool.files?.length && (
                <div className="trajDeliveryBox">
                  <Delivery files={record.tool.files} preview={preview} />
                </div>
              )}
              {record.tool.output ? (
                <pre className={'trajPre' + (record.isError ? ' errText' : '')} data-wrap="true">
                  {record.tool.output}
                </pre>
              ) : (
                <p className="trajEmpty">
                  {record.status === 'running' ? '执行中…' : record.status === 'waiting' ? '等待用户确认…' : '无文本输出'}
                </p>
              )}
            </section>
          </div>
        )}

        {!request && (record.kind === 'tool' || record.kind === 'subtool') && activeTab === 'payload' && (
          <ToolCodePayload tool={record.tool} wrap={wrap} onToggleWrap={() => setWrap((v) => !v)} />
        )}

        {!request && (record.kind === 'tool' || record.kind === 'subtool') && activeTab === 'result' && (
          <div className="trajSectionStack">
            <div className="trajSubToolbar">
              <span>渲染结果</span>
              <div className="spacer" />
              <button
                type="button"
                className="trajChipBtn"
                aria-pressed={wrap}
                onClick={() => setWrap((v) => !v)}
              >
                <WrapText />自动换行
              </button>
              {record.tool.output && <CopyInline getText={() => record.tool.output} label="复制结果" />}
            </div>
            {!!record.tool.files?.length && (
              <div className="trajDeliveryBox">
                <Delivery files={record.tool.files} preview={preview} />
              </div>
            )}
            {record.tool.output ? (
              <pre className={'trajPre' + (record.isError ? ' errText' : '')} data-wrap={wrap || undefined}>
                {record.tool.output}
              </pre>
            ) : (
              <p className="trajEmpty">{record.status === 'running' ? '执行中…' : '无输出'}</p>
            )}
            {record.tool.details !== undefined && (
              <section className="trajCard">
                <h4>结构化详情 (details)</h4>
                <JsonTree value={record.tool.details} label="结果详情 JSON" wrap={wrap} />
              </section>
            )}
          </div>
        )}

        {!request && (record.kind === 'tool' || record.kind === 'subtool') && activeTab === 'schema' && (
          <div className="trajSectionStack">
            {record.tool.schema ? (
              <section className="trajCard">
                <h4>{record.tool.schema.name}</h4>
                {record.tool.schema.description && <p className="trajDesc">{record.tool.schema.description}</p>}
                <JsonTree value={record.tool.schema.parameters} label={`${record.tool.name} Schema`} wrap={wrap} />
              </section>
            ) : (
              <p className="trajEmpty">Schema 不可用</p>
            )}
          </div>
        )}

        {!request && (record.kind === 'tool' || record.kind === 'subtool') && activeTab === 'timing' && (
          <section className="trajCard">
            <dl className="trajKv">
              <div><dt>开始时间</dt><TimestampValue timestamp={record.startedAt} /></div>
              <div>
                <dt>时长</dt>
                <dd>{record.status === 'running' ? '等待中' : formatDuration(record.durationMs)}</dd>
              </div>
              <div>
                <dt>计时来源</dt>
                <dd>{record.status === 'running' ? '会话时间戳（运行中）' : '会话时间戳'}</dd>
              </div>
            </dl>
          </section>
        )}

        {!request && record.kind === 'compacted' && activeTab === 'overview' && (
          <div className="trajSectionStack">
            <dl className="trajKv">
              {linkedRequest && (
                <div>
                  <dt>来源</dt>
                  <dd>
                    <button
                      type="button"
                      className="trajLinkBtn"
                      onClick={() => onSelectRequest(linkedRequest.number)}
                    >
                      请求 #{linkedRequest.number} · 压缩 ›
                    </button>
                  </dd>
                </div>
              )}
              <div><dt>状态</dt><dd>{STATUS_NAMES[record.status] || record.status}</dd></div>
              {record.compaction?.tokensBefore != null && (
                <div><dt>压缩前上下文</dt><dd>{numFmt.format(record.compaction.tokensBefore)} tok</dd></div>
              )}
              <div><dt>时长</dt><dd>{formatDuration(record.durationMs)}</dd></div>
            </dl>
            {record.compaction?.usage && (
              <UsageBreakdownCard title="压缩请求用量" usage={record.compaction.usage} />
            )}
            {record.compaction?.summary ? (
              <section className="trajCard">
                <div className="trajCardHead">
                  <h4>压缩摘要</h4>
                  <CopyInline getText={() => record.compaction.summary} label="复制摘要" />
                </div>
                <CompactMarkdown text={record.compaction.summary} compact />
              </section>
            ) : (
              <p className="trajEmpty">{record.status === 'running' ? '正在压缩上下文…' : '无摘要内容'}</p>
            )}
          </div>
        )}

        {!request && record.kind === 'compacted' && activeTab === 'raw' && (
          <pre className="trajPre" data-wrap="true">{record.compaction?.summary || '无输出'}</pre>
        )}
      </div>
    </div>
  );
}
