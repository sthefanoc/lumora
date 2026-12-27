import { readFileSync } from 'node:fs';
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Asset } from '@lumora/contracts';
import { fileSize, listDirectory } from '../disk.ts';
import { Rejection } from '../rejection.ts';
import { idleLimit, ServiceError, type Fetch } from './client.ts';

/**
 * Files on their way to the media cache. A part stays over failures and
 * restarts, and continues only on the same version of the object.
 */
export class Downloads {
  readonly #directory: string;
  readonly #fetch: Fetch;

  constructor(directory: string, fetch: Fetch = globalThis.fetch) {
    this.#directory = join(directory, 'downloads');
    this.#fetch = fetch;
  }

  path(digest: string): string {
    return join(this.#directory, digest);
  }

  #versionPath(digest: string): string {
    return `${this.path(digest)}.version`;
  }

  /** Removes the parts of files that are not wanted any more. */
  async keepOnly(assets: readonly Asset[]): Promise<void> {
    await mkdir(this.#directory, { recursive: true });
    const wanted = new Set(assets.map(({ digest }) => digest));
    for (const name of await listDirectory(this.#directory)) {
      if (wanted.has(name.slice(0, 64))) continue;
      await rm(join(this.#directory, name), { force: true });
    }
  }

  async receivedBytes(assets: readonly Asset[]): Promise<number> {
    let sum = 0;
    for (const { digest, byteLength } of assets) {
      sum += Math.min(byteLength, (await fileSize(this.path(digest))) ?? 0);
    }
    return sum;
  }

  async discard(digest: string): Promise<void> {
    await rm(this.#versionPath(digest), { force: true });
    await rm(this.path(digest), { force: true });
  }

  /**
   * Receives the rest of a file. The caller compares the digest.
   *
   * @param getUrl Gives a new address. An old one can have ended.
   * @param onProgress Called when bytes were saved.
   */
  async receive(
    { digest, byteLength }: Asset,
    getUrl: () => Promise<string>,
    signal: AbortSignal,
    onProgress: () => void,
  ): Promise<void> {
    const version = this.#version(digest);
    let offset =
      version === null ? 0 : ((await fileSize(this.path(digest))) ?? 0);
    if (version !== null && offset === byteLength) return;
    if (offset >= byteLength) offset = 0;

    const url = await getUrl();
    const limit = idleLimit(signal);
    try {
      const response = await this.#fetch(url, {
        headers: {
          // A compressed answer would have other positions.
          'Accept-Encoding': 'identity',
          ...(offset > 0 && {
            Range: `bytes=${offset}-`,
            'If-Range': version!,
          }),
        },
        redirect: 'error',
        signal: limit.signal,
      });
      const { status, headers, body } = response;
      const etag = headers.get('etag');
      const isRest =
        status === 206 &&
        offset > 0 &&
        etag === version &&
        headers.get('content-range') ===
          `bytes ${offset}-${byteLength - 1}/${byteLength}`;
      if (!isRest && status !== 200) {
        await body?.cancel();
        // Another version, or a part that does not belong to this object.
        if (status === 206 || status === 416) await this.discard(digest);
        throw new ServiceError(status, 'download-refused');
      }
      const length = headers.get('content-length');
      if (
        !body ||
        headers.has('content-encoding') ||
        (!isRest && length !== null && Number(length) !== byteLength)
      ) {
        await body?.cancel();
        throw new Rejection('corrupt-asset', `Wrong length for ${digest}`);
      }

      if (!isRest) {
        offset = 0;
        await this.discard(digest);
        // Only a strong tag names exact bytes.
        if (etag?.startsWith('"')) {
          await writeFile(this.#versionPath(digest), etag, { flush: true });
        }
      }
      const file = await open(this.path(digest), offset > 0 ? 'a' : 'w');
      try {
        for await (const chunk of body as AsyncIterable<Uint8Array>) {
          limit.touch();
          offset += chunk.length;
          if (offset > byteLength) {
            throw new Rejection('corrupt-asset', `Too long: ${digest}`);
          }
          await file.appendFile(chunk);
          onProgress();
        }
      } finally {
        // What was received should also survive a power cut.
        await file.sync().finally(() => file.close());
      }
      if (offset < byteLength) {
        throw new ServiceError(status, 'download-incomplete');
      }
    } catch (error) {
      if (error instanceof Rejection) await this.discard(digest);
      throw error;
    } finally {
      limit.end();
    }
  }

  #version(digest: string): string | null {
    try {
      return readFileSync(this.#versionPath(digest), 'utf8') || null;
    } catch {
      return null;
    }
  }
}
