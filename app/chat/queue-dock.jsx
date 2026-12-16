import { useEffect, useId, useState } from 'react';
import {
  Check, ChevronDown, ChevronUp, CornerDownLeft, Film, ListPlus, Pencil, SendHorizontal, Trash2, X,
} from 'lucide-react';

export default function QueueDock({ queue = [], running, hasCard, updateQueue }) {
  const [collapsed, setCollapsed] = useState(false);
  const [editing, setEditing] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const listId = useId();

  useEffect(() => {
    if (!queue.length) {
      setCollapsed(false);
      setEditing(null);
    } else if (editing && !queue.some((item) => item.id === editing.id)) {
      setEditing(null);
    }
  }, [queue, editing]);

  if (!queue.length) return null;

  const interactionActive = editing !== null || busyId !== null;
  const expanded = !collapsed || interactionActive;
  const listVisible = queue.length === 1 || expanded;

  async function runAction(id, action, extra = {}) {
    setBusyId(id);
    try {
      return await updateQueue(action, { itemId: id, ...extra });
    } finally {
      setBusyId((cur) => (cur === id ? null : cur));
    }
  }

  async function saveEdit() {
    if (!editing) return;
    const item = queue.find((q) => q.id === editing.id);
    const hasMedia = Boolean(item?.images?.length || item?.videos?.length);
    if (!editing.text.trim() && !hasMedia) return;
    const ok = await runAction(editing.id, 'edit', { text: editing.text.trim() });
    if (ok) setEditing(null);
  }

  return (
    <section className="queueDock" aria-label="排队消息">
      <div className="queuePanel">
        {queue.length > 1 && (
          <div className="queueHeadRow">
            <button
              type="button"
              className="queueHeader"
              aria-controls={listId}
              aria-expanded={expanded}
              disabled={interactionActive}
              onClick={() => setCollapsed((v) => !v)}
            >
              <ListPlus className="queueLead" aria-hidden="true" />
              <span className="queueCount">{queue.length} 条排队消息</span>
              <span className="queueChev" aria-hidden="true">
                {expanded ? <ChevronDown /> : <ChevronUp />}
              </span>
            </button>
            {running && (
              <button
                type="button"
                className="queueSteerAll"
                disabled={busyId !== null}
                title="将全部排队消息立即插话发送（⌘/Ctrl+Enter）"
                onClick={() => runAction('all', 'steerAll')}
              >
                <CornerDownLeft />全部插话
              </button>
            )}
          </div>
        )}

        <ul id={listId} className="queueList" hidden={!listVisible}>
          {listVisible &&
            queue.map((item) => {
              const isEditing = editing?.id === item.id;
              const hasMedia = Boolean(item.images?.length || item.videos?.length);
              return (
                <li key={item.id} className="queueRow">
                  {queue.length === 1 && <ListPlus className="queueLead" aria-hidden="true" />}

                  {isEditing ? (
                    <div className="queueEditorWrap">
                      <input
                        type="text"
                        className="queueEditInput"
                        aria-label="编辑排队消息"
                        autoFocus
                        value={editing.text}
                        disabled={busyId !== null}
                        onChange={(e) => setEditing({ id: item.id, text: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            saveEdit();
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setEditing(null);
                          }
                        }}
                      />
                      <div className="queueActions">
                        <button
                          type="button"
                          className="queueActionBtn save"
                          aria-label="保存排队消息"
                          title="保存排队消息"
                          disabled={busyId !== null || (!editing.text.trim() && !hasMedia)}
                          onClick={saveEdit}
                        >
                          <Check />
                        </button>
                        <button
                          type="button"
                          className="queueActionBtn"
                          aria-label="取消编辑"
                          title="取消编辑"
                          disabled={busyId !== null}
                          onClick={() => setEditing(null)}
                        >
                          <X />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {hasMedia && (
                        <span className="queueMedia">
                          {item.videos?.map((v) => (
                            <span key={v.id} className="queueFileChip" title={v.name}>
                              <Film />
                              <span>{v.name}</span>
                            </span>
                          ))}
                          {item.images?.map((img, idx) => {
                            const src =
                              typeof img === 'string'
                                ? img
                                : '/api/files?preview=1&path=' + encodeURIComponent(img.thumbnail || img.path);
                            return (
                              <img
                                key={idx}
                                className="queueThumb"
                                src={src}
                                alt={typeof img === 'string' ? '排队消息图片' : img.name || '排队消息图片'}
                              />
                            );
                          })}
                        </span>
                      )}
                      <span className="queuePreview" title={item.text}>
                        {item.text || '（仅附件）'}
                      </span>
                      <div className="queueActions">
                        <button
                          type="button"
                          className="queueActionBtn"
                          aria-label="编辑排队消息"
                          title="编辑排队消息"
                          disabled={busyId !== null}
                          onClick={() => setEditing({ id: item.id, text: item.text || '' })}
                        >
                          <Pencil />
                        </button>
                        <button
                          type="button"
                          className="queueActionBtn"
                          aria-label="删除排队消息"
                          title="删除排队消息"
                          disabled={busyId !== null}
                          onClick={() => runAction(item.id, 'remove')}
                        >
                          <Trash2 />
                        </button>
                        <button
                          type="button"
                          className="queueActionBtn steer"
                          aria-label={running ? '插话发送' : '立即发送'}
                          title={
                            running
                              ? '插话发送（插入当前正在执行的轮次）'
                              : hasCard
                                ? '请先处理待确认的问题'
                                : '立即发送这条排队消息'
                          }
                          disabled={busyId !== null || (!running && hasCard)}
                          onClick={() => runAction(item.id, 'steer')}
                        >
                          {running ? <CornerDownLeft /> : <SendHorizontal />}
                        </button>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
        </ul>
      </div>
    </section>
  );
}
