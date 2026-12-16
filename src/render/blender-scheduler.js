import { availableParallelism, totalmem } from 'node:os';
import { limiter } from '../shared/concurrency.js';

// One full render per host process. On larger machines allow one other workspace
// to build or inspect a scene without queuing behind an entire animation.
export function blenderScheduler(parallel = availableParallelism() >= 8 && totalmem() >= 24 * 1024 ** 3) {
  const render = limiter(1);
  const preview = parallel ? limiter(1) : render;
  const roots = new Map();
  return async (root, action, task, signal) => {
    const entry = roots.get(root) ?? { schedule: limiter(1), count: 0 };
    roots.set(root, entry);
    entry.count++;
    try {
      const schedule = action === 'render' ? render : preview;
      return await entry.schedule(() => schedule(task, signal), signal);
    } finally {
      if (--entry.count === 0) roots.delete(root);
    }
  };
}
