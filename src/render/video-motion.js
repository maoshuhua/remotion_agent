// Use colour populations for design tokens, connected regions for flat graphics,
// temporal RGB differences for sudden changes. These are measurements, not object IDs.
const round = (n) => +n.toFixed(4);
const toHex = (c) => '#' + c.map((n) => n.toString(16).padStart(2, '0')).join('');
const lum = ([r, g, b]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

export function difference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return round(sum / a.length);
}

function palette(frames, stride = 9) {
  const bins = new Map();
  for (const frame of frames) {
    for (let i = 0; i + 2 < frame.length; i += stride) {
      const r = frame[i],
        g = frame[i + 1],
        b = frame[i + 2];
      const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
      let bin = bins.get(key);
      if (!bin) bins.set(key, (bin = [0, 0, 0, 0]));
      bin[0] += r;
      bin[1] += g;
      bin[2] += b;
      bin[3]++;
    }
  }
  const colors = [];
  for (const bin of [...bins.values()].sort((a, b) => b[3] - a[3])) {
    const color = bin.slice(0, 3).map((n) => Math.round(n / bin[3]));
    if (colors.every((c) => Math.hypot(...c.map((n, i) => n - color[i])) > 48)) colors.push(color);
    if (colors.length === 7 || bin[3] < frames.length * 3) break;
  }
  return colors;
}

export function extractHexPalette(rgbBuffer, maxColors = 5) {
  if (!rgbBuffer?.length) return [];
  return palette([rgbBuffer], 3).slice(0, maxColors).map(toHex);
}

function inferColorRoles(frames, rgb, w, h) {
  if (!rgb.length) return { background: '#000000', primary: '#ffffff', secondary: '#cccccc', accent: '#ffffff' };
  const borderHits = new Float64Array(rgb.length);
  const innerHits = new Float64Array(rgb.length);
  const step = Math.max(1, Math.floor(frames.length / 24));
  for (let f = 0; f < frames.length; f += step) {
    const frame = frames[f];
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const idx = (y * w + x) * 3;
        let best = Infinity,
          pick = 0;
        for (let k = 0; k < rgb.length; k++) {
          const c = rgb[k];
          const d = (frame[idx] - c[0]) ** 2 + (frame[idx + 1] - c[1]) ** 2 + (frame[idx + 2] - c[2]) ** 2;
          if (d < best) {
            best = d;
            pick = k;
          }
        }
        const isBorder = x < 12 || x >= w - 12 || y < 8 || y >= h - 8;
        if (isBorder) borderHits[pick]++;
        else innerHits[pick]++;
      }
    }
  }
  let bgIdx = 0;
  for (let k = 1; k < rgb.length; k++) if (borderHits[k] > borderHits[bgIdx]) bgIdx = k;
  const bg = rgb[bgIdx];
  const others = rgb
    .map((c, idx) => ({ c, idx, inner: innerHits[idx] }))
    .filter((item) => item.idx !== bgIdx)
    .sort((a, b) => b.inner - a.inner);
  const primary = others[0]?.c ?? bg;
  const secondary = others[1]?.c ?? primary;
  let accent = primary,
    bestContrast = -1;
  for (const { c } of others) {
    const score = Math.hypot(c[0] - bg[0], c[1] - bg[1], c[2] - bg[2]) + 110 * Math.abs(lum(c) - lum(bg));
    if (score > bestContrast) {
      bestContrast = score;
      accent = c;
    }
  }
  return {
    background: toHex(bg),
    primary: toHex(primary),
    secondary: toHex(secondary),
    accent: toHex(accent),
  };
}

function classifySlotRole(nx, ny, nw, nh, area) {
  if (area >= 0.48) return 'backdrop';
  if (area >= 0.07 && Math.hypot(nx - 0.5, ny - 0.5) <= 0.34) return 'hero';
  if (nw / Math.max(nh, 0.01) >= 2.2) return 'banner';
  if (area <= 0.055) return 'badge';
  return 'card';
}

