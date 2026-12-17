import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile, appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {withRuntime} from '../src/render/render-runtime.js';
import {createTools} from '../src/tools/tool-registry.js';

const mac = process.platform === 'darwin' && process.arch === 'arm64';
const expected = {width:1920, height:1080, duration:8, fps:30, silent:true};
async function fixture(t, generationArgs) {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'motion-test-'));
  t.after(() => rm(dir, {recursive:true,force:true}));
  const tools = new Map(createTools(dir, {generationArgs}).map(tool => [tool.name, tool]));
  const call = async (tool, args, signal) => (await tools.get(tool).execute('test', args, signal)).details;
  return {dir, call, tools, hf: (action, args = {}) => call('hyperframes', {action,...args})};
}

test('render tools reject non-workspace targets, cancellation and empty movies', async t => {
  const {dir, call, hf} = await fixture(t);
  await assert.rejects(hf('check', {project:'../x'}), /project/);
  await assert.rejects(call('media_probe', {path:'../output.mp4'}), /outside/);
  await writeFile(join(dir,'empty.mp4'),'');
  await assert.rejects(call('media_probe', {path:'empty.mp4'}), /为空/);
  await assert.rejects(call('hyperframes', {action:'doctor'}, AbortSignal.abort()), /aborted/);
});

test('init works without a browser and rejects invalid geometry before creating files', async t => {
  const {dir,hf} = await fixture(t);
  await assert.rejects(hf('init',{width:721}), /偶数/);
  await assert.rejects(hf('init',{duration:Infinity}), /时长/);
  await assert.rejects(hf('init',{project:'../other'}));
  const {entry} = await hf('init',{width:720,height:1280,duration:2.5});
  const html = await readFile(join(dir,entry),'utf8');
  assert.match(html,/data-duration="2.5" data-width="720" data-height="1280"/);
  assert.match(html,/window.__timelines.main = tl/);
});

test('real media probe compares MP4 and WebM streams, invalidates stale delivery and rejects corrupt input', {skip:!mac}, async t => {
  const {dir, call} = await fixture(t);
  const path = 'hf-test/out/output.mp4';
  const file = join(dir,path);
  await mkdir(join(dir,'hf-test/out'), {recursive:true});
  const present = () => call('present_files', {filepaths:[path]});
  const probe = (args={}) => call('media_probe', {path,...expected,...args});
  // Produce both containers locally so the test never depends on archived user videos.
  async function sample(name, codec) {
    await withRuntime(undefined, false, async ({job, encode}) => {
      const output = join(job, name);
      await encode(['-f', 'lavfi', '-i', 'color=c=blue:s=1920x1080:r=30:d=8',
        '-c:v', codec, '-threads', '2', '-pix_fmt', 'yuv420p', output]);
      await copyFile(output, file);
    });
  }
  await sample('valid.mp4', 'libx264');
  assert.equal((await present()).success,false);
  assert.equal((await probe({fps:24})).checks.fps,false);
  assert.equal((await probe({silent:false})).checks.audio,false);
  assert.equal((await probe()).ok,true);
  assert.equal((await present()).success,true);
  await sample('disguised.webm', 'libvpx');
  assert.equal((await present()).success,false);
  const bad = await probe();
  assert.equal(bad.checks.container,false);
  assert.equal(bad.checks.video,false);
  await writeFile(file,'bad data');
  await assert.rejects(probe());
});

test('offline HyperFrames smoke checks preview, render, revision guard and symlinks', {skip:!mac || !process.env.HF_SMOKE}, async t => {
  const {dir, call, hf} = await fixture(t, {aspectRatio:'16:9',durationMs:5000});
  assert.equal((await hf('doctor')).ok,true);
  const spec = {width:640,height:360,duration:5,fps:30,silent:true};
  const {project,entry} = await hf('init',{project:'test',width:640,height:360,duration:5});
  const file = join(dir,entry);
  const html = (await readFile(file,'utf8'))
    .replace('<!-- scene -->','<div class="clip" data-start="0" data-duration="5" data-track-index="0" id="box" style="width:120px;height:120px;background:blue"></div>')
    .replace('// animation', 'tl.to("#box", {x:500, duration:5, ease:"none"}, 0);');
  assert.match(html,/src="gsap.min.js"/);
  assert.doesNotMatch(html,/https?:|SKILL/);
  await writeFile(file,html);
  await assert.rejects(hf('render',{project}), /check/);
  assert.equal((await hf('check',{project})).ok,true);
  await assert.rejects(hf('render',{project}), /snapshot/);
  const shot = await hf('snapshot',{project,timestamps:[0,0.5]});
  assert.equal(shot.sheetSize, (await readFile(join(dir,shot.sheet))).length);
  const images = await Promise.all(shot.frames.map(frame => readFile(join(dir,frame.path))));
  assert.deepEqual(shot.frames.map(frame => frame.size), images.map(image => image.length));
  assert.deepEqual(shot.frames.map(frame => frame.time), [0,0.5]);
  assert.notDeepEqual(images[0],images[1]);
  await hf('assess', {project, assessment});
  const movie = await hf('render',{project});
  assert.equal((await call('media_probe',{...spec,path:movie.path})).ok,true);
  const deliver = () => call('present_files',{filepaths:[movie.path]});
  assert.equal((await deliver()).success,true);
  await appendFile(file,'<!-- change -->');
  assert.equal((await deliver()).success,false);
  await assert.rejects(hf('render',{project}),/check/);
  await symlink(file,join(dir,project,'link'));
  await assert.rejects(hf('check',{project}), /链接/);
});

