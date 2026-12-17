import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { assessmentSchema, recordAssessment, revisionFeedback } from './visual-review.js';
import { makeReviewSheet, reviewTimes } from './frame-review.js';
import { checkGenerationSpec } from './generation-spec.js';
import { createProject, serializeVariantScript } from './create-project.js';
import { publishFile, withRuntime } from './render-runtime.js';
import { digest, sourceTree } from './source-revision.js';
import { inspectMovie } from './media-probe.js';
import { probeReference, samplePixels } from './reference-video.js';
import { compareMotion } from './video-motion.js';

import { limiter, mapLimit } from '../shared/concurrency.js';
import { availableParallelism, totalmem } from 'node:os';

const highCapacityHost = availableParallelism() >= 10 && totalmem() >= 24 * 1024 ** 3;
const renderSlot = limiter(highCapacityHost ? 3 : 1);
const reviewSlots = limiter(highCapacityHost ? 3 : 2);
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
  const feedback = revisionFeedback();
  const publish = (src, target) => publishFile(safe, src, target);
  const hyperframes = defineTool({
    name: 'hyperframes',
    label: 'HyperFrames',
    description:
      '纯代码单页优先 compose 新建并首次 review，传短名 project、width、height、duration、composition 和 timestamps。其他新作先 prepare 返回入口。后续沿用返回的完整 project，编辑后 review 检查并查看拼图。assess 填 assessment 评审，退回时指定 fixes。通过时可直接在 export 提交 assessment（仅 pass）完成同版评审、渲染及验收，传 width、height、duration、fps、silent。参数化泛化与 A/B 裂变使用 variants：工程内通过 MotionKit.variant(defaults) 读取配置，一次传入 1–4 组 variants（含 id、label、summary、params）批量检查、渲染、验收并生成对比拼图，不改动母版工程也不额外消耗 review 次数。doctor 检查环境。init 传英文短名 project、偶数 width 和 height、duration 秒。输出路径相对工作区。',
    parameters: Type.Object(
      {
        action: Type.Union(
          ['doctor', 'init', 'compose', 'check', 'snapshot', 'render', 'prepare', 'review', 'assess', 'export', 'variants'].map((s) =>
            Type.Literal(s),
          ),
        ),
        composition: Type.Optional(Type.Object({
          markup: Type.String({ minLength: 1, description: '仅 #root 内的 HTML 或 SVG' }),
          css: Type.Optional(Type.String()),
          animation: Type.String({ minLength: 1, description: '仅 JS 正文，已注入 gsap、MotionKit 和主时间轴 tl' }),
        }, { additionalProperties: false })),
        variants: Type.Optional(
          Type.Array(
            Type.Object(
              {
                id: Type.String({ minLength: 1, maxLength: 24, pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$' }),
                label: Type.String({ minLength: 1, maxLength: 80 }),
                summary: Type.Optional(Type.String({ maxLength: 240 })),
                params: Type.Record(Type.String(), Type.Any()),
              },
              { additionalProperties: false },
            ),
            { minItems: 1, maxItems: 4 },
          ),
        ),
        assessment: Type.Optional(assessmentSchema),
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
      if (input.composition && action !== 'compose') throw Error('仅 compose 可传 composition');
      if (input.variants && action !== 'variants') throw Error('仅 variants 可传 variants');
      if (action === 'compose') {
        if (!input.composition?.markup?.trim() || !timestamps?.length || timestamps.length > 16 ||
            timestamps.some(t => !Number.isFinite(t) || t < 0 || t >= input.duration))
          throw Error('compose 需要场景正文和 1–16 个位于片内的抽帧秒数');
        checkGenerationSpec(input, generationArgs);
        const doctor = await hyperframes.execute(_id, { action: 'doctor' }, signal);
        if (doctor.isError) return doctor;
        const created = await createProject(safe, input, input.composition);
        const { project, entry } = created;
        try {
          const response = await hyperframes.execute(_id, { action: 'review', project, timestamps, fps }, signal);
          Object.assign(response.details, { project, entry });
          response.content[0].text = JSON.stringify(response.details);
          return response;
        } catch (error) {
          signal?.throwIfAborted();
          return result({ ok: false, project, entry, next: 'repair', error: error.message });
        }
      }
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
        if (input.assessment) {
          if (input.assessment.decision !== 'pass') throw Error('仅通过时可在 export 中评审，退回请用 assess');
          await hyperframes.execute(_id, { action: 'assess', project, assessment: input.assessment }, signal);
        }
        const key = JSON.stringify([project, width, height, duration, fps, silent]);
        const cached = exports.get(key);
        const review = reviewed.get(project);
        if (cached && review?.assessment?.decision === 'pass' && review.revision === cached.revision) {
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
      if (action === 'variants') {
        if (!projectId.test(project)) throw new Error('请使用 init 返回的完整 project');
        const { width, height, duration, silent, variants: items } = input;
        if (
          ![width, height, fps].every((n) => Number.isInteger(n) && n > 0) ||
          !(duration > 0) ||
          typeof silent !== 'boolean'
        )
          throw Error('variants 需要 width, height, duration, silent');
        if (!Array.isArray(items) || items.length < 1 || items.length > 4)
          throw Error('variants 需要 1–4 组变体配置');
        const seenIds = new Set();
        for (const item of items) {
          if (
            !item ||
            typeof item.id !== 'string' ||
            !/^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(item.id) ||
            typeof item.label !== 'string' ||
            !item.label.trim() ||
            item.label.length > 80 ||
            !item.params ||
            typeof item.params !== 'object' ||
            Array.isArray(item.params)
          )
            throw Error('每个变体需包含合法的 id、label 和对象类型的 params');
          if (seenIds.has(item.id)) throw Error('variants 中变体 id 不能重复: ' + item.id);
          seenIds.add(item.id);
        }
        checkGenerationSpec(input, generationArgs);
        if (input.assessment) {
          if (input.assessment.decision !== 'pass') throw Error('仅通过时可在 variants 中评审，退回请用 assess');
          await hyperframes.execute(_id, { action: 'assess', project, assessment: input.assessment }, signal);
        }
        const dir = await safe(project);
        const baseRevision = await sourceTree(dir);
        const baseState = reviewed.get(project);
        if (baseState?.revision === baseRevision && baseState.assessment?.decision === 'revise')
          throw Error('已退回修改，需修正工程后重新 review');
        if (!baseState || baseState.revision !== baseRevision || !baseState.checked || !baseState.preview)
          throw new Error('同一版工程需要 check 通过并 snapshot 查看画面后再导出变体');
        if (baseState.assessment?.decision !== 'pass') throw Error('请先 assess 完成同版视觉评审');

        return renderSlot(
          () =>
            withRuntime(signal, true, async (runtime) => {
              const { job, hf, encode } = runtime;
              const revision = await sourceTree(dir);
              if (revision !== baseRevision) throw Error('母版工程已变更，请重新 review 后再导出变体');
              const rendered = [];
              for (const [idx, v] of items.entries()) {
                signal?.throwIfAborted();
                const relStage = 'v-' + idx + '/' + project;
                const vStage = join(job, relStage);
                await sourceTree(dir, vStage);
                const entryPath = join(vStage, 'index.html');
                const entryHtml = await readFile(entryPath, 'utf8').catch(() => '');
                if (entryHtml && !entryHtml.includes('variant.js')) {
                  const patched = entryHtml.includes('<head>')
                    ? entryHtml.replace('<head>', '<head>\n  <script src="variant.js"></script>')
                    : '<script src="variant.js"></script>\n' + entryHtml;
                  await writeFile(entryPath, patched);
                }
                const script = serializeVariantScript(v.params);
                await writeFile(join(vStage, 'variant.js'), script);
                const report = await hf(['check', relStage], true);
                const checkOk = report.ok === true && report.browserSkipped === false;
                if (!checkOk) {
                  const findings = Object.values(report)
                    .flatMap((val) => val?.findings ?? [])
                    .filter((f) => f.severity !== 'info')
                    .slice(0, 12)
                    .map(({ code, severity, time, selector, message, fix }) => ({
                      code,
                      severity,
                      time,
                      selector,
                      message,
                      fix,
                    }));
                  return result({
                    ok: false,
                    project,
                    failedVariant: v.id,
                    next: 'repair',
                    findings,
                    error: report.error || `变体 ${v.id} 检查未通过`,
                  });
                }
                const outMp4 = join(job, `variant-${idx}.mp4`);
                await hf([
                  'render',
                  relStage,
                  '--output',
                  outMp4,
                  '--fps',
                  String(fps),
                  '--workers',
                  String(renderWorkers()),
                ], false, { timeoutMs: 1_200_000, trimStdout: true });
                const paramHash = createHash('sha256').update(script).digest('hex').slice(0, 8);
                const stem = `${project}/out/variant-${v.id}-${revision.slice(0, 12)}-${paramHash}-${fps}`;
                const published = await publish(outMp4, stem + '.mp4');
                const manifestFile = join(job, `variant-${idx}.json`);
                const manifest = {
                  id: v.id,
                  label: v.label.trim(),
                  ...(v.summary?.trim() ? { summary: v.summary.trim() } : {}),
                  params: v.params,
                  project,
                  baseRevision: revision,
                  fps,
                  width,
                  height,
                  duration,
                };
                await writeFile(manifestFile, JSON.stringify(manifest, null, 2));
                const publishedConfig = await publish(manifestFile, stem + '.json');
                const probe = await mediaProbe.execute(
                  _id,
                  { path: published.path, width, height, fps, duration, silent },
                  signal,
                );
                rendered.push({
                  id: v.id,
                  label: manifest.label,
                  ...(manifest.summary ? { summary: manifest.summary } : {}),
                  path: published.path,
                  size: published.size,
                  configPath: publishedConfig.path,
                  ok: !probe.isError && probe.details.ok,
                  probe: probe.details,
                  localMp4: outMp4,
                });
              }

              const allOk = rendered.every((r) => r.ok);
              let abSheet,
                abComparison,
                inlineImage;
              if (allOk && rendered.length >= 2) {
                try {
                  const maxT = Math.max(0, +(duration - 1 / fps).toFixed(4));
                  const rawTimes = timestamps?.length
                    ? timestamps.filter((t) => Number.isFinite(t) && t >= 0 && t <= maxT).slice(0, 4)
                    : [0.15 * duration, 0.5 * duration, 0.85 * duration].map((t) =>
                        Math.min(maxT, +t.toFixed(3)),
                      );
                  const sampleTimes = [...new Set(rawTimes.length ? rawTimes : [0])].sort((a, b) => a - b);
                  for (const [rIdx, item] of rendered.entries()) {
                    for (const [cIdx, sec] of sampleTimes.entries()) {
                      const seq = rIdx * sampleTimes.length + cIdx;
                      await encode([
                        '-ss',
                        String(sec),
                        '-i',
                        item.localMp4,
                        '-frames:v',
                        '1',
                        join(job, `ab-${seq}.png`),
                      ]);
                    }
                  }
                  const scaleExpr = height > width ? '-2:360' : '360:-2';
                  const tileExpr = `${sampleTimes.length}x${rendered.length}:padding=3:color=0x222222`;
                  await encode([
                    '-i',
                    'ab-%d.png',
                    '-vf',
                    `scale=${scaleExpr},tile=${tileExpr}`,
                    '-frames:v',
                    '1',
                    '-q:v',
                    '3',
                    'ab-sheet.jpg',
                  ]);
                  const batchHash = createHash('sha256')
                    .update(rendered.map((r) => r.path).join('|'))
                    .digest('hex')
                    .slice(0, 12);
                  const sheetBytes = await readFile(join(job, 'ab-sheet.jpg'));
                  abSheet = await publish(
                    join(job, 'ab-sheet.jpg'),
                    `${project}/out/variants-${revision.slice(0, 12)}/compare-${batchHash}.jpg`,
                  );
                  inlineImage = { type: 'image', mimeType: 'image/jpeg', data: sheetBytes.toString('base64') };

                  const infoA = await probeReference(runtime, rendered[0].localMp4);
                  const infoB = await probeReference(runtime, rendered[1].localMp4);
                  const range = { start: 0, end: Math.min(infoA.duration, infoB.duration) };
                  const sampleA = await samplePixels(runtime, rendered[0].localMp4, infoA, range, 'va');
                  const sampleB = await samplePixels(runtime, rendered[1].localMp4, infoB, range, 'vb');
                  abComparison = {
                    pair: [rendered[0].id, rendered[1].id],
                    sampleTimes,
                    ...compareMotion(sampleA, sampleB).generalization,
                  };
                } catch {}
              }

              const cleanVariants = rendered.map(({ localMp4, ...rest }) => rest);
              const details = {
                ok: allOk,
                project,
                revision,
                next: allOk ? 'present_files' : 'repair',
                variants: cleanVariants,
                ...(abSheet ? { sheet: abSheet.path, sheetSize: abSheet.size } : {}),
                ...(abComparison ? { abComparison } : {}),
              };
              const response = result(details);
              if (inlineImage) response.content.push(inlineImage);
              return response;
            }),
          signal,
        );
      }
      if (action === 'init') {
        checkGenerationSpec(input, generationArgs);
        return result(await createProject(safe, input));
      }
      if (action !== 'doctor' && !projectId.test(project)) throw new Error('请使用 init 返回的完整 project');
      const schedule = action === 'render' ? renderSlot : reviewSlots;
      return schedule(
        () =>
          withRuntime(signal, true, async (runtime) => {
            const { job, hf, encode } = runtime;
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
            const revision = await sourceTree(dir, action === 'assess' ? undefined : stage);
            const state = reviewed.get(project)?.revision === revision ? reviewed.get(project) : { revision };
            reviewed.set(project, state);
            if (state.assessment?.decision === 'revise') throw Error('已退回修改，需修正工程后重新 review');
            if (['check', 'review', 'snapshot'].includes(action)) state.assessment = undefined;
            if (action === 'assess') {
              if (!state.preview || (!state.checked && input.assessment?.decision !== 'revise'))
                throw Error('请先 check 通过并 snapshot 或完成 review，未通过时只能退回修改');
              const assessment = await recordAssessment(runtime, safe, project + '/out/' + revision.slice(0, 12),
                { revision, checked: !!state.checked, preview: state.preview }, input.assessment);
              await feedback.remember(project, safe, input.assessment, state.preview.sheet);
              state.assessment = assessment;
              return result({ ...assessment, next: assessment.decision === 'pass' ? 'export' : 'repair' });
            }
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
            let inline;
            async function snapshot() {
              state.preview = undefined;
              if (
                !timestamps?.length ||
                timestamps.length > 16 ||
                timestamps.some((t) => !Number.isFinite(t) || t < 0 || t > 3600)
              )
                throw new Error('提供 1–16 个非负秒数');
              const html = await readFile(join(stage, 'index.html'), 'utf8');
              const main = html.match(/<[^>]*\bdata-composition-id=["']main["'][^>]*>/i)?.[0];
              const duration = Number(main?.match(/\bdata-duration=["']([\d.]+)["']/i)?.[1]);
              const requested = reviewTimes(timestamps, duration > 0 ? duration : Infinity, fps);
              const times = requested.join(',');
              const report = await hf(['snapshot', project, '--at', times, '--no-end'], true);
              if (!report.frames?.length) throw new Error('未生成快照 ' + JSON.stringify(report.error));
              if (!reviewTimes([], duration > 0 ? duration : Infinity, fps).every(t =>
                report.frames.some(frame => Math.abs(frame.time - t) < 0.001))) {
                throw Error('缺少开场抽帧，请核对工程时长与帧率后重新预览');
              }
              const series = createHash('sha256').update(times).digest('hex').slice(0, 12);
              const prefix = project + '/out/' + revision.slice(0, 12) + '/' + series;
              const frames = await mapLimit(report.frames, 4, async (frame, i) => {
                const path = await workspacePath(stage, resolve(frame.path));
                const name = 'frame-' + i + '.png';
                await copyFile(path, join(job, name));
                return { time: frame.time, ...await publish(path, prefix + '/' + name) };
              });
              const preview = await makeReviewSheet(runtime, frames);
              const { cols, signals } = preview;
              inline = preview.inline;
              const { path: sheet, size: sheetSize } = await publish(join(job, 'sheet.png'), prefix + '/sheet.png');
              state.preview = { sheet, frames, signals };
              return result({ ok: true, revision, sheet, sheetSize, columns: cols, frames, signals,
                guide: '按时间排序，shadowPct/highlightPct 是近黑/近白占比，changedPct 和 boundsPct 是相邻抽帧亮度变化面积和左上右下边界百分比。结合画面核对动作与曝光，静止、淡入淡出可能合理。',
                next: 'assess' });
            }
            if (action === 'check') return check();
            if (action === 'snapshot' || action === 'review') {
              // Both commands read the same staged bytes. Wait for both before removing the job.
              const tasks = action === 'review' ? [snapshot, check] : [snapshot];
              const [shot, report] = await mapLimit(tasks, 2, (fn) => fn());
              const response = result({ ...shot.details, ...report?.details,
                next: state.checked ? 'assess' : report ? 'repair' : 'check' });
              response.content.push(inline);
              return feedback.compare(project, safe, response);
            }
            if (action !== 'render' || !Number.isInteger(fps) || fps < 1 || fps > 120)
              throw new Error('无效操作或帧率');
            if (!state.checked || !state.preview)
              throw new Error('同一版工程需要 check 通过并 snapshot 查看画面后再 render');
            if (state.assessment?.decision !== 'pass') throw Error('请先 assess 完成同版视觉评审');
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
            ], false, { timeoutMs: 1_200_000, trimStdout: true });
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
    if (project === 'blender' && /[/]range-[^/]+[/]trial\.mp4$/.test(path)) return false;
    if (!approved.has(path) || approved.get(path) !== (await digest(path))) return false;
    if (!projectId.test(project)) return true;
    // Prevent an earlier, valid render from being delivered as the current edit.
    if (folder === 'out' && /^[a-f0-9]{12}-\d+\.mp4$/.test(name)) {
      const current = await sourceTree(await safe(project));
      const review = reviewed.get(project);
      if (review?.revision === current && review.assessment?.decision !== 'pass') return false;
      return current.startsWith(name.slice(0, 12));
    }
    const variantMatch =
      folder === 'out' &&
      /^variant-[A-Za-z0-9][A-Za-z0-9_-]{0,23}-([a-f0-9]{12})-[a-f0-9]{8}-\d+\.mp4$/.exec(name);
    if (variantMatch) {
      const current = await sourceTree(await safe(project));
      const review = reviewed.get(project);
      if (review?.revision === current && review.assessment?.decision !== 'pass') return false;
      return current.startsWith(variantMatch[1]);
    }
    return true;
  }
  return { hyperframes, mediaProbe, canDeliver };
}
