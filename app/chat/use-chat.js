import { pendingForm } from '../../src/shared/info-form';
import useUploads from './use-image-uploads';
import { useEffect, useRef, useState } from 'react';
import { automatic } from '../../src/shared/generation-args';
import { request } from './chat-client';
import { usePlanView } from './plan-panel';

export default function useChat() {
  const [config, setConfig] = useState(null),
    [chats, setChats] = useState([]),
    [chat, setChat] = useState(null);
  const [selection, setSelection] = useState(null);
  const levels = config?.effortLevels ?? [];
  const effort = selection?.model === config?.model && levels.includes(selection?.value)
    ? selection.value : config?.effort ?? (levels.includes('medium') ? 'medium' : levels[0]);
  function setEffort(value) {
    setSelection({ model: config.model, value });
  }
  const [input, setInput] = useState('');
  const [generationArgs, setGenerationArgs] = useState(automatic);
  const [collapsed, setCollapsed] = useState(false),
    [mobile, setMobile] = useState(false),
    [dark, setDark] = useState(false);
  const [posting, setPosting] = useState(false),
    [loading, setLoading] = useState(false),
    [stopping, setStopping] = useState(false);
  const [menu, setMenu] = useState(null),
    [modal, setModal] = useState(null),
    [error, setError] = useState('');
  const [query, setQuery] = useState(''),
    [renaming, setRenaming] = useState(''),
    [offline, setOffline] = useState(false);
  const [drag, setDrag] = useState(false);
  const [enterSends, setEnterSends] = useState(true);
  const [busyEnter, setBusyEnter] = useState('queue');
  const [viewMode, setViewMode] = useState('chat');
  const [inspectTarget, setInspectTarget] = useState(null);
  const editor = useRef(null),
    uploader = useRef(null),
    nav = useRef(0),
    sending = useRef(false);
  const id = chat?.id;
  const planView = usePlanView(chat);
  const running = chat?.turns.at(-1)?.status === 'running';
  const card = pendingForm(chat?.turns.at(-1));
  const busy = posting || running || loading || !!card;
  const dismiss = () => {
    setModal(null);
    setMenu(null);
  };
  const focus = () => requestAnimationFrame(() => editor.current?.focus());

  const { attachments, attach, resetAttachments, setVideoMode, remove, retry, uploading } = useUploads({
    config, disabled: posting || loading || !!card, setError, focus,
  });

  async function refresh() {
    try {
      const info = await request('chats');
      setConfig(info);
      setChats(info.chats);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }
  async function navigate(next, fromHash = false) {
    const ticket = ++nav.current;
    dismiss();
    setMobile(false);
    setError('');
    setLoading(!!next);
    setChat(null);
    setInput('');
    resetAttachments();
    setGenerationArgs(automatic);
    setInspectTarget(null);
    if (!next) setViewMode('chat');
    if (!fromHash && location.hash.slice(1) !== (next || ''))
      history.pushState(null, '', next ? '#' + next : location.pathname);
    if (!next) {
      focus();
      return;
    }
    try {
      const data = await request('chats/' + next);
      if (ticket === nav.current) {
        setChat(data);
        setGenerationArgs(data.turns.at(-1)?.generationArgs ?? automatic);
      }
    } catch (e) {
      if (ticket === nav.current) setError(e.message);
    } finally {
      if (ticket === nav.current) setLoading(false);
    }
  }

  useEffect(() => {
    setDark(document.documentElement.dataset.theme === 'dark');
    setCollapsed(localStorage.getItem('motion-collapse') === '1');
    setEnterSends(localStorage.getItem('motion-enter') !== '0');
    setBusyEnter(localStorage.getItem('motion-busy-enter') === 'steer' ? 'steer' : 'queue');
    refresh();
    const openHash = () =>
      navigate(/^#[0-9a-f-]{36}$/.test(location.hash) ? location.hash.slice(1) : null, true);
    if (location.hash) openHash();
    window.addEventListener('hashchange', openHash);
    const timer = setInterval(() => {
      if (!document.hidden) refresh();
    }, 9000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('hashchange', openHash);
    };
  }, []);
  useEffect(() => {
    const handle = (e) => {
      if (e.key === 'Escape') {
        setMenu(null);
        setMobile(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuery('');
        setModal({ kind: 'search' });
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        navigate(null);
      }
    };
    const click = (e) => {
      if (!e.target.closest('[data-popup]')) {
        // Commit the seconds field before unmounting its panel on pointerdown.
        if (document.activeElement?.closest('.durationNumber')) document.activeElement.blur();
        setMenu(null);
      }
    };
    window.addEventListener('keydown', handle);
    document.addEventListener('pointerdown', click);
    return () => {
      window.removeEventListener('keydown', handle);
      document.removeEventListener('pointerdown', click);
    };
  }, []);
  useEffect(() => {
    const el = editor.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = Math.min(190, el.scrollHeight) + 'px';
    }
  }, [input, id]);
  const activeTurnCount = chat?.turns.length ?? 0;
  useEffect(() => {
    if (!running || !id) return;
    const source = new EventSource('/api/chats/' + id + '/events?delta=1');
    source.onmessage = (e) => {
      const update = JSON.parse(e.data);
      setChat(c => {
        if (c?.id !== id) return c;
        const {changes, queue, nextTurn, ...state} = update;
        const last = c.turns.at(-1);
        if (changes) {
          state.parts = [...last.parts];
          for (const [index,part] of changes) state.parts[index] = part;
        }
        const updatedTurns = [...c.turns.slice(0,-1), {...last, ...state}];
        if (nextTurn) updatedTurns.push(nextTurn);
        const nextChat = {...c, turns: updatedTurns};
        if (queue !== undefined) {
          if (queue.length) nextChat.queue = queue;
          else delete nextChat.queue;
        }
        return nextChat;
      });
      setOffline(false);
      if (update.status !== 'running') {
        source.close();
        refresh();
      }
    };
    source.onerror = () => setOffline(true);
    return () => source.close();
  }, [id, running, activeTurnCount]);

  async function send(turn, explicitMode) {
    const isRegenerate = Boolean(turn && typeof turn === 'object' && 'parts' in turn);
    const text = (isRegenerate ? turn.text : input).trim(),
      items = isRegenerate ? [...turn.images, ...(turn.videos ?? [])] : attachments;
    const pictures = items.filter(item => !item.mode);
    const videos = items.filter(item => item.mode).map(({ id, mode }) => ({ id, mode }));
    const blocked = isRegenerate ? busy : posting || loading || !!card;
    if (blocked || sending.current || (!isRegenerate && uploading) || (!text && !items.length)) return;
    const ticket = nav.current;
    const appendMode = !isRegenerate && running && id ? explicitMode || busyEnter : undefined;
    sending.current = true;
    setPosting(true);
    setError('');
    setMenu(null);
    try {
      const settings = isRegenerate ? turn.generationArgs ?? automatic : generationArgs;
      const data = await request('chats' + (id ? '/' + id : ''), 'POST', {
        text,
        images: pictures.map((image) => (typeof image === 'string' ? image : { id: image.id })),
        videos,
        generationArgs: settings,
        ...(levels.length && appendMode !== 'steer' ? { effort } : {}),
        ...(appendMode ? { mode: appendMode } : {}),
      });
      if (ticket === nav.current) {
        if (!id) history.pushState(null, '', '#' + data.id);
        setChat(data);
        if (!isRegenerate) {
          setInput('');
          resetAttachments();
        }
        focus();
      }
      refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      sending.current = false;
      setPosting(false);
    }
  }

  async function updateQueue(action, payload = {}) {
    if (!id) return false;
    const ticket = nav.current;
    setError('');
    try {
      const data = await request('chats/' + id + '/queue', 'POST', { action, ...payload });
      if (ticket === nav.current) setChat(data);
      refresh();
      return true;
    } catch (e) {
      if (ticket === nav.current) setError(e.message);
      return false;
    }
  }
  // Another tab may answer or stop a waiting form while this tab has no SSE subscription.
  useEffect(() => {
    if (!card || posting) return;
    const current = chats.find(item => item.id === id);
    if (!current || current.requestId === card.requestId) return;
    let cancelled = false;
    request('chats/' + id).then(data => {
      if (!cancelled && pendingForm(data.turns.at(-1))?.requestId !== card.requestId) setChat(data);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [id, chats, card, posting]);

  async function respond(answer) {
    if (!card || sending.current) return;
    const ticket = nav.current;
    sending.current = true;
    setPosting(true);
    setError('');
    const path = 'chats/' + id;
    try {
      const action = answer.action === 'cancel' ? '/stop' : '/respond';
      const data = await request(path + action, 'POST', {
        requestId: card.requestId, toolCallId: card.id, ...answer,
      });
      if (ticket === nav.current) setChat(data);
    } catch (e) {
      // A lost response may already have consumed the request. Never resubmit automatically.
      const data = await request(path).catch(() => null);
      if (ticket === nav.current) {
        if (data) setChat(data);
        if (!data || pendingForm(data.turns.at(-1))?.requestId === card.requestId) setError(e.message);
      }
    } finally {
      sending.current = false;
      setPosting(false);
      refresh();
    }
  }
  async function stop() {
    setStopping(true);
    try {
      await request('chats/' + id + '/stop', 'POST', {});
    } catch (e) {
      setError(e.message);
    } finally {
      setStopping(false);
    }
  }
  async function manage(remove = false) {
    const target = modal.item.id;
    try {
      await request('chats/' + target, remove ? 'DELETE' : 'PATCH', remove ? {} : { title: renaming });
      if (target === id) {
        if (remove) navigate(null);
        else setChat({ ...chat, title: renaming.trim() });
      }
      dismiss();
      refresh();
    } catch (e) {
      dismiss();
      setError(e.message);
    }
  }
  function toggleDark() {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('motion-theme', theme);
    setDark(!dark);
  }
  function toggleSidebar() {
    if (window.matchMedia('(max-width: 760px)').matches) setMobile(!mobile);
    else {
      localStorage.setItem('motion-collapse', collapsed ? '0' : '1');
      setCollapsed(!collapsed);
    }
  }
  const connected = config?.model && !offline;

  return {
    sidebar: {
      toggleSidebar, navigate, setQuery, setModal, config, chats, id, setMenu, menu,
      setRenaming, connected, offline,
    },
    header: {
      toggleSidebar, setMenu, menu, config, connected, dark, toggleDark, setModal,
      hasChat: Boolean(chat), viewMode, setViewMode,
    },
    composer: {
      effort, setEffort, generationArgs, setGenerationArgs, planView, error, setError, attachments, setVideoMode, setModal, remove, retry, editor, chat, input, posting,
      setInput, attach, enterSends, busyEnter, send, updateQueue, uploader, uploading, config, setMenu, menu,
      running, stopping, stop, busy, loading, card, respond,
    },
    dialogs: {
      chats, query, modal, dismiss, setQuery, navigate, manage, renaming, setRenaming, dark,
      toggleDark, enterSends, setEnterSends, busyEnter, setBusyEnter,
    },
    workspace: {
      collapsed, mobile, setMobile, setDrag, attach, drag, chat, loading, id, busy, send,
      setModal, viewMode, inspectTarget,
      openTrajectory(target = null) {
        setInspectTarget(target);
        setViewMode('trajectory');
      },
      clearInspectTarget: () => setInspectTarget(null),
      edit(turn) {
        if (posting || card) return;
        setInput(turn.text);
        resetAttachments([...turn.images, ...(turn.videos ?? [])]);
        setError('');
        setGenerationArgs(turn.generationArgs ?? automatic);
        focus();
      },
      prepareAction({ text = '', openUpload = false } = {}) {
        if (posting || card) return;
        if (text) setInput(text);
        setError('');
        if (viewMode !== 'chat') setViewMode('chat');
        focus();
        if (openUpload && config?.vision) {
          requestAnimationFrame(() => uploader.current?.click());
        }
      },
    },
  };
}
