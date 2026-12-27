import { hasCode } from './disk.ts';

/** Stable codes for the log and the heartbeat. */
export type StorageCode =
  // These can pass, so the agent tries again.
  | 'insufficient-storage'
  | 'storage-busy'
  | 'storage-unavailable'
  // These need new provisioning.
  | 'storage-damaged'
  | 'storage-unsupported'
  | 'history-lost';

export class StorageError extends Error {
  override name = 'StorageError';
  readonly code: StorageCode;

  constructor(code: StorageCode, message: string) {
    super(message);
    this.code = code;
  }
}

export const isPermanent = (code: StorageCode | null): boolean =>
  code === 'storage-damaged' ||
  code === 'storage-unsupported' ||
  code === 'history-lost';

/** SQLite could not grow its shared memory file. */
const SQLITE_IOERR_SHMSIZE = 4874;

/** The code of a storage failure, or null for any other error. */
export function storageCodeOf(error: unknown): StorageCode | null {
  if (error instanceof StorageError) return error.code;
  if (hasCode(error, 'ENOSPC', 'EDQUOT')) return 'insufficient-storage';
  if (hasCode(error, 'EIO', 'EROFS', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE')) {
    return 'storage-unavailable';
  }
  if (!hasCode(error, 'ERR_SQLITE_ERROR')) return null;
  const { errcode } = error as Error & { errcode: number };
  if (errcode === SQLITE_IOERR_SHMSIZE) return 'insufficient-storage';
  // The low byte of an extended code is the primary one.
  switch (errcode & 0xff) {
    case 5: // SQLITE_BUSY
    case 6: // SQLITE_LOCKED
      return 'storage-busy';
    case 13: // SQLITE_FULL
      return 'insufficient-storage';
    case 8: // SQLITE_READONLY
    case 10: // SQLITE_IOERR
    case 14: // SQLITE_CANTOPEN
      return 'storage-unavailable';
    case 11: // SQLITE_CORRUPT
    case 26: // SQLITE_NOTADB
      return 'storage-damaged';
    default:
      return null;
  }
}
