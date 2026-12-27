import {
  mkdir,
  open,
  readdir,
  rename,
  rm,
  stat,
  statfs,
} from 'node:fs/promises';
import { dirname } from 'node:path';

/**
 * Every operation that changes the media cache. Tests replace it to fill the
 * disk or to stop the process between two steps.
 */
export interface Disk {
  createDirectory(path: string): Promise<void>;
  /** Writes a new file and flushes its content to the device. */
  write(path: string, chunks: AsyncIterable<Uint8Array>): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Makes renames and removals in the directory survive a power loss. */
  syncDirectory(path: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Bytes of the filesystem that holds the path. */
  space(path: string): Promise<{ total: number; available: number }>;
}

export const systemDisk: Disk = {
  async createDirectory(path) {
    const first = await mkdir(path, { recursive: true });
    if (first !== undefined) await this.syncDirectory(dirname(first));
  },
  async write(path, chunks) {
    const file = await open(path, 'w');
    try {
      for await (const chunk of chunks) await file.writeFile(chunk);
      await file.sync();
    } finally {
      await file.close();
    }
  },
  rename,
  async syncDirectory(path) {
    const directory = await open(path, 'r');
    try {
      await directory.sync();
    } finally {
      await directory.close();
    }
  },
  remove: (path) => rm(path, { force: true }),
  async space(path) {
    const { blocks, bavail, bsize } = await statfs(path);
    return { total: blocks * bsize, available: bavail * bsize };
  },
};

/** Size of a regular file, or null when there is none that can be read. */
export async function fileSize(path: string): Promise<number | null> {
  try {
    const entry = await stat(path);
    return entry.isFile() ? entry.size : null;
  } catch {
    return null;
  }
}

export async function listDirectory(path: string): Promise<string[]> {
  try {
    return await readdir(path);
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return [];
    throw error;
  }
}

export const hasCode = (error: unknown, ...codes: string[]): boolean =>
  error instanceof Error &&
  'code' in error &&
  typeof error.code === 'string' &&
  codes.includes(error.code);
