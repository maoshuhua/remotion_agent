import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { isVideoAttachment } from '../src/shared/video-uploads.js';
import { parseTurn } from '../src/http/chat-request.js';
import { inspectVideo } from '../src/tools/inspect-video.js';
import { videoRuntime } from '../src/render/reference-video.js';

const available = process.platform === 'darwin' && process.arch === 'arm64';
const id = 'b3201815-0b5f-480d-8d94-028442b230e7';

test('video attachments remain distinguishable during upload, retry and history edits', () => {
  for (const item of [{file:{name:'test.MOV'}}, {file:{name:'a.mp4'},error:'retry'}, {id,name:'a.MP4'},
    {id,name:'legacy.mov',mode:'recreate'}]) assert.equal(isVideoAttachment(item), true);
  for (const item of [{name:'a.mp4.png'}, {file:{name:'a.jpg'}}, 'data:image/png;base64,YWJj'])
    assert.equal(isVideoAttachment(item), false);
});

test('one verified video ID suffices, legacy modes cannot override the prompt', () => {
  const parse = (videos, vision = true) => parseTurn({ text: 'x', videos }, { vision });
  const ref = { id };
  assert.deepEqual(parse([ref]).videos, [ref]);
  for (const videos of [
    null,
    {},
    [null],
    [{}],
    [{ id, mode: null }],
    [{ ...ref, id: '../src' }],
    [{ id, mode: 'toString' }],
    [ref, ref],
  ])
    assert.throws(() => parse(videos), { status: 400 });
  assert.throws(() => parse([ref], false), { status: 400 });
  for (const mode of ['recreate', 'generalize', 'ab', 'style']) {
    assert.deepEqual(parse([{ id, mode, path: "../bad.mov" }]).videos, [ref]);
  }
});

test(
  'inspect_video measures actual frames, colour regions, sound, changes, and renders aligned comparisons',
  { skip: !available },
  async () => {
    await videoRuntime(null, async ({ job, encode }) => {
      const path = 'source.mov';
      await encode([
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=96x144:r=12:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        '-vf',
        "drawbox=0:0:96:144:blue:t=fill:enable='gte(t,1)'",
        '-c:v',
        'libx264',
        '-c:a',
        'aac',
        join(job, path),
      ]);
      const tool = inspectVideo(job);
      const run = (action, options = {}) => tool.execute('id', { path, action, ...options });
      const { info } = (await run('probe')).details;
      assert.equal(info.width, 96);
      assert.equal(info.audio, true);
      assert.equal((await run('audio')).details.sound.audio, true);
      const motion = (await run('motion', { count: 4 })).details.motion;
      assert.equal(motion.rows.length, 4);
      assert.equal(motion.changes[0][0], 1);
      assert.ok(motion.changes[0][1] > 130);
      assert.ok((await run('palette')).details.palette.length >= 2);
      assert.equal((await run('cuts')).details.changePeaksSecondsAndRgbMae[0][0], 1);
      const result = await run('frames', { timestamps: [0, 1.25, 1.25, 1.75] });
      assert.deepEqual(result.details.reference.times, [0, 1.25, 1.75]);
      assert.ok(result.content[1].data.startsWith('/9j/'));
      const compared = await run('compare', { target: path, start: 0.5, end: 1.5, count: 4 });
      assert.equal(compared.content.length, 3);
      assert.ok(compared.details.worst.every(([, d]) => d === 0));
      assert.deepEqual(compared.details.target.times, compared.details.reference.times);
      assert.equal(compared.details.generalization.rhythmScore, 1);

      const bpRes = await run('blueprint');
      const bp = bpRes.details.blueprint;
      assert.equal(bp.segments.length, 2);
      assert.equal(bp.segments[0].start, 0);
      assert.equal(bp.segments[1].start, 1);
      assert.ok(bp.colorRoles.background.startsWith('#'));
      assert.ok(bp.suggestedSlots.some((s) => s.key === 'heroImage'));
      assert.ok(bpRes.content[1].data.startsWith('/9j/'));

      const generalizedPath = 'generalized.mov';
      await encode([
        '-f',
        'lavfi',
        '-i',
        'color=c=darkgreen:s=96x144:r=12:d=2',
        '-vf',
        "drawbox=0:0:96:144:gold:t=fill:enable='gte(t,1)'",
        '-c:v',
        'libx264',
        join(job, generalizedPath),
      ]);
      const genCompare = await run('compare', { target: generalizedPath, count: 6 });
      assert.ok(genCompare.details.generalization.overallDiff > 40);
      assert.ok(genCompare.details.generalization.rhythmScore >= 0.85);
      assert.equal(genCompare.details.generalization.peakAlignment.matchedPeaks, 1);

      await assert.rejects(run('compare', { target: '../escape.mov' }), /outside/);
      await assert.rejects(run('frames', { timestamps: [3] }), /时间点/);
      await assert.rejects(run('motion', { start: 1, end: 0 }), /起止/);
      await assert.rejects(run('probe', { path: '../secret.mp4' }), /outside/);
    });
  },
);
