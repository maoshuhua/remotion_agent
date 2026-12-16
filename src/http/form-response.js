import { formResult, pendingForm } from '../shared/info-form.js';
import { fail } from './chat-request.js';

// The latest turn, displayed card and Pi receipt must refer to the same pending request.
export function resolveForm(chat, input, stop = false) {
  const turn = chat.turns.at(-1);
  const card = pendingForm(turn);
  if (!card || card.requestId !== input.requestId || card.id !== input.toolCallId)
    fail(409, '这份问卷已处理或已失效，请查看最新进度');
  const message = chat.entries.findLast((e) => e.message?.role === 'toolResult')?.message;
  if (
    message?.toolName !== card.name ||
    message.toolCallId !== card.id ||
    message.details?.requestId !== card.requestId
  )
    fail(409, '对话记录与当前问题不匹配');
  let result;
  try {
    result = stop ? { action: 'cancel', data: {} } : formResult(card.args, input);
  } catch (error) {
    fail(400, error.message);
  }
  message.details = result;
  message.isError = stop;
  message.content = [{ type: 'text', text: JSON.stringify(result) }];
  card.status = stop ? 'stopped' : 'done';
  card.answer = result;
  turn.status = stop ? 'stopped' : 'running';
  chat.updated = Date.now();
  if (stop) delete chat.resumePlan;
  return turn;
}
