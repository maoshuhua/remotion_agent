import { createHash, randomUUID } from 'node:crypto';
import { copyFile, readFile, lstat, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { checkGenerationSpec } from './generation-spec.js';
import { createProject } from './create-project.js';
import { withRuntime } from './render-runtime.js';
import { digest, sourceTree } from './source-revision.js';
import { inspectMovie } from './media-probe.js';

import { limiter, mapLimit } from '../shared/concurrency.js';
import { availableParallelism, totalmem } from 'node:os';

const renderSlot = limiter(1);
const reviewSlots = limiter(2);
export function renderWorkers(value = process.env.HF_RENDER_WORKERS) {
  if (/^[1-6]$/.test(value)) return Number(value);
  return availableParallelism() >= 6 && totalmem() >= 12 * 1024 ** 3 ? 2 : 1;
}

const number = Type.Number({ minimum: 0.001, maximum: 3600 });
const dimension = Type.Integer({ minimum: 1, maximum: 8192 });
const fps = Type.Integer({ minimum: 1, maximum: 120 });
const projectId = /^hf-[a-z0-9][a-z0-9-]{0,60}$/;
const result = (details) => ({
  content: [{ type: 'text', text: JSON.stringify(details) }],
  details,
  isError: !details.ok,
});

// Receipts live only for the current Pi turn. Each new render must match checked source bytes.
export function motionTools(root, workspacePath, generationArgs) {
  const exports = new Map();
  const reviewed = new Map(),
    approved = new Map();
  const safe = (path) => workspacePath(root, path);
  async function publish(src, target) {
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
  const hyperframes = defineTool({
    name: 'hyperframes',
    label: 'HyperFrames',
    description:
      '优先 prepare 建工程并返回入口、review 检查并返回拼图、export 渲染且验收（传 width,height,duration,fps,silent）。doctor 检查环境。init 传英文短名 project、偶数 width 和 height、duration 秒，新建空白工程，后续使用返回的 project。check 检查，snapshot 按秒抽帧，read 查看拼图。render 前同版必须通过 check 和 snapshot。输出路径相对工作区。',
    parameters: Type.Object(
      {
        action: Type.Union(
          ['doctor', 'init', 'check', 'snapshot', 'render', 'prepare', 'review', 'export'].map((s) =>
            Type.Literal(s),
          ),
        ),
        silent: Type.Optional(Type.Boolean()),
        project: Type.Optional(Type.String()),
        fps: Type.Optional(fps),
        width: Type.Optional(dimension),
        height: Type.Optional(dimension),
        duration: Type.Optional(number),
        timestamps: Type.Optional(
          Type.Array(Type.Number({ minimum: 0, maximum: 3600 }), { minItems: 1, maxItems: 16 }),
        ),
      },
      { additionalProperties: false },
    ),
    executionMode: 'sequential',
    async execute(_id, input, signal) {
      signal?.throwIfAborted();
      const { action, project, timestamps, fps = 30 } = input;
      if (action === 'prepare') {
        const doctor = await hyperframes.execute(_id, { action: 'doctor' }, signal);
        if (doctor.isError) return doctor;
        const init = await hyperframes.execute(_id, { ...input, action: 'init' }, signal);
        const html = await readFile(await safe(init.details.entry), 'utf8');
        return result({ ...init.details, html });
      }
      if (action === 'export') {
        const { width, height, duration, silent } = input;
        if (
          ![width, height, fps].every((n) => Number.isInteger(n) && n > 0) ||
          !(duration > 0) ||
          typeof silent !== 'boolean'
        )
          throw Error('export 需要 width, height, duration, silent');
        checkGenerationSpec(input, generationArgs);
        const key = JSON.stringify([project, width, height, duration, fps, silent]);
        const cached = exports.get(key);
        if (cached && reviewed.get(project)?.revision === cached.revision) {
          const file = await safe(cached.path);
          if (
            approved.get(file) === cached.probe.sha256 &&
            (await digest(file).catch(() => null)) === cached.probe.sha256 &&
            (await sourceTree(await safe(project))) === cached.revision
          ) {
            return result({ ...cached, cached: true });
          }
          exports.delete(key);
        }
        const movie = await hyperframes.execute(_id, { action: 'render', project, fps }, signal);
        const probe = await mediaProbe.execute(
          _id,
          { path: movie.details.path, width, height, fps, duration, silent },
          signal,
        );
        const details = {
          ...movie.details,
          next: probe.isError ? 'repair' : 'present_files',
          ok: probe.details.ok,
          probe: probe.details,
        };
        if (details.ok) exports.set(key, details);
        return result(details);
      }
      if (action === 'init') {
        checkGenerationSpec(input, generationArgs);
        return result(await createProject(safe, input));
      }
      if (action !== 'doctor' && !projectId.test(project)) throw new Error('请使用 init 返回的完整 project');
      const schedule = action === 'render' ? renderSlot : reviewSlots;
      return schedule(
        () =>
          withRuntime(signal, true, async ({ job, hf, encode }) => {
            if (action === 'doctor') {
              const report = await hf(['doctor'], true);
              return result({
                ok: (report.renderReady ?? report.ok) === true,
                version: report.checks.find((c) => c.name === 'Version')?.detail,
                issues: report.checks.filter((c) => !c.ok && !c.optional),
              });
            }
            const dir = await safe(project);
            const stage = join(job, project);
            const revision = await sourceTree(dir, stage);
            const state = reviewed.get(project)?.revision === revision ? reviewed.get(project) : { revision };
            reviewed.set(project, state);
            async function check() {
              state.checked = false;
              const report = await hf(['check', project], true);
              state.checked = report.ok === true && report.browserSkipped === false;
              const findings = Object.values(report)
                .flatMap((v) => v?.findings ?? [])
                .filter((f) => f.severity !== 'info')
                .sort((a, b) => (b.severity === 'error') - (a.severity === 'error'))
                .slice(0, 16)
                .map(({ code, severity, time, selector, message, fix }) => ({
                  code,
                  severity,
                  time,
                  selector,
                  message,
                  fix,
                }));
              return result({
                ok: state.checked,
                revision,
                browserSkipped: report.browserSkipped,
                findings,
                error: report.error,
              });
            }
            async function snapshot() {
              if (
                !timestamps?.length ||
                timestamps.length > 16 ||
                timestamps.some((t) => !Number.isFinite(t) || t < 0 || t > 3600)
              )
                throw new Error('提供 1–16 个非负秒数');
              const times = timestamps.join(',');
              const report = await hf(['snapshot', project, '--at', times, '--no-end'], true);
              if (!report.frames?.length) throw new Error('未生成快照 ' + JSON.stringify(report.error));
              const series = createHash('sha256').update(times).digest('hex').slice(0, 12);
              const prefix = project + '/out/' + revision.slice(0, 12) + '/' + series;
              const frames = await mapLimit(report.frames, 4, async (frame, i) => {
                const path = await workspacePath(stage, resolve(frame.path));
                const name = 'frame-' + i + '.png';
                await copyFile(path, join(job, name));
                return { time: frame.time, ...await publish(path, prefix + '/' + name) };
              });
              const cols = Math.min(3, frames.length);
              await encode([
                '-i',
                'frame-%d.png',
                '-vf',
                'scale=480:-2,tile=' + cols + 'x' + Math.ceil(frames.length / cols) + ':padding=2:color=gray',
                '-frames:v',
                '1',
                'sheet.png',
              ]);
              const { path: sheet, size: sheetSize } = await publish(join(job, 'sheet.png'), prefix + '/sheet.png');
              state.preview = true;
              return result({ ok: true, revision, sheet, sheetSize, columns: cols, frames });
            }
            if (action === 'check') return check();
            if (action === 'snapshot') return snapshot();
            if (action === 'review') {
              state.preview = false;
              // Both commands read the same staged bytes. Wait for both before removing the job.
              const [report, shot] = await mapLimit([check, snapshot], 2, (fn) => fn());
              const response = result({ ...shot.details, ...report.details });
              const png = await readFile(join(job, 'sheet.png'));
              response.content.push({ type: 'image', mimeType: 'image/png', data: png.toString('base64') });
              return response;
            }
            if (action !== 'render' || !Number.isInteger(fps) || fps < 1 || fps > 120)
              throw new Error('无效操作或帧率');
            if (!state.checked || !state.preview)
              throw new Error('同一版工程需要 check 通过并 snapshot 查看画面后再 render');
            const output = join(job, 'result.mp4');
            await hf([
              'render',
              project,
              '--output',
              output,
              '--fps',
              String(fps),
              '--workers',
              String(renderWorkers()),
            ]);
            const { path } = await publish(output, project + '/out/' + revision.slice(0, 12) + '-' + fps + '.mp4');
            return result({ ok: true, revision, path, next: 'media_probe' });
          }),
        signal,
      );
    },
  });
  const mediaProbe = defineTool({
    name: 'media_probe',
    label: '视频验收',
    description:
      '使用用户要求的宽高、帧率、时长秒数和静音要求验证 MP4，完整解码并核对音视频轨道。silent=true 表示无音轨。',
    parameters: Type.Object(
      { path: Type.String(), width: dimension, height: dimension, fps, duration: number, silent: Type.Boolean() },
      { additionalProperties: false },
    ),
    executionMode: 'sequential',
    async execute(_id, { path, ...expected }, signal) {
      const file = await safe(path);
      approved.delete(file);
      checkGenerationSpec(expected, generationArgs);
      const report = await inspectMovie(file, expected, signal);
      if (report.ok) approved.set(file, report.sha256);
      return result(report);
    },
  });
  async function canDeliver(path) {
    const [project, folder, name] = relative(root, path).split(sep);
    if (!/\.mp4$/i.test(path)) return true;
    const fixed = generationArgs && (generationArgs.aspectRatio !== 'auto' || generationArgs.durationMs !== -1);
    if (!projectId.test(project) && !fixed) return true;
    if (!approved.has(path) || approved.get(path) !== (await digest(path))) return false;
    // Prevent an earlier, valid render from being delivered as the current edit.
    if (folder === 'out' && /^[a-f0-9]{12}-\d+\.mp4$/.test(name)) {
      return (await sourceTree(await safe(project))).startsWith(name.slice(0, 12));
    }
    return true;
  }
  return { hyperframes, mediaProbe, canDeliver };
}
