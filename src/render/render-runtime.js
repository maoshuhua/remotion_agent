import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { mapLimit } from '../shared/concurrency.js';
import { spawn } from 'node:child_process';
import { chmod, copyFile, lstat, mkdir, rename, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { localEnvironment } from '../workspace/local-environment.js';

const deps = join(import.meta.dirname, '../../node_modules');

async function browser() {
  if (process.env.HYPERFRAMES_BROWSER_PATH) return realpath(process.env.HYPERFRAMES_BROWSER_PATH);
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const builds = (await readdir(cache).catch(() => []))
    .filter((name) => /^chromium_headless_shell-\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const build of builds) {
    const path = await realpath(join(cache, build, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')).catch(
      () => null,
    );
    if (path) return path;
  }
  throw new Error('请安装 Chromium headless shell 或指定 HYPERFRAMES_BROWSER_PATH');
}

// One private copy per process. Never chmod the package manager's shared binaries.
let binPromise;
async function prepareBinaries() {
  const bin = await mkdtemp(join(await realpath(tmpdir()), 'motion-bin-'));
  try {
    await mapLimit(['ffmpeg', 'ffprobe'], 2, async (name) => {
      await copyFile(join(deps, '@' + name + '-installer/darwin-arm64', name), join(bin, name));
      await chmod(join(bin, name), 0o500);
    });
    process.once('exit', () => {
      try {
        rmSync(bin, { recursive: true, force: true });
      } catch {}
    });
    return bin;
  } catch (error) {
    await rm(bin, { recursive: true, force: true });
    throw error;
  }
}

export async function withRuntime(signal, web, task) {
  signal?.throwIfAborted();
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('渲染运行时目前支持 macOS arm64');
  const job = await mkdtemp(join(await realpath(tmpdir()), 'motion-'));
  try {
    const chrome = web ? await browser() : undefined;
    const bin = await (binPromise ??= prepareBinaries().catch((error) => {
      binPromise = undefined;
      throw error;
    }));
    const ffmpeg = join(bin, 'ffmpeg'),
      ffprobe = join(bin, 'ffprobe');
    const local = localEnvironment();
    const env = {
      ...local,
      CI: '1',
      TMPDIR: job,
      PATH: bin + ':' + local.PATH,
      HYPERFRAMES_NO_AUTO_INSTALL: '1',
      HYPERFRAMES_NO_TELEMETRY: '1',
      HYPERFRAMES_NO_UPDATE_CHECK: '1',
      HYPERFRAMES_NO_ORPHAN_CLEANUP: '1',
      HYPERFRAMES_SKIP_SKILLS: '1',
      HYPERFRAMES_NO_CAPTURE_DOTENV: '1',
      HYPERFRAMES_BROWSER_PATH: chrome,
      HYPERFRAMES_FFMPEG_PATH: ffmpeg,
      HYPERFRAMES_FFPROBE_PATH: ffprobe,
    };
    function run(binary, args, json = false, { timeoutMs = 300_000, onStdout, progressLimitMs, trimStdout = false, includeStderr = false } = {}) {
      signal?.throwIfAborted();
      return new Promise((resolve, reject) => {
        const child = spawn(binary, args, { cwd: job, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let output = '',
          error = '',
          failure;
        function stop(reason) {
          failure = reason;
          if (child.pid) {
            try {
              process.kill(-child.pid, 'SIGKILL');
            } catch {}
          }
        }
        const abort = () => stop('操作已取消');
        signal?.addEventListener('abort', abort, { once: true });
        const timer = setTimeout(() => stop('渲染操作超时'), timeoutMs);
        const limit = progressLimitMs && setTimeout(() => stop('渲染操作达到总时间上限'), progressLimitMs);
        child.stdout.setEncoding('utf8').on('data', (chunk) => {
          // Long animation renders stream progress. Keep only their diagnostic tail.
          if (onStdout || trimStdout) {
            output = (output + chunk).slice(-8000);
            if (onStdout?.(chunk) === true && limit && !failure) timer.refresh();
            return;
          }
          output += chunk;
          if (output.length > 4_000_000) stop('渲染输出过大');
        });
        child.stderr.setEncoding('utf8').on('data', (chunk) => {
          error = (error + chunk).slice(-4000);
        });
        child.on('error', (e) => {
          failure = e.message;
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (limit) clearTimeout(limit);
          signal?.removeEventListener('abort', abort);
          if (failure) return reject(new Error(failure));
          if (json) {
            try {
              const report = JSON.parse(output);
              if (!code || report.ok === false) return resolve(report);
            } catch {}
          }
          if (code !== 0 || json)
            return reject(
              new Error((output.slice(-900) + error.slice(-1200)).replaceAll(job, '<job>') || '命令失败 ' + code),
            );
          resolve(includeStderr ? { stdout: output, stderr: error } : output);
        });
      });
    }
    const hf = (args, json = false, options) =>
      run(
        process.execPath,
        [join(deps, 'hyperframes/bin/hyperframes.mjs'), ...args, ...(json ? ['--json'] : [])],
        json,
        options,
      );
    return await task({
      job,
      run,
      hf,
      encode: (args, options) => run(ffmpeg, ['-v', 'error', '-nostdin', ...args], false, options),
      probe: (args) => run(ffprobe, ['-v', 'error', ...args], true),
    });
  } finally {
    await rm(job, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function publishFile(safe, src, target) {
  const path = await safe(target);
  const stat = await lstat(src);
  if (!stat.isFile() || stat.nlink !== 1 || !stat.size) throw new Error('缺少渲染产物');
  await mkdir(dirname(path), { recursive: true });
  const tmp = path + '.' + randomUUID();
  try {
    await copyFile(src, tmp);
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
  return { path: target, size: stat.size };
}
