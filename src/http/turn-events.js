import { formTool, waiting } from '../shared/info-form.js';
import { deliveryFiles } from './file-api.js';
import { addGeneratedMedia } from './generated-media.js';
import { normalizePlan } from '../shared/plan.js';

export function handleEvent(turn, e) {
  if (e.type === 'message_update' && e.assistantMessageEvent.type === 'text_delta') {
    const last = turn.parts.at(-1);
    if (last?.type === 'text') last.text += e.assistantMessageEvent.delta;
    else turn.parts.push({ type: 'text', text: e.assistantMessageEvent.delta });
  } else if (e.type === 'tool_execution_start') {
    turn.parts.push({ type: 'tool', id: e.toolCallId, name: e.toolName, args: e.args, status: 'running' });
  } else if (e.type === 'tool_execution_update' && e.toolName === 'blender') {
    const tool = turn.parts.findLast((p) => p.id === e.toolCallId && p.status === 'running');
    const { frame, frames } = e.partialResult?.details ?? {};
    if (!['render', 'preview_range'].includes(tool?.args?.action) || !Number.isInteger(frame) || !Number.isInteger(frames) ||
        frame <= 0 || frame > frames) return false;
    tool.renderProgress = { frame, frames };
  } else if (e.type === 'tool_execution_end') {
    const tool = turn.parts.findLast((p) => p.id === e.toolCallId && p.type === 'tool');
    if (tool) {
      tool.status = e.isError ? 'error' : 'done';
      tool.output = e.result?.content?.map((c) => (c.type === 'text' ? c.text : '[图片]')).join('\n') || '';
      if (tool.name === 'web_search' || tool.name === 'image_search') {
        const details = e.result?.details;
        if (e.result?.isError) tool.status = 'error';
        if (Array.isArray(details?.results)) {
          tool.search = {
            results: details.results, elapsedMs: details.elapsedMs, cached: details.cached, outcome: details.outcome,
            attempts: details.attempts, forFile: details.forFile, index: details.index,
          };
          if (tool.name === 'image_search' && tool.status === 'done' && details.sheet) {
            tool.files = deliveryFiles([{ status: 'success', path: details.sheet.path, size: details.sheet.size }]);
          }
        }
      }
      if (tool.name === formTool && !e.isError && e.result?.details?.requestId) {
        const { form, requestId } = e.result.details;
        Object.assign(tool, { args: form, requestId, status: waiting });
      }
      if (tool.name === 'present_files' && Array.isArray(e.result?.details?.files)) {
        tool.files = deliveryFiles(e.result.details.files);
      }
      if (!e.result?.isError) addGeneratedMedia(tool, e.result?.details);
      if (tool.name === 'update_plan' && !e.isError && !e.result?.isError) {
        try {
          Object.assign(tool, normalizePlan(e.result?.details));
        } catch (error) {
          tool.status = 'error';
          tool.output = error.message;
        }
      }
    }
  } else return false;
  return true;
}
