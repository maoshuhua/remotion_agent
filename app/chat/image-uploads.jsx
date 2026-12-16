import {
  videoModes,
  videoModeDescriptions,
  videoAccept,
  maxVideoMB,
  maxVideoSeconds,
} from '../../src/shared/video-uploads';
import { Play, LoaderCircle, Plus, RotateCcw, Upload, X } from 'lucide-react';
import { imageAccept, imageFormats, maxImageMB, maxImages } from '../../src/shared/image-uploads';

export function UploadMenu({ uploader, attach, disabled, vision, menu, setMenu }) {
  const open = menu === 'upload';
  return (
    <div className="uploadMenu" data-popup>
      <input
        hidden
        type="file"
        ref={uploader}
        multiple
        accept={imageAccept + ',' + videoAccept}
        onChange={(e) => {
          attach(e.target.files);
          e.target.value = '';
        }}
      />
      <button
        className="uploadTrigger"
        aria-expanded={open}
        aria-label="上传素材"
        title={vision ? '上传素材' : '当前模型未启用图片输入'}
        disabled={disabled || !vision}
        onClick={() => setMenu(open ? null : 'upload')}
      >
        <Plus />
        <span>上传素材</span>
      </button>
      {open && (
        <div className="pop uploadPop" role="group" aria-label="上传素材">
          <button
            onClick={() => {
              setMenu(null);
              uploader.current.click();
            }}
          >
            <Upload />
            上传图片或视频
          </button>
          <small>
            1 条 MP4 / MOV · 1–{maxVideoSeconds} 秒 · ≤ {maxVideoMB} MB
            <br />
            最多 {maxImages} 张图片 · 每张 ≤ {maxImageMB} MB
            <br />
            {imageFormats}
          </small>
        </div>
      )}
    </div>
  );
}

export function ImageButton({ image, index, preview, onLoad }) {
  const label = '图片' + (index + 1);
  const legacy = typeof image === 'string';
  const name = legacy ? label : `${label} · ${image.name} · ${image.width}×${image.height}`;
  const url = (path) => '/api/files?preview=1&path=' + encodeURIComponent(path);
  const source = legacy ? image : url(image.thumbnail);
  const full = !legacy && /\.(png|jpeg|webp|gif)$/.test(image.path) ? url(image.path) : source;
  return (
    <button
      className="imageButton"
      title={name}
      aria-label={'预览' + label}
      onClick={() => preview(full, name)}
    >
      <img src={source} alt={label} onLoad={onLoad} draggable={false} />
      <span>{label}</span>
    </button>
  );
}

export function VideoCard({ video, preview, setVideoMode, posting }) {
  const name = video.name + ' · ' + video.width + '×' + video.height;
  const url = (path) => '/api/files?preview=1&path=' + encodeURIComponent(path);
  return (
    <div className="referenceVideo">
      <button
        className="videoCover"
        aria-label={'预览视频 · ' + name}
        onClick={() => preview(url(video.preview), name, 'video')}
      >
        <img src={url(video.thumbnail)} alt="" />
        <Play size={14} fill="currentColor" />
      </button>
      <div className="referenceMeta">
        <span title={name}>
          <b>{video.name}</b> · {+video.duration.toFixed(2)}s
        </span>
        {setVideoMode ? (
          <div className="referenceModes" role="group" aria-label="参考视频用途">
            {Object.entries(videoModes).map(([mode, label]) => (
              <button
                key={mode}
                disabled={posting}
                aria-pressed={mode === video.mode}
                title={videoModeDescriptions[mode]}
                onClick={() => setVideoMode(mode)}
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <small>
            {videoModes[video.mode]} · {video.width}×{video.height}
          </small>
        )}
      </div>
    </div>
  );
}

export function Attachments({ attachments, setVideoMode, setModal, remove, retry, posting }) {
  if (!attachments.length) return null;
  let picture = 0;
  return (
    <div className="attached" aria-label="已选素材">
      {attachments.map((image, index) => {
        const number = image.mode ? 0 : ++picture;
        return (
          <div key={index}>
            {image.error ? (
              <button
                className="imageStatus err"
                onClick={() => retry(index)}
                title={image.error}
                aria-label={'重试上传' + image.file.name}
              >
                <RotateCcw />
                重试
              </button>
            ) : image.file ? (
              <span className="imageStatus" role="status" title={image.file.name}>
                <LoaderCircle className="spin" />
                上传中
              </span>
            ) : image.mode ? (
              <VideoCard
                video={image}
                setVideoMode={setVideoMode}
                posting={posting}
                preview={(url, name, kind) => setModal({ kind, url, name })}
              />
            ) : (
              <ImageButton
                image={image}
                index={number - 1}
                preview={(url, name) => setModal({ kind: 'image', url, name })}
              />
            )}
            <button
              className="remove"
              disabled={posting}
              aria-label={image.mode ? '移除参考视频' : '移除图片' + number}
              onClick={() => remove(index)}
            >
              <X />
            </button>
          </div>
        );
      })}
    </div>
  );
}
