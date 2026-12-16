export const formTool = 'generate_form_for_info_collection';
export const waiting = 'waiting_user_response';
export const answerLimit = 500;

export function pendingForm(turn) {
  if (turn?.status === waiting)
    return turn.parts.findLast((p) => p.name === formTool && p.status === waiting);
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

const record = (value) => value && typeof value === 'object' && !Array.isArray(value);
const label = (value) => typeof value === 'string' && value.trim();

// Pi validates primitive types and sizes. Normalize the model's labels once for both clients.
export function normalizeForm(input) {
  const title = label(input.title);
  check(title, '请填写表单标题');
  const names = new Set();
  const fields = input.fields.map((field) => {
    const name = label(field.label);
    check(name && !names.has(name), '问题名称不能为空或重复');
    names.add(name);
    const choice = ['radio', 'checkbox'].includes(field.type);
    const options = (field.options ?? []).map((option) => ({
      label: label(typeof option === 'string' ? option : option.label),
      description: option.description?.trim(),
    }));
    check(
      choice ? options.length > 0 : !options.length && !field.allow_custom,
      '请仅为选择题提供选项或其他回答',
    );
    const labels = options.map((o) => o.label);
    check(labels.every(Boolean) && new Set(labels).size === labels.length, '选项不能为空或重复');
    return { ...field, label: name, options };
  });
  return { title, fields, allow_skip: input.allow_skip !== false && !fields.some((f) => f.required) };
}

export function fieldAnswer(field, value = {}) {
  const multi = field.type === 'checkbox';
  check(
    record(value) && Object.keys(value).every((k) => ['selected', 'customValue'].includes(k)),
    '回答格式有误',
  );
  const { selected = multi ? [] : '', customValue: custom = '' } = value;
  check(
    typeof custom === 'string' && (!custom || field.allow_custom) && custom.length <= answerLimit,
    '其他回答无效',
  );
  check(multi ? Array.isArray(selected) : typeof selected === 'string', '回答类型有误');
  if (!field.options.length) {
    check(selected.length <= answerLimit, '回答过长');
    if (selected.trim()) return { selected: selected.trim() };
  } else {
    const items = multi ? selected : selected ? [selected] : [];
    check(
      items.length <= field.options.length &&
        new Set(items).size === items.length &&
        items.every((item) => field.options.some((o) => o.label === item)),
      '选项无效',
    );
    check(multi || !selected || !custom.trim(), '单选题只能提供一个回答');
    if (items.length || custom.trim())
      return custom.trim() ? { selected, customValue: custom.trim() } : { selected };
  }
  check(!field.required, '请先回答此题');
}

// Never forward arbitrary client fields to the model.
export function formResult(form, { action, data = {} }) {
  check(record(data), '表单数据有误');
  if (action === 'skip') {
    check(form.allow_skip && !Object.keys(data).length, '当前问卷不可跳过或包含多余数据');
    return { action, data: {} };
  }
  check(action === 'confirm', '未知表单操作');
  const fields = new Map(form.fields.map((f) => [f.label, f]));
  check(
    Object.keys(data).every((key) => fields.has(key)),
    '问题不存在',
  );
  const answers = [];
  for (const field of form.fields) {
    const answer = fieldAnswer(field, Object.hasOwn(data, field.label) ? data[field.label] : undefined);
    if (answer) answers.push([field.label, answer]);
  }
  check(answers.length, '请至少回答一个问题');
  return { action, data: Object.fromEntries(answers) };
}
