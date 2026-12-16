import { createHash, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { get } from 'node:https';
import { isIP } from 'node:net';
import { join } from 'node:path';
import ipaddr from 'ipaddr.js';
import { publishFile, withRuntime } from '../render/render-runtime.js';
import { limiter, mapLimit } from '../shared/concurrency.js';
import { workspacePath } from '../workspace/workspace-files.js';
import { SearchError } from './client.js';

const slot = limiter(4);
const maxBytes = 6 * 1024 * 1024;

// Validate addresses inside the socket's lookup so a second DNS resolution cannot change the destination.
export function publicAddress(address) {
  const ip = ipaddr.process(address);
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::'), 3));
}

function publicLookup(host, options, callback) {
  lookup(host, { ...options, all: true }, (error, records) => {
    if (error) return callback(error);
    const valid = records.filter(r => publicAddress(r.address));
    if (!valid.length) return callback(Error('没有可用的公网地址'));
    if (options.all) return callback(null, valid);
    callback(null, valid[0].address, valid[0].family);
  });
}

export async function downloadPreview(raw, signal, redirects = 2) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
    throw Error('无效的图片地址');
  }
  const response = await new Promise((resolve, reject) => {
    get(url, { signal, lookup: publicLookup, agent: false }, resolve).on('error', reject);
  });
  const { statusCode, headers } = response;
  if (statusCode !== 200 || Number(headers['content-length']) > maxBytes) {
    response.destroy();
    if (redirects && [301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
      return downloadPreview(new URL(headers.location, url), signal, redirects - 1);
    }
    throw Error('图片不可用');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of response) {
    length += chunk.length;
    if (length > maxBytes) throw Error('图片过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decoder(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'mjpeg';
  if (bytes.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
}

async function tile({ job, encode }, item, index, signal, download) {
  const { thumbnail, ...result } = item;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  for (const url of new Set([thumbnail, item.url])) {
    if (deadline.aborted) break;
    if (!url) continue;
    try {
      const data = await download(url, deadline);
      const codec = decoder(data);
      if (!codec) continue;
      const input = 'source-' + index;
      const file = 'tile-' + index + '.png';
      await writeFile(join(job, input), data);
      await encode(['-y', '-protocol_whitelist', 'file', '-f', 'image2pipe', '-c:v', codec,
        '-max_pixels', '24000000', '-i', input, '-frames:v', '1', '-vf',
        'scale=476:356:force_original_aspect_ratio=decrease,pad=480:360:(ow-iw)/2:(oh-ih)/2:color=0x17191c,setsar=1,format=rgb24', file]);
      const digest = createHash('sha256').update(await readFile(join(job, file))).digest('hex');
      const thumb = file + '.rgb';
      await encode(['-y', '-i', file, '-vf', 'scale=12:12:flags=area', '-frames:v', '1',
        '-pix_fmt', 'rgb24', '-f', 'rawvideo', thumb]);
      return { file, digest, result, pixels: await readFile(join(job, thumb)) };
    } catch {
      signal.throwIfAborted();
    }
  }
}

export async function imageSheet(root, candidates, limit, signal, download = downloadPreview) {
  return withRuntime(signal, false, async runtime => {
    const { encode, job } = runtime;
    const seen = new Set(), results = [], fingerprints = [];
    for (let i = 0; i < candidates.length && results.length < limit;) {
      const batch = candidates.slice(i, i + Math.min(4, limit - results.length));
      const tiles = await mapLimit(batch, 4, (item, offset) =>
        slot(() => tile(runtime, item, i + offset, signal, download), signal));
      i += batch.length;
      for (const entry of tiles) {
        if (!entry || seen.has(entry.digest)) continue;
        seen.add(entry.digest);
        if (fingerprints.some(pixels => pixels.reduce((sum, v, i) =>
          sum + Math.abs(v - entry.pixels[i]), 0) / pixels.length < 4)) continue;
        fingerprints.push(entry.pixels);
        await rename(join(job, entry.file), join(job, 'ref-' + results.length + '.png'));
        results.push({ ref: results.length + 1, ...entry.result });
      }
    }
    if (!results.length) throw new SearchError('候选图均无法读取，未获得视觉参考');
    const cols = Math.min(3, results.length);
    const filters = ['tile=' + cols + 'x' + Math.ceil(results.length / cols) + ':color=0x17191c'];
    results.forEach(({ ref }, i) => {
      filters.push('drawtext=fontfile=/System/Library/Fonts/Menlo.ttc:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.8:boxborderw=6' +
        ':x=' + (i % cols * 480 + 14) + ':y=' + (Math.floor(i / cols) * 360 + 14) + ':text=' + String(ref).padStart(2, '0'));
    });
    if (cols === 3) filters.push('scale=1080:-2:flags=lanczos');
    const name = 'sheet.jpg';
    let bytes;
    for (const quality of [4, 8, 15, 25]) {
      await encode(['-y', '-i', 'ref-%d.png', '-vf', filters.join(','), '-frames:v', '1',
        '-q:v', String(quality), '-pix_fmt', 'yuvj420p', name]);
      bytes = await readFile(join(job, name));
      if (bytes.length <= 500 * 1024) break;
    }
    signal.throwIfAborted();
    const sheet = await publishFile(path => workspacePath(root, path), join(job, name),
      'assets/.search/' + randomUUID() + '.jpg');
    return { results, sheet, inline: { type: 'image', mimeType: 'image/jpeg', data: bytes.toString('base64') } };
  });
}
