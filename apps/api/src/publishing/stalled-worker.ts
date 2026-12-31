import { createDatabase, withJob, type JobLease } from '@lumora/db';

// For tests: a worker process that locks its job and then stops responding.

const [url, job] = process.argv.slice(2) as [string, string];
await withJob(
  createDatabase({ role: 'lumora_worker', url }),
  JSON.parse(job) as JobLease,
  () => {
    process.stdout.write('locked');
    // Blocks the whole process, so it can neither commit nor roll back.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    return Promise.resolve();
  },
);
