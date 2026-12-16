import { limiter } from '../../src/shared/concurrency.js';
import { useEffect, useRef, useState } from 'react';
import {
  imageFormat,
  imageFormats,
  maxImages,
  maxImageBytes,
  maxImageMB,
} from '../../src/shared/image-uploads';
import { isVideoName, maxVideoBytes, maxVideoMB } from '../../src/shared/video-uploads';

async function upload(file, signal, video) {
  const route = video ? 'videos' : 'images';
  const response = await fetch('/api/' + route + '?name=' + encodeURIComponent(file.name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '上传失败');
  return result;
}

export default function useUploads({ config, disabled, setError, focus }) {
  const [attachments, setAttachments] = useState([]);
  const pending = useRef(new Set());
  const queue = useRef(limiter(3));

  function cancelAll() {
    for (const controller of pending.current) controller.abort();
    pending.current.clear();
  }
  useEffect(() => cancelAll, []);

  function resetAttachments(next = []) {
    cancelAll();
    setAttachments(next);
  }

  function enqueue(file) {
    const controller = new AbortController();
    pending.current.add(controller);
    const video = isVideoName(file.name);
    const item = { file, controller, ...(video ? { mode: 'recreate' } : {}) };
    queue.current(async () => {
      let result;
      try {
        if (controller.signal.aborted) return;
        result = await upload(file, controller.signal, video);
        if (video) result.mode = item.mode;
      } catch (err) {
        if (controller.signal.aborted) return;
        result = { file, error: err.message, mode: item.mode };
        setError(file.name + ' · ' + err.message);
      } finally {
        pending.current.delete(controller);
      }
      if (!controller.signal.aborted)
        setAttachments((list) => list.map((entry) => (entry === item ? result : entry)));
    });
    return item;
  }

  function attach(files) {
    if (!files?.length || disabled) return;
    if (!config?.vision) return setError('当前模型未启用图片输入');
    let videos = attachments.filter((a) => a.mode).length;
    let pictures = attachments.length - videos;
    const accepted = [];
    let error = '';
    for (const file of files) {
      const video = isVideoName(file.name);
      if (!video && !imageFormat(file.name)) error = '请选择 MP4、MOV 视频或 ' + imageFormats + ' 图片';
      else if (!file.size) error = '不能上传空文件';
      else if (video && file.size > maxVideoBytes) error = '视频不能超过 ' + maxVideoMB + ' MB';
      else if (!video && file.size > maxImageBytes) error = '单张图片不能超过 ' + maxImageMB + ' MB';
      else if (video && videos) error = '每条消息可选一条参考视频，请先移除原视频';
      else if (!video && pictures >= maxImages) error = '每条消息最多可添加 ' + maxImages + ' 张图片';
      else {
        if (video) videos++;
        else pictures++;
        accepted.push(enqueue(file));
      }
    }
    setError(error);
    setAttachments((list) => [...list, ...accepted]);
    focus();
  }

  function remove(index) {
    attachments[index].controller?.abort();
    setAttachments((list) => list.filter((_, i) => i !== index));
    setError('');
  }

  function retry(index) {
    const item = enqueue(attachments[index].file);
    setAttachments((list) => list.map((entry, i) => (i === index ? item : entry)));
    setError('');
  }

  function setVideoMode(mode) {
    setAttachments((list) => list.map((entry) => (entry.mode && !entry.file ? { ...entry, mode } : entry)));
  }

  return {
    attachments,
    attach,
    resetAttachments,
    setVideoMode,
    remove,
    retry,
    uploading: attachments.some((item) => item.file),
  };
}
