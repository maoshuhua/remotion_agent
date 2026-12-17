import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createTools } from '../src/tools/tool-registry.js';

const mac = process.platform === 'darwin' && process.arch === 'arm64';

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'motion-3d-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const tools = createTools(root, { generationArgs: { aspectRatio: '16:9', durationMs: 5000 } });
  const call = (name, args, signal, onUpdate) =>
    tools.find((tool) => tool.name === name).execute('test', args, signal, onUpdate);
  const { project } = (await call('hyperframes', { action: 'init', width: 320, height: 180, duration: 5 }))
    .details;
  const shot = (action, args, signal, onUpdate) =>
    call('blender', { action, project, shot: 'box', ...args }, signal, onUpdate);
  return { root, project, shot, call };
}

test(
  'Blender is optional, rejects invalid sources and does not run before build',
  { skip: !mac },
  async (t) => {
    const { root, shot, call } = await fixture(t);
    const previous = process.env.BLENDER_PATH;
    process.env.BLENDER_PATH = join(root, 'missing');
    t.after(() => {
      if (previous === undefined) delete process.env.BLENDER_PATH;
      else process.env.BLENDER_PATH = previous;
    });
    await assert.rejects(shot('doctor'), /BLENDER_PATH/);
    await assert.rejects(shot('doctor', {}, AbortSignal.abort()), /aborted/);
    await assert.rejects(shot('build', { shot: '../over' }), /shot/);
    await assert.rejects(shot('build', { script: '../over.py', frames: 1 }), /script/);
    await assert.rejects(shot('build', { script: 'missing.py', frames: 0 }), /frames/);
    const cycles = { script: 'missing.py', frames: 1, engine: 'CYCLES' };
    await assert.rejects(shot('build', cycles), /cyclesReason/);
    await assert.rejects(shot('build', { ...cycles, cyclesReason: 'photorealistic' }), /cyclesReason/);
    await assert.rejects(
      shot('build', { ...cycles, engine: 'EEVEE', cyclesReason: 'user_request' }),
      /cyclesReason/,
    );
    await symlink(import.meta.filename, join(root, 'unsafe.py'));
    await assert.rejects(shot('build', { script: 'unsafe.py', frames: 1 }), /Links/);
    await assert.rejects(shot('render'), /build/);
    assert.equal(
      (await call('hyperframes', { action: 'init', width: 640, height: 360, duration: 5 })).details.ok,
      true,
    );
  },
);

