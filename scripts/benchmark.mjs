import { mkdtemp, readFile, writeFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTools } from '../src/tools/tool-registry.js';
import { withRuntime } from '../src/render/render-runtime.js';
import { sourceTree } from '../src/render/source-revision.js';
import { inspectMovie } from '../src/render/media-probe.js';

const dir = await mkdtemp(join(await realpath(tmpdir()), 'motion-bench-'));
try {
  const spec = { width: 1920, height: 1080, duration: 10, fps: 30, silent: true };
  const hf = createTools(dir).find((t) => t.name === 'hyperframes');
  const { entry, project } = (await hf.execute('test', { action: 'init', ...spec })).details;
  const file = join(dir, entry);
  await writeFile(
    file,
    (await readFile(file, 'utf8')).replace(
      '// animation',
      `
  for(let i=0;i<80;i++){
    const el=document.createElement('div');
    document.getElementById('root').appendChild(el);
    el.style.cssText='position:absolute;width:90px;height:90px;border-radius:30%;background:hsl('+i*4+' 80% 60%);top:'+i*12+'px';
    tl.to(el,{x:1800,rotation:360,duration:8,ease:'none'},i/40);
  }`,
    ),
  );
  for (const workers of [1, 2, 4])
    await withRuntime(undefined, true, async ({ job, hf, encode }) => {
      await sourceTree(join(dir, project), join(job, project));
      const path = join(job, 'result.mp4');
      const start = performance.now();
      await hf(['render', project, '--output', path, '--fps', '30', '--workers', String(workers)]);
      const seconds = (performance.now() - start) / 1000;
      const report = await inspectMovie(path, spec);
      if (!report.ok) throw Error(JSON.stringify(report));
      const frames = await encode(['-i', path, '-vf', 'select=not(mod(n\\,50))', '-f', 'framemd5', '-']);
      console.log({
        workers,
        seconds,
        frames: report.actual.frames,
        decoded: report.decoded,
        unique: new Set(
          frames
            .split('\n')
            .filter((s) => s.startsWith('0,'))
            .map((s) => s.split(',').pop()),
        ).size,
      });
    });
} finally {
  await rm(dir, { recursive: true, force: true });
}
