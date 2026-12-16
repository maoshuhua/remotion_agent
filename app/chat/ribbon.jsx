import { useEffect, useRef } from 'react';

// A twisted, elliptical tube: depth-sort the cross-sections so the front
// strand passes naturally over the rear strand at the centre.
function draw(canvas) {
  const ctx = canvas.getContext('2d');
  const { PI, cos, sin, hypot } = Math;
  const full = PI * 2;
  const stops = [
    [116, 58, 249],
    [142, 98, 251],
    [101, 51, 232],
    [95, 103, 255],
    [71, 190, 253],
    [140, 182, 255],
    [180, 125, 255],
    [194, 110, 252],
    [249, 163, 214],
    [167, 96, 255],
    [100, 53, 238],
    [116, 58, 249],
  ];
  const xy = (t) => {
    const x = 78 * sin(t),
      y = -31 * sin(2 * t);
    return [x * 0.982 - y * 0.19, y * 0.982 + x * 0.19];
  };
  const parts = [];
  for (let i = 0; i < 2200; i++) {
    const t = (i / 2200) * full;
    const [x, y] = xy(t),
      [u, v] = xy(t + 0.0001);
    const length = hypot(u - x, v - y),
      dx = (u - x) / length,
      dy = (v - y) / length;
    const r = 13 + 6 * cos(2 * t + 0.45) + 2 * sin(t * 3);
    const w = (t / full) * (stops.length - 1);
    const colors = stops[Math.floor(w)].map(
      (c, k) => c * (1 - (w % 1)) + stops[Math.floor(w) + 1][k] * (w % 1),
    );
    parts.push({ x, y, dx, dy, r, colors, t, z: cos(t) });
  }
  ctx.setTransform(4, 0, 0, 4, 440, 256);
  ctx.clearRect(-110, -64, 220, 128);
  parts.sort((a, b) => a.z - b.z);
  for (const { x, y, dx, dy, r, colors, t } of parts) {
    const left = x - dy * r,
      top = y + dx * r,
      right = x + dy * r,
      bottom = y - dx * r;
    const gradient = ctx.createLinearGradient(left, top, right, bottom);
    for (let n = 0; n <= 16; n++) {
      const k = n / 16,
        shine = 0.2 + 0.59 * sin(t - 0.35);
      const l = 0.84 + 0.16 * sin(t * 2 - 1) + 0.12 * cos(PI * k) + 0.055 * sin(PI * k * 12 + t * 3);
      const light = 0.64 * Math.exp(-((k - shine) ** 2) / 0.027) + 0.3 * Math.exp(-((k - 0.93) ** 2) / 0.005);
      const c = colors.map((val) => Math.round(val * l + (255 - val * l) * light));
      gradient.addColorStop(k, 'rgb(' + c.join(',') + ')');
    }
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 0.74;
    ctx.beginPath();
    ctx.moveTo(left, top);
    ctx.lineTo(right, bottom);
    ctx.stroke();
  }
}
export default function Ribbon() {
  const ref = useRef(null);
  useEffect(() => {
    draw(ref.current);
  }, []);
  return (
    <div className="ribbon" aria-hidden="true">
      <canvas ref={ref} width="880" height="512" />
      <i />
      <i />
      <i />
    </div>
  );
}
