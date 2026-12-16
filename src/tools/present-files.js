import {access, constants, lstat, realpath} from 'node:fs/promises';
import {basename, join, relative} from 'node:path';
import {defineTool} from '@earendil-works/pi-coding-agent';
import {Type} from 'typebox';
import {fileMime, validFilePath, workspacePath} from '../workspace/workspace-files.js';

async function describeFile(root, input) {
  if (!validFilePath(input)) {
    return {status: 'error', error: '请使用工作区内的相对路径'};
  }
  try {
    const target = await workspacePath(root, input);
    const stat = await lstat(target);
    if (!stat.isFile() || stat.nlink !== 1) return {status: 'error', error: '仅支持普通文件'};
    await access(target, constants.R_OK);
    const path = relative(root, target);
    const url = new URL('/api/files', 'http://127.0.0.1:' + Number(process.env.PORT || 3100));
    url.searchParams.set('path', path);
    return {
      status: 'success', path, file_name: basename(path), size: stat.size,
      mime_type: fileMime(path),
      url: url.href,
    };
  } catch (error) {
    // File system errors may contain absolute host paths.
    return {status: 'error', error: error.code === 'ENOENT' ? '文件不存在' : '文件不可访问'};
  }
}

export function presentFiles(root, fileCards, canDeliver) {
  return defineTool({
    name: 'present_files',
    label: 'Present files',
    description: 'Deliver existing files to the user. Pass workspace-relative filepaths. Report failures by input position. ' +
      (fileCards ? 'Chat shows file cards with downloads automatically. Do not repeat URLs unless asked.'
        : 'Include successful download URLs as Markdown links in your reply.'),
    parameters: Type.Object({
      filepaths: Type.Array(Type.String({minLength: 1, pattern: '\\S'}), {minItems: 1}),
    }, {additionalProperties: false}),
    executionMode: 'sequential',
    async execute(_id, {filepaths}, signal) {
      if (!Array.isArray(filepaths) || !filepaths.length ||
          filepaths.some(path => typeof path !== 'string' || !path.trim())) {
        throw new Error('filepaths 必须是非空路径字符串数组');
      }
      if (await realpath(root).catch(() => null) !== root) throw new Error('工作区路径无效');
      const files = [];
      for (const path of filepaths) {
        signal?.throwIfAborted();
        const info = await describeFile(root, path);
        if (info.status === 'success' && !await canDeliver(join(root, info.path))) {
          files.push({status: 'error', error: '请先用 media_probe 验收当前版本成片'});
        } else files.push(info);
      }
      const count = files.filter(file => file.status === 'success').length;
      const success = count === files.length;
      const lines = files.map((file, i) => file.status === 'success'
        ? `${i + 1}. ${file.file_name} (${file.size} bytes) ${file.url}`
        : `${i + 1}. 失败，${file.error}`);
      return {
        content: [{type: 'text', text: [`已交付 ${count}/${files.length} 个文件`, ...lines].join('\n')}],
        details: {success, files},
        isError: !success,
      };
    },
  });
}