test('video settings enforce only fixed fields at init and probe, including copied MP4 files', async t => {
  const args = {aspectRatio:'9:16', durationMs:17000};
  const {dir, call, hf} = await fixture(t, args);
  const spec = {width:720, height:1280, duration:17};
  await assert.rejects(hf('init', {duration:17}), /width/);
  await assert.rejects(hf('init', {...spec, width:1280}), /9:16/);
  await assert.rejects(hf('init', {...spec, duration:15}), /17 秒/);
  const {entry} = await hf('init', spec);
  assert.match(await readFile(join(dir, entry), 'utf8'), /data-duration="17" data-width="720" data-height="1280"/);
  const path = 'copy.mp4';
  await writeFile(join(dir,path), 'unverified');
  await assert.rejects(call('media_probe', {path, ...spec, duration:12}), /17 秒/);
  await assert.rejects(call('media_probe', {path, ...spec, height:720}), /9:16/);
  assert.equal((await call('present_files', {filepaths:[path]})).success, false);
  const ratioOnly = await fixture(t, {...args, durationMs:-1});
  assert.equal((await ratioOnly.hf('init', {...spec, duration:6.5})).duration, 6.5);
  const durationOnly = await fixture(t, {...args, aspectRatio:'auto'});
  assert.equal((await durationOnly.hf('init', {...spec, width:1280})).width, 1280);
});

test('combined workflow returns inline review, enforces revision and probes before delivery', {skip:!mac || !process.env.HF_SMOKE}, async t=>{
  const {dir,hf,call,tools} = await fixture(t);
  const spec = {width:640,height:360,duration:3,fps:30,silent:true};
  const {project,entry,html} = await hf('prepare',{...spec,project:'combo'});
  assert.match(html,/MotionSC/);
  await writeFile(join(dir,entry),html.replace('<!-- scene -->','<div id="test" style="width:80px;height:80px;background:red"></div>').replace('// animation','tl.to("#test",{x:400,duration:3},0);'));
  await assert.rejects(hf('export',{project,...spec}),/check/);
  // Use the same tool instance so review receipts survive.
  const response = await tools.get('hyperframes').execute('review',{action:'review',project,timestamps:[0,1,2]});
  assert.equal(response.content[1].type,'image');
  assert.ok(response.content[1].data.startsWith('iVBOR'));
  const shot = response.details;
  assert.equal(shot.ok,true,JSON.stringify(shot));
  assert.equal(shot.frames.length,4);
  await assert.rejects(hf('export', { project, ...spec }), /assess/);
  await assert.rejects(hf('assess', { project, assessment: { ...assessment, motion: '' } }), /motion/);
  assert.deepEqual(shot.signals.map(s => s.time), [0,0.5,1,2]);
  assert.ok(shot.signals[1].changedPct > 0);
  await assert.rejects(hf('export',{project,...spec,assessment:{...assessment,decision:'revise',fixes:'fix'}}), /退回/);
  await assert.rejects(hf('export',{project,...spec,assessment:{...assessment,lighting:''}}), /lighting/);
  const movie = await hf('export',{project,...spec,assessment});
  assert.equal(movie.probe.decoded,true);
  assert.equal((await hf('export',{project,...spec})).cached,true);
  assert.equal(movie.ok,true);
  const deliver = ()=>call('present_files',{filepaths:[movie.path]});
  assert.equal((await deliver()).success,true);
  const revise = await hf('assess',{project,assessment:{...assessment,decision:'revise',fixes:'提高色彩对比度'}});
  assert.equal(revise.next,'repair');
  await assert.rejects(hf('export',{project,...spec}),/退回/);
  assert.equal((await deliver()).success,false);
  await appendFile(join(dir,entry),'<!-- changed -->');
  await assert.rejects(hf('export',{project,...spec}),/check/);
  assert.equal((await deliver()).success,false);
});

