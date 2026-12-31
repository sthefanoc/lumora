import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createPng } from '../../../apps/worker/src/testing.ts';
import type { Client } from './client.ts';

export { createPng };

/** Uploads a picture through the API and waits until it can be used. */
export async function uploadPicture(
  administrator: Client,
  [width, height]: [number, number],
  rightsExpireAt: string | null = null,
): Promise<{ id: string; digest: string }> {
  const content = createPng(width, height, height);
  const { id, upload } = await administrator.json<{
    id: string;
    upload: { method: string; url: string; headers: Record<string, string> };
  }>('POST', '/assets', {
    mimeType: 'image/png',
    sourceLength: content.length,
    sourceDigest: createHash('sha256').update(content).digest('hex'),
    rightsExpireAt,
  });
  const { method, url, headers } = upload;
  const stored = await fetch(url, {
    method,
    headers,
    body: new Uint8Array(content),
  });
  if (!stored.ok) throw new Error(`Upload: ${stored.status}`);
  await administrator.fetch('POST', `/assets/${id}/complete`, {});
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const { state, digest } = await administrator.json<{
      state: string;
      digest: string;
    }>('GET', `/assets/${id}`);
    if (state === 'ready') return { id, digest };
    await delay(250);
  }
  throw new Error('The worker did not process the picture');
}
