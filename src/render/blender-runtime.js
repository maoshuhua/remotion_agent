import { access, constants, readFile } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { localEnvironment } from '../workspace/local-environment.js';

const runner = join(import.meta.dirname, 'blender/runner.py');

async function binary() {
  const paths = process.env.BLENDER_PATH
    ? [process.env.BLENDER_PATH]
    : [
        '/Applications/Blender.app/Contents/MacOS/Blender',
        ...localEnvironment()
          .PATH.split(delimiter)
          .map((dir) => join(dir, 'blender')),
      ];
  for (const path of paths) {
    if (
      isAbsolute(path) &&
      (await access(path, constants.X_OK).then(
        () => true,
        () => false,
      ))
    )
      return path;
  }
  throw Error('找不到 Blender 可执行文件，请安装 Blender 或用 BLENDER_PATH 指定绝对路径');
}

export async function executeBlender({ job, run }, args, onUpdate) {
  const onStdout = args.action === 'preview_range'
    ? progressOutput((args.endFrame - args.startFrame + 1) / args.step, onUpdate)
    : args.action === 'render' ? progressOutput(args.frames, onUpdate) : undefined;
  const timeout = Number(process.env.BLENDER_TIMEOUT_SECONDS || 1800);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 86400)
    throw Error('BLENDER_TIMEOUT_SECONDS 需在 1–86400 之间');
  await run(
    await binary(),
    [
      '--background',
      '--factory-startup',
      '--disable-autoexec',
      ...(['preview', 'preview_range', 'render'].includes(args.action) ? ['scene.blend'] : []),
      '--python-exit-code',
      '1',
      '--python',
      runner,
      '--',
      JSON.stringify(args.engine === 'CYCLES' && process.env.BLENDER_CYCLES_DEVICE === 'CPU'
        ? { ...args, cyclesDevice: 'CPU' } : args),
    ],
    false,
    {
      timeoutMs: timeout * 1000, onStdout,
      // Only the default final render timeout measures inactivity. Explicit limits stay absolute.
      progressLimitMs: args.action === 'render' && !process.env.BLENDER_TIMEOUT_SECONDS ? 86400_000 : undefined,
    },
  );
  return JSON.parse(await readFile(join(job, 'report.json'), 'utf8'));
}

// Pipe chunks can split the marker at any byte. Report at most once a second plus the last frame.
export function progressOutput(frames, onUpdate) {
  let rest = '', highest = 0,
    last = 0;
  return (chunk) => {
    const previous = highest;
    const lines = (rest + chunk).split('\n');
    rest = lines.pop().slice(-256);
    for (const line of lines) {
      const frame = Number(line.match(/^MOTION_FRAME=(\d+)$/)?.[1]);
      if (!(frame > highest && frame <= frames)) continue;
      highest = frame;
      if (frame === frames || Date.now() - last >= 1000) {
        last = Date.now();
        onUpdate?.({ content: [], details: { frame, frames } });
      }
    }
    return highest > previous;
  };
}
