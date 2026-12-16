import { randomUUID } from 'node:crypto';
import { Type } from 'typebox';
import { limiter } from '../shared/concurrency.js';

const admit = limiter(2);
const receipt = (details) => ({ content: [{ type: 'text', text: JSON.stringify(details) }], details });

export function audioJobs(audio) {
  const jobs = new Map();
  let controller = new AbortController();
  const start = {
    ...audio,
    description:
      audio.description + ' 视频配乐用 background=true 提交，继续制作画面，整合前用 await_audio 获取结果。',
    parameters: Type.Object(
      { ...audio.parameters.properties, background: Type.Optional(Type.Boolean()) },
      { additionalProperties: false },
    ),
    async execute(id, { background, ...args }, signal) {
      signal?.throwIfAborted();
      const key = JSON.stringify(args, Object.keys(args).sort());
      const existing = jobs.get(key);
      if (existing)
        return background ? receipt({ job_id: existing.id, status: existing.status }) : existing.promise;
      const stop = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const run = () => audio.execute(id, args, stop);
      if (!background) return admit(run, stop);
      const job = { id: randomUUID(), status: 'running' };
      jobs.set(key, job);
      job.promise = admit(run, stop).then(
        (result) => {
          job.status = 'done';
          return result;
        },
        (error) => {
          job.status = 'error';
          return { ...receipt({ success: false, error: error.message }), isError: true };
        },
      );
      return receipt({ job_id: job.id, status: job.status });
    },
  };
  const wait = {
    name: 'await_audio',
    label: '获取音频',
    executionMode: 'sequential',
    description: '等待指定后台音频并返回本地文件和实测时长。只需调用一次，失败不得重提。',
    parameters: Type.Object({ job_id: Type.String() }, { additionalProperties: false }),
    async execute(id, { job_id }, signal) {
      const job = [...jobs.values()].find((j) => j.id === job_id);
      if (!job) throw Error('本轮没有该音频任务');
      signal?.throwIfAborted();
      const cancel = () => controller.abort();
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        const result = await job.promise;
        job.collected = true;
        return result;
      } finally {
        signal?.removeEventListener('abort', cancel);
      }
    },
  };
  return {
    start,
    wait,
    pending: () => [...jobs.values()].filter((j) => !j.collected).map(({ id, status }) => ({ id, status })),
    clear() {
      controller.abort();
      jobs.clear();
      controller = new AbortController();
    },
  };
}
