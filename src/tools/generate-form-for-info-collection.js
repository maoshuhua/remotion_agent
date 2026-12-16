import { randomUUID } from 'node:crypto';
import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { formTool, normalizeForm } from '../shared/info-form.js';

const object = (fields) => Type.Object(fields, { additionalProperties: false });
const text = Type.String({ minLength: 1, maxLength: 160 });
const option = Type.Union([
  text,
  object({ label: text, description: Type.Optional(Type.String({ maxLength: 320 })) }),
]);
const field = object({
  label: text,
  type: Type.String({ enum: ['radio', 'checkbox', 'input', 'textarea'] }),
  options: Type.Optional(Type.Array(option, { minItems: 1, maxItems: 12 })),
  required: Type.Optional(Type.Boolean()),
  allow_custom: Type.Optional(Type.Boolean()),
  placeholder: Type.Optional(text),
});

export function infoForm(jobs) {
  return defineTool({
    name: formTool,
    label: '请用户确认',
    description:
      '单独调用并暂停，等待用户确认关键选择。选择题提供 options，可用 allow_custom 接受其他回答。必填题或 allow_skip=false 禁止跳过。返回 confirm 及按题目组织的 selected、customValue，或 skip。',
    parameters: object({
      title: text,
      fields: Type.Array(field, { minItems: 1, maxItems: 8 }),
      allow_skip: Type.Optional(Type.Boolean()),
    }),
    executionMode: 'sequential',
    async execute(_id, input, signal) {
      signal?.throwIfAborted();
      if (jobs.pending().length) throw new Error('请先用 await_audio 收取本轮后台音频，再发起确认');
      const form = normalizeForm(input);
      // The HTTP host replaces this private placeholder before the next provider request.
      return { terminate: true, content: [], details: { requestId: randomUUID(), form } };
    },
  });
}

// Sequential execution alone would still run calls placed before the form in the same batch.
export function isolateForm(agent) {
  const before = agent.beforeToolCall;
  agent.beforeToolCall = async (ctx, signal) => {
    const calls = ctx.assistantMessage.content.filter((c) => c.type === 'toolCall');
    if (calls.length > 1 && calls.some((c) => c.name === formTool)) {
      return { block: true, reason: '本批未执行。请单独调用 ' + formTool + '，确认后再继续其他操作。' };
    }
    return before?.(ctx, signal);
  };
}
