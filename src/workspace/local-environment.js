import {randomUUID} from 'node:crypto';
import {chmodSync, copyFileSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {delimiter, dirname, join} from 'node:path';

// launchd has no Homebrew tools by default. Fall back to the renderer's binaries.
// ffprobe ships without execute permission; never chmod the shared pnpm store.
let bundledPaths;
export function mediaPaths() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return [];
  if (bundledPaths) return bundledPaths;
  const deps = join(import.meta.dirname, '../../node_modules');
  const probe = join(deps, '@ffprobe-installer/darwin-arm64/ffprobe');
  const bin = join(deps, '.cache/motion-bin');
  const temp = join(bin, randomUUID());
  const paths = [join(deps, '@ffmpeg-installer/darwin-arm64')];
  if (existsSync(probe)) {
    try {
      mkdirSync(bin, {recursive: true});
      copyFileSync(probe, temp);
      chmodSync(temp, 0o700);
      renameSync(temp, join(bin, 'ffprobe'));
      if (existsSync('/usr/bin/python3')) {
        const pyTemp = join(bin, randomUUID());
        writeFileSync(pyTemp, '#!/bin/sh\nexec /usr/bin/python3 "$@"\n', {mode: 0o700});
        renameSync(pyTemp, join(bin, 'python'));
      }
      paths.push(bin);
    } catch (error) {
      // A read-only install must not prevent ordinary shell commands.
      rmSync(temp, {force: true});
      if (!['EACCES', 'EROFS', 'EPERM'].includes(error.code)) throw error;
    }
  }
  bundledPaths = paths;
  return paths;
}

// launchd may only supply system paths. Include the running Node and local tools
// without passing the server's model or audio configuration to child processes.
export function localEnvironment() {
  const home = homedir();
  const paths = [
    dirname(process.execPath),
    ...(process.env.PATH || '').split(delimiter).filter(Boolean),
    join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin',
    '/usr/bin', '/bin', '/usr/sbin', '/sbin',
  ];
  return {
    HOME: home, TMPDIR: tmpdir(), LANG: process.env.LANG || 'en_US.UTF-8',
    USER: process.env.USER, LOGNAME: process.env.LOGNAME, SHELL: process.env.SHELL,
    PATH: [...new Set(paths)].join(delimiter),
  };
}
