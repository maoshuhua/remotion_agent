import { Type } from 'typebox';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { workspacePath } from '../workspace/workspace-files.js';
import { mapLimit } from '../shared/concurrency.js';
import { withRuntime } from '../render/render-runtime.js';
import { extractHexPalette } from '../render/video-motion.js';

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
      return withRuntime(signal, false, async ({ probe, encode, job }) => {
        const results = await mapLimit(files, 4, async ({ path, target }, idx) => {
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
            let imageMeta;
            const stream = data.streams?.find((s) => s.width > 0 && s.height > 0);
            if (stream && /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(path)) {
              const { width, height, pix_fmt = '' } = stream;
              const aspectRatio = +(width / height).toFixed(4);
              const orientation =
                width > height * 1.08 ? 'landscape' : height > width * 1.08 ? 'portrait' : 'square';
              const hasAlpha = /rgba|yuva|pal8|ya|argb|abgr|bgra/i.test(pix_fmt);
              let palette = [];
              try {
                const rgbPath = join(job, `asset-${idx}.rgb`);
                await encode([
                  '-protocol_whitelist',
                  'file',
                  '-i',
                  src,
                  '-frames:v',
                  '1',
                  '-vf',
                  'scale=48:48:flags=area',
                  '-f',
                  'rawvideo',
                  '-pix_fmt',
                  'rgb24',
                  rgbPath,
                ]);
                palette = extractHexPalette(await readFile(rgbPath), 5);
              } catch {}
              imageMeta = { width, height, aspectRatio, orientation, hasAlpha, palette };
            }
            if (target) {
              const dst = await workspacePath(root, target);
              await mkdir(dirname(dst), { recursive: true });
              signal?.throwIfAborted();
              await copyFile(src, dst, constants.COPYFILE_EXCL);
            }
            return { path, target, size: info.size, ...data, ...(imageMeta ? { imageMeta } : {}) };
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