function regions(frame, colors, w, h, info) {
  const labels = new Uint8Array(w * h),
    queue = new Uint16Array(w * h);
  for (let i = 0; i < labels.length; i++) {
    let best = 38 ** 2;
    for (let k = 0; k < colors.length; k++) {
      const c = colors[k];
      const d = (frame[i * 3] - c[0]) ** 2 + (frame[i * 3 + 1] - c[1]) ** 2 + (frame[i * 3 + 2] - c[2]) ** 2;
      if (d < best) {
        labels[i] = k + 1;
        best = d;
      }
    }
  }
  const parts = [];
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    if (!label) continue;
    let left = w,
      top = h,
      right = 0,
      bottom = 0,
      count = 0;
    function add(j) {
      if (labels[j] === label) {
        labels[j] = 0;
        queue[count++] = j;
      }
    }
    add(i);
    for (let j = 0; j < count; j++) {
      const p = queue[j],
        x = p % w,
        y = Math.floor(p / w);
      left = Math.min(x, left);
      right = Math.max(x, right);
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
      if (x) add(p - 1);
      if (x < w - 1) add(p + 1);
      add(p - w);
      add(p + w);
    }
    if (count >= 6)
      parts.push([
        label - 1,
        Math.round(((left + right + 1) * info.width) / (2 * w)),
        Math.round(((top + bottom + 1) * info.height) / (2 * h)),
        Math.round(((right - left + 1) * info.width) / w),
        Math.round(((bottom - top + 1) * info.height) / h),
        round(count / (w * h)),
      ]);
  }
  return parts.sort((a, b) => b[5] - a[5]).slice(0, 10);
}

function normalizedSlots(rawRegions, hexPalette, info) {
  return rawRegions.slice(0, 6).map(([colorIdx, x, y, rw, rh, area]) => {
    const nx = round(x / info.width);
    const ny = round(y / info.height);
    const nw = round(rw / info.width);
    const nh = round(rh / info.height);
    return {
      color: hexPalette[colorIdx] ?? '#000000',
      nx,
      ny,
      nw,
      nh,
      area,
      role: classifySlotRole(nx, ny, nw, nh, area),
    };
  });
}

export function motionProfile(sample, info, { count = 16 } = {}) {
  const { frames, rate, start, w, h } = sample;
  const t = (i) => round(start + i / rate);
  const diffs = frames.map((frame, i) => (i ? difference(frame, frames[i - 1]) : 0));
  const changes = diffs
    .flatMap((v, i) => (v >= 8 && v > diffs[i - 1] && v >= (diffs[i + 1] ?? 0) ? [[t(i), v]] : []))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 32)
    .sort((a, b) => a[0] - b[0]);
  const rgb = palette(frames);
  const times = new Set(
    Array.from({ length: count }, (_, i) => Math.round(((frames.length - 1) * i) / (count - 1))),
  );
  return {
    sampledFps: round(rate),
    palette: rgb.map(toHex),
    changes,
    note: 'changes 为 [秒,相邻帧RGB平均绝对差] 峰值，可能是运动或切镜。rows 为 [秒,近色区域列表]，每个区域 [色号从0起,框中心X,Y,宽,高,画面面积占比]，原画幅像素近似值，跟踪时注意遮挡和同色合并。',
    rows: [...times].map((i) => [t(i), regions(frames[i], rgb, w, h, info)]),
  };
}

