import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import type { Asset } from '@lumora/contracts';
import { fileSize, listDirectory, type Disk } from './disk.ts';
import { Rejection } from './rejection.ts';

/** Supplies the bytes of an asset, or null when it does not have them. */
export type MediaSource = (
  asset: Asset,
) => Promise<AsyncIterable<Uint8Array> | null>;

/** Part of the disk that stays free. */
export const RESERVED_SHARE = 0.2;

/**
 * Media files named by their digest. A file enters the cache only complete,
 * verified and flushed, through one rename from the staging directory.
 */
export class MediaCache {
  readonly #disk: Disk;
  readonly #media: string;
  readonly #staging: string;
  readonly #checks = new Map<string, Promise<boolean>>();

  constructor(directory: string, disk: Disk) {
    this.#disk = disk;
    this.#media = join(directory, 'media');
    this.#staging = join(directory, 'staging');
  }

  path(digest: string): string {
    return join(this.#media, digest);
  }

  /** Whether the file exists with the right length. Does not read it. */
  async has({ digest, byteLength }: Asset): Promise<boolean> {
    return (await fileSize(this.path(digest))) === byteLength;
  }

  /**
   * Whether the file matches its digest. Each file is read once in each run of
   * the agent, because a set with many clips takes long to read on the Pi.
   */
  async verify(asset: Asset): Promise<boolean> {
    if (!(await this.has(asset))) return false;
    let check = this.#checks.get(asset.digest);
    if (!check) {
      check = digestOf(this.path(asset.digest)).then(
        (digest) => digest === asset.digest,
        () => false,
      );
      this.#checks.set(asset.digest, check);
      if (!(await check)) this.#checks.delete(asset.digest);
    }
    return check;
  }

  /** Removes what an interrupted import left. Call it under the import lock. */
  async clearStaging(): Promise<void> {
    await this.#disk.createDirectory(this.#media);
    await this.#disk.createDirectory(this.#staging);
    for (const name of await listDirectory(this.#staging)) {
      await this.#disk.remove(join(this.#staging, name));
    }
  }

  /**
   * Checks that the bytes fit beside the reserved share. Removes media that no
   * kept set references first, and only as much as needed.
   */
  async makeRoom(bytes: number, keep: ReadonlySet<string>): Promise<void> {
    await this.#disk.createDirectory(this.#media);
    if (await this.#fits(bytes)) return;
    for (const name of await listDirectory(this.#media)) {
      if (keep.has(name)) continue;
      await this.#disk.remove(this.path(name));
      this.#checks.delete(name);
      if (await this.#fits(bytes)) return;
    }
    // Without new media there is nothing to stage, so a full disk does not
    // stop a schedule that changes only text.
    if (bytes > 0) {
      throw new Rejection(
        'insufficient-storage',
        `${bytes} bytes do not fit beside the reserved space`,
      );
    }
  }

  async add(asset: Asset, source: MediaSource): Promise<void> {
    const chunks = await source(asset);
    if (!chunks) {
      throw new Rejection('missing-asset', `No file for ${asset.digest}`);
    }
    const staged = join(this.#staging, asset.digest);
    try {
      await this.#disk.write(staged, verified(chunks, asset));
    } catch (error) {
      await this.#disk.remove(staged);
      throw error;
    }
    await this.#disk.rename(staged, this.path(asset.digest));
    await this.#disk.syncDirectory(this.#media);
    this.#checks.set(asset.digest, Promise.resolve(true));
  }

  /**
   * Moves a complete and flushed file of the same filesystem into the cache.
   * A file with other content stays where it is.
   */
  async adopt(asset: Asset, path: string): Promise<void> {
    if ((await digestOf(path)) !== asset.digest) {
      throw new Rejection('corrupt-asset', `Wrong content for ${asset.digest}`);
    }
    await this.#disk.rename(path, this.path(asset.digest));
    await this.#disk.syncDirectory(this.#media);
    this.#checks.set(asset.digest, Promise.resolve(true));
  }

  async #fits(bytes: number): Promise<boolean> {
    const { total, available } = await this.#disk.space(this.#media);
    return available - bytes >= total * RESERVED_SHARE;
  }
}

/** Passes the bytes on and fails at the end unless they are the asset. */
async function* verified(
  chunks: AsyncIterable<Uint8Array>,
  { digest, byteLength }: Asset,
): AsyncIterable<Uint8Array> {
  const hash = createHash('sha256');
  let length = 0;
  for await (const chunk of chunks) {
    length += chunk.length;
    if (length > byteLength) break;
    hash.update(chunk);
    yield chunk;
  }
  if (length !== byteLength || hash.digest('hex') !== digest) {
    throw new Rejection('corrupt-asset', `Wrong content for ${digest}`);
  }
}

export async function digestOf(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}
