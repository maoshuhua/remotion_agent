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

export function createChatStore(projectDir) {
  const dir = join(projectDir, '.pi-state', 'chats');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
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
    if (last?.status === 'running') {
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
