import { ImageButton, VideoCard } from './image-uploads';
import { durationLabel, ratioLabel } from '../../src/shared/generation-args';
import { useState, useRef, useEffect } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FormReceipt } from './info-form';
import { waiting } from '../../src/shared/info-form';
import { turnView } from './turn-view';
import ProcessLog from './process-log';
import Delivery from './delivery';
import TurnUsage, { TurnDuration } from './turn-usage';
import { Activity, Check, Copy, RotateCcw, CircleAlert, ArrowDown, Pencil } from 'lucide-react';

function CopyButton({ value, title = '复制' }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="icon"
      title={copied ? '已复制' : title}
      aria-label={title}
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }}
    >
      {copied ? <Check /> : <Copy />}
    </button>
  );
}

function Code({ children }) {
  const ref = useRef(null);
  return (
    <div className="code">
      <div>
        <span>{children?.props?.className?.replace('language-', '') || '代码'}</span>
        <button
          className="icon"
          aria-label="复制代码"
          title="复制代码"
          onClick={(e) => {
            const b = e.currentTarget;
            navigator.clipboard.writeText(ref.current.innerText).then(() => {
              b.dataset.done = '1';
              setTimeout(() => delete b.dataset.done, 1600);
            });
          }}
        >
          <Copy />
          <Check />
        </button>
      </div>
      <pre ref={ref}>{children}</pre>
    </div>
  );
}

function TextBlock({ text }) {
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: Code,
          img: ({ alt }) => <em>{alt || '图片'}</em>,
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

export default function Transcript({ chat, busy, send, edit, prepareAction, preview, openTrajectory }) {
  const list = useRef(null),
    stick = useRef(true);
  const [down, setDown] = useState(false);
  const scroll = () => {
    stick.current = true;
    list.current.scrollTop = list.current.scrollHeight;
    setDown(false);
  };
  useEffect(() => {
    if (stick.current) scroll();
  }, [chat]);
  useEffect(() => {
    scroll();
  }, [chat.turns.length]);
  return (
    <div className="transcriptWrap">
      <div
        className="transcript"
        ref={list}
        onScroll={() => {
          const e = list.current;
          stick.current = e.scrollHeight - e.scrollTop - e.clientHeight < 105;
          setDown(!stick.current);
        }}
      >
        <div className="thread">
          {chat.turns.map((turn, i) => {
            const { sections, answer, deliveries, delivered } = turnView(turn);
            const running = turn.status === 'running';
            const referenceVideo =
              turn.videos?.[0] ?? chat.turns.slice(0, i).findLast((t) => t.videos?.length)?.videos?.[0] ?? null;
            return (
              <article key={i}>
                <div className="question">
                  {turn.videos?.map(video => <VideoCard key={video.id} video={video} preview={preview} />)}
                  {!!turn.images.length && (
                    <div className="pictures">
                      {turn.images.map((image, n) => (
                        <ImageButton key={n} image={image} index={n} preview={preview}
                          onLoad={() => { if (stick.current) scroll(); }} />
                      ))}
                    </div>
                  )}
                  {turn.text && <div className="bubble">{turn.text}</div>}
                  {turn.generationArgs && (turn.generationArgs.aspectRatio !== 'auto' || turn.generationArgs.durationMs !== -1) && (
                    <small className="muted">
                      {ratioLabel(turn.generationArgs.aspectRatio)} · {durationLabel(turn.generationArgs.durationMs)}
                    </small>
                  )}
                  <div className="actions">
                    {turn.text && <CopyButton value={turn.text} title="复制问题" />}
                    <button
                      className="icon"
                      aria-label="编辑并再次发送"
                      title="编辑并再次发送"
                      onClick={() => edit(turn)}
                    >
                      <Pencil />
                    </button>
                  </div>
                </div>
                <div className="response">
                  <TurnDuration turn={turn} />
                  {sections.map((section, k) =>
                    section.type === 'process' ? (
                      <ProcessLog
                        key={k}
                        section={section}
                        delivered={delivered}
                        preview={preview}
                        Text={TextBlock}
                        openTrajectory={openTrajectory}
                      />
                    ) : section.type === 'steer' ? (
                      <div className="question steerQuestion" key={section.id || k}>
                        {section.videos?.map((video) => (
                          <VideoCard key={video.id} video={video} preview={preview} />
                        ))}
                        {!!section.images?.length && (
                          <div className="pictures">
                            {section.images.map((image, n) => (
                              <ImageButton
                                key={n}
                                image={image}
                                index={n}
                                preview={preview}
                                onLoad={() => {
                                  if (stick.current) scroll();
                                }}
                              />
                            ))}
                          </div>
                        )}
                        {section.text && <div className="bubble">{section.text}</div>}
                        <div className="steerMeta">
                          <span className="steerTag" data-pending={section.status === 'pending' || undefined}>
                            {section.status === 'pending' ? '插话 · 等待当前步骤完成…' : '插话已追加'}
                          </span>
                          {section.text && <CopyButton value={section.text} title="复制追加消息" />}
                        </div>
                      </div>
                    ) : section.status === waiting ? (
                      <p className="muted" key={section.requestId} role="status">等待你确认后继续</p>
                    ) : (
                      <FormReceipt part={section} key={section.requestId} />
                    )
                  )}
                  {answer.map((part, k) => <TextBlock key={k} text={part.text} />)}
                  {deliveries.map((files, k) => (
                    <Delivery
                      key={k}
                      files={files}
                      referenceVideo={referenceVideo}
                      prepareAction={prepareAction}
                      disabled={busy}
                      preview={preview}
                      onReady={() => {
                        if (stick.current) scroll();
                      }}
                    />
                  ))}
                  {running && (
                    <div className="typing">
                      <b />
                      <b />
                      <b />
                      {!turn.parts.length && <small>正在思考</small>}
                    </div>
                  )}
                  {turn.status === 'error' && (
                    <p className="err">
                      <CircleAlert />
                      {turn.error}
                    </p>
                  )}
                  {turn.status === 'stopped' && <p className="muted">已停止生成</p>}
                  <div className="responseFooter">
                    <div className="actions">
                      {!running && turn.status !== waiting && !busy && (
                        <button className="regenerate" onClick={() => send(turn)}>
                          <RotateCcw />重新生成
                        </button>
                      )}
                      {openTrajectory && (
                        <button
                          type="button"
                          className="openTrajBtn"
                          onClick={() => openTrajectory({ turn: i + 1 })}
                        >
                          <Activity />在轨迹中查看
                        </button>
                      )}
                      {!running && turn.status !== waiting && !!answer.length && (
                        <CopyButton value={answer.map(p => p.text).join('\n\n')} title="复制回答" />
                      )}
                    </div>
                    <TurnUsage turn={turn} />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </div>
      {down && (
        <button className="toBottom" title="回到底部" aria-label="回到底部" onClick={scroll}>
          <ArrowDown />
        </button>
      )}
    </div>
  );
}
