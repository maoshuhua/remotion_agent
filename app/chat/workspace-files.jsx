import { useEffect, useState } from 'react';
import { FolderOpen, ChevronRight, Download, File, Folder, LoaderCircle, ArrowLeft } from 'lucide-react';
import { request } from './chat-client';
import IconButton from './icon-button';

export default function Files() {
  const [dir, setDir] = useState(''),
    [files, setFiles] = useState(null),
    [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    setFiles(null);
    setError('');
    request('files?path=' + encodeURIComponent(dir))
      .then((list) => {
        if (alive) setFiles(list);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [dir]);
  return (
    <>
      <div className="folderName">
        {dir && (
          <IconButton label="上一级" onClick={() => setDir(dir.split('/').slice(0, -1).join('/'))}>
            <ArrowLeft />
          </IconButton>
        )}
        workspace/{dir}
      </div>
      <div className="fileList">
        {error ? (
          <p className="err">{error}</p>
        ) : !files ? (
          <LoaderCircle className="spin" />
        ) : files.length === 0 ? (
          <div className="fileEmpty">
            <FolderOpen />
            此目录暂无文件
          </div>
        ) : (
          files.map((f) => {
            const path = dir ? dir + '/' + f.name : f.name;
            return f.dir ? (
              <button key={path} onClick={() => setDir(path)}>
                <Folder />
                {f.name}
                <ChevronRight />
              </button>
            ) : (
              <a key={path} href={'/api/files?path=' + encodeURIComponent(path)} download={f.name}>
                <File />
                {f.name}
                <Download />
              </a>
            );
          })
        )}
      </div>
      <p className="explain">所有对话共用本机 workspace 目录。点击文件即可下载。</p>
    </>
  );
}
