import { useId, useRef, useState } from 'react';
import {
  Check, ChevronLeft, ClipboardCheck, LoaderCircle, Maximize2, Minimize2, PencilLine,
} from 'lucide-react';
import { answerLimit, fieldAnswer, formResult } from '../../src/shared/info-form';

export default function InfoForm({ card, respond, posting }) {
  const form = card.args;
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState([]);
  const [error, setError] = useState('');
  const group = useId();
  const panel = useRef(null);
  const field = form.fields[step];
  const multi = field.type === 'checkbox';
  const choice = field.options.length > 0;
  const last = step === form.fields.length - 1;
  const { selected = multi ? [] : '', customValue = '' } = answers[step] ?? {};
  const Input = field.type === 'input' ? 'input' : 'textarea';
  const value = choice ? customValue : selected;
  const answered = choice ? selected.length > 0 || !!customValue.trim() : !!value.trim();

  const skipEmpty = form.allow_skip && !answers.some(a =>
    a?.customValue?.trim() || (Array.isArray(a?.selected) ? a.selected.length : a?.selected?.trim()));
  const action = last ? (skipEmpty ? '跳过' : '确认') : (answered || field.required ? '下一步' : '跳过');

  function goTo(index, message = '') {
    setError(message);
    setStep(index);
    panel.current.focus({ preventScroll: true });
  }

  function change(value) {
    setError('');
    setAnswers((old) => {
      const next = [...old];
      next[step] = value;
      return next;
    });
  }

  function select(label) {
    if (!multi) {
      change({ selected: label });
      if (!last) goTo(step + 1);
      return;
    }
    const next = selected.includes(label) ? selected.filter((item) => item !== label) : [...selected, label];
    change({ selected: next, customValue });
  }

  function advance() {
    if (posting) return;
    if (!last) {
      if (field.required && !answered) return setError('请先回答此题');
      return goTo(step + 1);
    }
    // Pagination allows jumping over questions. Return to the first invalid field.
    const entries = [];
    for (const [i, item] of form.fields.entries()) {
      try {
        const answer = fieldAnswer(item, answers[i]);
        if (answer) entries.push([item.label, answer]);
      } catch (e) {
        return goTo(i, e.message);
      }
    }
    if (!entries.length) {
      if (form.allow_skip) return respond({ action: 'skip' });
      return goTo(0, '请至少回答一个问题');
    }
    respond(formResult(form, { action: 'confirm', data: Object.fromEntries(entries) }));
  }

  return (
    <section className="infoForm" aria-label={form.title} aria-busy={posting} ref={panel} tabIndex={-1}>
      <div className="infoHead">
        <strong id={group} aria-live="polite">
          {field.label}
          {field.required && <span aria-label="必填"> *</span>}
          {multi && <small>可多选</small>}
        </strong>
        <button disabled={posting} onClick={() => respond({ action: 'cancel' })}>停止任务</button>
      </div>
      <div className="infoBody" key={step}>
        <fieldset disabled={posting} aria-labelledby={group}>
          {field.options.map(({ label, description }, index) => {
            const checked = multi ? selected.includes(label) : selected === label;
            return (
              <label key={label} className="infoOption" data-checked={checked}>
                <input
                  type={multi ? 'checkbox' : 'radio'}
                  name={group}
                  checked={checked}
                  onChange={() => select(label)}
                />
                <span className="optionBadge" aria-hidden="true">{checked ? <Check /> : index + 1}</span>
                <span>
                  {label}
                  {description && <small>{description}</small>}
                </span>
              </label>
            );
          })}
        </fieldset>
      </div>
      {error && <div role="alert" className="err">{error}</div>}
      <div className="infoActions">
        {(!choice || field.allow_custom) && (
          <label className="infoEntry">
            <PencilLine />
            <Input
              key={step}
              disabled={posting}
              rows={1}
              aria-label={choice ? '其他回答' : field.label}
              placeholder={field.placeholder || (choice ? '其他回答' : '请输入内容')}
              maxLength={answerLimit}
              value={value}
              onKeyDown={e => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                if (value.trim()) advance();
              }}
              onChange={e => change(choice
                ? { selected: multi ? selected : '', customValue: e.target.value }
                : { selected: e.target.value })}
            />
          </label>
        )}
        <button className="infoConfirm" disabled={posting || (field.required && !answered)} onClick={advance}>
          {posting && <LoaderCircle className="spin" />}
          {action}
        </button>
      </div>
      {form.fields.length > 1 && (
        <div className="infoPages">
          {step > 0 && (
            <button disabled={posting} onClick={() => goTo(step - 1)}><ChevronLeft />上一步</button>
          )}
          <div role="group" aria-label="切换问题">
            {form.fields.map((item, i) => (
              <button disabled={posting} key={item.label} aria-current={step === i ? 'step' : undefined}
                aria-label={`第 ${i + 1} 题 ${item.label}`} title={item.label} onClick={() => goTo(i)} />
            ))}
          </div>
          {form.allow_skip && (
            <button disabled={posting} title="跳过全部问题，由 Agent 自行决定"
              onClick={() => respond({ action: 'skip' })}>跳过全部</button>
          )}
        </div>
      )}
    </section>
  );
}

export function FormReceipt({ part }) {
  const { action, data } = part.answer;
  return (
    <details className="formReceipt" open>
      <summary>
        <ClipboardCheck />
        {part.args.title}
        <Minimize2 className="minimize" />
        <Maximize2 className="maximize" />
      </summary>
      {action === 'confirm' ? (
        Object.entries(data).map(([name, { selected, customValue }]) => (
          <div key={name}>
            <span>{name}</span>
            {[selected, customValue].flat().filter(Boolean).join('、')}
          </div>
        ))
      ) : (
        <span>{action === 'skip' ? '已跳过，由 Agent 自行决定' : '已取消'}</span>
      )}
    </details>
  );
}
