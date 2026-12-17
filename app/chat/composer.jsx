import { Attachments, UploadMenu } from './image-uploads';
import { ArrowUp, CornerDownLeft, X, Square, LoaderCircle, ListChecks, ListPlus } from 'lucide-react';
import VideoSettings from './video-settings';
import EffortPicker from './effort-picker';
import InfoForm from './info-form';
import PlanPanel from './plan-panel';
import IconButton from './icon-button';
import QueueDock from './queue-dock';

export default function Composer({
  effort, setEffort, generationArgs, setGenerationArgs, planView, error, setError, attachments, setVideoMode, setModal, remove, retry, editor, chat, input, posting,
  setInput, attach, enterSends, busyEnter = 'queue', send, updateQueue, uploader, uploading, config, setMenu, menu,
  running, stopping, stop, busy, loading, card, respond, compact = false,
}) {
  const queue = chat?.queue ?? [];
  const hasDraft = Boolean(input.trim() || attachments.length);
  const canSteerQueue = running && !hasDraft && queue.length > 0 && !posting && !loading && !card;
  const primaryMode = busyEnter === 'steer' ? 'steer' : 'queue';
  const altMode = primaryMode === 'queue' ? 'steer' : 'queue';
  const primaryBusyLabel = primaryMode === 'steer' ? '插话发送' : '排队发送';
  const altBusyLabel = altMode === 'steer' ? '插话发送' : '排队发送';
  const submitDisabled = posting || loading || !!card || uploading || !hasDraft;

  const activeVideoMode = attachments.find((a) => a.mode)?.mode;
  const placeholder = activeVideoMode === 'ab'
    ? '上传产品图或输入主题要求，一次裂变 A/B 双版本同屏对比（如：前3秒钩子、主图、文案或配色对比）…'
    : activeVideoMode === 'generalize'
      ? '上传替换图片或输入新品牌、卖点文案、目标比例，按原片动效自适应泛化…'
      : activeVideoMode === 'style'
        ? '想用这种风格做什么主题？'
        : activeVideoMode
          ? '描述要替换的文字、品牌或素材（也可直接发送按原片构建参数化复刻）…'
          : canSteerQueue
            ? 'Cmd/Ctrl+Enter 插话发送全部排队消息，或输入新消息追加…'
            : running
              ? `生成中，输入消息可${primaryBusyLabel}（⌘/Ctrl+Enter ${altBusyLabel}）…`
              : chat
                ? '继续对话…'
                : '描述你的想法，或上传图片、参考视频…';

  return (
    <div className="composerBlock">
      {!compact && planView.snapshot && planView.mode !== 'hidden' && <PlanPanel {...planView} />}
      {error && (
        <div className="notice" role="alert">
          <span>{error}</span>
          <IconButton label="关闭提示" onClick={() => setError('')}>
            <X />
          </IconButton>
        </div>
      )}
      {card && <InfoForm key={card.requestId} card={card} respond={respond} posting={posting} />}
      {!card && (
        <QueueDock
          queue={queue}
          running={running}
          hasCard={!!card}
          updateQueue={updateQueue}
        />
      )}
      <div className="composer" hidden={!!card}>
        <Attachments {...{ attachments, setVideoMode, setModal, remove, retry, posting }} />
        <textarea
          ref={editor}
          rows={1}
          aria-label="消息"
          placeholder={placeholder}
          value={input}
          readOnly={posting}
          maxLength={32000}
          onChange={(e) => setInput(e.target.value)}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault();
              attach(e.clipboardData.files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229 || e.shiftKey) return;
            const mod = e.metaKey || e.ctrlKey;
            if (canSteerQueue && mod) {
              e.preventDefault();
              updateQueue?.('steerAll');
              return;
            }
            if (!hasDraft) return;
            if (running) {
              if (mod) {
                e.preventDefault();
                send(null, altMode);
              } else if (enterSends) {
                e.preventDefault();
                send(null, primaryMode);
              }
              return;
            }
            if (enterSends || mod) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="controls">
          <UploadMenu {...{ uploader, attach, menu, setMenu }} vision={config?.vision} disabled={posting || loading} />
          <span className="divider" />
          <VideoSettings {...{ generationArgs, setGenerationArgs, menu, setMenu }} disabled={posting || loading} />
          {config?.effortLevels?.length > 1 && (
            <EffortPicker
              levels={config.effortLevels} value={effort} onChange={setEffort}
              open={menu === 'effort'} setMenu={setMenu} running={running} disabled={posting || loading}
            />
          )}
          <div className="spacer" />
          {planView.snapshot && planView.mode === 'hidden' && (
            <IconButton label="查看任务计划" onClick={() => planView.change('open')}>
              <ListChecks />
            </IconButton>
          )}
          {running && !hasDraft ? (
            <button
              className="submit stop"
              aria-label="停止生成"
              title="停止生成"
              disabled={stopping}
              onClick={stop}
            >
              <Square fill="currentColor" />
            </button>
          ) : running && hasDraft ? (
            <div className="busySubmitGroup">
              <button
                type="button"
                className="busyAltBtn"
                aria-label={altBusyLabel}
                title={`${altBusyLabel}（⌘/Ctrl+Enter）`}
                disabled={submitDisabled}
                onClick={() => send(null, altMode)}
              >
                {altMode === 'steer' ? <CornerDownLeft /> : <ListPlus />}
                <span>{altBusyLabel}</span>
              </button>
              <button
                type="button"
                className="submit"
                aria-label={primaryBusyLabel}
                title={primaryBusyLabel}
                disabled={submitDisabled}
                onClick={() => send(null, primaryMode)}
              >
                {posting ? <LoaderCircle className="spin" /> : <ArrowUp />}
              </button>
              <button
                type="button"
                className="submit stop secondaryStop"
                aria-label="停止生成"
                title="停止生成"
                disabled={stopping}
                onClick={stop}
              >
                <Square fill="currentColor" />
              </button>
            </div>
          ) : (
            <button
              className="submit"
              aria-label="发送消息"
              title="发送消息"
              disabled={busy || submitDisabled}
              onClick={() => send()}
            >
              {posting ? <LoaderCircle className="spin" /> : <ArrowUp />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
