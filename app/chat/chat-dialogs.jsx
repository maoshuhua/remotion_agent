import { imageFormats, maxImageMB, maxImages } from '../../src/shared/image-uploads';
import { ChevronRight, MessageSquare } from 'lucide-react';
import Modal from './modal';
import Files from './workspace-files';

export default function ChatDialogs({
  chats, query, modal, dismiss, setQuery, navigate, manage, renaming, setRenaming, dark,
  toggleDark, enterSends, setEnterSends, busyEnter = 'queue', setBusyEnter,
}) {
  const found = chats.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      {modal?.kind === 'files' && (
        <Modal title="工作区文件" close={dismiss}>
          <Files />
        </Modal>
      )}
      {modal?.kind === 'video' && (
        <Modal title={modal.name} close={dismiss} wide>
          <video className="preview" src={modal.url} playsInline controls autoPlay muted />
        </Modal>
      )}
      {modal?.kind === 'image' && (
        <Modal title={modal.name || '参考图'} close={dismiss} wide>
          <img className="preview" src={modal.url} alt={modal.name || '参考图预览'} />
        </Modal>
      )}
      {modal?.kind === 'search' && (
        <Modal title="搜索对话" close={dismiss}>
          <input
            className="field"
            value={query}
            placeholder="输入对话标题…"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && found[0]) navigate(found[0].id);
            }}
          />
          <div className="fileList">
            {found.map((c) => (
              <button key={c.id} onClick={() => navigate(c.id)}>
                <MessageSquare />
                <span>{c.title}</span>
                <ChevronRight />
              </button>
            ))}
            {!found.length && <p className="explain">{chats.length ? '没有匹配的对话' : '暂无历史对话'}</p>}
          </div>
        </Modal>
      )}
      {modal?.kind === 'rename' && (
        <Modal title="重命名对话" close={dismiss}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              manage();
            }}
          >
            <input
              className="field"
              maxLength={80}
              value={renaming}
              onChange={(e) => setRenaming(e.target.value)}
            />
            <div className="row">
              <button type="button" onClick={dismiss}>
                取消
              </button>
              <button className="primary" disabled={!renaming.trim()}>
                保存
              </button>
            </div>
          </form>
        </Modal>
      )}
      {modal?.kind === 'delete' && (
        <Modal title="删除对话？" close={dismiss}>
          <p>将永久删除「{modal.item.title}」的对话记录。工作区文件会保留。</p>
          <div className="row">
            <button onClick={dismiss}>取消</button>
            <button className="primary red" onClick={() => manage(true)}>
              删除
            </button>
          </div>
        </Modal>
      )}
      {modal?.kind === 'settings' && (
        <Modal title="偏好设置" close={dismiss}>
          <label>
            外观
            <select value={dark ? 'dark' : 'light'} onChange={toggleDark}>
              <option value="light">浅色</option>
              <option value="dark">深色</option>
            </select>
          </label>
          <label>
            发送键
            <select
              value={enterSends ? 'enter' : 'modifier'}
              onChange={(e) => {
                const v = e.target.value === 'enter';
                setEnterSends(v);
                localStorage.setItem('motion-enter', v ? '1' : '0');
              }}
            >
              <option value="enter">Enter</option>
              <option value="modifier">⌘ / Ctrl + Enter</option>
            </select>
          </label>
          <label>
            运行中发送行为
            <select
              value={busyEnter}
              onChange={(e) => {
                const mode = e.target.value === 'steer' ? 'steer' : 'queue';
                setBusyEnter?.(mode);
                localStorage.setItem('motion-busy-enter', mode);
              }}
            >
              <option value="queue">排队发送</option>
              <option value="steer">插话发送</option>
            </select>
          </label>
          <p className="explain">运行中按 ⌘/Ctrl + Enter 可切换另一种追加方式。偏好保存在此浏览器中。</p>
        </Modal>
      )}
      {modal?.kind === 'help' && (
        <Modal title="使用指南" close={dismiss}>
          <p>每轮支持一条 MP4 或 MOV 视频（1–360 秒，200 MB 以内）。「复刻视频」保留动作和节奏，可替换内容。「参考风格」按新主题重新编排。视频原件保存在本地，抽帧和分析结果会发给已配置的模型。</p>
          <p>点击「上传素材」选择图片和视频，也可粘贴或拖入。图片每条消息最多 {maxImages} 张，单张不超过 {maxImageMB} MB。支持 {imageFormats}。按图片编号描述用途。上传成功即保存到工作区，移除只取消本次引用。</p>
          <p>智能比例和智能时长会参考描述和素材。智能模式下的 15 秒是估算值。需要固定规格时，可选择画幅并输入 5–360 秒，手动选择优先于文字描述。</p>
          <p>
            Agent
            可以编写动效、检查画面、抽帧预览并导出 MP4。文件卡片支持播放视频和音频、放大图片及下载原文件。展开拼图下方的单帧列表可以查看每张原图。
          </p>
          <p>命令直接在本机运行，可以联网，也能读写当前账号有权限访问的工作区外文件。</p>
          <p>
            对话记录保存在本机，发送的消息、图片及相关工具结果会传到已配置的模型服务。删除对话会保留工作区文件。
          </p>
          <label>
            换行<kbd>Shift + Enter</kbd>
          </label>
          <label>
            搜索对话<kbd>⌘ / Ctrl + K</kbd>
          </label>
          <label>
            新对话<kbd>⌘ / Ctrl + Shift + O</kbd>
          </label>
        </Modal>
      )}
    </>
  );
}
