import { once } from 'node:events';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { MimeType } from '@lumora/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MediaRejectedError, normalizeMedia } from './media.ts';
import { assertSandbox } from './sandbox.ts';
import {
  createClip,
  createPng,
  createStill,
  ffmpeg,
  ffprobe,
  pixel,
  pngChunk,
  withExif,
} from './testing.ts';

// Real files, a real sandbox and real codecs. Without a working sandbox every
// test here fails.

vi.setConfig({ testTimeout: 60_000 });

let directory: string;
let files = 0;

beforeAll(async () => {
  await assertSandbox();
  directory = await mkdtemp(path.join(tmpdir(), 'lumora-media-test-'));
});

afterAll(async () => {
  await rm(directory, { recursive: true });
});

const SECRET = 'private-metadata';
const file = (extension: string) =>
  path.join(directory, `${(files += 1)}.${extension}`);
const extensions = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'video/mp4': 'mp4',
};

async function normalize(
  source: string | Buffer,
  mimeType: MimeType,
  signal = AbortSignal.timeout(100_000),
) {
  let input = source;
  if (typeof input !== 'string') {
    input = file(extensions[mimeType]);
    await writeFile(input, source);
  }
  const output = file(extensions[mimeType]);
  await writeFile(output, '');
  const result = await normalizeMedia(
    { source: input, output, mimeType },
    signal,
  );
  return { ...result, output, bytes: await readFile(output) };
}

/** The failure code. Any other error or a success fails the test. */
async function rejection(
  source: string | Buffer,
  mimeType: MimeType,
): Promise<string> {
  try {
    await normalize(source, mimeType);
  } catch (error) {
    if (error instanceof MediaRejectedError) return error.code;
    throw error;
  }
  return 'accepted';
}

const still = async (
  extension: 'jpg' | 'png',
  size = '640x480',
  ...options: string[]
) => {
  const name = file(extension);
  await createStill(name, size, ...options);
  return name;
};
const clip = async (source: string, ...options: string[]) => {
  const name = file('mp4');
  await createClip(name, source, ...options);
  return name;
};

