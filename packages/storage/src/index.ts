import { createHash } from 'node:crypto';
import { createWriteStream, openAsBlob } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AwsClient, AwsV4Signer } from 'aws4fetch';
import type { StorageConfig } from './config.ts';

export * from './config.ts';

/** Largest source file, by decision 0013. */
export const MAX_SOURCE_BYTES = 100 * 1024 * 1024;
export const UPLOAD_URL_SECONDS = 15 * 60;

/** Longest lifetime of a download URL (docs/architecture.md). */
export const DOWNLOAD_URL_SECONDS = 5 * 60;

/** Bounds one transfer, including its retries. The caller repeats the job. */
const TRANSFER_TIMEOUT_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10 * 1000;

/**
 * Uploads wait under `quarantine/` and only the worker reads them. Files for
 * players are under `media/`. The digest in the name means that a late or
 * repeated upload can never replace a file with other content.
 */
export const quarantineKey = (organizationId: string, assetId: string) =>
  `quarantine/${organizationId}/${assetId}`;
export const mediaPrefix = (organizationId: string, assetId: string) =>
  `media/${organizationId}/${assetId}/`;
export const mediaKey = (
  organizationId: string,
  assetId: string,
  digest: string,
) => `${mediaPrefix(organizationId, assetId)}${digest}`;

export interface FileDescription {
  /** Lowercase hexadecimal SHA-256. */
  digest: string;
  byteLength: number;
  mimeType: string;
}

export interface PresignedUpload {
  method: 'PUT';
  url: string;
  /** The client must send exactly these. The browser adds the length itself. */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface PresignedDownload {
  url: string;
  expiresAt: Date;
}

const toAmzDate = (time: Date) =>
  time.toISOString().replace(/[:-]|\.\d{3}/g, '');

/** Names the request and status only: answers can repeat keys. */
export class StorageError extends Error {
  readonly code: string;

  constructor(operation: string, status: number) {
    super('Storage request failed');
    this.name = 'StorageError';
    this.code = `${operation}_${status}`;
  }
}

/** The stored object is not the one that was announced. */
export class ContentMismatchError extends Error {}

/** One private bucket of an S3-compatible service. */
export class Storage {
  readonly #config: StorageConfig;
  readonly #client: AwsClient;

  constructor(config: StorageConfig) {
    this.#config = config;
    this.#client = new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      region: config.region,
      service: 's3',
      retries: 2,
    });
  }

  /**
   * A URL that accepts one exact file. Length, digest and type are signed, so
   * storage refuses a request that announces another one.
   */
  async presignUpload(
    key: string,
    file: FileDescription,
    now = new Date(),
  ): Promise<PresignedUpload> {
    const headers = {
      'Content-Type': file.mimeType,
      'x-amz-checksum-sha256': Buffer.from(file.digest, 'hex').toString(
        'base64',
      ),
    };
    const { url } = await new AwsV4Signer({
      ...this.#config,
      service: 's3',
      method: 'PUT',
      url: `${this.#url(key)}?X-Amz-Expires=${UPLOAD_URL_SECONDS}`,
      headers: { ...headers, 'Content-Length': String(file.byteLength) },
      datetime: toAmzDate(now),
      signQuery: true,
      allHeaders: true,
    }).sign();
    return {
      method: 'PUT',
      url: url.href,
      headers,
      expiresAt: new Date(now.getTime() + UPLOAD_URL_SECONDS * 1000),
    };
  }

  /**
   * A URL that reads one file for five minutes, or until `notAfter` if that is
   * earlier. The caller must have checked access to the file.
   */
  async presignDownload(
    key: string,
    { notAfter, now = new Date() }: { notAfter?: Date | null; now?: Date } = {},
  ): Promise<PresignedDownload> {
    const left = notAfter
      ? Math.floor((notAfter.getTime() - now.getTime()) / 1000)
      : DOWNLOAD_URL_SECONDS;
    const seconds = Math.max(1, Math.min(DOWNLOAD_URL_SECONDS, left));
    const { url } = await new AwsV4Signer({
      ...this.#config,
      service: 's3',
      method: 'GET',
      url: `${this.#url(key)}?X-Amz-Expires=${seconds}`,
      datetime: toAmzDate(now),
      signQuery: true,
    }).sign();
    return {
      url: url.href,
      expiresAt: new Date(now.getTime() + seconds * 1000),
    };
  }

  /** The length of an object, or null when it does not exist. */
  async size(key: string): Promise<number | null> {
    const response = await this.#client.fetch(this.#url(key), {
      method: 'HEAD',
      // Otherwise the length could describe a compressed answer.
      headers: { 'Accept-Encoding': 'identity' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 404) return null;
    const length = response.headers.get('content-length');
    if (!response.ok || length === null) {
      throw new StorageError('head', response.status);
    }
    return Number(length);
  }

  /**
   * Writes an object to `path` and compares length and digest. It stops at the
   * expected length, so a larger object cannot fill the disk. Returns false
   * when the object does not exist.
   */
  async download(
    key: string,
    path: string,
    expected: Pick<FileDescription, 'digest' | 'byteLength'>,
    signal: AbortSignal,
  ): Promise<boolean> {
    const limit = AbortSignal.any([
      signal,
      AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
    ]);
    const response = await this.#client.fetch(this.#url(key), {
      headers: { 'Accept-Encoding': 'identity' },
      signal: limit,
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return false;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new StorageError('get', response.status);
    }
    const hash = createHash('sha256');
    let length = 0;
    await pipeline(
      Readable.fromWeb(response.body),
      new Transform({
        transform(chunk: Buffer, _, done) {
          length += chunk.length;
          if (length > expected.byteLength) {
            done(new ContentMismatchError('Object is too long'));
            return;
          }
          hash.update(chunk);
          done(null, chunk);
        },
      }),
      createWriteStream(path, { flags: 'wx', mode: 0o600 }),
      { signal: limit },
    );
    if (
      length !== expected.byteLength ||
      hash.digest('hex') !== expected.digest
    ) {
      throw new ContentMismatchError('Object has another length or digest');
    }
    return true;
  }

  async upload(
    key: string,
    path: string,
    file: FileDescription,
    signal: AbortSignal,
  ): Promise<void> {
    const response = await this.#client.fetch(this.#url(key), {
      method: 'PUT',
      headers: {
        'Content-Type': file.mimeType,
        // Signed, so storage compares it with the received bytes.
        'X-Amz-Content-Sha256': file.digest,
      },
      body: await openAsBlob(path),
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
      ]),
    });
    await response.body?.cancel();
    if (!response.ok) throw new StorageError('put', response.status);
  }

  /** Succeeds when the object does not exist. */
  async delete(key: string): Promise<void> {
    const response = await this.#client.fetch(this.#url(key), {
      method: 'DELETE',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await response.body?.cancel();
    if (!response.ok && response.status !== 404) {
      throw new StorageError('delete', response.status);
    }
  }

  /** Up to 1,000 keys. Every key of this service is plain ASCII. */
  async list(prefix: string): Promise<string[]> {
    const { endpoint, bucket } = this.#config;
    const query = new URLSearchParams({ 'list-type': '2', prefix });
    const response = await this.#client.fetch(
      `${endpoint}/${bucket}?${query.toString()}`,
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
    );
    const body = await response.text();
    if (!response.ok) throw new StorageError('list', response.status);
    return [...body.matchAll(/<Key>([^<&]+)<\/Key>/g)].map(
      ([, key = '']) => key,
    );
  }

  #url(key: string): string {
    return `${this.#config.endpoint}/${this.#config.bucket}/${key}`;
  }
}
