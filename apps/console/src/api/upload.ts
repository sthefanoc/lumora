import type { MimeType } from '@lumora/contracts';
import type { Api } from './client.ts';
import type { Asset, Upload } from './types.ts';

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
export const UPLOAD_TYPES: readonly MimeType[] = [
  'image/jpeg',
  'image/png',
  'video/mp4',
];

/** Storage refused the file, or the connection was lost. */
export class TransferError extends Error {}

/** @param onProgress Receives the sent share, from 0 to 1. */
export async function uploadFile(
  api: Api,
  file: File,
  rightsExpireAt: string | null,
  onProgress: (share: number) => void,
): Promise<Asset> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    await file.arrayBuffer(),
  );
  const { id, upload } = await api.post<Asset & { upload: Upload }>('/assets', {
    body: {
      mimeType: file.type,
      sourceLength: file.size,
      sourceDigest: [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join(''),
      rightsExpireAt,
    },
  });
  await transfer(upload, file, onProgress);
  return api.post<Asset>(`/assets/${id}/complete`);
}

/** Goes straight to storage and never carries the access token. */
function transfer(
  { method, url, headers }: Upload,
  file: File,
  onProgress: (share: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // `fetch` cannot report the progress of an upload.
    const request = new XMLHttpRequest();
    request.open(method, url);
    for (const [name, value] of Object.entries(headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = ({ loaded, total }) =>
      onProgress(loaded / total);
    request.onload = () => {
      if (request.status === 200) resolve();
      else reject(new TransferError());
    };
    request.onerror = () => reject(new TransferError());
    request.send(file);
  });
}
