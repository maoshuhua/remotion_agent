import { availableParallelism, totalmem } from 'node:os';
import { limiter } from '../shared/concurrency.js';

function priorityLimiter(limit) {
  let active = 0;
  const queue = [];
  function drain() {
    while (active < limit && queue.length) {
      queue.sort((a, b) => a.priority - b.priority);
      active++;
      const { run, resolve, reject } = queue.shift();
      Promise.resolve()
        .then(run)
        .then(resolve, reject)
        .finally(() => {
          active--;
          drain();
        });
    }
  }
  return (run, signal, priority = 0) =>
    new Promise((resolve, reject) => {
      const item = {
        priority,
        resolve,
        reject,
        run() {
          signal?.removeEventListener('abort', cancel);
          signal?.throwIfAborted();
          return run();
        },
      };
      function cancel() {
        const index = queue.indexOf(item);
        if (index !== -1) queue.splice(index, 1);
        reject(signal.reason);
      }
      signal?.throwIfAborted();
      signal?.addEventListener('abort', cancel, { once: true });
      queue.push(item);
      drain();
    });
}

// Allow concurrent EEVEE renders and shortest-shot-first scheduling on high-capacity hosts.
export function blenderScheduler(parallel) {
  const defaultParallel = availableParallelism() >= 8 && totalmem() >= 24 * 1024 ** 3;
  const highCapacity = parallel === undefined && availableParallelism() >= 10 && totalmem() >= 24 * 1024 ** 3;
  const isParallel = parallel ?? defaultParallel;
  const render = priorityLimiter(highCapacity ? 2 : 1);
  const preview = isParallel ? limiter(highCapacity ? 2 : 1) : render;
  const shots = new Map();
  return async (shotKey, action, task, signal, priority = 0) => {
    const entry = shots.get(shotKey) ?? { schedule: limiter(1), count: 0 };
    shots.set(shotKey, entry);
    entry.count++;
    try {
      return await entry.schedule(
        () => (action === 'render' ? render(task, signal, priority) : preview(task, signal)),
        signal,
      );
    } finally {
      if (--entry.count === 0) shots.delete(shotKey);
    }
  };
}
