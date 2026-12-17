import assert from 'node:assert/strict';
import test from 'node:test';
import { registerTurnGuard } from '../src/agent/turn-guard.js';
import { reviewTimes } from '../src/render/frame-review.js';

function fixture() {
  const handlers = {};
  registerTurnGuard({on(name, fn) { handlers[name] = fn; }});
  handlers.before_agent_start();
  let id = 0;
  return {
    send(toolName, input, details = {}, isError = false) {
      const toolCallId = String(++id);
      handlers.tool_call({toolName, input, toolCallId});
      handlers.tool_execution_end({toolCallId, toolName, result:{details}, isError});
    },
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
