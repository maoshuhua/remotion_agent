import {randomUUID} from 'node:crypto';
import {copyFile, mkdir, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const deps = join(import.meta.dirname, '../../node_modules');
const fontFace = "@font-face{font-family:MotionSC;src:url('assets/noto-sc.woff2') format('woff2');font-weight:400;font-display:block}";

export function serializeVariantScript(params = {}) {
  const json = JSON.stringify(params ?? {}, null, 2)
    .replace(/<\//g, '<\\/')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `window.__MOTION_VARIANT__ = ${json};\n`;
}

// Keep the composition contract local. No sample scene, preset or remote dependencies.
export async function createProject(safe, {project = 'motion', width = 1920, height = 1080, duration = 10, variant}, composition) {
  if (typeof project !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(project))
    throw new Error('请用英文小写、数字和连字符命名');
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192 && n % 2 === 0))
    throw new Error('MP4 宽高需为不超过 8192 的正偶数');
  if (!Number.isFinite(duration) || duration < 0.001 || duration > 3600) throw new Error('无效工程时长');
  const { markup = '<!-- scene -->', css = '', animation = '// animation' } = composition ?? {};
  if (composition && (![css, markup, animation].every(v => typeof v === 'string') ||
      !composition.animation?.trim() || /<\/?script\b/i.test(animation + markup) || /<\/?style\b/i.test(css)))
    throw Error('composition 需 animation 脚本正文，markup、css 和 animation 不带 script 或 style 包装');
  const id = 'hf-' + project + '-' + randomUUID().slice(0, 8);
  const dir = await safe(id);
  const font = join(deps, '@fontsource/noto-sans-sc');
  await mkdir(dir);
  try {
    await mkdir(join(dir, 'assets'));
    await writeFile(join(dir, 'variant.js'), serializeVariantScript(variant));
    await copyFile(join(import.meta.dirname, 'motion-kit.js'), join(dir, 'motion-kit.js'));
    await copyFile(join(deps, 'gsap/dist/gsap.min.js'), join(dir, 'gsap.min.js'));
    await copyFile(join(font, 'files/noto-sans-sc-chinese-simplified-400-normal.woff2'), join(dir, 'assets/noto-sc.woff2'));
    await copyFile(join(font, 'LICENSE'), join(dir, 'assets/Noto-LICENSE.txt'));
    await writeFile(join(dir, 'index.html'), `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=${width}, height=${height}">
  <script src="gsap.min.js"></script>
  <script src="variant.js"></script>
  <script src="motion-kit.js"></script>
  <style>
    ${fontFace}
    * {box-sizing:border-box}
    body {margin:0}
    #root {position:relative;overflow:hidden;width:${width}px;height:${height}px;font-family:MotionSC,sans-serif}
    ${css}
  </style>
</head>
<body>
  <div id="root" data-composition-id="main" data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
    ${markup}
  </div>
  <script>
    const tl = gsap.timeline({paused:true});
    tl.to({}, {duration:${duration}}, 0);
    ${animation}
    window.__timelines = window.__timelines || {};
    window.__timelines.main = tl;
    tl.seek(0);
  </script>
</body>
</html>
`);
    return {ok: true, project: id, entry: id + '/index.html', width, height, duration,
      library: 'gsap.min.js', font: 'assets/noto-sc.woff2', fontFace};
  } catch (error) {
    await rm(dir, {recursive: true, force: true});
    throw error;
  }
}
