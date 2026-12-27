import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { crc32, deflateSync } from 'node:zlib';

const run = promisify(execFile);

/** Creates a synthetic test file. Only the worker's own calls are sandboxed. */
export async function ffmpeg(...args: string[]): Promise<void> {
  await run('/usr/bin/ffmpeg', [
    ...['-nostdin', '-hide_banner', '-v', 'error', '-y'],
    ...args,
  ]);
}

/** Writes a moving test picture. `options` follow the inputs. */
export const createClip = (
  file: string,
  source: string,
  ...options: string[]
) =>
  ffmpeg(
    ...['-f', 'lavfi', '-i', `testsrc2=${source}`],
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ...options,
    file,
  );

export const createStill = (file: string, size: string, ...options: string[]) =>
  ffmpeg(
    ...['-f', 'lavfi', '-i', `testsrc2=s=${size}`],
    ...['-frames:v', '1', ...options],
    file,
  );

export interface Streams {
  streams: Record<string, unknown>[];
  format: Record<string, unknown>;
}

export async function ffprobe(file: string): Promise<Streams> {
  const { stdout } = await run('/usr/bin/ffprobe', [
    ...['-v', 'error', '-of', 'json', '-show_streams', '-show_format', file],
  ]);
  return JSON.parse(stdout) as Streams;
}

/** The colour of the pixel at a relative position, as red, green and blue. */
export async function pixel(
  file: string,
  x: number,
  y: number,
): Promise<[number, number, number]> {
  const { stdout } = await run(
    '/usr/bin/ffmpeg',
    [
      ...['-v', 'error', '-noautorotate', '-i', file, '-frames:v', '1'],
      ...['-vf', `crop=1:1:iw*${x}:ih*${y}:exact=1,format=rgb24`],
      ...['-f', 'rawvideo', '-'],
    ],
    { encoding: 'buffer' },
  );
  return [stdout[0]!, stdout[1]!, stdout[2]!];
}

export const digestOf = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex');

export function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}

/** A PNG whose header announces any size. Its pixels are all zero. */
export function createPng(
  width: number,
  height: number,
  rows: number,
  ...extra: Buffer[]
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // Eight bits for each of red, green and blue.
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    ...extra,
    pngChunk('IDAT', deflateSync(Buffer.alloc(rows * (1 + 3 * width)))),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Inserts EXIF data with an orientation and a text after the JPEG start. */
export function withExif(
  jpeg: Buffer,
  orientation: number,
  text: string,
): Buffer {
  const value = Buffer.from(`${text}\0`, 'latin1');
  const tiff = Buffer.alloc(8 + 2 + 2 * 12 + 4);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(2, 8);
  // Image description, as text after the directory.
  tiff.writeUInt16BE(0x010e, 10);
  tiff.writeUInt16BE(2, 12);
  tiff.writeUInt32BE(value.length, 14);
  tiff.writeUInt32BE(tiff.length, 18);
  // Orientation, as a short number.
  tiff.writeUInt16BE(0x0112, 22);
  tiff.writeUInt16BE(3, 24);
  tiff.writeUInt32BE(1, 26);
  tiff.writeUInt16BE(orientation, 30);
  const payload = Buffer.concat([
    Buffer.from('Exif\0\0', 'latin1'),
    tiff,
    value,
  ]);
  const marker = Buffer.from([0xff, 0xe1, 0, 0]);
  marker.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([
    jpeg.subarray(0, 2),
    marker,
    payload,
    jpeg.subarray(2),
  ]);
}
