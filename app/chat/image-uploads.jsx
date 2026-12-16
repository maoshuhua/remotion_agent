import { LoaderCircle, Plus, RotateCcw, Upload, X } from 'lucide-react';
import { imageAccept, imageFormats, maxImageMB, maxImages } from '../../src/shared/image-uploads';

export function UploadMenu({ uploader, attach, disabled, vision, menu, setMenu }) {
  const open = menu === 'upload';
  return (
    <div className="uploadMenu" data-popup>
      <input hidden type="file" ref={uploader} multiple accept={imageAccept}
        onChange={(e) => {
          attach(e.target.files);
          e.target.value = '';
        }}
      />
      <button className="uploadTrigger" aria-expanded={open} aria-label="上传素材"
        title={vision ? '上传素材' : '当前模型未启用图片输入'} disabled={disabled || !vision}
        onClick={() => setMenu(open ? null : 'upload')}>
        <Plus /><span>上传素材</span>
      </button>
      {open && (
        <div className="pop uploadPop" role="group" aria-label="上传素材">
          <button onClick={() => { setMenu(null); uploader.current.click(); }}>
            <Upload />本地上传
          </button>
          <small>最多 {maxImages} 张图片 · 每张 ≤ {maxImageMB} MB<br />{imageFormats}</small>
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
    <button className="imageButton" title={name} aria-label={'预览' + label} onClick={() => preview(full, name)}>
      <img src={source} alt={label} onLoad={onLoad} draggable={false} />
      <span>{label}</span>
    </button>
  );
}

export function Attachments({ images, setModal, remove, retry, posting }) {
  if (!images.length) return null;
  return (
    <div className="attached" aria-label="已选素材">
      {images.map((image, index) => (
        <div key={index}>
          {image.error ? (
            <button className="imageStatus err" onClick={() => retry(index)} title={image.error}
              aria-label={'重试上传' + image.file.name}><RotateCcw />重试</button>
          ) : image.file ? (
            <span className="imageStatus" role="status" title={image.file.name}>
              <LoaderCircle className="spin" />上传中
            </span>
          ) : (
            <ImageButton image={image} index={index}
              preview={(url, name) => setModal({ kind: 'image', url, name })} />
          )}
          <button className="remove" disabled={posting} aria-label={'移除图片' + (index + 1)}
            onClick={() => remove(index)}><X /></button>
        </div>
      ))}
    </div>
  );
}