test(
  'real Blender preserves a reviewed model and validates a short shot independently of the final duration',
  { skip: !mac || !process.env.BLENDER_SMOKE },
  async (t) => {
    const { root, project, shot, call } = await fixture(t);
    const script = project + '/box.py';
    await writeFile(
      join(root, script),
      `import bpy
bpy.ops.mesh.primitive_cube_add()
cube = bpy.context.object
for frame, x in [(1,-1.6),(6,1.6)]:
    cube.location.x=x
    cube.keyframe_insert(data_path="location",frame=frame)
bpy.ops.object.light_add(type="POINT",location=(0,1,4))
bpy.context.object.data.energy=500
bpy.ops.object.camera_add(location=(0,0,8))
scene.camera=bpy.context.object
`,
    );
    const args = { script, frames: 6, fps: 24 };
    assert.equal((await shot('doctor')).details.ok, true);
    const { blend, revision, engine, samples } = (await shot('build', args)).details;
    assert.equal(engine, 'EEVEE');
    assert.equal(samples, 16);
    assert.match(blend, /box\.blend$/);
    await assert.rejects(shot('render'), /preview/);
    await assert.rejects(shot('preview', { revision: 'stale' }), /revision/);
    await assert.rejects(shot('preview', { framesToCheck: [0, 7] }), /帧号/);
    const review = await shot('preview', { revision, framesToCheck: [1, 6] });
    assert.equal(review.content[1].type, 'image');
    const [a, b] = review.details.frames;
    assert.notDeepEqual(await readFile(join(root, a.path)), await readFile(join(root, b.path)));
    await assert.rejects(shot('render'), /preview_range/);
    const range = { startFrame: 1, endFrame: 6, choice: '固定镜头观察方块位移' };
    const trial = await shot('preview_range', range);
    assert.equal(trial.details.probe.actual.frames, 6);
    assert.equal(trial.content[1].type, 'image');
    await assert.rejects(shot('render'), /assess/);
    await shot('assess', { assessment: { ...assessment, detailFrame: 3 } });
    const updates = [];
    const movie = (await shot('render', { revision }, undefined, (event) => updates.push(event.details)))
      .details;
    assert.deepEqual(updates.slice(0, 2).map(u => u.phase), ['queued', 'running']);
    assert.ok(updates.every(u => u.renderJobId === movie.renderJobId && u.shot === 'box'));
    assert.equal(updates.at(-1).frame, 6);
    assert.equal(updates.at(-1).frames, 6);
    assert.equal(movie.probe.ok, true);
    assert.equal(movie.probe.actual.frames, 6);
    assert.equal(movie.duration, 0.25);
    assert.equal(movie.path, project + '/' + movie.src);
    assert.equal((await call('present_files', { filepaths: [movie.path] })).details.success, false);
    const cached = (await shot('render',{revision})).details;
    assert.equal(cached.cached, true);
    assert.equal(cached.cachedFrom, movie.renderJobId);
    assert.notEqual(cached.renderJobId, movie.renderJobId);
    assert.notEqual(cached.path, movie.path);
    assert.equal(cached.path, project + '/' + cached.src);
    // Changing the output invalidates the cache and starts a real cancellable render.
    const original = await readFile(join(root, movie.path));
    await appendFile(join(root, movie.path), 'stale');
    assert.deepEqual(await readFile(join(root, cached.path)), original);
    const stop = new AbortController();
    await assert.rejects(
      shot('render', { revision }, stop.signal, e => { if (e.details.frame) stop.abort(); }),
      /取消|aborted/,
    );
    assert.deepEqual(await readFile(join(root, movie.path)),Buffer.concat([original,Buffer.from('stale')]));
    await writeFile(join(root, movie.path), original);
    await appendFile(join(root, blend), 'changed');
    await assert.rejects(shot('render'), /变更/);
    const second = await shot('build', {
      ...args,
      engine: 'CYCLES',
      cyclesReason: 'user_request',
      samples: 4,
    });
    assert.equal(second.details.engine, 'CYCLES');
    assert.equal(second.details.cyclesReason, 'user_request');
    assert.equal(second.details.samples, 4);
    assert.notEqual(second.details.blend, blend);
    await assert.rejects(shot('render'), /preview/);
    const device = second.details.cyclesDevice;
    if (process.env.BLENDER_CYCLES_DEVICE === 'CPU') assert.equal(device, 'CPU');
    else if (device === 'CPU') assert.ok(second.details.deviceFallback);
    else {
      assert.equal(device, 'METAL');
      assert.ok(second.details.gpuNames.length);
    }
    assert.equal((await shot('preview', { framesToCheck: [1, 6] })).details.cyclesDevice, device);
    assert.equal((await shot('preview_range', range)).details.cyclesDevice, device);
    await appendFile(join(root, script), '\nraise RuntimeError("invalid model")');
    await assert.rejects(shot('preview'), /变更/);
    await assert.rejects(shot('build', args), /invalid model/);
    assert.equal((await readFile(join(root, movie.path))).length, movie.size);
  },
);

const assessment = {
  decision: 'pass', detailFrame: 7, risk: '右侧背光，仍可见轮廓', composition: '方块起点靠左', depth: '背景无干扰', materials: '表面清楚',
  lighting: '轮廓可见', motion: '从左移向右', camera: '固定', narrative: '展示位移', sound: '无声',
};

test('range limits preserve native rate, inclusive endpoints and even dimensions', async () => {
  const { rangeSpec } = await import('../src/render/blender-range.js');
  const spec = { width: 1080, height: 1920, fps: 24, frames: 960 };
  const range = { startFrame: 889, endFrame: 960, width: 960 };
  assert.deepEqual(rangeSpec(spec, range), {
    startFrame: 889, endFrame: 960, step: 1, frames: 72, width: 720, height: 1280, fps: 24,
  });
  for (const change of [{ startFrame: 0 }, { endFrame: 961 }, { startFrame: 958 },
    { startFrame: 500 }, { endFrame: 950.5 }, { width: 751 }, { fps: 30 }, { step: 5 }, { width: undefined, longEdge: 641 }]) {
    assert.throws(() => rangeSpec(spec, { ...range, ...change }));
  }
});

