// Local browser helpers. No animation loop or history-dependent simulation.
(() => {
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const blockedKeys = new Set(['__proto__', 'constructor', 'prototype']);
  function isPlainObject(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    if (Object.prototype.toString.call(v) !== '[object Object]') return false;
    const proto = Object.getPrototypeOf(v);
    return proto === null || Object.getPrototypeOf(proto) === null;
  }

  function mergeParams(base, override) {
    if (override === undefined) return isPlainObject(base) ? mergeParams({}, base) : Array.isArray(base) ? [...base] : base;
    if (!isPlainObject(base) || !isPlainObject(override)) {
      return isPlainObject(override)
        ? mergeParams({}, override)
        : Array.isArray(override)
          ? [...override]
          : override;
    }
    const out = {};
    for (const key of new Set([...Object.keys(base), ...Object.keys(override)])) {
      if (blockedKeys.has(key)) continue;
      out[key] = Object.prototype.hasOwnProperty.call(override, key)
        ? mergeParams(base[key], override[key])
        : mergeParams(base[key], undefined);
    }
    return out;
  }

  function variant(defaults = {}) {
    const injected = isPlainObject(window.__MOTION_VARIANT__) ? window.__MOTION_VARIANT__ : {};
    return mergeParams(defaults, injected);
  }

  function fitBox(srcW, srcH, boxW, boxH, cover = false, alignX = 0.5, alignY = 0.5) {
    if (!(srcW > 0 && srcH > 0 && boxW > 0 && boxH > 0)) {
      return { x: 0, y: 0, width: Math.max(0, boxW || 0), height: Math.max(0, boxH || 0), scale: 1 };
    }
    const scale = cover ? Math.max(boxW / srcW, boxH / srcH) : Math.min(boxW / srcW, boxH / srcH);
    const width = srcW * scale;
    const height = srcH * scale;
    return {
      x: (boxW - width) * alignX,
      y: (boxH - height) * alignY,
      width,
      height,
      scale,
    };
  }

  const fitContain = (srcW, srcH, boxW, boxH, alignX = 0.5, alignY = 0.5) =>
    fitBox(srcW, srcH, boxW, boxH, false, alignX, alignY);
  const fitCover = (srcW, srcH, boxW, boxH, alignX = 0.5, alignY = 0.5) =>
    fitBox(srcW, srcH, boxW, boxH, true, alignX, alignY);

  function drawImageFit(ctx, image, box, mode = 'contain') {
    const srcW = image?.naturalWidth || image?.videoWidth || image?.width || 0;
    const srcH = image?.naturalHeight || image?.videoHeight || image?.height || 0;
    if (!ctx || !(srcW > 0 && srcH > 0 && box?.width > 0 && box?.height > 0)) return false;
    const { x = 0, y = 0, width, height, radius = 0, alignX = 0.5, alignY = 0.5 } = box;
    const fitted = fitBox(srcW, srcH, width, height, mode === 'cover', alignX, alignY);
    ctx.save();
    if (radius > 0 || mode === 'cover') {
      ctx.beginPath();
      if (radius > 0 && typeof ctx.roundRect === 'function') ctx.roundRect(x, y, width, height, radius);
      else ctx.rect(x, y, width, height);
      ctx.clip();
    }
    ctx.drawImage(image, x + fitted.x, y + fitted.y, fitted.width, fitted.height);
    ctx.restore();
    return true;
  }

  function phase(t, start, end) {
    if (!(end > start)) throw Error('phase requires end > start');
    const x = clamp((t - start) / (end - start));
    return x * x * (3 - 2 * x);
  }
  function random(index, seed = 0) {
    let x = (index | 0) ^ Math.imul(seed | 0, 0x9e3779b1);
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
  }
  function route(d) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    const length = p.getTotalLength();
    if (!length) throw Error('route needs a nonempty SVG path');
    const sample = (u) => p.getPointAtLength(clamp(u) * length);
    return (u) => {
      const t = clamp(u),
        { x, y } = sample(t);
      const a = sample(t - 0.001),
        b = sample(t + 0.001);
      return { x, y, angle: Math.atan2(b.y - a.y, b.x - a.x), length };
    };
  }
  function paint(tl, duration, draw) {
    const state = { t: 0 };
    const render = () => draw(state.t);
    render();
    tl.to(state, { t: duration, duration, ease: 'none', onUpdate: render }, 0);
    document.fonts?.ready?.then(render);
    if (document.images) {
      for (const img of Array.from(document.images)) {
        if (!img.complete && typeof img.addEventListener === 'function') {
          img.addEventListener('load', render, { once: true });
        }
      }
    }
  }
  window.MotionKit = Object.freeze({
    phase,
    random,
    route,
    paint,
    variant,
    fitContain,
    fitCover,
    drawImageFit,
  });
})();
