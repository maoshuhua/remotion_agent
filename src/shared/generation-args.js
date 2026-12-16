// Keep the automatic values distinct from the estimate displayed in the editor.
export const automatic = { aspectRatio: 'auto', durationMs: -1 };
export const ratios = ['auto', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
export const seconds = { min: 5, max: 360, estimate: 15 };

export function ratioLabel(value) {
  return value === 'auto' ? '智能比例' : value;
}

export function durationLabel(ms) {
  return ms === -1 ? '智能时长' : ms / 1000 + 's';
}
