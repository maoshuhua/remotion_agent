import { useRef, useState } from 'react';
import { CircleAlert, Columns2, Download, Expand, FileText, Film, ImageIcon, LoaderCircle, Music, Info, Pause, Play, AudioLines } from 'lucide-react';
import ABVideoCompare, { FissionQuickBar } from './ab-video-compare';

function sizeLabel(size) {
  if (size < 1024) return size + ' B';
  if (size < 1048576) return (size / 1024).toFixed(1) + ' KB';
  if (size < 1073741824) return (size / 1048576).toFixed(1) + ' MB';
  return (size / 1073741824).toFixed(1) + ' GB';
}

function clock(seconds) {
  if (!Number.isFinite(seconds)) return '--:--';
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(v => String(v).padStart(2, '0')).join(':');
}

function AudioPlayer({ media, name }) {
  const ref = useRef(null);
  const [duration, setDuration] = useState(NaN);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const Icon = playing ? Pause : Play;
  return (
    <div className="soundPlayer">
      <audio
        {...media}
        ref={ref}
        onDurationChange={e => setDuration(e.currentTarget.duration)}
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <div className="soundDisc"><AudioLines /></div>
      <div className="soundTrack">
        <strong title={name}>{name}</strong>
        <input
          type="range" aria-label={'调整播放进度 ' + name}
          min="0" max={duration || 0} step="0.01" value={time}
          disabled={!Number.isFinite(duration)}
          aria-valuetext={clock(time) + ' / ' + clock(duration)}
          onChange={e => {
            ref.current.currentTime = e.target.valueAsNumber;
            setTime(e.target.valueAsNumber);
          }}
        />
        <span>{playing || time > 0 ? clock(time) + ' / ' : ''}{clock(duration)}</span>
      </div>
      <button
        className="soundPlay" aria-label={(playing ? '暂停 ' : '播放 ') + name}
        onClick={() => {
          if (playing) ref.current.pause();
          else ref.current.play().catch(error => {
            if (error.name !== 'AbortError') media.onError();
          });
        }}
      >
        <Icon fill="currentColor" />
      </button>
    </div>
  );
}

function FileCard({ file, preview, onReady }) {
  const [unplayable, setUnplayable] = useState(false);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState('');
  const [info, setInfo] = useState(false);
  const [dimensions, setDimensions] = useState('');
  const inline = file.preview && !unplayable;
  const url = '/api/files?path=' + encodeURIComponent(file.path);
  const source = url + '&preview=1';
  const name = file.file_name;
  const extension = name.includes('.') ? name.split('.').pop().toUpperCase() : '';
  const Icon = { video: Film, image: ImageIcon, audio: Music }[file.preview] || FileText;

  async function download() {
    setChecking(true);
    try {
      const response = await fetch(url, { method: 'HEAD' });
      if (!response.ok) {
        setNotice(response.status === 404 ? '文件已移除，请重新交付。' : '文件不可访问。');
        return;
      }
      setNotice('');
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
    } catch {
      setNotice('无法连接本地服务，请重试。');
    } finally {
      setChecking(false);
    }
  }

  const media = {
    src: source,
    onError: () => setUnplayable(true),
    onLoadedMetadata: onReady,
    preload: 'metadata',
    'aria-label': '播放 ' + name,
  };
  const downloadButton = (
    <button
      className="deliveryDownload" disabled={checking}
      aria-label={'下载 ' + name} title={'下载 ' + name} onClick={download}
    >
      {checking ? <LoaderCircle className="spin" /> : <Download />}
    </button>
  );
  return (
    <figure className={'delivery ' + (inline ? file.preview : 'document')}>
      {inline && (
        <div className="mediaSurface">
          {file.preview === 'video' && (
            <video {...media} controls playsInline onLoadedMetadata={e => {
              const video = e.currentTarget;
              setDimensions(video.videoWidth + ' × ' + video.videoHeight);
              onReady?.();
            }} />
          )}
          {file.preview === 'audio' && <AudioPlayer media={media} name={name} />}
          {file.preview === 'image' && (
            <button className="deliveryImage" aria-label={'放大 ' + name} onClick={() => preview(source, name)}>
              <img src={source} alt={name} onLoad={onReady} onError={() => setUnplayable(true)} />
              <Expand />
            </button>
          )}
          {file.frameTime != null && <span className="frameTime">{file.frameTime} 秒</span>}
          {file.variant?.label && (
            <span className="variantOverlayBadge">
              {file.variant.id ? `${file.variant.id} · ` : ''}
              {file.variant.label}
            </span>
          )}
          <div className="mediaActions">
            <button
              title={'详细信息 ' + name} aria-label={'详细信息 ' + name} aria-expanded={info}
              onClick={() => setInfo(!info)}
            ><Info /></button>
            {downloadButton}
          </div>
        </div>
      )}
      {(!inline || info) && (
        <figcaption>
          <Icon />
          <div className="deliveryInfo">
            <strong title={file.path}>{name}</strong>
            <span>{[dimensions, extension.length <= 8 && extension, sizeLabel(file.size)].filter(Boolean).join(' · ')}</span>
          </div>
          {!inline && downloadButton}
        </figcaption>
      )}
      {(notice || unplayable) && (
        <div className="deliveryNotice" role="status">
          <CircleAlert />
          {notice || '无法预览此文件，可尝试下载。'}
        </div>
      )}
    </figure>
  );
}

