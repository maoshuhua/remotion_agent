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
  assert.equal(shot.frames.length,3);
  const movie = await hf('export',{project,...spec});
  assert.equal(movie.probe.decoded,true);
  assert.equal((await hf('export',{project,...spec})).cached,true);
  assert.equal(movie.ok,true);
  const deliver = ()=>call('present_files',{filepaths:[movie.path]});
  assert.equal((await deliver()).success,true);
  await appendFile(join(dir,entry),'<!-- changed -->');
  await assert.rejects(hf('export',{project,...spec}),/check/);
  assert.equal((await deliver()).success,false);
});
