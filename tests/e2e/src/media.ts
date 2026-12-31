import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createClip, createPng } from '../../../apps/worker/src/testing.ts';
import type { Page } from '@playwright/test';
import type { Client } from './client.ts';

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

/** A short H.264 clip, made with the ffmpeg that the worker also needs. */
export async function clip(): Promise<Buffer> {
  const directory = await mkdtemp(path.join(tmpdir(), 'lumora-e2e-'));
  try {
    const file = path.join(directory, 'clip.mp4');
    await createClip(file, 's=540x600:r=30:d=1');
    return await readFile(file);
  } finally {
    await rm(directory, { recursive: true });
  }
}

/** A picture with colors, so that a wrong position or size shows. */
export async function pattern(
  page: Page,
  width: number,
  height: number,
): Promise<Buffer> {
  const encoded = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d')!;
      const gradient = context.createLinearGradient(0, 0, w, h);
      gradient.addColorStop(0, '#d9480f');
      gradient.addColorStop(1, '#0b7285');
      context.fillStyle = gradient;
      context.fillRect(0, 0, w, h);
      context.fillStyle = '#ffffff';
      context.fillRect(w / 8, h / 8, w / 4, h / 4);
      return canvas.toDataURL('image/png').split(',')[1]!;
    },
    [width, height] as [number, number],
  );
  return Buffer.from(encoded, 'base64');
}
