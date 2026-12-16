import { Activity, MessageSquare, Moon, Sun, ChevronDown, Check, FolderOpen, Menu, Cpu } from 'lucide-react';
import IconButton from './icon-button';

export default function ChatHeader({
  toggleSidebar, setMenu, menu, config, connected, dark, toggleDark, setModal,
  hasChat, viewMode, setViewMode,
}) {
  return (
    <header className="top">
      <button className="toggle icon" title="展开侧栏" aria-label="展开侧栏" onClick={toggleSidebar}>
        <Menu />
      </button>
      <div data-popup className="modelBox">
        <button className="model" onClick={() => setMenu(menu === 'model' ? null : 'model')}>
          <span>{config?.model || 'Motion Agent'}</span>
          <ChevronDown />
        </button>
        {menu === 'model' && (
          <div className="pop modelPop">
            <small>当前模型</small>
            <div>
              <Cpu />
              <strong>{config?.model || '未连接'}</strong>
              {connected && <Check />}
            </div>
            <p>{config?.vision ? '支持文本和图片输入' : '支持文本输入'}</p>
          </div>
        )}
      </div>
      {hasChat && (
        <nav className="sessionViews" aria-label="会话视图">
          <button
            type="button"
            aria-pressed={viewMode === 'chat'}
            onClick={() => setViewMode('chat')}
          >
            <MessageSquare />
            <span>对话</span>
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'trajectory'}
            onClick={() => setViewMode('trajectory')}
          >
            <Activity />
            <span>轨迹</span>
          </button>
        </nav>
      )}
      <div className="spacer" />
      <IconButton label={dark ? '切换浅色模式' : '切换深色模式'} onClick={toggleDark}>
        {dark ? <Sun /> : <Moon />}
      </IconButton>
      <span className="divider" />
      <button
        className="filesBtn"
        title="工作区文件"
        aria-label="工作区文件"
        onClick={() => setModal({ kind: 'files' })}
      >
        <FolderOpen />
        <span>工作区文件</span>
      </button>
    </header>
  );
}
