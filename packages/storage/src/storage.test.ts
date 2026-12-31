import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ContentMismatchError,
  mediaKey,
  mediaPrefix,
  quarantineKey,
  Storage,
  StorageError,
  type PresignedUpload,
} from './index.ts';
import { openTestStorage, testStorageConfig } from './testing.ts';

const content = 'announced content';
const describeFile = (body: string) => ({
  digest: createHash('sha256').update(body).digest('hex'),
  byteLength: Buffer.byteLength(body),
  mimeType: 'image/png',
});
const file = describeFile(content);
const organization = randomUUID();
const signal = new AbortController().signal;

let storage: Storage;
let directory: string;

beforeAll(async () => {
  storage = await openTestStorage();
  directory = await mkdtemp(path.join(tmpdir(), 'lumora-storage-test-'));
});

afterAll(async () => {
  for (const prefix of ['quarantine', 'media']) {
    for (const key of await storage.list(`${prefix}/${organization}/`)) {
      await storage.delete(key);
    }
  }
  await rm(directory, { recursive: true });
});

const newKey = () => quarantineKey(organization, randomUUID());

async function send(
  upload: PresignedUpload,
  body: string | null = content,
  options: RequestInit = {},
  url = upload.url,
): Promise<number> {
  const response = await fetch(url, {
    method: upload.method,
    headers: upload.headers,
    body,
    ...options,
  });
  await response.body?.cancel();
  return response.status;
}

describe('presigned upload', () => {
  it('accepts the announced file for 15 minutes', async () => {
    const key = newKey();
    const now = new Date();
    const upload = await storage.presignUpload(key, file, now);
    expect(upload.expiresAt.getTime() - now.getTime()).toBe(15 * 60 * 1000);
    expect(new URL(upload.url).searchParams.get('X-Amz-Expires')).toBe('900');
    expect(await send(upload)).toBe(200);
    expect(await storage.size(key)).toBe(file.byteLength);
  });

  it.each<[string, string, RequestInit?]>([
    ['a shorter body', content.slice(1)],
    ['a longer body', `${content}!`],
    ['other content of the same length', content.replace('a', 'b')],
    ['another type', content, { headers: { 'Content-Type': 'text/html' } }],
  ])('refuses %s', async (_, body, options = {}) => {
    const key = newKey();
    const upload = await storage.presignUpload(key, file);
    const headers = { ...upload.headers, ...(options.headers as object) };
    expect(await send(upload, body, { headers })).toBeGreaterThanOrEqual(400);
    expect(await storage.size(key)).toBeNull();
  });

  it('refuses a request without the digest header', async () => {
    const key = newKey();
    const upload = await storage.presignUpload(key, file);
    const headers = { 'Content-Type': file.mimeType };
    expect(await send(upload, content, { headers })).toBe(403);
    expect(await storage.size(key)).toBeNull();
  });

  it('does not work for another key or method, or after its expiry', async () => {
    const key = newKey();
    const upload = await storage.presignUpload(key, file);
    const other = upload.url.replace(key, newKey());
    expect(await send(upload, content, {}, other)).toBe(403);
    for (const method of ['GET', 'DELETE']) {
      expect(await send(upload, null, { method })).toBe(403);
    }
    const old = new Date(Date.now() - 15 * 60 * 1000 - 5000);
    expect(await send(await storage.presignUpload(key, file, old))).toBe(403);
    expect(await storage.size(key)).toBeNull();
  });

  it('is the only way in without credentials', async () => {
    const url = `${testStorageConfig.endpoint}/${testStorageConfig.bucket}/${newKey()}`;
    for (const method of ['GET', 'PUT']) {
      const body = method === 'PUT' ? content : null;
      const response = await fetch(url, { method, body });
      await response.body?.cancel();
      expect(response.status).toBe(403);
    }
  });
});

describe('presigned download', () => {
  it('reads one private file for at most five minutes', async () => {
    const key = newKey();
    expect(await send(await storage.presignUpload(key, file))).toBe(200);
    const now = new Date();
    const { url, expiresAt } = await storage.presignDownload(key, { now });
    expect(expiresAt.getTime() - now.getTime()).toBe(5 * 60 * 1000);
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('300');
    expect(await (await fetch(url)).text()).toBe(content);
    // A player resumes an interrupted download.
    const part = await fetch(url, { headers: { Range: 'bytes=2-' } });
    expect([part.status, await part.text()]).toEqual([206, content.slice(2)]);

    const status = async (target: string, options?: RequestInit) => {
      const response = await fetch(target, options);
      await response.body?.cancel();
      return response.status;
    };
    expect(await status(url.replace(key, newKey()))).toBe(403);
    expect(await status(url, { method: 'DELETE' })).toBe(403);
    const old = new Date(now.getTime() - 5 * 60 * 1000 - 5000);
    const expired = await storage.presignDownload(key, { now: old });
    expect(await status(expired.url)).toBe(403);
  });

  it('ends earlier when the usage rights do', async () => {
    const now = new Date();
    const lifetime = async (seconds: number) => {
      const notAfter = new Date(now.getTime() + seconds * 1000);
      const { expiresAt } = await storage.presignDownload('x', {
        notAfter,
        now,
      });
      return (expiresAt.getTime() - now.getTime()) / 1000;
    };
    expect(await lifetime(90)).toBe(90);
    expect(await lifetime(9000)).toBe(300);
  });
});

describe('files', () => {
  it('are stored, listed, read and deleted', async () => {
    const asset = randomUUID();
    const key = mediaKey(organization, asset, file.digest);
    const source = path.join(directory, 'source');
    await writeFile(source, content);
    await storage.upload(key, source, file, signal);
    expect(await storage.list(mediaPrefix(organization, asset))).toEqual([key]);

    const target = path.join(directory, 'target');
    expect(await storage.download(key, target, file, signal)).toBe(true);
    expect(await readFile(target, 'utf8')).toBe(content);
    expect((await stat(target)).mode & 0o777).toBe(0o600);

    await storage.delete(key);
    await storage.delete(key);
    expect(await storage.size(key)).toBeNull();
    const missing = path.join(directory, 'missing');
    expect(await storage.download(key, missing, file, signal)).toBe(false);
  });

  it('are refused when the bytes do not match the digest', async () => {
    const source = path.join(directory, 'wrong');
    await writeFile(source, content.replace('a', 'b'));
    const key = mediaKey(organization, randomUUID(), file.digest);
    await expect(storage.upload(key, source, file, signal)).rejects.toThrow(
      StorageError,
    );
    expect(await storage.size(key)).toBeNull();
  });

  it.each([
    ['is longer', describeFile(content.slice(1))],
    ['is shorter', describeFile(`${content}!`)],
    ['has another digest', describeFile(content.replace('a', 'b'))],
  ])('are not accepted when the object %s', async (name, expected) => {
    const key = mediaKey(organization, randomUUID(), file.digest);
    const source = path.join(directory, `source ${name}`);
    await writeFile(source, content);
    await storage.upload(key, source, file, signal);
    const target = path.join(directory, `target ${name}`);
    await expect(
      storage.download(key, target, expected, signal),
    ).rejects.toThrow(ContentMismatchError);
  });

  it('report a refusal without the key or the answer', async () => {
    const wrong = new Storage({ ...testStorageConfig, secretAccessKey: 'x' });
    const error: unknown = await wrong
      .list('secret-prefix')
      .catch((reason: unknown) => reason);
    expect(error).toMatchObject({
      code: 'list_403',
      message: 'Storage request failed',
    });
  });
});