export function videoBlueprint(sample, info) {
  const { frames, rate, start, w, h } = sample;
  const end = round(start + frames.length / rate);
  const totalDuration = Math.max(1 / rate, end - start);
  const t = (i) => round(start + i / rate);
  const diffs = frames.map((frame, i) => (i ? difference(frame, frames[i - 1]) : 0));
  const rgb = palette(frames);
  const hexPalette = rgb.map(toHex);
  const colorRoles = inferColorRoles(frames, rgb, w, h);

  // Detect hard scene cuts first; fall back to motion phases for continuous single-take clips.
  const minFrames = Math.max(2, Math.round(Math.min(0.35, totalDuration / 4) * rate));
  const cutCandidates = diffs
    .map((v, i) => ({ i, v }))
    .filter(({ i, v }) => i >= minFrames && i <= frames.length - minFrames && v >= 24 &&
      v > (diffs[i - 1] ?? 0) * 1.3 && v >= (diffs[i + 1] ?? 0))
    .sort((a, b) => b.v - a.v);

  const selectedCuts = [];
  for (const cand of cutCandidates) {
    if (selectedCuts.length >= 11) break;
    if (selectedCuts.every((existing) => Math.abs(existing - cand.i) >= minFrames)) {
      selectedCuts.push(cand.i);
    }
  }
  selectedCuts.sort((a, b) => a - b);

  let boundaryType = 'cut';
  if (!selectedCuts.length && totalDuration >= 2.4 && frames.length >= 9) {
    boundaryType = 'phase';
    const phases = totalDuration >= 6 ? 4 : 3;
    for (let k = 1; k < phases; k++) {
      selectedCuts.push(Math.round((frames.length * k) / phases));
    }
  }

  const bounds = [0, ...selectedCuts, frames.length];
  const segments = [];
  const inspectSet = new Set([0]);
  for (let s = 0; s < bounds.length - 1; s++) {
    const a = bounds[s];
    const b = bounds[s + 1];
    const segStart = t(a);
    const segEnd = s === bounds.length - 2 ? round(Math.min(info.duration, end)) : t(b);
    let sumMotion = 0,
      motionCount = 0,
      peakVal = 0,
      peakIdx = a;
    for (let i = Math.max(1, a + 1); i < b; i++) {
      sumMotion += diffs[i];
      motionCount++;
      if (diffs[i] > peakVal) {
        peakVal = diffs[i];
        peakIdx = i;
      }
    }
    const avgMotion = motionCount ? round(sumMotion / motionCount) : 0;
    const midIdx = Math.min(frames.length - 1, Math.floor((a + b - 1) / 2));
    inspectSet.add(midIdx);
    if (peakVal >= 8) inspectSet.add(peakIdx);
    if (a > 0) inspectSet.add(a);
    const raw = regions(frames[midIdx], rgb, w, h, info);
    const pacing = avgMotion < 2 ? 'static' : avgMotion < 8 ? 'gentle' : avgMotion < 22 ? 'active' : 'fast';
    segments.push({
      index: s + 1,
      start: segStart,
      end: segEnd,
      duration: round(Math.max(0, segEnd - segStart)),
      boundaryType: s === 0 ? 'start' : boundaryType,
      avgMotion,
      peakMotionAt: t(peakIdx),
      peakMotion: round(peakVal),
      pacing,
      slots: normalizedSlots(raw, hexPalette, info),
    });
  }
  inspectSet.add(Math.max(0, frames.length - 1));

  // Opening 3-second hook analysis for marketing / A/B generalization.
  const hookLimit = Math.min(frames.length, Math.max(2, Math.ceil(3 * rate)));
  let firstMotionIdx = -1,
    hookPeakIdx = 0,
    hookPeakVal = 0,
    hookSum = 0;
  for (let i = 1; i < hookLimit; i++) {
    if (firstMotionIdx === -1 && diffs[i] >= 4) firstMotionIdx = i;
    if (diffs[i] > hookPeakVal) {
      hookPeakVal = diffs[i];
      hookPeakIdx = i;
    }
    hookSum += diffs[i];
  }
  const hookAvg = hookLimit > 1 ? round(hookSum / (hookLimit - 1)) : 0;
  const cutsInOpening = boundaryType === 'cut' ? selectedCuts.filter((i) => i < hookLimit).length : 0;
  const hook = {
    windowSec: round(Math.min(3, totalDuration)),
    firstMotionAt: firstMotionIdx === -1 ? null : t(firstMotionIdx),
    peakAt: t(hookPeakIdx),
    peakMotion: round(hookPeakVal),
    avgMotion: hookAvg,
    cutsInOpening,
    energy: hookAvg >= 14 || hookPeakVal >= 36 ? 'high' : hookAvg >= 4 || hookPeakVal >= 12 ? 'medium' : 'low',
  };

  const rolesFound = new Set(segments.flatMap((seg) => seg.slots.map((slot) => slot.role)));
  const suggestedSlots = [
    { key: 'heroImage', type: 'image', presentInReference: rolesFound.has('hero') || rolesFound.has('card'), fit: 'contain' },
    { key: 'headline', type: 'text', presentInReference: rolesFound.has('banner') || segments.length >= 1 },
    { key: 'subheadline', type: 'text', presentInReference: segments.length >= 2 || rolesFound.has('badge') },
    { key: 'ctaText', type: 'text', presentInReference: segments.length >= 2 },
    { key: 'palette', type: 'colors', defaults: colorRoles },
  ];

  const maxValidTime = Math.max(0, round(info.duration - 0.5 / Math.max(info.fps, 1)));
  const inspectTimestamps = [...inspectSet]
    .sort((a, b) => a - b)
    .slice(0, 16)
    .map((idx) => Math.min(maxValidTime, t(idx)));

  return {
    sampledFps: round(rate),
    aspectRatio: round(info.width / info.height),
    colorRoles,
    palette: hexPalette,
    hook,
    segments,
    suggestedSlots,
    inspectTimestamps: [...new Set(inspectTimestamps)],
    note: 'segments 按镜头切点或动作阶段划分；slots 中 nx/ny/nw/nh 为 0–1 归一化中心坐标与宽高，跨画幅泛化（如 16:9→9:16）可直接复用相对比例与时间锚点。',
  };
}

