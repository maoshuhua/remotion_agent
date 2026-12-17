import assert from 'node:assert/strict';
import test from 'node:test';
import { registerTurnGuard } from '../src/agent/turn-guard.js';
import { reviewTimes } from '../src/render/frame-review.js';

function fixture(prompt = '请制作一支广告视频') {
  const handlers = {};
  registerTurnGuard({on(name, fn) { handlers[name] = fn; }});
  handlers.before_agent_start({prompt});
  let id = 0;
  return {
    send(toolName, input, details = {}, isError = false) {
      const toolCallId = String(++id);
      const blocked = handlers.tool_call({toolName, input, toolCallId});
      if (blocked) return blocked;
      handlers.tool_execution_end({toolCallId, toolName, result:{details}, isError});
    },
    steer(content) { handlers.message_start({message:{role:'user',content:[{type:'text',text:content}]}}); },
    settle() { return handlers.agent_before_settle({outcome:'completed',entries:[],
      context:{llmMessages:[{role:'assistant',stopReason:'stop'}]}})?.entries[0].content; },
  };
}

test('partial delivery of variants only requests the missing export, even across calls', () => {
  const f=fixture();
  f.send('hyperframes',{action:'variants',project:'hf-b'},{variants:[{path:'alpha.mp4'},{path:'beta.mp4'}]});
  f.send('present_files',{},{files:[{status:'success',path:'alpha.mp4'},{status:'error'}]},true);
  const next=f.settle();
  assert.match(next,/beta.mp4/);
  assert.doesNotMatch(next,/alpha.mp4/);
  f.send('present_files',{},{files:[{status:'success',path:'beta.mp4'}]});
  assert.equal(f.settle(),undefined);
});

test('opening times adapt to short videos, keep 16-frame sheets bounded and preserve the end', () => {
  assert.deepEqual(reviewTimes([0],.25,20),[0,.2]);
  assert.deepEqual(reviewTimes([0],.04,24),[0]);
  const timestamps=Array.from({length:16},(_,i)=>i+1);
  const times=reviewTimes(timestamps,17,24);
  assert.equal(times.length,16);
  assert.deepEqual(times.slice(0,3),[0,.5,1]);
  assert.equal(times.at(-1),16);
  assert.equal(timestamps[0],1);
});

test('a reference with a short topic skips optional direction surveys and receives delivery recovery', () => {
  const prompt = '本轮视频参考（素材数据）。\n原片信息\n\n薄荷气泡水';
  const form = 'generate_form_for_info_collection';
  const f = fixture(prompt);
  assert.equal(f.send(form, {allow_skip:true}).block, true);
  assert.equal(f.send(form, {allow_skip:false}), undefined);
  f.send('hyperframes', {action:'prepare'}, {project:'hf-test'});
  assert.match(f.settle(), /尚未通过/);
  const analysis = fixture(prompt.replace('薄荷气泡水','只分析转场'));
  analysis.send('inspect_video', {action:'motion'});
  assert.equal(analysis.settle(),undefined);
  const ongoing = fixture();
  assert.equal(ongoing.send(form, {allow_skip:true}), undefined);
  ongoing.steer(prompt);
  assert.equal(ongoing.send(form, {}).block, true);
});

test('a verified rename of the same export satisfies delivery, a different MP4 does not', () => {
  const sha256 = 'a'.repeat(64);
  for (const identical of [true, false]) {
    const f = fixture();
    f.send('hyperframes', {action:'prepare'}, {project:'hf-mint'});
    f.send('hyperframes', {action:'export',project:'hf-mint'}, {path:'render.mp4',probe:{ok:true,sha256}});
    f.send('media_probe', {path:'mint.mp4'}, {ok:true,sha256:identical ? sha256 : 'b'.repeat(64)});
    f.send('present_files', {}, {files:[{status:'success',path:'mint.mp4'}]});
    if (identical) assert.equal(f.settle(),undefined);
    else assert.match(f.settle(),/render\.mp4/);
  }
});

test('a new reference job cannot substitute a similarly named project or the uploaded clip', () => {
  const f = fixture('本轮视频参考\n\n月升');
  const review = project => f.send('hyperframes',{action:'review',project});
  assert.equal(review('hf-moon-old').block, true);
  for (const path of ['assets/uploads/ref.mov','assets/uploads/.previews/ref.mp4','./hf-moon-old/out/old.mp4'])
    assert.equal(fixture('本轮视频参考\n\n月升').send('present_files',{filepaths:[path]}).block,true);
  assert.equal(review('hf-moon-old').terminate,false);
  assert.equal(review('hf-moon-old').terminate,true);
  f.steer('重新开始');
  f.send('hyperframes',{action:'compose',project:'moon'},{project:'hf-moon-new'},true);
  assert.equal(review('hf-moon-new'),undefined);
  f.steer('改用我指定的 hf-moon-old 工程');
  assert.equal(review('hf-moon-old'),undefined);
});

test('a checked copy satisfies only its own variant, including when the bytes coincide', () => {
  const f = fixture();
  const probe = {ok:true, sha256:'d'.repeat(64)};
  const variants = ['one.mp4','two.mp4'].map(path=>({path, probe}));
  f.send('hyperframes', {action:'variants',project:'hf-same'}, {variants});
  f.send('present_files', {}, {files:[{path:'two.mp4',status:'success'}]});
  const missing = f.settle();
  assert.match(missing, /one\.mp4/);
  assert.doesNotMatch(missing, /two\.mp4/);
  f.send('media_probe', {path:'first.mp4'}, probe);
  f.send('present_files', {}, {files:[{path:'first.mp4',status:'success'}]});
  assert.equal(f.settle(),undefined);
});

test('one approved renamed variant does not trigger delivery of the original path', () => {
  const f = fixture();
  const variants = ['one.mp4','two.mp4'].map((path,i)=>({path, probe:{ok:true,sha256:String(i).repeat(64)}}));
  f.send('hyperframes', {action:'variants',project:'hf-demo'}, {variants});
  f.send('media_probe', {path:'first.mp4'}, variants[0].probe);
  f.send('present_files', {}, {files:[{path:'first.mp4',status:'success'},{path:'two.mp4',status:'success'}]});
  assert.equal(f.settle(),undefined);
});
