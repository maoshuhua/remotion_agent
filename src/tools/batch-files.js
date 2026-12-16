import { Type } from 'typebox';
import { constants } from 'node:fs';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { workspacePath } from '../workspace/workspace-files.js';
import { mapLimit } from '../shared/concurrency.js';
import { withRuntime } from '../render/render-runtime.js';

export function batchFiles(root, read, write) {
  const readMany = {
    name: 'read_many',
    label: '批量读取',
    executionMode: 'parallel',
    description: '一次按序读取多个独立文件或图片，支持 path、offset、limit。每项独立报告失败。',
    parameters: Type.Object({ files: Type.Array(read.parameters, { minItems: 1, maxItems: 8 }) }),
    async execute(id, { files }, signal) {
      const rows = await mapLimit(files, 4, async (file, i) => {
        signal?.throwIfAborted();
        const header = { type: 'text', text: JSON.stringify({ index: i + 1, path: file.path }) };
        try {
          const answer = await read.execute(id + '-' + i, file, signal);
          return { content: [header, ...answer.content], failed: answer.isError };
        } catch (error) {
          signal?.throwIfAborted();
          return { content: [header, { type: 'text', text: error.message }], failed: true };
        }
      });
      return { content: rows.flatMap((r) => r.content), isError: rows.some((r) => r.failed) };
    },
  };
  const writeMany = {
    name: 'write_many',
    label: '批量写入',
    executionMode: 'sequential',
    description: '并行写入独立文件。每个文件传 path 和 content，已有文件会被覆盖。逐项报告结果。',
    parameters: Type.Object({ files: Type.Array(write.parameters, { minItems: 1, maxItems: 8 }) }),
    async execute(id, { files }, signal) {
      const paths = await Promise.all(
        files.map(async (f) => (await workspacePath(root, f.path)).normalize('NFC').toLowerCase()),
      );
      if (new Set(paths).size !== paths.length) throw Error('同一批次不允许重复路径');
      const results = await mapLimit(files, 4, async (file, i) => {
        signal?.throwIfAborted();
        try {
          const response = await write.execute(id + '-' + i, file, signal);
          return { path: file.path, ok: !response.isError };
        } catch (error) {
          signal?.throwIfAborted();
          return { path: file.path, ok: false, error: error.message };
        }
      });
      return {
        details: results,
        content: [{ type: 'text', text: JSON.stringify(results) }],
        isError: results.some((r) => !r.ok),
      };
    },
  };
  const assets = {
    name: 'prepare_assets',
    label: '批量素材',
    executionMode: 'sequential',
    description: '批量检查本地图片、音视频的尺寸、编码和时长。可传 target 复制到新文件，绝不覆盖。按原顺序返回。',
    parameters: Type.Object({
      files: Type.Array(Type.Object({ path: Type.String(), target: Type.Optional(Type.String()) }), {
        minItems: 1,
        maxItems: 30,
      }),
    }),
    execute(id, { files }, signal) {
      return withRuntime(signal, false, async ({ probe }) => {
        const results = await mapLimit(files, 4, async ({ path, target }) => {
          try {
            signal?.throwIfAborted();
            const src = await workspacePath(root, path);
            const info = await stat(src);
            if (!info.isFile()) throw Error('不是文件');
            const data = await probe([
              '-protocol_whitelist',
              'file',
              '-show_entries',
              'stream=codec_name,width,height,pix_fmt:format=duration',
              '-of',
              'json',
              src,
            ]);
            if (target) {
              const dst = await workspacePath(root, target);
              await mkdir(dirname(dst), { recursive: true });
              signal?.throwIfAborted();
              await copyFile(src, dst, constants.COPYFILE_EXCL);
            }
            return { path, target, size: info.size, ...data };
          } catch (error) {
            signal?.throwIfAborted();
            return { path, error: error.message };
          }
        });
        return {
          details: results,
          content: [{ type: 'text', text: JSON.stringify(results) }],
          isError: results.some((r) => r.error),
        };
      });
    },
  };
  return [readMany, writeMany, assets];
}
