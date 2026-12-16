import { useState } from 'react';
import { Clock3, Scaling } from 'lucide-react';
import { ratios, seconds, ratioLabel, durationLabel } from '../../src/shared/generation-args';

function Frame({ ratio }) {
  if (ratio === 'auto') return <Scaling />;
  const [w, h] = ratio.split(':').map(Number);
  const scale = 16 / Math.max(w, h);
  return <span className="frameShape" style={{ width: w * scale, height: h * scale }} />;
}

function DurationPanel({ durationMs, change }) {
  const auto = durationMs === -1;
  const value = auto ? seconds.estimate : durationMs / 1000;
  const [draft, setDraft] = useState(null);
  function select(n) {
    setDraft(null);
    change(Math.max(seconds.min, Math.min(seconds.max, Math.round(n))) * 1000);
  }
  return (
    <div className="videoPop durationPop" role="group" aria-label="时长">
      <div className="durationHeading">
        <span>时长</span>
        <button role="switch" aria-checked={auto} onClick={() => change(auto ? seconds.estimate * 1000 : -1)}>
          智能时长<span />
        </button>
      </div>
      <div className="durationRow">
        <div className="durationTrack">
          <input
            type="range" aria-label="时长" min={0} max={seconds.max} step={5}
            value={Math.round(value / 5) * 5} onChange={(event) => select(event.target.valueAsNumber)}
          />
          <div className="durationTicks">
            {[0, 60, 120, 180, 240, 300, 360].map((n) => (
              <button key={n} onClick={() => select(n)}>{n}</button>
            ))}
          </div>
        </div>
        <label className="durationNumber">
          <input
            type="number" aria-label="时长秒数" min={seconds.min} max={seconds.max} step={1}
            inputMode="numeric" value={draft ?? value} title={`${seconds.min}–${seconds.max} 秒`}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              if (draft) select(Number(draft));
              else setDraft(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />s
        </label>
      </div>
    </div>
  );
}

export default function VideoSettings({ generationArgs, setGenerationArgs, menu, setMenu, disabled }) {
  const { aspectRatio, durationMs } = generationArgs;
  return (
    <div className="videoSettings" data-popup>
      <button
        title={aspectRatio === 'auto' ? '根据需求和参考素材选择画面比例' : '画面比例'}
        aria-expanded={menu === 'ratio'} disabled={disabled}
        onClick={() => setMenu(menu === 'ratio' ? null : 'ratio')}
      >
        <Frame ratio={aspectRatio} />{ratioLabel(aspectRatio)}
      </button>
      {menu === 'ratio' && (
        <div className="videoPop ratioPop" role="radiogroup" aria-label="画面比例">
          画面比例
          <div className="ratioOptions">
            {ratios.map((ratio) => (
              <label key={ratio}>
                <input
                  name="aspectRatio" type="radio" checked={ratio === aspectRatio}
                  onChange={() => setGenerationArgs({ ...generationArgs, aspectRatio: ratio })}
                  onClick={() => setMenu(null)}
                />
                <span><Frame ratio={ratio} /></span>
                {ratio === 'auto' ? '智能' : ratio}
              </label>
            ))}
          </div>
        </div>
      )}
      <button
        title={durationMs === -1 ? '根据内容安排时长，15 秒仅为估算' : '视频时长'}
        aria-expanded={menu === 'duration'} disabled={disabled}
        onClick={() => setMenu(menu === 'duration' ? null : 'duration')}
      >
        <Clock3 />{durationLabel(durationMs)}
      </button>
      {menu === 'duration' && (
        <DurationPanel
          durationMs={durationMs}
          change={(ms) => setGenerationArgs({ ...generationArgs, durationMs: ms })}
        />
      )}
    </div>
  );
}
