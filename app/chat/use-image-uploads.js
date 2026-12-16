import {limiter} from '../../src/shared/concurrency.js';
import { useEffect, useRef, useState } from 'react';
import { imageFormat, imageFormats, maxImages, maxImageBytes, maxImageMB } from '../../src/shared/image-uploads';

async function upload(file, signal) {
  const response = await fetch('/api/images?name=' + encodeURIComponent(file.name), {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file, signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '上传失败');
  return result;
}

export default function useImageUploads({ config, disabled, setError, focus }) {
  const [images, setImages] = useState([]);
  const pending = useRef(new Set());
  const queue = useRef(limiter(3));

  function cancelAll() {
    for (const controller of pending.current) controller.abort();
    pending.current.clear();
  }
  useEffect(() => cancelAll, []);

  function resetImages(next = []) {
    cancelAll();
    setImages(next);
  }

  function enqueue(file) {
    const controller = new AbortController();
    pending.current.add(controller);
    const item = { file, controller };
    // Limit uploads to bound memory, keeping the user's order even across drops.
    queue.current(async () => {
      let result;
      try {
        if (controller.signal.aborted) return;
        result = await upload(file, controller.signal);
      } catch (err) {
        if (controller.signal.aborted) return;
        result = { file, error: err.message };
        setError(file.name + ' · ' + err.message);
      } finally {
        pending.current.delete(controller);
      }
      if (!controller.signal.aborted)
        setImages((list) => list.map((entry) => entry === item ? result : entry));
    });
    return item;
  }

  function attach(files) {
    if (!files?.length || disabled) return;
    if (!config?.vision) return setError('当前模型未启用图片输入');
    if (images.length + files.length > maxImages) return setError(`每条消息最多可添加 ${maxImages} 张图片`);
    const accepted = [];
    let error = '';
    for (const file of files) {
      if (!imageFormat(file.name)) error = '请选择 ' + imageFormats + ' 图片';
      else if (!file.size) error = '不能上传空图片';
      else if (file.size > maxImageBytes) error = `单张图片不能超过 ${maxImageMB} MB`;
      else accepted.push(enqueue(file));
    }
    setError(error);
    setImages((list) => [...list, ...accepted]);
    focus();
  }

  function remove(index) {
    images[index].controller?.abort();
    setImages((list) => list.filter((_, i) => i !== index));
    setError('');
  }

  function retry(index) {
    const item = enqueue(images[index].file);
    setImages((list) => list.map((entry, i) => i === index ? item : entry));
    setError('');
  }

  return { images, attach, resetImages, remove, retry, uploading: images.some((item) => item.file) };
}
