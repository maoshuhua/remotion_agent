import { randomUUID } from 'node:crypto';
import { copyFile, readFile, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { blenderScheduler } from './blender-scheduler.js';
import { executeBlender } from './blender-runtime.js';
import { validFilePath, workspacePath } from '../workspace/workspace-files.js';
import { inspectMovie } from './media-probe.js';
import { publishFile, withRuntime } from './render-runtime.js';
import { exposureMap } from './exposure.js';
import { previewRange } from './blender-range.js';
import { assessmentSchema, recordAssessment, revisionFeedback } from './visual-review.js';
import { digest } from './source-revision.js';

const schedule = blenderScheduler();
const cyclesReasons = ['indirect_light', 'multiple_reflections', 'complex_refraction', 'user_request'];
const receipt = (details) => ({ content: [{ type: 'text', text: JSON.stringify(details) }], details });

function integer(value, min, max, name) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw Error(name + ' 应为 ' + min + '–' + max + ' 的整数');
  return value;
}

async function dimensions(safe, project) {
  const html = await readFile(await safe(project + '/index.html'), 'utf8');
  const tag = html.match(/<[^>]*\bdata-composition-id=["']main["'][^>]*>/i)?.[0] ?? '';
  const dimension = (key) =>
    integer(Number(tag.match(new RegExp('data-' + key + '=["\'](\\d+)["\']'))?.[1]), 2, 8192, key);
  const width = dimension('width'),
    height = dimension('height');
  if (width % 2 || height % 2) throw Error('镜头宽高必须为偶数');
  return { width, height };
}

async function settings(
  safe,
  { project, script, frames, fps = 30, engine = 'EEVEE', samples = 16, cyclesReason },
) {
  if (!validFilePath(script) || !script.endsWith('.py')) throw Error('请提供工作区相对路径 script (.py)');
  integer(fps, 1, 120, 'fps');
  integer(frames, 1, fps * 3600, 'frames');
  integer(samples, 1, 256, 'samples');
  if (!['EEVEE', 'CYCLES'].includes(engine)) throw Error('请选择 EEVEE 或 CYCLES');
  if (engine === 'CYCLES' && !cyclesReasons.includes(cyclesReason))
    throw Error('CYCLES 需要明确的 cyclesReason。普通镜头请省略 engine 和 samples，使用 EEVEE 16 采样。');
  if (engine === 'EEVEE' && cyclesReason !== undefined) throw Error('仅在 engine=CYCLES 时填写 cyclesReason');
  return { ...(await dimensions(safe, project)), frames, fps, engine, samples };
}

async function preview(runtime, safe, state, input) {
  const { framesToCheck: requested, fixedView } = input;
  const alternate = input.alternate ?? state.cameras.find(name => name !== state.camera);
  const candidates = [state.camera];
  if (!state.cameraCuts && !fixedView?.trim()) {
    if (alternate) {
      if (!state.cameras.includes(alternate) || alternate === state.camera)
        throw Error('alternate 需要另一台已构建的相机名');
      candidates.push(alternate);
    } else if (state.spec.frames >= 2 * state.spec.fps) {
      throw Error('主动作需两台候选相机，请补建第二台相机。指定固定视角或复用已选机位时说明 fixedView');
    }
  }
  const { job, encode } = runtime;
  const { spec, folder, revision } = state;
  const n = spec.frames;
  const framesToCheck = requested ?? [...new Set([1, Math.ceil(n / 3), Math.ceil((2 * n) / 3), n])];
  if (!Array.isArray(framesToCheck) || !framesToCheck.length || framesToCheck.length > 8)
    throw Error('提供 1–8 个关键帧号');
  for (const frame of framesToCheck) integer(frame, 1, n, '帧号');
  if (candidates.length === 2 && new Set(framesToCheck).size < Math.min(3, n))
    throw Error('两机位至少比较动作前中后 3 个不同帧号');
  const report = await executeBlender(runtime, {
    candidates, cameraCuts: state.cameraCuts,
    ...spec,
    action: 'preview',
    samples: Math.min(spec.samples, 8),
    framesToCheck,
  });
  const columns = candidates.length === 2 ? 2 : Math.min(3, framesToCheck.length);
  const views = framesToCheck.flatMap(frame => candidates.map(camera => ({ frame, camera })));
  await encode([
    '-i',
    'preview-%d.png',
    '-vf',
    'tile=' + columns + 'x' + Math.ceil(views.length / columns) + ':padding=2:color=gray',
    '-frames:v',
    '1',
    'sheet.png',
  ]);
  await encode(['-i', 'preview-%d.png', '-vf', 'scale=160:90,format=gray', '-f', 'rawvideo', 'views.raw']);
  const pixels = await readFile(join(job, 'views.raw'));
  const stride = 160 * 90;
  if (pixels.length !== stride * views.length) throw Error('关键帧曝光采样数量不匹配');
  const prefix = folder + '/preview-' + runtime.renderJobId;
  const publish = (name) => publishFile(safe, join(job, name), prefix + '/' + name);
  const frames = [];
  for (const [i, { frame, camera }] of views.entries()) {
    const { p05, p95, shadowPct, highlightPct } = exposureMap(pixels.subarray(i * stride, (i + 1) * stride));
    frames.push({ frame, camera, exposure: { p05, p95, shadowPct, highlightPct }, time: (frame - 1) / spec.fps, ...(await publish('preview-' + i + '.png')) });
  }
  const { path: sheet, size: sheetSize } = await publish('sheet.png');
  const result = receipt({ ok: true, ...report, revision, candidates, fixedView, frames, sheet, sheetSize, columns,
    next: 'preview_range' });
  const png = await readFile(join(job, 'sheet.png'));
  result.content.push({ type: 'image', mimeType: 'image/png', data: png.toString('base64') });
  await verify(safe, state);
  state.candidates = candidates;
  state.preview = result.details;
  return result;
}

async function render(runtime, safe, state, signal, onUpdate) {
  const { job, encode } = runtime;
  const { spec, project, shot, revision } = state;
  const { width, height, fps, frames } = spec;
  const camera = state.trial.camera;
  const src = 'assets/3d/' + shot + '-' + runtime.renderJobId + '.mp4';
  const prior = state.rendered;
  if (prior && prior.camera === camera && prior.revision === revision) {
    // Verify the private copy, so edits to the cache source cannot change this job's output.
    const cached = join(job, 'cached.mp4');
    const hash = await copyFile(await safe(prior.path), cached)
      .then(() => digest(cached)).catch(() => null);
    signal?.throwIfAborted();
    if (hash === prior.probe.sha256) {
      await verify(safe, state);
      signal?.throwIfAborted();
      const file = await publishFile(safe, cached, project + '/' + src);
      return receipt({ ...structuredClone(prior), ...file, src, cached: true, cachedFrom: prior.renderJobId });
    }
  }
  const space = await statfs(job);
  if (width * height * frames * 4 > space.bavail * space.bsize * 0.8)
    throw Error('临时帧可用磁盘空间不足，请缩短镜头或降低分辨率');
  const report = await executeBlender(runtime, { ...spec, action: 'render', camera: state.cameraCuts ? undefined : camera }, onUpdate);
  const movie = join(job, 'clip.mp4');
  await encode([
    '-framerate',
    String(fps),
    '-start_number',
    '1',
    '-i',
    'shot_%06d.png',
    '-an',
    '-c:v',
    'libx264',
    '-crf',
    '16',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    movie,
  ]);
  // This is a single shot. The user's fixed duration applies only to the final export.
  const duration = frames / fps;
  const probe = await inspectMovie(movie, { width, height, fps, duration, silent: true }, signal);
  if (!probe.ok) throw Error('三维镜头未通过验收 ' + JSON.stringify(probe));
  await verify(safe, state);
  signal?.throwIfAborted();
  const file = await publishFile(safe, movie, project + '/' + src);
  state.rendered = { ok: true, ...report, renderJobId: runtime.renderJobId, revision, camera, src, ...file, duration, fps, frames, probe };
  return receipt(structuredClone(state.rendered));
}

async function verify(safe, state) {
  const { width, height } = await dimensions(safe, state.project);
  if (width !== state.spec.width || height !== state.spec.height)
    throw Error('工程尺寸已变更，请重新 build 和 preview');
  if (
    (await digest(await safe(state.script))) !== state.scriptHash ||
    (await digest(await safe(state.blend))) !== state.revision
  )
    throw Error('脚本或 .blend 已变更，请重新 build 和 preview');
}

export function blenderTool(root) {
  const safe = (path) => workspacePath(root, path);
  const feedback = revisionFeedback();
  const shots = new Map();
  async function execute(runtime, input, signal, onUpdate) {
    const { action, project, shot, script } = input;
    if (action === 'doctor') {
      const report = await executeBlender(runtime, {
        action,
        width: 64,
        height: 64,
        fps: 24,
        frames: 1,
        engine: 'EEVEE',
        samples: 1,
      });
      return receipt({ ok: true, ...report, engine: 'EEVEE' });
    }
    if (
      !/^hf-[a-z0-9][a-z0-9-]{0,60}$/.test(project) ||
      typeof shot !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,39}$/.test(shot)
    )
      throw Error('使用 prepare 返回的完整 project 和英文小写短名 shot');
    const key = project + '/' + shot;
    if (action === 'build') {
      shots.delete(key);
      const spec = await settings(safe, input);
      const staged = join(runtime.job, 'build.py');
      await copyFile(await safe(script), staged);
      const scriptHash = await digest(staged);
      const report = await executeBlender(runtime, { ...spec, action });
      const folder = 'blender/' + key + '/' + runtime.renderJobId;
      const blend = folder + '/' + shot + '.blend';
      const file = join(runtime.job, 'scene.blend');
      const revision = await digest(file);
      await publishFile(safe, file, blend);
      const state = { spec, folder, project, shot, script, scriptHash, revision, blend, buildJobId: runtime.renderJobId,
        camera: report.camera, cameras: report.cameras, cameraCuts: report.cameraCuts };
      await verify(safe, state);
      shots.set(key, state);
      return receipt({
        ok: true,
        ...report,
        project,
        shot,
        ...spec,
        cyclesReason: input.cyclesReason,
        script,
        blend,
        revision,
      });
    }
    const state = shots.get(key);
    if (!state || (input.revision && input.revision !== state.revision))
      throw Error('请先 build 并使用最新 revision');
    await verify(safe, state);
    if (state.assessment?.decision === 'revise') throw Error('已退回修改，请修正后重新 build 和 preview');
    if (action !== 'preview' && !state.preview) throw Error('请先 preview 检查同版三维工程');
    if (['assess', 'render'].includes(action) && !state.trial) throw Error('请先 preview_range 连续试拍');
    if (action === 'assess') {
      const { revision, preview, trial } = state;
      const assessment = await recordAssessment(runtime, safe, state.folder,
        { revision, preview, trial }, input.assessment);
      await feedback.remember(key, safe, input.assessment, trial.sheet, trial.detailFrame, state.detailImage);
      state.assessment = assessment;
      return receipt({ ...assessment, next: assessment.decision === 'pass' ? 'render' : 'build' });
    }
    if (action === 'render' && state.assessment?.decision !== 'pass')
      throw Error('请先 assess 评审同版试拍');
    if (action === 'preview' || action === 'preview_range') {
      state.assessment = state.trial = state.detailImage = undefined;
      if (action === 'preview') state.preview = undefined;
    }
    const staged = join(runtime.job, 'scene.blend');
    await copyFile(await safe(state.blend), staged);
    if ((await digest(staged)) !== state.revision) throw Error('三维工程版本已变更');
    if (action === 'preview') return preview(runtime, safe, state, input);
    if (action === 'preview_range') {
      const detailFrame = input.detailFrame ?? feedback.detailFrame(key, state.spec.frames);
      const result = await previewRange(runtime, safe, state, { ...input, detailFrame }, signal, onUpdate);
      await verify(safe, state);
      await feedback.compare(key, safe, result);
      state.detailImage = result.content.find(block => block.mimeType === 'image/jpeg');
      state.trial = result.details;
      return result;
    }
    if (action === 'render') return render(runtime, safe, state, signal, onUpdate);
    throw Error('无效操作');
  }
  return defineTool({
    name: 'blender',
    label: 'Blender',
    description:
      '按镜头建模。不同 shot 可在同一批并行调用，每次返回独立 renderJobId，合成时按 shot 引用该次返回的 src。doctor 实测环境。build 传完整 project、shot 英文短名、script 工作区相对 .py 路径、frames 总帧数、fps。产品棚拍、普通金属反光和写实镜头优先 EEVEE 16 采样，省略 engine 和 samples 即可。仅关键复杂光照、反射、折射或用户点名时选 CYCLES 并填写 cyclesReason。从空场景运行脚本，自动保存 .blend，尺寸来自工程。preview 按 framesToCheck (从 1 开始) 并排两机位。preview_range 选 camera，写 choice 理由，startFrame、endFrame 连续试拍 2–4 秒，短镜头全段。可指定 detailFrame 用正式采样复核。assess 的 assessment 必填回执 detailFrame 和 risk，结合分区曝光与拼图评审试拍，revise 需重建，pass 后 render 按所选机位渲染同版并返回无声 MP4 的工程相对 src。修改后重新 build。',
    parameters: Type.Object(
      {
        action: Type.Union(['doctor', 'build', 'preview', 'preview_range', 'assess', 'render'].map((v) => Type.Literal(v))),
        project: Type.Optional(Type.String()),
        shot: Type.Optional(Type.String()),
        script: Type.Optional(Type.String()),
        frames: Type.Optional(Type.Integer({ minimum: 1 })),
        fps: Type.Optional(Type.Integer({ minimum: 1, maximum: 120 })),
        engine: Type.Optional(Type.Union([Type.Literal('EEVEE'), Type.Literal('CYCLES')])),
        cyclesReason: Type.Optional(
          Type.String({
            enum: cyclesReasons,
            description:
              '仅 CYCLES 构建必填。indirect_light 多次间接光反弹，multiple_reflections 多层镜面互映，complex_refraction 复杂折射，user_request 用户明确点名 Cycles。',
          }),
        ),
        samples: Type.Optional(
          Type.Integer({ minimum: 1, maximum: 256, description: '正式渲染默认 16。预览自动降低采样。' }),
        ),
        alternate: Type.Optional(Type.String({description: 'preview 第二相机名，默认取另一台'})),
        fixedView: Type.Optional(Type.String({description: '固定视角、延用已选机位时说明依据'})),
        camera: Type.Optional(Type.String({description: '试拍和正式渲染共用的候选相机名'})),
        choice: Type.Optional(Type.String({minLength: 1, maxLength: 600})),
        detailFrame: Type.Optional(Type.Integer({ minimum: 1, description: "正式采样检查帧，可在试拍区间外" })),
        startFrame: Type.Optional(Type.Integer({minimum: 1})),
        endFrame: Type.Optional(Type.Integer({minimum: 1})),
        step: Type.Optional(Type.Integer({minimum: 1, maximum: 4, description: '默认逐帧，粗看可设步长，须整除 fps 和总区间帧数'})),
        longEdge: Type.Optional(Type.Integer({minimum: 2, maximum: 1280, description: '预览长边，与 width 二选一'})),
        width: Type.Optional(Type.Integer({minimum: 2, maximum: 1280})),
        assessment: Type.Optional(assessmentSchema),
        revision: Type.Optional(Type.String()),
        framesToCheck: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, maxItems: 8 })),
      },
      { additionalProperties: false },
    ),
    executionMode: 'parallel',
    async execute(_id, input, signal, onUpdate) {
      const { action, project, shot } = input;
      const renderJobId = randomUUID();
      const identity = { renderJobId, project, shot, action };
      const key = project + '/' + shot;
      const scope = action === 'doctor' ? renderJobId : join(root, key);
      const spec = shots.get(key)?.spec;
      const priority = spec ? spec.frames * spec.samples * (spec.engine === 'CYCLES' ? 8 : 1) : 0;
      const update = (phase, progress) => onUpdate?.({
        content: [], details: { ...identity, phase, ...progress },
      });
      await update('queued');
      return schedule(scope, action, async () => {
        await update('running');
        const result = await withRuntime(signal, false, runtime =>
          execute({ ...runtime, renderJobId }, input, signal, event => update('running', event.details)));
        const buildJobId = action === 'doctor' ? undefined : shots.get(key)?.buildJobId;
        Object.assign(result.details, identity, { buildJobId });
        result.content[0].text = JSON.stringify(result.details);
        return result;
      }, signal, priority);
    },
  });
}
