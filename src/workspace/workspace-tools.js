import {readFile, realpath} from 'node:fs/promises';
import {localEnvironment, mediaPaths} from './local-environment.js';
import {workspacePath} from './workspace-files.js';
import {
  createBashToolDefinition, createEditToolDefinition, createReadToolDefinition,
  createWriteToolDefinition,
} from '@earendil-works/pi-coding-agent';

import {limiter} from '../shared/concurrency.js';
const readSlot = limiter(8);
const mutations = new Map();
async function mutate(path,run) {
  // Jobs share a workspace, so protect the read/verify/write sequence across sessions.
  const key = path.normalize('NFC').toLowerCase();
  const previous = mutations.get(key);
  const tail = Promise.withResolvers();
  mutations.set(key,tail.promise);
  try { await previous; return await run(); }
  finally {
    tail.resolve();
    if (mutations.get(key) === tail.promise) mutations.delete(key);
  }
}

const MAX_BASH_OUTPUT_CHARS = 16000;

function truncateBashText(text) {
  if (typeof text !== 'string' || text.length <= MAX_BASH_OUTPUT_CHARS) return text;
  return text.slice(0, 10000) + '\n...[输出过长已节选]...\n' + text.slice(-4000);
}

function localBash(root) {
  const bash = createBashToolDefinition(root, {
    shellPath: '/bin/bash',
    exposeSessionEnvironment: false,
    spawnHook({command}) {
      const env = localEnvironment();
      env.PATH = [env.PATH, ...mediaPaths()].join(':');
      return {cwd: root, command, env};
    },
  });
  return {
    ...bash,
    executionMode: 'sequential',
    async execute(id, input, ...rest) {
      const result = await bash.execute(id, input, ...rest);
      if (result?.isError || !Array.isArray(result?.content)) return result;
      if (!result.content.some((c) => c?.text?.length > MAX_BASH_OUTPUT_CHARS)) return result;
      return {
        ...result,
        content: result.content.map((c) =>
          c?.text?.length > MAX_BASH_OUTPUT_CHARS ? {...c, text: truncateBashText(c.text)} : c,
        ),
      };
    },
  };
}

function workspaceTool(root, native) {
  return {
    ...native,
    executionMode: native.name === 'read' ? 'parallel' : 'sequential',
    async execute(id, input, ...rest) {
      const path = await workspacePath(root, input.path);
      if (native.name === 'read') await realpath(path); // Skip Pi's alternate path lookup for missing files.
      const run = () => native.execute(id, {...input, path}, ...rest);
      if (native.name === 'read') return readSlot(run,rest[0]);
      return mutate(path,async ()=>{
        rest[0]?.throwIfAborted();
        await workspacePath(root,path);
        if (native.name === 'edit') {
          const original = await readFile(path, 'utf8');
          for (const {oldText} of input.edits) {
            if (!oldText || !original.includes(oldText) || original.indexOf(oldText) !== original.lastIndexOf(oldText))
              throw new Error('edit requires exactly one literal match per edit');
          }
        }
        return run();
      });
    },
  };
}

export function workspaceTools(root) {
  return [
    workspaceTool(root, createReadToolDefinition(root)),
    localBash(root),
    workspaceTool(root, createEditToolDefinition(root)),
    workspaceTool(root, createWriteToolDefinition(root)),
  ];
}