test('two views share timecodes, camera choice and assessment are bound to the exact trial',
  { skip: !mac || !process.env.BLENDER_SMOKE }, async t => {
    const { root, project, shot, call } = await fixture(t);
    const script = project + '/move.py';
    await writeFile(join(root, script), `import bpy
bpy.ops.mesh.primitive_cube_add()
cube = bpy.context.object
m=studio.surface('alloy',(.28,.14,.08),.3,.8,9,(1,8,1),.005,flow=.2,coat=.3)
studio.surface('polished',(.43,.36,.28),.31,.82,155,relief=.00035)
studio.surface('grain',(.38,.42,.46),.29,.84,95,(1,1,5),.00022)
studio.haze(m,12,40,(.28,.37,.52))
cube.data.materials.append(m)
studio.lighting(reflections=True)
studio.softbox((3,4,5),(0,0,0),4,300)
for frame, x in [(1,-1.6),(12,1.6)]:
    cube.location.x=x
    cube.keyframe_insert(data_path="location",frame=frame)
bpy.ops.object.light_add(type="POINT",location=(0,1,4))
bpy.context.object.data.energy=500
bpy.ops.object.camera_add(location=(0,0,8))
scene.camera=bpy.context.object
scene.camera.name="main"
bpy.ops.object.camera_add(location=(0,0,18))
bpy.context.object.name="far"
`);
    const args = { script, frames: 12, fps: 4 };
    await shot('build', args);
    await assert.rejects(shot('preview', { framesToCheck: [1, 1, 2] }), /3 个/);
    const preview = (await shot('preview', { framesToCheck: [4, 8, 11] })).details;
    assert.deepEqual(preview.candidates, ['main', 'far']);
    assert.ok(preview.frames.every(f => Number.isFinite(f.exposure.shadowPct)));
    assert.deepEqual(preview.frames.map(f => f.frame), [4, 4, 8, 8, 11, 11]);
    assert.notDeepEqual(await readFile(join(root, preview.frames[0].path)),
      await readFile(join(root, preview.frames[1].path)));
    const range = { startFrame: 4, endFrame: 11, camera: 'far', choice: '远景能看见完整轨迹' };
    await assert.rejects(shot('preview_range', { ...range, camera: 'missing' }), /camera/);
    const updates = [];
    const trial = (await shot('preview_range', range, undefined, event => updates.push(event.details))).details;
    assert.equal(trial.samples[0].time, .75);
    assert.equal(trial.samples.at(-1).time, 2.5);
    assert.deepEqual(updates.at(-1), {
      renderJobId: trial.renderJobId, project, shot: 'box', action: 'preview_range',
      phase: 'running', frame: 8, frames: 8,
    });
    assert.equal(trial.probe.actual.frames, 8);
    assert.equal((await call('present_files', { filepaths: [trial.path] })).details.success, false);
    await assert.rejects(shot('assess', { assessment: { ...assessment, motion: ' ' } }), /motion/);
    assert.equal(trial.detailFrame, 7);
    assert.equal(trial.lighting.eeveeRayTracing, true);
    assert.equal(trial.lighting.viewTransform, 'AgX');
    assert.equal(trial.lighting.lightObjects, 3);
    assert.ok(trial.exposure.tiles.some(([lo, hi]) => hi > lo));
    assert.equal((await readFile(join(root, trial.detail.path))).readUInt32BE(16), 320);
    await assert.rejects(shot('assess', { assessment: { ...assessment, detailFrame: 1 } }), /detailFrame/);
    await assert.rejects(shot('assess', { assessment: { ...assessment, risk: ' ' } }), /risk/);
    const saved = (await shot('assess', { assessment })).details;
    const record = JSON.parse(await readFile(join(root, saved.path)));
    assert.equal(record.trial.path, trial.path);
    assert.equal(record.preview.sheet, preview.sheet);
    const movie = (await shot('render')).details;
    assert.equal(movie.camera, 'far');
    assert.equal(movie.probe.actual.frames, 12);
    const sparse = (await shot('preview_range', { ...range, step: 2, longEdge: 160 })).details;
    assert.equal(sparse.probe.actual.frames, 4);
    assert.equal(sparse.probe.actual.duration, 2);
    assert.equal(sparse.probe.actual.width, 160);
    assert.deepEqual(sparse.samples.map(s => s.frame), [4, 6, 8, 10]);
    await assert.rejects(shot('render'), /assess/);
    await assert.rejects(shot('assess', { assessment: { ...assessment, decision: 'revise' } }), /fixes/);
    await shot('assess', { assessment: { ...assessment, decision: 'revise', fixes: '提高主体亮度' } });
    await assert.rejects(shot('render'), /退回/);
    await assert.rejects(shot('assess', { assessment }), /退回/);
    await shot('build', args);
    await assert.rejects(shot('assess', { assessment }), /preview/);
    await shot('preview', { framesToCheck: [4, 8, 11] });
    const revised = await shot('preview_range', { ...range, startFrame: 1, endFrame: 8 });
    assert.equal(revised.details.detailFrame, 7);
    assert.equal(revised.details.previous.sameFrame, true);
    assert.deepEqual(revised.content.slice(1).map(b => b.mimeType),
      ['image/png', 'image/jpeg', 'image/png', 'image/jpeg']);
  });

