import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { reviewSignals } from '../src/render/frame-review.js';

test('review measurements respect source order, local motion and holds', () => {
  const gray = Buffer.alloc(160 * 90, 100), bright = Buffer.from(gray);
  for (let i = 45; i < 90; i++) bright.fill(255, i * 160, i * 160 + 40);
  const signals = reviewSignals(Buffer.concat([bright, gray, bright]), [3, 1, 2]);
  assert.deepEqual(signals, [
    { time: 1, shadowPct: 0, highlightPct: 0 },
    { time: 2, shadowPct: 0, highlightPct: 12.5, changedPct: 12.5, boundsPct: [0, 50, 25, 100] },
    { time: 3, shadowPct: 0, highlightPct: 12.5, changedPct: 0 },
  ]);
  assert.throws(() => reviewSignals(gray, [1,2]), /帧数/);
});

test('motion helpers are seekable and clamp endpoints, even on reverse jumps', async () => {
  const window = {}, document = { fonts: { ready: Promise.resolve() } };
  runInNewContext(await readFile(new URL('../src/render/motion-kit.js', import.meta.url), 'utf8'), {window,document});
  const {phase, random, paint} = window.MotionKit;
  assert.deepEqual([-1, 0, 1, 2, 3].map(t => phase(t, 0, 2)), [0, 0, .5, 1, 1]);
  assert.throws(() => phase(1, 0, 0));
  assert.equal(random(123, 7),random(123, 7));
  assert.notEqual(random(123, 8),random(123, 7));
  const times = [];
  paint({to(state, config) {
    for (const t of [2, 1, 2]) {state.t = t; config.onUpdate();}
  }}, 2, t => times.push(t));
  await Promise.resolve();
  assert.deepEqual(times, [0, 2, 1, 2, 2]);
});

test('MotionKit.variant merges nested params safely and fitContain/fitCover preserve aspect ratios', async () => {
  const window = {
    __MOTION_VARIANT__: JSON.parse(
      '{"copy":{"headline":"AURA PRO"},"tags":["新品","旗舰"],"__proto__":{"polluted":true}}',
    ),
  };
  const document = { fonts: { ready: Promise.resolve() } };
  runInNewContext(await readFile(new URL('../src/render/motion-kit.js', import.meta.url), 'utf8'), {
    window,
    document,
  });
  const { variant, fitContain, fitCover, drawImageFit } = window.MotionKit;
  const cfg = variant({
    copy: { headline: 'DEFAULT', cta: '立即探索' },
    palette: { bg: '#10141e', accent: '#ff6b4a' },
    tags: ['旧标签'],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(cfg)), {
    copy: { headline: 'AURA PRO', cta: '立即探索' },
    palette: { bg: '#10141e', accent: '#ff6b4a' },
    tags: ['新品', '旗舰'],
  });
  assert.equal(({}).polluted, undefined);

  const contain = fitContain(600, 1200, 400, 400);
  assert.deepEqual(JSON.parse(JSON.stringify(contain)), { x: 100, y: 0, width: 200, height: 400, scale: 1 / 3 });
  const cover = fitCover(1600, 800, 400, 400);
  assert.deepEqual(JSON.parse(JSON.stringify(cover)), { x: -200, y: 0, width: 800, height: 400, scale: 0.5 });

  const calls = [];
  const ctx = {
    save: () => calls.push('save'),
    beginPath: () => calls.push('beginPath'),
    roundRect: (...args) => calls.push(['roundRect', ...args]),
    clip: () => calls.push('clip'),
    drawImage: (_img, x, y, w, h) => calls.push(['draw', x, y, w, h]),
    restore: () => calls.push('restore'),
  };
  assert.equal(drawImageFit(ctx, { naturalWidth: 600, naturalHeight: 1200 }, { x: 20, y: 30, width: 400, height: 400, radius: 16 }, 'contain'), true);
  assert.deepEqual(calls.find((c) => Array.isArray(c) && c[0] === 'draw'), ['draw', 120, 30, 200, 400]);
});
