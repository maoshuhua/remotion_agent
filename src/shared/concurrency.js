// FIFO admission. Wait for active work before returning errors or cleaning up its files.
export function limiter(limit) {
  let active = 0;
  const queue = [];
  function drain() {
    while (active < limit && queue.length) {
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
  return (run, signal) =>
    new Promise((resolve, reject) => {
      const item = {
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

export async function mapLimit(items, limit, fn) {
  const results = [];
  let next = 0,
    failure;
  async function worker() {
    while (!failure && next < items.length) {
      const index = next++;
      try {
        results[index] = await fn(items[index], index);
      } catch (error) {
        failure ??= error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw failure;
  return results;
}
