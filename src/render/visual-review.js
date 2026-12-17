import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Type } from 'typebox';
import { digest } from './source-revision.js';
import { publishFile } from './render-runtime.js';

const dimensions = ['composition', 'depth', 'materials', 'lighting', 'motion', 'camera', 'narrative', 'sound'];
const note = Type.String({ minLength: 1, maxLength: 600, pattern: '\\S' });
export const assessmentSchema = Type.Object({
  decision: Type.Union([Type.Literal('pass'), Type.Literal('revise')]),
  ...Object.fromEntries(dimensions.map(key => [key, note])),
  detailFrame: Type.Optional(Type.Integer({ minimum: 1 })),
  risk: Type.Optional(note),
  fixes: Type.Optional(note),
}, { additionalProperties: false });

// The model judges the images. The host only verifies evidence, coverage and revision.
export async function recordAssessment(runtime, safe, folder, evidence, assessment) {
  const decision = assessment?.decision;
  if (!['pass', 'revise'].includes(decision)) throw Error('assessment.decision 需要 pass 或 revise');
  for (const key of decision === 'revise' ? [...dimensions, 'fixes'] : dimensions) {
    const value = assessment[key];
    if (typeof value !== 'string' || !value.trim() || value.length > 600)
      throw Error('请填写 assessment.' + key + ' 的具体观察');
  }
  if (evidence.trial && (assessment.detailFrame !== evidence.trial.detailFrame || !assessment.risk?.trim()))
    throw Error('请用 assessment.detailFrame 引用细节帧 ' + evidence.trial.detailFrame + ' 并在 risk 说明该帧最弱点及处理依据');
  const file = join(runtime.job, 'assessment.json');
  await writeFile(file, JSON.stringify({ ...evidence, assessment }, null, 2));
  const saved = await publishFile(safe, file, folder + '/assessment-' + (runtime.renderJobId ?? randomUUID()) + '.json');
  return { ok: true, ...saved, decision, revision: evidence.revision };
}

// Pi retains only the latest image-bearing receipt. Show both iterations in that receipt.
export function revisionFeedback() {
  const pending = new Map();
  return {
    detailFrame(key, frames) {
      const frame = pending.get(key)?.detailFrame;
      return frame <= frames ? frame : undefined;
    },
    async remember(key, safe, assessment, sheet, detailFrame, detailImage) {
      if (assessment.decision === 'pass') return pending.delete(key);
      pending.set(key, { fixes: assessment.fixes, detailFrame, detailImage, sheet, hash: await digest(await safe(sheet)) });
    },
    async compare(key, safe, result) {
      const previous = pending.get(key);
      if (!previous) return result;
      result.details.previous = { sheet: previous.sheet, fixes: previous.fixes };
      if (previous.detailFrame) result.details.previous.detailFrame = previous.detailFrame;
      const file = await safe(previous.sheet);
      const unchanged = await digest(file).then(hash => hash === previous.hash, () => false);
      if (unchanged) {
        const data = (await readFile(file)).toString('base64');
        result.content.push({ type: 'image', mimeType: 'image/png', data });
      }
      result.details.previous.available = unchanged;
      result.details.comparison = unchanged ? '第一张为新版，最后一张为上次退回的旧版。对照 fixes 复核。'
        : '旧拼图丢失或已变更，按 fixes 复核新版。';
      if (previous.detailImage) {
        result.content.push(previous.detailImage);
        const sameFrame = previous.detailFrame === result.details.detailFrame;
        result.details.previous.sameFrame = sameFrame;
        result.details.comparison = (unchanged ? '新版拼图、细节图，然后旧版拼图、细节图。' : '旧拼图不可用，末图为旧版细节图。') +
          (sameFrame ? '对比同帧复核 fixes。' : '细节图帧号不同，注意时间差。');
      }
      result.content[0].text = JSON.stringify(result.details);
      return result;
    },
  };
}
