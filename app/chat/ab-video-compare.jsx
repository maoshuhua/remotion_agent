import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Columns2,
  Download,
  ImagePlus,
  LayoutList,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Split,
  Volume2,
  VolumeX,
} from 'lucide-react';

function sizeLabel(size) {
  if (!Number.isFinite(size) || size <= 0) return '';
  if (size < 1024) return size + ' B';
  if (size < 1048576) return (size / 1024).toFixed(1) + ' KB';
  return (size / 1048576).toFixed(1) + ' MB';
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0.00s';
  return sec.toFixed(2) + 's';
}

function parseVariantChoice(file, index) {
  const fallbackBadge = String.fromCharCode(65 + (index % 26));
  if (file.variant?.label) {
    const badge = (file.variant.id || fallbackBadge).toUpperCase().slice(0, 6);
    return {
      key: file.path,
      badge,
      title: file.variant.label,
      summary: file.variant.summary || '',
      path: file.path,
      fileName: file.file_name,
      size: file.size,
      url: '/api/files?path=' + encodeURIComponent(file.path),
      previewUrl: '/api/files?preview=1&path=' + encodeURIComponent(file.path),
      isReference: false,
    };
  }
  const match = /^variant-([A-Za-z0-9_-]+)-[a-f0-9]{12}-/i.exec(file.file_name || '');
  const badge = (match?.[1] || fallbackBadge).toUpperCase().slice(0, 6);
  return {
    key: file.path,
    badge,
    title: match ? `版本 ${badge}` : `方案 ${badge} · ${file.file_name}`,
    summary: '',
    path: file.path,
    fileName: file.file_name,
    size: file.size,
    url: '/api/files?path=' + encodeURIComponent(file.path),
    previewUrl: '/api/files?preview=1&path=' + encodeURIComponent(file.path),
    isReference: false,
  };
}

function referenceChoice(referenceVideo) {
  if (!referenceVideo?.preview) return null;
  return {
    key: 'ref:' + referenceVideo.id,
    badge: '原片',
    title: '参考原片 · ' + referenceVideo.name,
    summary: `${referenceVideo.width}×${referenceVideo.height} · ${+Number(referenceVideo.duration).toFixed(2)}s`,
    path: referenceVideo.path,
    fileName: referenceVideo.name,
    size: referenceVideo.size,
    url: '/api/files?path=' + encodeURIComponent(referenceVideo.path),
    previewUrl: '/api/files?preview=1&path=' + encodeURIComponent(referenceVideo.preview),
    isReference: true,
  };
}

export function FissionQuickBar({ file, referenceVideo, comparingRef, setComparingRef, prepareAction, disabled }) {
  if (!prepareAction) return null;
  return (
    <div className="fissionBar" role="group" aria-label="泛化与 A/B 测试快捷操作">
      {referenceVideo?.preview && (
        <button
          type="button"
          className={'fissionChip' + (comparingRef ? ' active' : '')}
          aria-pressed={comparingRef}
          onClick={() => setComparingRef(!comparingRef)}
        >
          <Columns2 />
          <span>{comparingRef ? '收起原片对比' : '对比原片'}</span>
        </button>
      )}
      <button
        type="button"
        className="fissionChip"
        disabled={disabled}
        title="选择新图片替换主体，自动保持宽高比与动效节奏"
        onClick={() =>
          prepareAction({
            openUpload: true,
            text: `基于刚完成的动效工程（${file.path}）进行泛化复刻：将主体替换为新上传的图片素材（保持原始宽高比安全适配），并结合新图配色微调细节后导出交付。`,
          })
        }
      >
        <ImagePlus />
        <span>换图泛化</span>
      </button>
      <button
        type="button"
        className="fissionChip"
        disabled={disabled}
        title="沿用动效骨架，修改卖点文案、品牌配色或目标比例"
        onClick={() =>
          prepareAction({
            text: `基于刚完成的动效母版（${file.path}）进行泛化改编，保留分镜节奏与运动曲线，按以下新要求调整文案、配色或比例：`,
          })
        }
      >
        <SlidersHorizontal />
        <span>改需求泛化</span>
      </button>
      <button
        type="button"
        className="fissionChip primary"
        disabled={disabled}
        title="基于参数化母版一次批量渲染 A/B 双版本进行同屏对比测试"
        onClick={() =>
          prepareAction({
            text: '基于当前动效工程参数化母版，使用 hyperframes variants 一次裂变导出 A/B 两个差异化测试版本（版本 A 强化核心卖点直击与稳健构图，版本 B 采用高反差前 3 秒视觉钩子与差异化配色/文案），并一并交付同屏对比。',
          })
        }
      >
        <Split />
        <span>生成 A/B 测试版</span>
      </button>
    </div>
  );
}

