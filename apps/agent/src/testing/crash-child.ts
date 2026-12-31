import { appendFileSync, readFileSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { DatabaseSync, StatementSync } from 'node:sqlite';
import { directorySource } from '../activate.ts';
import { importManifest } from '../agent.ts';
import { readConfig } from '../config.ts';
import { systemDisk, type Disk } from '../disk.ts';

/**
 * Imports a manifest and kills itself at one step. Only the crash test starts
 * this program.
 *
 * Arguments: configuration, manifest, media directory, wall time, trace file
 * and the number of the step, or 0 to finish.
 */
const [, , config = '', manifest = '', media = '', time, trace = '', stop] =
  process.argv;

let steps = 0;
/** Marks a point between two operations, where power can fail. */
function step(name: string, detail: Record<string, string> = {}) {
  steps += 1;
  appendFileSync(trace, `${JSON.stringify({ name, ...detail })}\n`);
  if (steps === Number(stop)) process.kill(process.pid, 'SIGKILL');
}

// Watches the system call itself, so an operation that forgets to flush is not
// recorded as flushed.
let isFlushed = false;
const handle = await open(config, 'r');
const prototype = Object.getPrototypeOf(handle) as FileHandle;
await handle.close();
// eslint-disable-next-line @typescript-eslint/unbound-method
const { sync } = prototype;
prototype.sync = async function (this: FileHandle) {
  await sync.call(this);
  isFlushed = true;
};
async function flushing(operation: () => Promise<void>): Promise<boolean> {
  isFlushed = false;
  await operation();
  return isFlushed;
}

const disk: Disk = {
  async createDirectory(path) {
    await systemDisk.createDirectory(path);
    step('created', { path });
  },
  async write(path, chunks) {
    step('write', { path });
    async function* parts() {
      for await (const chunk of chunks) {
        for (const part of [chunk.subarray(0, 100), chunk.subarray(100)]) {
          yield part;
          step('wrote part', { path });
        }
      }
    }
    const flushed = await flushing(() => systemDisk.write(path, parts()));
    step(flushed ? 'flushed' : 'written', { path });
  },
  async rename(from, to) {
    await systemDisk.rename(from, to);
    step('renamed', { from, path: to });
  },
  async syncDirectory(path) {
    const flushed = await flushing(() => systemDisk.syncDirectory(path));
    step(flushed ? 'flushed directory' : 'skipped directory', { path });
  },
  async remove(path) {
    await systemDisk.remove(path);
    step('removed', { path });
  },
  space: () => Promise.resolve({ total: 1e9, available: 1e9 }),
};

// SQLite has no seam in the agent, so the steps come from the driver itself.
/* eslint-disable @typescript-eslint/unbound-method */
const { exec } = DatabaseSync.prototype;
DatabaseSync.prototype.exec = function (sql) {
  const isTransaction = /^(BEGIN IMMEDIATE|COMMIT)/.test(sql);
  if (isTransaction) step(`before ${sql}`);
  exec.call(this, sql);
  if (isTransaction) step(`after ${sql}`);
};
const { run } = StatementSync.prototype;
StatementSync.prototype.run = function (
  this: StatementSync,
  ...values: Parameters<typeof run>
) {
  const result = run.apply(this, values);
  step('statement');
  return result;
} as typeof run;
/* eslint-enable */

const wallMs = Number(time);
await importManifest(
  readConfig(config),
  {
    disk,
    watchNetwork: () => () => {},
    clock: {
      bootId: 'boot',
      wallMs: () => wallMs,
      monotonicMs: () => 0,
      synchronizedMs: () => wallMs,
      rtcMs: () => null,
    },
  },
  readFileSync(manifest, 'utf8'),
  directorySource(media),
);
