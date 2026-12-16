// Display-referred luma after the render view transform. These are cues, not pass thresholds.
export function exposureMap(pixels) {
  if (pixels.length !== 160 * 90) throw Error('亮度采样尺寸错误');
  const tiles = Array.from({ length: 12 }, () => []);
  for (const [i, y] of pixels.entries()) {
    const col = Math.floor((i % 160) / 40), row = Math.floor(i / (160 * 30));
    tiles[row * 4 + col].push(y);
  }
  function stats(values) {
    const sorted = Uint8Array.from(values).sort();
    const percentile = p => sorted[Math.floor(sorted.length * p)];
    const percent = count => Math.round(count * 1000 / sorted.length) / 10;
    return {
      p05: percentile(.05), p95: percentile(.95),
      shadowPct: percent(sorted.filter(y => y < 8).length),
      highlightPct: percent(sorted.filter(y => y > 247).length),
    };
  }
  return { ...stats(pixels), grid: '4列3行，从左上逐行，每格 [p05,p95,暗部%,高光%]',
    tiles: tiles.map(tile => {
      const { p05, p95, shadowPct, highlightPct } = stats(tile);
      return [p05, p95, shadowPct, highlightPct];
    }) };
}