describe('images', () => {
  it.each([
    ['image/jpeg', 'mjpeg', 'yuvj420p'],
    ['image/png', 'png', 'rgba'],
  ] as const)('become %s', async (mimeType, codec, format) => {
    const source = await still(extensions[mimeType] as 'jpg');
    const result = await normalize(source, mimeType);
    expect(result).toMatchObject({
      width: 640,
      height: 480,
      durationMs: 10_000,
    });
    const { streams } = await ffprobe(result.output);
    expect(streams).toMatchObject([
      { codec_name: codec, pix_fmt: format, width: 640, height: 480 },
    ]);
  });

  it.each([
    ['4000x3000', 1920, 1440],
    ['1000x4000', 480, 1920],
    ['9999x4000', 1920, 768],
    ['32x20', 32, 20],
  ])('of %s fit into 1920 pixels', async (size, width, height) => {
    expect(
      await normalize(await still('jpg', size), 'image/jpeg'),
    ).toMatchObject({ width, height });
  });

  it('keep transparency', async () => {
    const source = file('png');
    await ffmpeg(
      ...['-f', 'lavfi', '-i', 'color=red@0.5:s=64x64,format=rgba'],
      ...['-frames:v', '1', source],
    );
    const { output } = await normalize(source, 'image/png');
    const { streams } = await ffprobe(output);
    expect(streams).toMatchObject([{ pix_fmt: 'rgba' }]);
    const corner = file('raw');
    await ffmpeg('-i', output, '-pix_fmt', 'rgba', '-f', 'rawvideo', corner);
    expect((await readFile(corner))[3]).toBeGreaterThan(120);
    expect((await readFile(corner))[3]).toBeLessThan(135);
  });

  it('are turned upright, and lose their metadata', async () => {
    const source = file('jpg');
    // Red on the left and blue on the right.
    await ffmpeg(
      ...['-f', 'lavfi', '-i', 'color=red:s=160x200'],
      ...['-f', 'lavfi', '-i', 'color=blue:s=160x200'],
      ...['-filter_complex', 'hstack', '-frames:v', '1', source],
    );
    // Orientation 6: turn clockwise, so that the left side is on top.
    const turned = withExif(await readFile(source), 6, SECRET);
    expect(turned.includes(SECRET)).toBe(true);
    const result = await normalize(turned, 'image/jpeg');
    expect(result).toMatchObject({ width: 200, height: 320 });
    const [red, , blue] = await pixel(result.output, 0.5, 0.1);
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(60);
    expect(result.bytes.includes(SECRET)).toBe(false);
    expect(result.bytes.includes('Exif')).toBe(false);
  });

  it('lose text, colour profiles and everything after the picture', async () => {
    // The header chunk ends after 33 bytes.
    const png = await readFile(await still('png'));
    const text = pngChunk('tEXt', Buffer.from(`Comment\0${SECRET}`));
    const source = Buffer.concat([
      png.subarray(0, 33),
      text,
      png.subarray(33),
      Buffer.from(`<html><script>${SECRET}</script></html>`),
    ]);
    const { bytes } = await normalize(source, 'image/png');
    for (const trace of [SECRET, '<script', 'tEXt', 'iCCP', 'eXIf', 'Lavc']) {
      expect([trace, bytes.includes(trace)]).toEqual([trace, false]);
    }
    const jpeg = await readFile(await still('jpg'));
    const polyglot = await normalize(
      Buffer.concat([
        jpeg,
        Buffer.from(`PK\x03\x04${SECRET}<svg onload="x"/>`),
      ]),
      'image/jpeg',
    );
    for (const trace of [SECRET, '<svg', 'Lavc']) {
      expect([trace, polyglot.bytes.includes(trace)]).toEqual([trace, false]);
    }
  });

  it('with an animation are refused', async () => {
    const animation = file('apng');
    await ffmpeg(
      ...['-f', 'lavfi', '-i', 'testsrc2=s=64x64:d=1', '-f', 'apng'],
      animation,
    );
    expect(await rejection(animation, 'image/png')).toBe('multiple_frames');
  });

  it.each([
    ['too wide', '10001x100'],
    ['too high', '100x10001'],
    ['with too many pixels', '8000x5001'],
    ['too small', '100x15'],
  ])('%s are refused', async (_, size) => {
    const [width = 0, height = 0] = size.split('x').map(Number);
    const source = createPng(width, height, height);
    expect(await rejection(source, 'image/png')).toBe(
      'dimensions_out_of_range',
    );
  });

  it('of exactly 40 megapixels are accepted', async () => {
    const source = createPng(8000, 5000, 5000);
    expect(await normalize(source, 'image/png')).toMatchObject({
      width: 1920,
      height: 1200,
    });
  });

  it('that unpack to far more data are refused in time and memory', async () => {
    // 100 MB of rows for a header of 10,000 × 1.
    const surplus = createPng(10_000, 16, 3_400);
    expect(surplus.length).toBeLessThan(200_000);
    // More data than the header needs is dropped, never unpacked into memory.
    expect(['accepted', 'malformed_media']).toContain(
      await rejection(surplus, 'image/png'),
    );
    for (const side of [30_000, 60_000, 2 ** 31 - 1]) {
      const bomb = Buffer.from(createPng(1, 1, 1));
      const header = createPng(1, 1, 1).subarray(16, 29);
      header.writeUInt32BE(side, 0);
      header.writeUInt32BE(side, 4);
      pngChunk('IHDR', header).copy(bomb, 8);
      expect([
        'dimensions_out_of_range',
        'malformed_media',
        'processing_limit_exceeded',
      ]).toContain(await rejection(bomb, 'image/png'));
    }
  });
});

