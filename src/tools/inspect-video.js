import { Type } from 'typebox';
import { workspacePath } from '../workspace/workspace-files.js';
import { audioPeaks, probeReference, samplePixels, sheet, videoRuntime } from '../render/reference-video.js';
import { compareMotion, motionProfile, videoBlueprint } from '../render/video-motion.js';

const seconds = Type.Number({ minimum: 0, maximum: 360 });
const actions = ['probe', 'overview', 'frames', 'cuts', 'motion', 'blueprint', 'palette', 'audio', 'compare'];
export const jpeg = (data) => ({ type: 'image', mimeType: 'image/jpeg', data: data.toString('base64') });
export const inspectVideo = (root) => ({
  name: 'inspect_video',
  label: '分析参考视频',
  description:
    '工作区 MP4/MOV。blueprint 提取复刻与泛化结构蓝图（分段节奏、前3秒钩子、色彩角色、0-1归一化布局槽位与关键帧拼图）；overview 总览，frames 传 timestamps 秒或 start/end/count 看连续帧，motion 测量近色区域位置大小、调色板和突变点，cuts/palette/audio 为切点候选、主色、声音能量，probe 为规格。compare 传 path 原片（或版本A）与 target 成片（或版本B），并排核查拼图、像素差异、动效节奏相似度 rhythmScore 及前3秒差异。所有时间为秒。',
  parameters: Type.Object(
    {
      action: Type.Union(actions.map((a) => Type.Literal(a))),
      path: Type.String(),
      target: Type.Optional(Type.String()),
      start: Type.Optional(seconds),
      end: Type.Optional(seconds),
      count: Type.Optional(Type.Integer({ minimum: 2, maximum: 16 })),
      timestamps: Type.Optional(Type.Array(seconds, { minItems: 1, maxItems: 16 })),
    },
    { additionalProperties: false },
  ),
  execute(_id, opts, signal) {
    return videoRuntime(signal, async (runtime) => {
      const file = await workspacePath(root, opts.path);
      const info = await probeReference(runtime, file);
      const details = { info },
        images = [];
      async function addSheet(path, meta, options, key) {
        const { cols, times, data } = await sheet(runtime, path, meta, options, key);
        details[key] = { cols, times };
        images.push(jpeg(data));
      }
      switch (opts.action) {
        case 'probe':
          break;
        case 'overview':
        case 'frames':
          await addSheet(file, info, opts, 'reference');
          break;
        case 'audio':
          details.sound = await audioPeaks(runtime, file, info, opts);
          break;
        case 'blueprint': {
          const bp = videoBlueprint(await samplePixels(runtime, file, info, opts), info);
          details.blueprint = bp;
          await addSheet(file, info, { timestamps: bp.inspectTimestamps }, 'reference');
          break;
        }
        case 'compare': {
          if (!opts.target) throw Error('比较时请提供 target 成片路径');
          const target = await workspacePath(root, opts.target);
          const other = await probeReference(runtime, target);
          details.targetInfo = other;
          const range = { ...opts, end: opts.end ?? Math.min(info.duration, other.duration) };
          await addSheet(file, info, range, 'reference');
          await addSheet(target, other, range, 'target');
          const a = await samplePixels(runtime, file, info, range);
          const b = await samplePixels(runtime, target, other, range, 'other');
          const compared = compareMotion(a, b);
          details.note =
            '先原片后成片。worst 为共同时间范围内 [秒,缩小画面 RGB 平均绝对差]；generalization.rhythmScore (0–1) 衡量动效节奏对齐度（换图/改色泛化时仍应高），openingDiff 为前3秒差异（A/B 测试变体应有可辨识差异）。';
          details.worst = compared.worst;
          details.generalization = compared.generalization;
          break;
        }
        default: {
          const profile = motionProfile(await samplePixels(runtime, file, info, opts), info, opts);
          if (opts.action === 'motion') {
            details.motion = profile;
            await addSheet(file, info, { timestamps: profile.rows.map((r) => r[0]) }, 'reference');
          } else if (opts.action === 'palette') details.palette = profile.palette;
          else if (opts.action === 'cuts') details.changePeaksSecondsAndRgbMae = profile.changes;
          else throw Error('未知视频分析动作');
        }
      }
      return { content: [{ type: 'text', text: JSON.stringify(details) }, ...images], details };
    });
  },
});
