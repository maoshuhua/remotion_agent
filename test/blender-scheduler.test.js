import test from 'node:test';
import assert from 'node:assert/strict';
import { blenderScheduler } from '../src/render/blender-scheduler.js';

for (const parallel of [true, false]) {
  test('render admission keeps workspace and final outputs serial, parallel=' + parallel, async () => {
    const run = blenderScheduler(parallel);
    const release = Promise.withResolvers();
    const entered = Promise.withResolvers();
    const events = [];
    const active = run('a', 'render', async () => {
      entered.resolve();
      await release.promise;
      events.push('done');
    });
    await entered.promise;
    const same = run('a', 'preview', () => events.push('same'));
    const full = run('b', 'render', () => events.push('second'));
    const other = run('c', 'preview_range', () => events.push('other'));
    const cancel = new AbortController();
    const stale = run('a', 'doctor', () => events.push('stale'), cancel.signal);
    cancel.abort();
    await assert.rejects(stale, {name:'AbortError'});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events,parallel ? ['other'] : []);
    release.resolve();
    await Promise.all([active, same, full, other]);
    assert.deepEqual(events.sort(), ['done','other','same','second']);
    await assert.rejects(run('a','build',()=>{throw Error('bad script');}),/bad script/);
    assert.equal(await run('a','doctor',()=>true),true);
  });
}
