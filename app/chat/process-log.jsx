import { useState } from 'react';
import {
  Activity, Box, ChevronRight, CircleAlert, Film, ListChecks, LoaderCircle, Music, PackageCheck,
  ImageIcon, ScanEye, Search, SquareTerminal, Wrench,
} from 'lucide-react';
import { formTool } from '../../src/shared/info-form';
import Delivery from './delivery';
import { toolName } from './turn-view';

const labels = {
  web_search: '搜索网页', image_search: '搜索参考图',
  bash: '执行命令', read: '读取文件', read_many: '批量读取文件', write: '写入文件',
  write_many: '批量写入文件', edit: '修改文件', prepare_assets: '准备素材', hf_assets: '查找素材',
  [formTool]: '收集信息', update_plan: '更新计划', media_probe: '视频验收',
  present_files: '交付文件', activate_skill: '加载技能', generate_audio: '生成音频',
  await_audio: '获取音频', motion_generate_bgm: '生成背景音乐',
};
const blender = {
  doctor: '检查 Blender 环境', build: '创建三维工程', preview: '预览三维构图',
  preview_range: '连续试拍', assess: '评审三维镜头', render: '渲染三维镜头',
};
const motion = {
  compose: '创建并检查动效', prepare: '准备动效工程', doctor: '检查渲染环境', init: '创建动效工程', check: '检查工程',
  snapshot: '抽取关键帧', review: '检查画面', assess: '评审合成画面', render: '渲染视频', export: '导出视频',
};
const videoActions = {
  blueprint: '分析镜头与节奏', overview: '浏览参考视频', frames: '查看连续帧', motion: '分析运动轨迹', cuts: '查找镜头变化',
  palette: '提取主色', audio: '分析声音节奏', probe: '读取视频规格', compare: '对照参考视频',
};
const sounds = { music: '配乐', speech: '配音', sfx: '音效', ambience: '环境音', mixed: '混合音轨' };
const icons = {
  web_search: Search, image_search: ImageIcon,
  inspect_video: ScanEye, blender: Box, hyperframes: Film, media_probe: ScanEye, present_files: PackageCheck, update_plan: ListChecks,
  generate_audio: Music, await_audio: Music, motion_generate_bgm: Music, activate_skill: Wrench,
};

function label(part) {
  const name = toolName(part);
  const args = part.args || {};
  if (name === 'inspect_video') return Object.hasOwn(videoActions, args.action) ? videoActions[args.action] : '分析参考视频';
  if (name === 'blender') return Object.hasOwn(blender, args.action) ? blender[args.action] : 'Blender';
  if (name === 'hyperframes') return Object.hasOwn(motion, args.action) ? motion[args.action] : 'HyperFrames';
  if (name === 'generate_audio') {
    const type = Object.hasOwn(sounds, args.type) ? sounds[args.type] : '音频';
    if (args.background) return part.status === 'done' ? type + '任务已提交' : '提交' + type + '任务';
    return part.status === 'done' ? type + '生成完成' : '生成' + type;
  }
  if (name === 'activate_skill') return (part.status === 'done' ? '已加载技能 · ' : '加载技能 · ') + args.name;
  if (name === 'present_files' && part.files?.length) {
    const count = part.files.filter(f => f.status === 'success').length;
    return count === part.files.length ? `已交付 ${count} 个文件` : `已交付 ${count}/${part.files.length} 个文件`;
  }
  if (part.plan?.length) return '更新计划 · 完成 ' + part.plan.filter(p => p.status === 'completed').length + '/' + part.plan.length;
  return Object.hasOwn(labels, name) ? labels[name] : name;
}

// Mount large command payloads and preview images only when requested.
function Fold({ title, icon: Icon, openByDefault = false, className = '', children }) {
  const [open, setOpen] = useState(openByDefault);
  return (
    <div className={'logFold ' + className}>
      <button className="logToggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {Icon && <Icon />}
        {title}
        <ChevronRight className="chev" />
      </button>
      {open && children}
    </div>
  );
}

function Status({ parts }) {
  if (parts.some(p => p.status === 'running')) return <LoaderCircle className="spin" aria-label="进行中" />;
  if (parts.some(p => p.status === 'stopped')) return <small>已停止</small>;
  if (parts.some(p => p.status === 'error')) return <small className="warn"><CircleAlert />失败</small>;
  if (parts.some(p => p.audio?.warning)) return <small className="warn">有提示</small>;
}

