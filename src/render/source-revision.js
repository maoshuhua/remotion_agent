import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { mapLimit } from '../shared/concurrency.js';

export async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function sourceTree(dir, dest) {
  const hash = createHash('sha256');
  const paths = [];
  let bytes = 0,
    files = 0;
  async function visit(sub) {
    for (const name of (await readdir(join(dir, sub))).sort()) {
      if (name.startsWith('.') || name === 'node_modules' || (!sub && name === 'out')) continue;
      const local = join(sub, name),
        src = join(dir, local);
      const stat = await lstat(src);
      if (++files > 2000 || (bytes += stat.size) > 512 * 1024 ** 2) throw new Error('工程超过 2000 项或 512 MiB');
      if (stat.isDirectory()) {
        await visit(local);
      } else {
        if (!stat.isFile() || stat.nlink !== 1) throw new Error('工程不允许链接或特殊文件');
        paths.push({ local, src });
      }
    }
  }
  await visit('');
  const checksums = await mapLimit(paths, 4, async ({ local, src }) => {
    const target = dest ? join(dest, local) : src;
    if (dest) {
      await mkdir(dirname(target), { recursive: true });
      await copyFile(src, target);
    }
    return JSON.stringify([local, await digest(target)]);
  });
  for (const item of checksums) hash.update(item);
  return hash.digest('hex');
}