export default function Delivery({
  files,
  preview,
  onReady,
  referenceVideo = null,
  prepareAction = null,
  disabled = false,
}) {
  const [expanded, setExpanded] = useState(false);
  const [viewStyle, setViewStyle] = useState('ab');
  const [comparingRef, setComparingRef] = useState(false);

  const frames = files.filter((file) => file.frameTime != null);
  const items = files.filter((file) => file.frameTime == null);
  const videoFiles = items.filter((file) => file.status === 'success' && file.preview === 'video');
  const isMultiVideo = videoFiles.length >= 2;
  const showMultiAb = isMultiVideo && viewStyle === 'ab';
  const showSingleRefCompare = !isMultiVideo && videoFiles.length === 1 && comparingRef && referenceVideo?.preview;

  return (
    <>
      {isMultiVideo && viewStyle === 'list' && (
        <div className="abSwitchBanner">
          <button type="button" className="fissionChip primary" onClick={() => setViewStyle('ab')}>
            <Columns2 />
            <span>切换到 A/B 同屏同步对比（{videoFiles.length} 个版本）</span>
          </button>
        </div>
      )}
      {showMultiAb && (
        <ABVideoCompare
          files={videoFiles}
          referenceVideo={referenceVideo}
          prepareAction={prepareAction}
          disabled={disabled}
          onReady={onReady}
          closeLabel="独立列表"
          onCloseReferenceCompare={() => setViewStyle('list')}
        />
      )}
      {showSingleRefCompare && (
        <ABVideoCompare
          files={videoFiles}
          referenceVideo={referenceVideo}
          prepareAction={prepareAction}
          disabled={disabled}
          onReady={onReady}
          defaultWithReference
          closeLabel="返回单卡"
          onCloseReferenceCompare={() => setComparingRef(false)}
        />
      )}
      {items.map((file, index) => {
        if ((showMultiAb || showSingleRefCompare) && file.status === 'success' && file.preview === 'video') {
          return null;
        }
        return file.status === 'success' ? (
          <FileCard key={index + file.path} file={file} preview={preview} onReady={onReady} />
        ) : (
          <div className="deliveryFailure" role="status" key={index}>
            <CircleAlert />第 {index + 1} 个文件未交付 · {file.error}
          </div>
        );
      })}
      {!isMultiVideo && videoFiles.length === 1 && (
        <FissionQuickBar
          file={videoFiles[0]}
          referenceVideo={referenceVideo}
          comparingRef={comparingRef}
          setComparingRef={setComparingRef}
          prepareAction={prepareAction}
          disabled={disabled}
        />
      )}
      {!!frames.length && (
        <details className="deliveryFrames" onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary>查看单帧原图（{frames.length} 张）</summary>
          {expanded && (
            <div>
              {frames.map((file) => (
                <FileCard key={file.path} file={file} preview={preview} />
              ))}
            </div>
          )}
        </details>
      )}
    </>
  );
}