function smooth3(values) {
  return values.map((v, i) => {
    const prev = values[i - 1] ?? v;
    const next = values[i + 1] ?? v;
    return 0.25 * prev + 0.5 * v + 0.25 * next;
  });
}

export function compareMotion(a, b) {
  const diffs = [];
  const alignedB = [];
  for (let i = 0; i < a.frames.length; i++) {
    const frame = b.frames[Math.round((i * b.rate) / a.rate)];
    if (frame) {
      diffs.push([+(a.start + i / a.rate).toFixed(4), difference(a.frames[i], frame)]);
      alignedB.push(frame);
    }
  }
  const n = alignedB.length;
  const deltaA = [];
  const deltaB = [];
  for (let i = 1; i < n; i++) {
    deltaA.push(difference(a.frames[i], a.frames[i - 1]));
    deltaB.push(difference(alignedB[i], alignedB[i - 1]));
  }
  const sA = smooth3(deltaA);
  const sB = smooth3(deltaB);
  let dot = 0,
    normA = 0,
    normB = 0;
  for (let i = 0; i < sA.length; i++) {
    dot += sA[i] * sB[i];
    normA += sA[i] ** 2;
    normB += sB[i] ** 2;
  }
  const rhythmScore =
    normA < 1e-6 && normB < 1e-6
      ? 1
      : normA < 1e-6 || normB < 1e-6
        ? 0
        : round(Math.max(0, Math.min(1, dot / (Math.sqrt(normA) * Math.sqrt(normB)))));

  const peaksOf = (arr) =>
    arr
      .flatMap((v, i) =>
        v >= 8 && v > (arr[i - 1] ?? 0) && v >= (arr[i + 1] ?? 0) ? [round(a.start + (i + 1) / a.rate)] : [],
      )
      .slice(0, 16);
  const refPeaks = peaksOf(deltaA);
  const targetPeaks = peaksOf(deltaB);
  const offsets = [];
  for (const tp of refPeaks) {
    let best = Infinity;
    for (const cand of targetPeaks) best = Math.min(best, Math.abs(cand - tp));
    if (best <= 0.35) offsets.push(round(best));
  }
  offsets.sort((x, y) => x - y);
  const medianOffsetSec = offsets.length ? offsets[Math.floor(offsets.length / 2)] : null;

  const overallDiff = diffs.length ? round(diffs.reduce((acc, [, d]) => acc + d, 0) / diffs.length) : 0;
  const openingFrames = diffs.filter(([sec]) => sec - a.start <= 3.0001);
  const openingDiff = openingFrames.length
    ? round(openingFrames.reduce((acc, [, d]) => acc + d, 0) / openingFrames.length)
    : overallDiff;

  return {
    diffs,
    worst: [...diffs].sort((x, y) => y[1] - x[1]).slice(0, 6),
    generalization: {
      rhythmScore,
      overallDiff,
      openingDiff,
      peakAlignment: {
        matchedPeaks: offsets.length,
        referencePeaks: refPeaks.length,
        medianOffsetSec,
      },
    },
  };
}
