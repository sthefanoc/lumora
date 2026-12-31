import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { DatabaseSync, StatementSync } from 'node:sqlite';

/**
 * Faults of the disk for a whole test process. They are SIMULATED: the calls
 * fail as they do on a full or read-only disk, but the disk is not.
 */
export const diskFaults = {
  /** Nothing can be written, but files can be removed. */
  isFull: false,
  /** Not even that. */
  isReadOnly: false,
  /** Called after each removal of a path. */
  onRemoved: (() => {}) as (path: string) => void,
};

const failure = () =>
  diskFaults.isReadOnly
    ? Object.assign(new Error('read-only file system'), { code: 'EROFS' })
    : Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });

function checkWrite(): void {
  if (diskFaults.isFull || diskFaults.isReadOnly) throw failure();
}

const { openSync, rmSync, writeSync } = fs;
fs.openSync = (path, flags, mode) => {
  if (flags !== 'r') checkWrite();
  return openSync(path, flags, mode);
};
fs.writeSync = ((...values: Parameters<typeof writeSync>) => {
  checkWrite();
  return writeSync(...values);
}) as typeof writeSync;
fs.rmSync = (path, options) => {
  if (diskFaults.isReadOnly) throw failure();
  rmSync(path, options);
  diskFaults.onRemoved(String(path));
};
// Also changes what other modules have imported.
syncBuiltinESMExports();

/* eslint-disable @typescript-eslint/unbound-method */
const { exec } = DatabaseSync.prototype;
const { run } = StatementSync.prototype;
/* eslint-enable */
const checkDatabase = () => {
  if (!diskFaults.isFull && !diskFaults.isReadOnly) return;
  throw Object.assign(new Error('database or disk is full'), {
    code: 'ERR_SQLITE_ERROR',
    errcode: diskFaults.isReadOnly ? 8 : 13,
  });
};
DatabaseSync.prototype.exec = function (sql) {
  if (sql.startsWith('BEGIN')) checkDatabase();
  exec.call(this, sql);
};
StatementSync.prototype.run = function (
  this: StatementSync,
  ...values: Parameters<typeof run>
) {
  checkDatabase();
  return run.apply(this, values);
} as typeof run;
