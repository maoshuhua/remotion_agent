import {
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { pendingForm } from '../shared/info-form.js';
import { join } from 'node:path';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function hasOtherLiveStoreProcess(dir) {
  let otherAlive = false;
  for (const name of readdirSync(dir)) {
    const match = /^\.active-(\d+)\.lock$/.exec(name);
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid === process.pid) continue;
    try {
      process.kill(pid, 0);
      otherAlive = true;
    } catch (err) {
      if (err?.code === 'EPERM') otherAlive = true;
      else {
        try {
          unlinkSync(join(dir, name));
        } catch {}
      }
    }
  }
  return otherAlive;
}

const activeLockPaths = new Set();
let exitHookRegistered = false;
function registerLockCleanup(lockPath) {
  activeLockPaths.add(lockPath);
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once('exit', () => {
    for (const path of activeLockPaths) {
      try {
        unlinkSync(path);
      } catch {}
    }
  });
}

export function createChatStore(projectDir) {
  const dir = join(projectDir, '.pi-state', 'chats');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const peerActive = hasOtherLiveStoreProcess(dir);
  const lockPath = join(dir, `.active-${process.pid}.lock`);
  try {
    writeFileSync(lockPath, String(Date.now()), { mode: 0o600 });
    registerLockCleanup(lockPath);
  } catch {}
  const file = (id) => join(dir, id + '.json');
  const index = new Map();
  const summary = ({ id, title, updated, turns }) => ({
    id,
    title,
    updated,
    busy: turns.at(-1)?.status === 'running',
    requestId: pendingForm(turns.at(-1))?.requestId,
  });
  function save(chat) {
    const path = file(chat.id);
    writeFileSync(path + '.tmp', JSON.stringify(chat), { mode: 0o600 });
    renameSync(path + '.tmp', path);
    const item = summary(chat);
    index.set(chat.id, item);
    return item;
  }
  const load = (id) => JSON.parse(readFileSync(file(id), 'utf8'));
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json') || !uuid.test(name.slice(0, -5))) continue;
    const chat = load(name.slice(0, -5));
    const last = chat.turns.at(-1);
    if (last?.status === 'running' && !peerActive) {
      last.status = 'stopped';
      save(chat);
    } else index.set(chat.id, summary(chat));
  }

  function remove(id) {
    unlinkSync(file(id));
    index.delete(id);
  }

  return {
    has: (id) => uuid.test(id) && index.has(id),
    list: () => [...index.values()].sort((a, b) => b.updated - a.updated),
    load, save, remove,
  };
}