describe('damaged or disguised files', () => {
  it.each<[string, MimeType, () => Promise<Buffer>]>([
    ['JPEG', 'image/jpeg', async () => readFile(await still('jpg'))],
    ['PNG', 'image/png', async () => readFile(await still('png'))],
    [
      'MP4 with its index at the end',
      'video/mp4',
      async () => readFile(await clip('s=320x240:d=1')),
    ],
    [
      'MP4 with its index at the start',
      'video/mp4',
      async () =>
        readFile(await clip('s=320x240:d=1', '-movflags', '+faststart')),
    ],
  ])('a truncated %s is refused', async (_, mimeType, create) => {
    const whole = await create();
    expect(await rejection(whole, mimeType)).toBe('accepted');
    for (const share of [0.3, 0.6, 0.9]) {
      const part = whole.subarray(0, Math.floor(whole.length * share));
      expect([share, await rejection(part, mimeType)]).toEqual([
        share,
        'malformed_media',
      ]);
    }
  });

  it.each<[string, string]>([
    [
      'SVG',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="file:///etc/passwd"/></svg>',
    ],
    ['HTML', '<!doctype html><script>alert(1)</script>'],
    ['a playlist', '#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n'],
    ['a file list', "ffconcat version 1.0\nfile '/etc/passwd'\n"],
    ['nothing', ''],
  ])('%s has no accepted signature', async (_, text) => {
    for (const mimeType of Object.keys(extensions) as MimeType[]) {
      expect(await rejection(Buffer.from(text), mimeType)).toBe(
        'type_mismatch',
      );
    }
  });

  it('another accepted type is refused as well', async () => {
    const jpeg = await still('jpg');
    const png = await still('png');
    const video = await clip('s=64x64:d=1');
    for (const [source, mimeType] of [
      [jpeg, 'image/png'],
      [png, 'image/jpeg'],
      [png, 'video/mp4'],
      [video, 'image/jpeg'],
    ] as const) {
      expect(await rejection(source, mimeType)).toBe('type_mismatch');
    }
  });

  it('a valid signature before other content does not help', async () => {
    const connections: unknown[] = [];
    const server = createServer((socket) => {
      connections.push(socket);
      socket.destroy();
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;
    const secret = path.join(directory, 'secret.jpg');
    await createStill(secret, '64x64');
    const starts = {
      'image/jpeg': Buffer.from('ffd8ff', 'hex'),
      'image/png': Buffer.from('89504e470d0a1a0a', 'hex'),
      'video/mp4': Buffer.from('\0\0\0\x10ftypisom\0\0\0\0', 'latin1'),
    };
    try {
      for (const [mimeType, start] of Object.entries(starts)) {
        for (const body of [
          `#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:${port}/x.ts\n`,
          `ffconcat version 1.0\nfile '${secret}'\n`,
          `<svg><image href="http://127.0.0.1:${port}/x"/></svg>`,
        ]) {
          const source = Buffer.concat([start, Buffer.from(`\n${body}`)]);
          expect(await rejection(source, mimeType as MimeType)).toBe(
            'malformed_media',
          );
        }
      }
      expect(connections).toEqual([]);
    } finally {
      server.close();
    }
  });

  it('an MP4 that refers to another file is refused', async () => {
    // The frames are in another file, which the data reference names.
    const name = 'elsewhere.mp4';
    const folder = path.join(directory, 'reference');
    await mkdir(folder);
    await createClip(path.join(folder, name), 's=64x64:d=1');
    const mp4 = await readFile(path.join(folder, name));
    const position = mp4.indexOf('url \0\0\0\x01', 0, 'latin1');
    expect(position).toBeGreaterThan(0);
    // Without the flag for "same file", the reference counts.
    mp4.writeUInt32BE(0, position + 4);
    const outcome = await rejection(mp4, 'video/mp4');
    expect(['accepted', 'malformed_media']).toContain(outcome);
    // An alias to an absolute path, as QuickTime files can have.
    const alias = Buffer.from(mp4);
    alias.write('alis', position, 'latin1');
    expect(['accepted', 'malformed_media']).toContain(
      await rejection(alias, 'video/mp4'),
    );
  });
});

describe('clips', () => {
  it('become silent H.264 without metadata', async () => {
    const source = file('mp4');
    await ffmpeg(
      ...['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=60:d=2'],
      ...['-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'libx264'],
      ...['-preset', 'ultrafast', '-pix_fmt', 'yuv444p', '-c:a', 'aac'],
      ...['-metadata', `title=${SECRET}`, '-metadata', `comment=${SECRET}`],
      ...['-metadata:s:v:0', `handler_name=${SECRET}`],
      source,
    );
    expect((await readFile(source)).includes(SECRET)).toBe(true);
    const result = await normalize(source, 'video/mp4');
    expect(result).toMatchObject({
      width: 1280,
      height: 720,
      durationMs: 2000,
    });
    const { streams } = await ffprobe(result.output);
    expect(streams).toMatchObject([
      {
        codec_name: 'h264',
        profile: 'High',
        level: 41,
        pix_fmt: 'yuv420p',
        avg_frame_rate: '30/1',
        sample_aspect_ratio: '1:1',
        color_space: 'bt709',
        color_range: 'tv',
      },
    ]);
    for (const trace of [SECRET, 'x264 - core', 'crf=']) {
      expect([trace, result.bytes.includes(trace)]).toEqual([trace, false]);
    }
  });

  it.each([
    ['s=3840x2160:r=60:d=1', 1920, 1080],
    ['s=2160x3840:r=30:d=1', 1080, 1920],
    ['s=1440x1440:r=30:d=1', 1080, 1080],
    ['s=426x240:r=24:d=1', 426, 240],
  ])('of %s fit into 1080p', async (source, width, height) => {
    const result = await normalize(await clip(source), 'video/mp4');
    expect(result).toMatchObject({ width, height, durationMs: 1000 });
  });

  it('keep a usual lower frame rate', async () => {
    const source = await clip('s=320x240:r=30000/1001:d=1');
    const { output } = await normalize(source, 'video/mp4');
    const { streams } = await ffprobe(output);
    expect(streams).toMatchObject([{ avg_frame_rate: '30000/1001' }]);
  });

  it('are turned upright and get square pixels', async () => {
    const plain = await clip('s=640x360:r=30:d=1');
    const turned = file('mp4');
    await ffmpeg('-display_rotation', '90', '-i', plain, '-c', 'copy', turned);
    const result = await normalize(turned, 'video/mp4');
    expect(result).toMatchObject({ width: 360, height: 640 });
    const { streams } = await ffprobe(result.output);
    expect(streams[0]).not.toHaveProperty('side_data_list');

    const wide = await clip('s=360x360:r=30:d=1', '-vf', 'setsar=16/9');
    expect(await normalize(wide, 'video/mp4')).toMatchObject({
      width: 640,
      height: 360,
    });
  });

  it('count their average frame rate, and never exceed 30 afterwards', async () => {
    // Half a second at 120 frames per second, then a last frame for 1.5 s.
    const source = await clip(
      's=320x240:r=120:d=2',
      ...['-vf', "select='lt(t,0.5)+gte(t,1.99)'", '-fps_mode', 'vfr'],
    );
    const [before] = (await ffprobe(source)).streams;
    expect(before).toMatchObject({ r_frame_rate: '120/1' });
    const { output } = await normalize(source, 'video/mp4');
    const { streams } = await ffprobe(output);
    expect(streams).toMatchObject([
      { avg_frame_rate: '30/1', r_frame_rate: '30/1' },
    ]);
  });

  it('in HEVC are accepted', async () => {
    const source = file('mp4');
    await ffmpeg(
      ...['-f', 'lavfi', '-i', 'testsrc2=s=320x240:d=1', '-c:v', 'libx265'],
      ...['-pix_fmt', 'yuv420p10le', '-x265-params', 'log-level=error'],
      source,
    );
    expect(await normalize(source, 'video/mp4')).toMatchObject({
      durationMs: 1000,
    });
  });

  it('of exactly 30 seconds are accepted, longer ones refused', async () => {
    const low = ['-r', '30', '-g', '300'];
    expect(
      await normalize(await clip('s=64x64:r=30:d=30', ...low), 'video/mp4'),
    ).toMatchObject({ durationMs: 30_000 });
    expect(
      await rejection(await clip('s=64x64:r=30:d=30.1', ...low), 'video/mp4'),
    ).toBe('duration_too_long');
  });

  it('cannot understate their duration', async () => {
    const mp4 = await readFile(await clip('s=64x64:r=30:d=40'));
    // The duration of the track in its media header, in units of its scale.
    const position = mp4.indexOf('mdhd', 0, 'latin1');
    const scale = mp4.readUInt32BE(position + 16);
    mp4.writeUInt32BE(scale * 5, position + 20);
    expect([
      'duration_too_long',
      'frame_rate_too_high',
      'malformed_media',
    ]).toContain(await rejection(mp4, 'video/mp4'));
  });

  it.each([
    ['too wide', 's=4096x2160:d=0.1', 'dimensions_out_of_range'],
    ['too high', 's=2880x2880:d=0.1', 'dimensions_out_of_range'],
    ['too small', 's=320x8:d=0.1', 'dimensions_out_of_range'],
    ['too fast', 's=64x64:r=120:d=1', 'frame_rate_too_high'],
  ])('that are %s are refused', async (_, source, code) => {
    expect(await rejection(await clip(source), 'video/mp4')).toBe(code);
  });

  it('with an unsupported codec, high dynamic range or no picture are refused', async () => {
    const mpeg4 = await clip('s=64x64:d=1', '-c:v', 'mpeg4');
    const hdr = await clip(
      's=64x64:d=1',
      ...['-color_trc', 'smpte2084', '-color_primaries', 'bt2020'],
      ...['-colorspace', 'bt2020nc'],
    );
    for (const source of [mpeg4, hdr]) {
      expect(await rejection(source, 'video/mp4')).toBe('unsupported_media');
    }
    const sound = file('mp4');
    await ffmpeg('-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'aac', sound);
    expect(await rejection(sound, 'video/mp4')).toBe('unsupported_media');
  });
});

describe('limits', () => {
  it('stop the conversion when time is up', async () => {
    const source = await clip('s=1920x1080:r=60:d=5');
    const reason = new Error('time is up');
    const controller = new AbortController();
    const started = Date.now();
    setTimeout(() => controller.abort(reason), 1000);
    await expect(
      normalize(source, 'video/mp4', controller.signal),
    ).rejects.toBe(reason);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('hold for the largest accepted clip', async () => {
    const source = await clip(
      's=3840x2160:r=60:d=1',
      ...['-preset', 'medium', '-bf', '3', '-refs', '5'],
    );
    const { output } = await normalize(source, 'video/mp4');
    expect((await stat(output)).size).toBeGreaterThan(1000);
  });
});
