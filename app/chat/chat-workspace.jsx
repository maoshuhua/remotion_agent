'use client';

import { LoaderCircle, ImagePlus } from 'lucide-react';
import Transcript from './transcript';
import TrajectoryView from './trajectory-view';
import Ribbon from './ribbon';
import Sidebar from './sidebar';
import Composer from './composer';
import ChatDialogs from './chat-dialogs';
import ChatHeader from './chat-header';
import useChat from './use-chat';

export default function ChatWorkspace() {
  const { sidebar, header, composer, dialogs, workspace } = useChat();
  const { collapsed, mobile, setMobile, setDrag, attach, drag, chat, loading, id, busy, send,
    setModal, edit, prepareAction, viewMode, inspectTarget, openTrajectory, clearInspectTarget,
  } = workspace;
  const inTrajectory = Boolean(chat && !loading && viewMode === 'trajectory');
  const previewMedia = (url, name, kind = 'image') => setModal({ kind, url, name });
  return (
    <div className={'shell' + (collapsed ? ' collapsed' : '') + (mobile ? ' mobile' : '')}>
      {mobile && <div className="scrim" onClick={() => setMobile(false)} />}
      <Sidebar {...sidebar} />
      <main
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDrag(true);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          attach(e.dataTransfer.files);
        }}
      >
        {drag && (
          <div className="drop" onDragLeave={() => setDrag(false)}>
            <ImagePlus />
            松开上传图片或参考视频
          </div>
        )}
        <ChatHeader {...header} />
        <div className={'stage ' + (chat || loading ? 'conversation' : 'welcome') + (inTrajectory ? ' trajectoryStage' : '')}>
          {loading ? (
            <div className="loading">
              <LoaderCircle className="spin" />
            </div>
          ) : chat ? (
            inTrajectory ? (
              <TrajectoryView
                key={id}
                chat={chat}
                inspectTarget={inspectTarget}
                onInspectConsumed={clearInspectTarget}
                preview={previewMedia}
                running={composer.running}
                stopping={composer.stopping}
                onStop={composer.stop}
              />
            ) : (
              <Transcript
                key={id}
                chat={chat}
                busy={busy}
                send={send}
                preview={previewMedia}
                edit={edit}
                prepareAction={prepareAction}
                openTrajectory={openTrajectory}
              />
            )
          ) : (
            <div className="hero">
              <Ribbon />
              <h1>今天，想创作什么？</h1>
              <p>和 Motion Agent 一起构思分镜、复刻视频、设计动效</p>
            </div>
          )}
          {(!inTrajectory || composer.card) && <Composer {...composer} compact={inTrajectory} />}
        </div>
        <footer>AI 生成的内容可能有误，请核实重要信息</footer>
      </main>

      <ChatDialogs {...dialogs} />
    </div>
  );
}