test('exposure map finds local clipping masked by the backdrop', async () => {
  const { exposureMap } = await import('../src/render/exposure.js');
  const pixels = Buffer.alloc(160 * 90, 127);
  for (let y = 0; y < 10; y++) {
    pixels.fill(255, y * 160, y * 160 + 30);
    pixels.fill(0, y * 160 + 130, y * 160 + 160);
  }
  const map = exposureMap(pixels);
  assert.equal(map.p05, map.p95);
  assert.deepEqual(map.tiles[0], [127, 255, 0, 25]);
  assert.deepEqual(map.tiles[3], [0, 127, 25, 0]);
  assert.deepEqual(map.tiles[11], [127, 127, 0, 0]);
});

test('only newly completed render frames renew the default inactivity deadline', async () => {
  const { progressOutput } = await import('../src/render/blender-runtime.js');
  const messages = [];
  const step = progressOutput(12, m => messages.push(m.details.frame));
  assert.equal(step('transient output\nMOTION_FR'), false);
  assert.equal(step('AME=1\nMOTION_FRAME=4\n'), true);
  assert.equal(step('MOTION_FRAME=4\nMOTION_FRAME=3\nMOTION_FRAME=50\n'), false);
  assert.equal(step('MOTION_FRAME=5\n'), true);
  assert.equal(step('MOTION_FRAME=12\n'), true);
  assert.equal(step('MOTION_FRAME=12\n'), false);
  assert.equal(messages.at(-1), 12);
});

test('parallel shots in one Blender project retain independent progress and output histories',
  { skip: !mac || !process.env.BLENDER_SMOKE }, async t => {
    const { root, project, shot } = await fixture(t);
    const names = ['left', 'right'];
    const counts = [4, 6];
    const ids = new Set();
    const active = new Set();
    let peak = 0;
    async function run(i, action, args = {}) {
      const updates = [];
      const result = await shot(action, { shot: names[i], ...args }, undefined, ({details}) => {
        updates.push(details);
        if (action === 'render' && details.phase === 'running') {
          active.add(details.renderJobId);
          peak = Math.max(peak, active.size);
        }
      });
      const d = result.details;
      active.delete(d.renderJobId);
      assert.ok(d.renderJobId && !ids.has(d.renderJobId));
      ids.add(d.renderJobId);
      assert.equal(JSON.parse(result.content[0].text).renderJobId, d.renderJobId);
      assert.ok(updates.every(u => u.renderJobId === d.renderJobId && u.shot === names[i] && u.project === project));
      assert.equal(updates[0].phase, 'queued');
      assert.equal(updates[1].phase, 'running');
      assert.ok((d.path || d.blend || d.sheet).includes(d.renderJobId));
      if (action === 'render' && !d.cached) {
        assert.equal(updates.at(-1).frame, counts[i]);
        assert.equal(d.probe.actual.frames, counts[i]);
      }
      return d;
    }
    const builds = await Promise.all(names.map(async (name, i) => {
      const script = project + '/' + name + '.py';
      await writeFile(join(root, script), `import bpy
bpy.ops.mesh.primitive_cube_add(location=(${i ? 1 : -1},0,0))
bpy.ops.object.light_add(type="POINT",location=(0,1,4))
bpy.context.object.data.energy=500
bpy.ops.object.camera_add(location=(0,0,8))
scene.camera=bpy.context.object
`);
      const build = await run(i, 'build', { script, frames: counts[i], fps: 24, samples: 1 });
      await run(i, 'preview', { framesToCheck: [1] });
      const trial = await run(i, 'preview_range', { startFrame: 1, endFrame: counts[i], choice: '固定机位' });
      await run(i, 'assess', { assessment: { ...assessment, detailFrame: trial.detailFrame } });
      return build;
    }));
    const movies = await Promise.all(builds.map((b,i) => run(i, 'render', {revision:b.revision})));
    const { availableParallelism, totalmem } = await import('node:os');
    if (availableParallelism() >= 10 && totalmem() >= 24 * 1024 ** 3) assert.equal(peak, 2);
    assert.notEqual(movies[0].probe.sha256, movies[1].probe.sha256);
    for (const [i, d] of movies.entries()) {
      assert.equal(d.buildJobId, builds[i].renderJobId);
      assert.equal(d.path, project + '/' + d.src);
    }
    peak = 0;
    const copies = await Promise.all([run(0,'render'), run(0,'render')]);
    assert.equal(peak, 1);
    assert.equal(new Set([...movies, ...copies].map(m => m.path)).size, 4);
    assert.ok(copies.every(m => m.cachedFrom === movies[0].renderJobId));
  });
