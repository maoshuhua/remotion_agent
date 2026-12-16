import { Attachments, UploadMenu } from './image-uploads';
import { ArrowUp, X, Square, LoaderCircle, ListChecks } from 'lucide-react';
import VideoSettings from './video-settings';
import InfoForm from './info-form';
import PlanPanel from './plan-panel';
import IconButton from './icon-button';

export default function Composer({
  generationArgs, setGenerationArgs, planView, error, setError, images, setModal, remove, retry, editor, chat, input, posting,
  setInput, attach, enterSends, send, uploader, uploading, config, setMenu, menu,
  running, stopping, stop, busy, loading, card, respond,
}) {
  return (
    <div className="composerBlock">
      {planView.snapshot && planView.mode !== 'hidden' && <PlanPanel {...planView} />}
      {error && (
        <div className="notice" role="alert">
          <span>{error}</span>
          <IconButton label="关闭提示" onClick={() => setError('')}>
            <X />
          </IconButton>
        </div>
      )}
      {card && <InfoForm key={card.requestId} card={card} respond={respond} posting={posting} />}
      <div className="composer" hidden={!!card}>
        <Attachments {...{ images, setModal, remove, retry, posting }} />
        <textarea
          ref={editor}
          rows={1}
          aria-label="消息"
          placeholder={chat ? '继续对话…' : '描述你的想法，或添加一张参考图…'}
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
            if (
              e.key === 'Enter' &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229 &&
              !e.shiftKey &&
              (enterSends || e.metaKey || e.ctrlKey)
            ) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="controls">
          <UploadMenu {...{ uploader, attach, menu, setMenu }} vision={config?.vision} disabled={posting || loading} />
          <span className="divider" />
          <VideoSettings {...{ generationArgs, setGenerationArgs, menu, setMenu }} disabled={posting || loading} />
          <div className="spacer" />
          {planView.snapshot && planView.mode === 'hidden' && (
            <IconButton label="查看任务计划" onClick={() => planView.change('open')}>
              <ListChecks />
            </IconButton>
          )}
          {running ? (
            <button
              className="submit stop"
              aria-label="停止生成"
              title="停止生成"
              disabled={stopping}
              onClick={stop}
            >
              <Square fill="currentColor" />
            </button>
          ) : (
            <button
              className="submit"
              aria-label="发送消息"
              title="发送消息"
              disabled={busy || uploading || (!input.trim() && !images.length)}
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