const assessment = {
  decision: 'pass', composition: '方块起点靠左', depth: '背景无干扰', materials: '表面清楚',
  lighting: '轮廓可见', motion: '从左移向右', camera: '固定', narrative: '展示位移', sound: '无声',
};

test('compose keeps the timeline contract and verifies vertical motion before inline export',
  {skip: !mac || !process.env.HF_SMOKE}, async t => {
    const {dir,hf,call} = await fixture(t,{aspectRatio:'9:16',durationMs:2000});
    const spec = {width:360,height:640,duration:2,fps:24,silent:true};
    const composition = {
      css:'canvas{background:#153555}',
      markup:'<canvas width="360" height="640"></canvas>',
      animation:`const c=document.querySelector('canvas').getContext('2d');
const at=MotionKit.route('M40 60L320 580');
MotionKit.paint(tl,2,t=>{const p=at(t/2);c.clearRect(0,0,360,640);
c.fillStyle='orange';c.fillRect(p.x-30,p.y-30,60,60)});`,
    };
    const args = { ...spec,project:'vertical',timestamps:[0,.5,1,1.9],composition };
    await assert.rejects(hf('compose',{...args,timestamps:[2]}), /抽帧/);
    await assert.rejects(hf('review',args),/compose/);
    const shot=await hf('compose',args);
    assert.equal(shot.ok,true,JSON.stringify(shot));
    assert.match(await readFile(join(dir,shot.entry),'utf8'),/window.__timelines.main = tl/);
    assert.equal(shot.columns,4);
    assert.ok(shot.signals.slice(1).every(s=>s.changedPct>0));
    const project=shot.project;
    const movie=await hf('export',{project,...spec,assessment});
    assert.equal(movie.probe.actual.audio,0);
    assert.equal(movie.probe.actual.frames,48);
    await appendFile(join(dir,shot.entry),'<!-- newer edit -->');
    await assert.rejects(hf('export',{project,...spec,assessment}),/check/);
    assert.equal((await call('present_files',{filepaths:[movie.path]})).success,false);
  });

test('unchecked visuals can be sent back, but can never pass or render',
  {skip: !mac || !process.env.HF_SMOKE}, async t => {
    const {dir,hf} = await fixture(t);
    const {project,entry} = await hf('init',{project:'draft',width:640,height:360,duration:2});
    const html = await readFile(join(dir,entry),'utf8');
    const colored = html.replace('<!-- scene -->','<div class="swatch" style="background:blue;width:120px;height:120px"></div>');
    await writeFile(join(dir,entry),colored);
    const shot = await hf('snapshot',{project,timestamps:[0,1]});
    assert.equal(shot.next,'check');
    await assert.rejects(hf('assess',{project,assessment}),/check/);
    const returned = await hf('assess',{project,assessment:{...assessment,decision:'revise',fixes:'提高明度'}});
    assert.equal(returned.next,'repair');
    assert.equal(JSON.parse(await readFile(join(dir,returned.path))).checked,false);
    await assert.rejects(hf('render',{project}),/退回/);
    await writeFile(join(dir,entry),colored.replace('background:blue','background:cyan'));
    const fixed=await hf('snapshot',{project,timestamps:[0,1]});
    assert.equal(fixed.previous.available,true);
    assert.equal(fixed.previous.fixes,'提高明度');
    await assert.rejects(hf('render',{project}),/check/);
  });

test('prepare_assets extracts uploaded image orientation, alpha channel and hex palette', {skip: !mac}, async t => {
  const {dir, call} = await fixture(t);
  await withRuntime(undefined, false, async ({job, encode}) => {
    const out = join(job, 'cutout.png');
    await encode([
      '-f', 'lavfi', '-i', 'color=c=0xff5533@0.0:s=120x240:d=0.1,format=rgba',
      '-vf', 'drawbox=20:30:80:180:0x22ccaa@1.0:t=fill',
      '-frames:v', '1', out,
    ]);
    await copyFile(out, join(dir, 'upload.png'));
  });
  const res = await call('prepare_assets', {files: [{path: 'upload.png', target: 'copied/product.png'}]});
  assert.equal(res[0].target, 'copied/product.png');
  assert.equal(res[0].imageMeta.width, 120);
  assert.equal(res[0].imageMeta.height, 240);
  assert.equal(res[0].imageMeta.orientation, 'portrait');
  assert.equal(res[0].imageMeta.hasAlpha, true);
  assert.ok(res[0].imageMeta.palette.length >= 1);
});

