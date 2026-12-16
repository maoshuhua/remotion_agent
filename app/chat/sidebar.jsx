import { ClipboardList, PanelLeft, SquarePen, Search, Plus, MoreHorizontal, CircleHelp, Trash2, Pencil, LoaderCircle, Settings2, MessageSquare } from 'lucide-react';
import IconButton from './icon-button';

export default function Sidebar({
  toggleSidebar, navigate, setQuery, setModal, config, chats, id, setMenu, menu,
  setRenaming, connected, offline,
}) {
  return (
    <aside>
      <div className="brand">
        <img src="/mark.svg" alt="" />
        Motion Agent
        <IconButton label="收起侧栏" onClick={toggleSidebar}>
          <PanelLeft />
        </IconButton>
      </div>
      <nav>
        <button className="new" title="新对话 (⌘ ⇧ O)" onClick={() => navigate(null)}>
          <SquarePen />
          新对话
          <Plus />
        </button>
        <button
          className="search"
          aria-label="搜索对话"
          onClick={() => {
            setQuery('');
            setModal({ kind: 'search' });
          }}
        >
          <Search />
          搜索对话<kbd>⌘ K</kbd>
        </button>
      </nav>
      <div className="sideTitle">最近对话</div>
      <div className="history">
        {config && !chats.length && <div className="noHistory">暂无历史对话</div>}
        {chats.map((c) => (
          <div key={c.id} className={'historyRow ' + (id === c.id ? 'active' : '')} data-popup>
            <button className="chatLink" onClick={() => navigate(c.id)} title={c.title}>
              {c.busy ? <LoaderCircle className="spin" /> : c.requestId ? <ClipboardList aria-label="待确认" color="var(--violet)" /> : <MessageSquare />}
              <span>{c.title}</span>
            </button>
            {!c.busy && (
              <IconButton
                label={`对话操作 · ${c.title}`}
                onClick={() => setMenu(menu === c.id ? null : c.id)}
              >
                <MoreHorizontal />
              </IconButton>
            )}
            {menu === c.id && (
              <div className="pop actionsPop">
                <button
                  onClick={() => {
                    setRenaming(c.title);
                    setModal({ kind: 'rename', item: c });
                    setMenu(null);
                  }}
                >
                  <Pencil />
                  重命名
                </button>
                <button
                  className="danger"
                  onClick={() => {
                    setModal({ kind: 'delete', item: c });
                    setMenu(null);
                  }}
                >
                  <Trash2 />
                  删除对话
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      <button className="help" onClick={() => setModal({ kind: 'help' })}>
        <CircleHelp />
        使用指南
      </button>
      <div className="profile">
        <div className="avatar">
          <img src="/mark.svg" alt="" />
        </div>
        <div>
          <strong>本地工作区</strong>
          <small>
            <i className={connected ? 'online' : ''} />
            {offline ? '连接中断' : !config ? '连接中' : config.model ? '服务在线' : '模型未配置'}
          </small>
        </div>
        <IconButton label="偏好设置" onClick={() => setModal({ kind: 'settings' })}>
          <Settings2 />
        </IconButton>
      </div>
    </aside>
  );
}