function SearchResults({ search }) {
  if (search.outcome === 'no_relevant_reference') return <p>未找到可靠的主体参考图</p>;
  if (search.outcome === 'empty') return <p>未找到匹配结果</p>;
  return (
    <ol className="searchSources">
      {search.results.map(({ ref, title, source_url, url, snippet }) => {
        const link = source_url || url;
        const text = title || link || '参考图 ' + ref;
        return (
          <li key={ref} value={ref}>
            {/^https?:\/\//i.test(link) ? <a href={link} target="_blank" rel="noreferrer">{text}</a> : text}
            {snippet && <p>{snippet}</p>}
          </li>
        );
      })}
    </ol>
  );
}

function ToolPayload({ part, openTrajectory }) {
  return (
    <div className="logPayload">
      <div className="logPayloadHead">
        <strong>{part.name} · 输入</strong>
        {openTrajectory && part.id && (
          <button
            type="button"
            className="logJumpBtn"
            onClick={() => openTrajectory({ callId: part.id })}
          >
            <Activity />在轨迹中查看
          </button>
        )}
      </div>
      {part.renderJobId && <div>任务 ID · <code>{part.renderJobId}</code></div>}
      <pre>{JSON.stringify(part.args || {}, null, 2)}</pre>
      {part.search && part.status === 'done' ? <SearchResults search={part.search} /> : part.output && <><strong>返回结果</strong><pre>{part.output}</pre></>}
    </div>
  );
}

function toolDetail(part, nested) {
  const args = part.args || {};
  if (part.name === 'web_search' || part.name === 'image_search') {
    const search = part.search;
    const count = part.name === 'image_search' ? ' 张参考图' : ' 条结果';
    return [
      search && part.status === 'done' && (search.results.length + count),
      search?.attempts?.length > 1 && !search.cached && '已补搜',
      search?.forFile,
      search?.cached ? '已复用' : Number.isFinite(search?.elapsedMs) && (search.elapsedMs / 1000).toFixed(1) + ' 秒',
      args.query,
    ].filter(Boolean).join(' · ');
  }
  const decision = args.action === 'assess' && args.assessment && part.status === 'done'
    ? (args.assessment.decision === 'pass' ? '通过' : '退回修改') : undefined;
  if (part.name === 'blender') {
    const progress = part.renderProgress;
    const phase = part.status === 'running' && part.renderPhase === 'queued' ? '排队中' : decision;
    return [args.shot, phase, progress && `${progress.frame}/${progress.frames} 帧`,
      part.renderJobId && '#' + part.renderJobId.slice(0, 8)].filter(Boolean).join(' · ');
  }
  if (decision) return decision;
  if (nested) {
    if (typeof args.path === 'string') return args.path.split('/').pop();
    if (typeof args.command === 'string') return args.command;
    if (Array.isArray(args.files)) return args.files.length + ' 个文件';
  }
  if (args.width && args.height) {
    return [args.width + ' × ' + args.height, args.duration && args.duration + ' 秒'].filter(Boolean).join(' · ');
  }
  if (part.audio?.durationMs) return (part.audio.durationMs / 1000).toFixed(1) + ' 秒';
}

function Tool({ part, nested, delivered, preview, openTrajectory }) {
  const detail = toolDetail(part, nested);
  const media = part.files?.filter(f => !delivered?.has(f.path) &&
    (f.preview === 'image' || (part.name === 'blender' && f.preview === 'video')));
  return (
    <>
      <Fold icon={!nested && icons[part.name]} title={<>
        <span>{label(part)}</span>
        {!!detail && <span className="logHint" title={String(detail)}>{detail}</span>}
        <Status parts={[part]} />
      </>}>
        <ToolPayload part={part} openTrajectory={openTrajectory} />
      </Fold>
      {part.name !== 'present_files' && !!media?.length && <Delivery files={media} preview={preview} />}
    </>
  );
}

function Commands({ row, openTrajectory }) {
  const parts = row.runs.flat();
  const verb = parts.some(p => p.status === 'running') ? '正在执行' : '已执行';
  return (
    <Fold icon={SquareTerminal} title={<><span>{verb} {row.count} 条命令</span><Status parts={parts} /></>}>
      <div className="logBranch">
        {row.runs.map(run => run.length === 1 ?
          <Tool key={run[0].id} part={run[0]} nested openTrajectory={openTrajectory} /> :
          <Fold key={run[0].id} title={<><span>{label(run[0])} × {run.length}</span><Status parts={run} /></>}>
            <div className="logBranch">{run.map(p => <Tool key={p.id} part={p} nested openTrajectory={openTrajectory} />)}</div>
          </Fold>
        )}
      </div>
    </Fold>
  );
}

export default function ProcessLog({ section, delivered, preview, Text, openTrajectory }) {
  const { status, rows } = section;
  const title = { running: '进行中', error: '执行中断', stopped: '已停止' }[status] || '已完成';
  return (
    <Fold key={status} title={title} openByDefault={status !== 'done'} className="processLog">
      <div className="logRows">
        {rows.map((row, i) => row.type === 'text' ? <Text key={i} text={row.text} />
          : row.type === 'commands' ? <Commands key={row.id} row={row} openTrajectory={openTrajectory} />
          : <Tool key={row.id} part={row} delivered={delivered} preview={preview} openTrajectory={openTrajectory} />)}
      </div>
    </Fold>
  );
}