test('variants validates inputs and batch-renders A/B parameterized videos with aligned comparison sheet',
  {skip: !mac || !process.env.HF_SMOKE}, async t => {
    const {dir, hf, call, tools} = await fixture(t);
    const spec = {width: 480, height: 270, duration: 2, fps: 24, silent: true};
    const composition = {
      css: 'canvas{display:block}',
      markup: '<canvas width="480" height="270"></canvas>',
      animation: `const ctx = document.querySelector('canvas').getContext('2d');
const cfg = MotionKit.variant({
  bg: '#141b2d',
  accent: '#ff6b4a',
  hookStyle: 'slide',
  title: 'AERO',
});
MotionKit.paint(tl, 2, t => {
  ctx.fillStyle = cfg.bg;
  ctx.fillRect(0, 0, 480, 270);
  const p = MotionKit.phase(t, 0, 1.4);
  const x = cfg.hookStyle === 'zoom' ? 190 : 40 + 300 * p;
  const size = cfg.hookStyle === 'zoom' ? 40 + 90 * p : 90;
  ctx.fillStyle = cfg.accent;
  ctx.fillRect(x, 85, size, size);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px MotionSC, sans-serif';
  ctx.fillText(cfg.title, 40, 56);
});`,
    };
    const composed = await hf('compose', {...spec, project: 'abtest', timestamps: [0, 0.7, 1.8], composition});
    assert.equal(composed.ok, true);
    const {project, entry} = composed;

    await assert.rejects(hf('check', {project, variants: [{id: 'A', label: 'A', params: {}}]}), /variants/);
    await assert.rejects(hf('variants', {
      ...spec, project,
      variants: [
        {id: 'A', label: 'A', params: {}},
        {id: 'A', label: 'Dup', params: {}},
      ],
    }), /重复/);

    const batchResp = await tools.get('hyperframes').execute('ab', {
      action: 'variants',
      project,
      ...spec,
      assessment,
      timestamps: [0.2, 1.0, 1.8],
      variants: [
        {
          id: 'A',
          label: '卖点直击版',
          summary: '暖橙滑入钩子 + 深蓝底色',
          params: {bg: '#101a30', accent: '#ff6b4a', hookStyle: 'slide', title: 'AERO PRO'},
        },
        {
          id: 'B',
          label: '视觉悬念版',
          summary: '青绿缩放钩子 + 暖炭底色',
          params: {bg: '#261822', accent: '#20e3b2', hookStyle: 'zoom', title: 'PURE SILENCE'},
        },
      ],
    });
    const batch = batchResp.details;
    assert.equal(batch.ok, true, JSON.stringify(batch));
    assert.equal(batch.variants.length, 2);
    assert.ok(batch.sheet);
    assert.equal(batchResp.content[1].type, 'image');
    assert.ok(batch.abComparison.overallDiff > 10);
    assert.ok(batch.abComparison.openingDiff > 10);

    const delivered = await call('present_files', {
      filepaths: batch.variants.map(v => v.path),
    });
    assert.equal(delivered.success, true);
    assert.deepEqual(delivered.files.map(f => f.variant), [
      {id: 'A', label: '卖点直击版', summary: '暖橙滑入钩子 + 深蓝底色'},
      {id: 'B', label: '视觉悬念版', summary: '青绿缩放钩子 + 暖炭底色'},
    ]);

    // Modifying the base project invalidates previously rendered variants until re-reviewed.
    await appendFile(join(dir, entry), '<!-- base changed -->');
    const stale = await call('present_files', {filepaths: batch.variants.map(v => v.path)});
    assert.equal(stale.success, false);
  });

test('automatic settings require an approved MP4 everywhere and reject a silent AAC stream', {skip:!mac}, async t=>{
  const {dir,call}=await fixture(t,{aspectRatio:'auto',durationMs:-1});
  const path='external.MP4';
  const file=join(dir,path);
  const present=()=>call('present_files',{filepaths:[path]});
  await writeFile(file,'placeholder');
  assert.equal((await present()).success,false);
  const probe=()=>call('media_probe',{path,width:320,height:180,duration:1,fps:24,silent:false});
  for (const audio of ['anullsrc=r=48000:cl=stereo','sine=frequency=600:sample_rate=48000']) {
    await withRuntime(undefined,false,async({job,encode})=>{
      const out=join(job,'sample.mp4');
      await encode(['-f','lavfi','-i','color=c=blue:s=320x180:r=24:d=1','-f','lavfi','-i',audio,
        '-t','1','-c:v','libx264','-c:a','aac',out]);
      await copyFile(out,file);
    });
    const report=await probe();
    assert.equal(report.checks.audio,true);
    assert.equal(report.checks.audioSignal,audio.startsWith('sine'),JSON.stringify(report));
    assert.equal((await present()).success,report.ok);
  }
  await appendFile(file,'changed');
  assert.equal((await present()).success,false);
});
