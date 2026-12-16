import { seconds } from '../shared/generation-args.js';

export function generationInstructions({ aspectRatio, durationMs }) {
  const ratio = aspectRatio === 'auto'
    ? '智能比例。先遵守本轮明确的画幅或尺寸。否则结合发布平台、主体构图和参考素材选择画幅，手机全屏优先 9:16，大屏演示优先 16:9，方形展示优先 1:1。'
    : '固定画面比例 ' + aspectRatio + '，宽高必须符合此比例。';
  const duration = durationMs === -1
    ? `智能时长。先遵守本轮明确的总时长。否则根据文案阅读时间、镜头数量、转场节奏和音频长度，确定合适的总时长，建议 ${seconds.min}–${seconds.max} 秒。区分单镜头时长与总时长。`
    : '固定总时长 ' + durationMs / 1000 + ' 秒，按此安排分镜、声音与时间轴。';
  return [
    '以下设置仅适用于本轮视频方案和成片，不改变任务类型。固定选项优先于冲突的文字要求，冲突时简要说明。智能项在修改已有作品时默认沿用原规格，除非用户要求更改。',
    ratio, duration,
    '制作前确定具体像素尺寸和总秒数，显式传给 hyperframes init 或 prepare。用同一规格验收并在交付时说明实际画幅和时长。',
  ].join('\n');
}

// Validate both the proposed project and the target passed to the decoder.
// A fixed ratio constrains geometry, without forcing a particular resolution.
export function checkGenerationSpec({ width, height, duration }, args) {
  if (!args) return;
  const { aspectRatio, durationMs } = args;
  if (width === undefined || height === undefined || duration === undefined)
    throw new Error('请根据本轮视频设置明确传入 width、height 和 duration（秒）');
  if (aspectRatio !== 'auto') {
    const [w, h] = aspectRatio.split(':').map(Number);
    if (width * h !== height * w) throw new Error('本轮固定画面比例为 ' + aspectRatio + '，请调整宽高');
  }
  if (durationMs !== -1 && duration !== durationMs / 1000)
    throw new Error('本轮固定总时长为 ' + durationMs / 1000 + ' 秒');
}