export default function ABVideoCompare({
  files,
  referenceVideo,
  prepareAction,
  disabled,
  onReady,
  defaultWithReference = false,
  onCloseReferenceCompare,
  closeLabel = '返回单卡',
}) {
  const refOption = referenceChoice(referenceVideo);
  const variantOptions = files.map(parseVariantChoice);
  const options = defaultWithReference && refOption
    ? [refOption, ...variantOptions]
    : refOption
      ? [...variantOptions, refOption]
      : variantOptions;

  const [leftKey, setLeftKey] = useState(options[0]?.key || '');
  const [rightKey, setRightKey] = useState(options[1]?.key || options[0]?.key || '');
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [audioSide, setAudioSide] = useState('mute');
  const [time, setTime] = useState(0);
  const [durations, setDurations] = useState({});
  const [dims, setDims] = useState({});
  const leftRef = useRef(null);
  const rightRef = useRef(null);

  const left = options.find((o) => o.key === leftKey) || options[0];
  const right = options.find((o) => o.key === rightKey) || options[1] || options[0];
  const maxDuration = Math.max(durations[left?.key] || 0, durations[right?.key] || 0, 0.01);

  useEffect(() => {
    setPlaying(false);
    setTime(0);
    if (leftRef.current) {
      leftRef.current.pause();
      leftRef.current.currentTime = 0;
    }
    if (rightRef.current) {
      rightRef.current.pause();
      rightRef.current.currentTime = 0;
    }
  }, [left?.key, right?.key]);

  function seekBoth(nextTime) {
    const clamped = Math.max(0, Math.min(maxDuration, nextTime));
    setTime(clamped);
    for (const el of [leftRef.current, rightRef.current]) {
      if (el && Number.isFinite(el.duration)) {
        el.currentTime = Math.min(clamped, Math.max(0, el.duration - 0.001));
      } else if (el) {
        el.currentTime = clamped;
      }
    }
  }

  async function togglePlay() {
    const a = leftRef.current;
    const b = rightRef.current;
    if (!a || !b) return;
    if (playing) {
      a.pause();
      b.pause();
      setPlaying(false);
      return;
    }
    const atEnd = time >= maxDuration - 0.04;
    const startAt = atEnd ? 0 : time;
    seekBoth(startAt);
    setPlaying(true);
    await Promise.allSettled([a.play(), b.play()]);
  }

  function stepFrame(delta) {
    leftRef.current?.pause();
    rightRef.current?.pause();
    setPlaying(false);
    seekBoth(time + delta / 30);
  }

  function downloadVariant(item) {
    const link = document.createElement('a');
    link.href = item.url;
    link.download = item.fileName;
    link.click();
  }

  function cycleAudio() {
    setAudioSide((prev) => (prev === 'mute' ? 'left' : prev === 'left' ? 'right' : 'mute'));
  }

  const audioLabel =
    audioSide === 'mute' ? '静音对比' : audioSide === 'left' ? `听 ${left?.badge}` : `听 ${right?.badge}`;

  return (
    <section className="abWorkbench" aria-label="视频同屏同步对比工作台">
      <header className="abHeader">
        <div className="abTitleGroup">
          <span className="abBadgePill">
            <Columns2 />
            {defaultWithReference ? '原片 vs 复刻泛化同屏对比' : 'A/B 创意同屏对比测试'}
          </span>
          {options.length > 2 && (
            <div className="abSelectors">
              <label>
                <span>左屏</span>
                <select value={left?.key} onChange={(e) => setLeftKey(e.target.value)} aria-label="选择左屏对比视频">
                  {options.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.badge} · {opt.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>右屏</span>
                <select value={right?.key} onChange={(e) => setRightKey(e.target.value)} aria-label="选择右屏对比视频">
                  {options.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.badge} · {opt.title}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
        {onCloseReferenceCompare && (
          <button type="button" className="abModeBtn" onClick={onCloseReferenceCompare}>
            <LayoutList />
            <span>{closeLabel}</span>
          </button>
        )}
      </header>

      <div className="abStage">
        {[
          { side: 'left', item: left, ref: leftRef, muted: audioSide !== 'left' },
          { side: 'right', item: right, ref: rightRef, muted: audioSide !== 'right' },
        ].map(({ side, item, ref, muted }) => (
          <div className="abPane" key={side + ':' + item.key} data-reference={item.isReference || undefined}>
            <div className="abPaneTop">
              <span className={'abVariantTag' + (item.isReference ? ' ref' : ` ${side}`)}>{item.badge}</span>
              <strong title={item.title}>{item.title}</strong>
              <button
                type="button"
                className="abDownloadBtn"
                title={'下载 ' + item.fileName}
                aria-label={'下载 ' + item.fileName}
                onClick={() => downloadVariant(item)}
              >
                <Download />
              </button>
            </div>
            <div className="abVideoViewport" onClick={togglePlay}>
              <video
                ref={ref}
                src={item.previewUrl}
                muted={muted}
                loop={loop}
                playsInline
                preload="metadata"
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setDurations((d) => ({ ...d, [item.key]: v.duration || 0 }));
                  if (v.videoWidth && v.videoHeight) {
                    setDims((d) => ({ ...d, [item.key]: `${v.videoWidth}×${v.videoHeight}` }));
                  }
                  onReady?.();
                }}
                onTimeUpdate={(e) => {
                  if (side === 'left') setTime(e.currentTarget.currentTime);
                }}
                onEnded={() => {
                  if (!loop) setPlaying(false);
                }}
              />
            </div>
            <div className="abPaneMeta">
              <span>{[dims[item.key], sizeLabel(item.size)].filter(Boolean).join(' · ') || item.fileName}</span>
              {item.summary && <small title={item.summary}>{item.summary}</small>}
            </div>
          </div>
        ))}
      </div>

      <div className="abTransport">
        <div className="abButtons">
          <button
            type="button"
            className="abPlayBtn"
            onClick={togglePlay}
            aria-label={playing ? '同步暂停' : '同步播放'}
          >
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
            <span>{playing ? '暂停' : '同步播放'}</span>
          </button>
          <button type="button" className="abToolBtn" title="后退 1 帧" aria-label="后退 1 帧" onClick={() => stepFrame(-1)}>
            <SkipBack />
          </button>
          <button type="button" className="abToolBtn" title="前进 1 帧" aria-label="前进 1 帧" onClick={() => stepFrame(1)}>
            <SkipForward />
          </button>
          <button
            type="button"
            className="abJumpChip"
            title="跳至 0 秒检查首帧入场"
            onClick={() => {
              leftRef.current?.pause();
              rightRef.current?.pause();
              setPlaying(false);
              seekBoth(0);
            }}
          >
            <RotateCcw />
            <span>首帧</span>
          </button>
          <button
            type="button"
            className="abJumpChip"
            title="跳至黄金前 3 秒钩子位置对比"
            onClick={() => {
              leftRef.current?.pause();
              rightRef.current?.pause();
              setPlaying(false);
              seekBoth(Math.min(1.5, maxDuration * 0.35));
            }}
          >
            <Sparkles />
            <span>前3s钩子</span>
          </button>
        </div>

        <div className="abScrubber">
          <input
            type="range"
            aria-label="同屏同步进度条"
            min="0"
            max={maxDuration}
            step="0.01"
            value={Math.min(time, maxDuration)}
            onChange={(e) => seekBoth(e.target.valueAsNumber)}
          />
          <span className="abClock">
            {formatTime(time)} / {formatTime(maxDuration)}
          </span>
        </div>

        <div className="abToggles">
          <button
            type="button"
            className={'abToolBtn' + (loop ? ' active' : '')}
            aria-pressed={loop}
            title="循环播放"
            onClick={() => setLoop(!loop)}
          >
            <Repeat />
          </button>
          <button type="button" className="abAudioBtn" onClick={cycleAudio} title="切换监听音轨">
            {audioSide === 'mute' ? <VolumeX /> : <Volume2 />}
            <span>{audioLabel}</span>
          </button>
        </div>
      </div>

      {prepareAction && (
        <div className="abDecisionBar" role="group" aria-label="A/B 优选与二次泛化">
          {!left?.isReference && (
            <button
              type="button"
              className="fissionChip"
              disabled={disabled}
              onClick={() =>
                prepareAction({
                  text: `A/B 测试选定「${left.badge} · ${left.title}」（${left.path}）作为胜出方案，请保留该版视觉与钩子设定，进一步优化以下细节：`,
                })
              }
            >
              <CheckCircle2 />
              <span>选 {left.badge} 继续深化</span>
            </button>
          )}
          {!right?.isReference && right?.key !== left?.key && (
            <button
              type="button"
              className="fissionChip"
              disabled={disabled}
              onClick={() =>
                prepareAction({
                  text: `A/B 测试选定「${right.badge} · ${right.title}」（${right.path}）作为胜出方案，请保留该版视觉与钩子设定，进一步优化以下细节：`,
                })
              }
            >
              <CheckCircle2 />
              <span>选 {right.badge} 继续深化</span>
            </button>
          )}
          <button
            type="button"
            className="fissionChip"
            disabled={disabled}
            onClick={() =>
              prepareAction({
                openUpload: true,
                text: '基于当前参数化动效母版，替换为我新上传的图片素材（保持原始宽高比安全适配），使用 hyperframes variants 再裂变导出一组新的 A/B 测试版本同屏对比。',
              })
            }
          >
            <ImagePlus />
            <span>换图再做 A/B 裂变</span>
          </button>
        </div>
      )}
    </section>
  );
}
