import { useLayoutEffect, useRef } from 'react';
import { Brain, Check } from 'lucide-react';

const labels = { none: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' };

function Meter({ level, levels }) {
  const enabled = levels.filter(item => item !== 'none');
  const filled = enabled.indexOf(level) + 1;
  return (
    <span className="effortMeter" aria-hidden="true">
      {enabled.map((item, index) => (
        <i key={item} style={{ height: 4 + 11 * index / Math.max(1, enabled.length - 1), opacity: index < filled ? 1 : 0.23 }} />
      ))}
    </span>
  );
}

export default function EffortPicker({ levels, value, onChange, open, setMenu, running, disabled }) {
  const trigger = useRef(null);
  const list = useRef(null);
  const label = labels[value] ?? value;

  useLayoutEffect(() => {
    if (!open) return;
    const popup = list.current.parentElement;
    const welcome = popup.closest('.welcome');
    function place() {
      if (!welcome) return;
      const room = welcome.getBoundingClientRect().bottom - trigger.current.getBoundingClientRect().bottom;
      popup.classList.toggle('above', room < popup.offsetHeight + 26);
    }
    place();
    list.current.querySelector('[aria-checked="true"]')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  function close() {
    setMenu(null);
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(event) {
    const options = [...list.current.children];
    const index = options.indexOf(event.target);
    const count = options.length;
    const next = {
      ArrowDown: (index + 1) % count, ArrowUp: (index + count - 1) % count,
      Home: 0, End: count - 1,
    }[event.key];
    if (event.key === 'Escape') close();
    if (typeof next === 'number') {
      event.preventDefault();
      options[next].focus();
    }
  }

  return (
    <div className="videoSettings effortPicker" data-popup
      onBlur={event => {
        if (open && !event.currentTarget.contains(event.relatedTarget)) setMenu(null);
      }}>
      <button ref={trigger} type="button" aria-label={'推理级别，' + label}
        title={running ? '用于下一轮，插话沿用本轮推理级别' : '推理级别'}
        aria-haspopup="menu" aria-expanded={open} disabled={disabled}
        onClick={() => setMenu(open ? null : 'effort')}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setMenu('effort');
          }
        }}>
        <Brain />
        <span><span className="effortPrefix">推理 · </span>{label}</span>
      </button>
      {open && (
        <div className="videoPop effortPop">
          <div className="effortHeading">{running ? '下一轮推理级别' : '推理级别'}</div>
          <div role="menu" aria-label="推理级别" ref={list} onKeyDown={navigate}>
            {levels.map(level => (
              <button type="button" role="menuitemradio" key={level} aria-checked={level === value}
                tabIndex={-1} onClick={() => { onChange(level); close(); }}>
                <Meter level={level} levels={levels} />
                {labels[level] ?? level}
                {level === value && <Check />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
