import { open } from 'node:fs/promises';
import {
  STILL_DURATION_MS,
  MAX_CLIP_DURATION_MS,
  type MimeType,
} from '@lumora/contracts';
import type { AssetFailureCode } from '@lumora/db';
import { runInSandbox, type SandboxResult } from './sandbox.ts';

/** The file is refused for good. Trying again would give the same result. */
export class MediaRejectedError extends Error {
  readonly code: AssetFailureCode;

  constructor(code: AssetFailureCode) {
    super(code);
    this.name = 'MediaRejectedError';
    this.code = code;
  }
}

export interface NormalizedMedia {
  width: number;
  height: number;
  durationMs: number;
}

// Limits of decision 0013
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_SIDE = 10_000;
const MAX_VIDEO_SIDES = [3840, 2160] as const;
const MAX_VIDEO_FRAME_RATE = 60;
/** Smaller sources are of no use, and some codecs cannot handle them. */
const MIN_SIDE = 16;

/** Files store times as fractions, so a clip can measure a little too much. */
const FRAME_RATE_TOLERANCE = 0.5;
/**
 * Bound inside the decoders, for files that change their size on the way. It
 * leaves room for sizes that a codec rounds up to its blocks.
 */
const decoderPixels = (isVideo: boolean) =>
  isVideo ? 3840 * 2176 : 1.2 * MAX_IMAGE_PIXELS;

/** The formats that reach a decoder. Nothing else is ever detected or tried. */
const formats: Record<MimeType, { demuxer: string; codecs: string }> = {
  'image/jpeg': { demuxer: 'jpeg_pipe', codecs: 'mjpeg' },
  'image/png': { demuxer: 'png_pipe', codecs: 'png' },
  'video/mp4': { demuxer: 'mov', codecs: 'h264,hevc' },
};

/**
 * Inspects an untrusted file and writes a new one to `output`, which must
 * exist. The new file is encoded from decoded pixels, so nothing else of the
 * source survives: no metadata, sound or second meaning. That includes data
 * after a JPEG, where some cameras add a trailer or another picture.
 */
export async function normalizeMedia(
  {
    source,
    output,
    mimeType,
  }: { source: string; output: string } & {
    mimeType: MimeType;
  },
  signal: AbortSignal,
): Promise<NormalizedMedia> {
  await checkSignature(source, mimeType);
  const isVideo = mimeType === 'video/mp4';
  if (mimeType === 'image/png') await refuseAnimation(source, signal);

  // Leaves only the picture of a clip, because the inspection would otherwise
  // need decoders for its sound and subtitles.
  if (isVideo) await extractVideo(source, output, signal);
  const input = await probe(isVideo ? output : source, mimeType, signal);
  if (isVideo) checkVideo(input);
  else checkImage(input);

  const conversion = isVideo
    ? videoArguments(input.frameRate)
    : imageArguments(mimeType);
  const result = await runInSandbox(
    'ffmpeg',
    [
      ...['-nostdin', '-hide_banner', '-v', 'error', '-y'],
      // Damaged input ends the conversion instead of being patched up.
      ...['-xerror', '-err_detect', 'explode'],
      ...inputArguments(mimeType),
      ...['-threads', '2', '-filter_threads', '1'],
      ...['-max_pixels', String(decoderPixels(isVideo))],
      ...['-i', 'file:/source', '-map', '0:V:0'],
      ...['-map_metadata', '-1', '-map_chapters', '-1'],
      // Leaves out the names and settings of the encoder.
      ...['-fflags', '+bitexact', '-flags', '+bitexact'],
      ...conversion,
      'file:/output',
    ],
    { source, output },
    signal,
  );
  checkResult(result);

  const normalized = await probe(output, mimeType, signal);
  const { width, height, durationSeconds } = normalized;
  if (!isVideo) return { width, height, durationMs: STILL_DURATION_MS };

  const durationMs = Math.round(durationSeconds * 1000);
  // The header of the source can promise another length than its frames have.
  if (durationMs > MAX_CLIP_DURATION_MS) {
    throw new MediaRejectedError('duration_too_long');
  }
  if (
    durationMs < 1 ||
    Math.abs(durationSeconds - input.durationSeconds) > 0.5
  ) {
    throw new MediaRejectedError('malformed_media');
  }
  return { width, height, durationMs };
}

/** The first bytes decide whether the file is of the announced type. */
async function checkSignature(
  source: string,
  mimeType: MimeType,
): Promise<void> {
  const file = await open(source);
  const start = Buffer.alloc(12);
  try {
    await file.read(start, 0, start.length, 0);
  } finally {
    await file.close();
  }
  const matches = {
    'image/jpeg': start.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
    'image/png': start
      .subarray(0, 8)
      .equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'video/mp4': start.subarray(4, 8).toString('latin1') === 'ftyp',
  }[mimeType];
  if (!matches) throw new MediaRejectedError('type_mismatch');
}

const inputArguments = (mimeType: MimeType) => {
  const { demuxer, codecs } = formats[mimeType];
  return [
    // Only the given file. Without this a playlist or a reference inside a
    // file could name other files or addresses.
    ...['-protocol_whitelist', 'file'],
    ...['-format_whitelist', demuxer, '-codec_whitelist', codecs],
    ...['-f', demuxer],
  ];
};

/** The PNG decoder shows the first image of an animation and hides the rest. */
async function refuseAnimation(
  source: string,
  signal: AbortSignal,
): Promise<void> {
  const { exitCode } = await runInSandbox(
    'ffprobe',
    [
      ...['-hide_banner', '-v', 'quiet', '-protocol_whitelist', 'file'],
      // This demuxer opens a file only if it announces an animation.
      ...['-format_whitelist', 'apng', '-codec_whitelist', 'apng'],
      ...['-f', 'apng', 'file:/source'],
    ],
    { source },
    signal,
  );
  if (exitCode === 0) throw new MediaRejectedError('multiple_frames');
}

/** Copies the video track without decoding it. */
async function extractVideo(
  source: string,
  output: string,
  signal: AbortSignal,
): Promise<void> {
  const result = await runInSandbox(
    'ffmpeg',
    [
      ...['-nostdin', '-hide_banner', '-v', 'error', '-y', '-xerror'],
      ...[...inputArguments('video/mp4'), '-i', 'file:/source'],
      ...['-map', '0:V:0', '-c', 'copy', '-f', 'mp4', 'file:/output'],
    ],
    { source, output },
    signal,
  );
  checkResult(result);
}

interface Inspection {
  width: number;
  height: number;
  frames: number;
  durationSeconds: number;
  /** Measured from all frames. */
  frameRate: number;
  colorTransfer: string;
}

async function probe(
  source: string,
  mimeType: MimeType,
  signal: AbortSignal,
): Promise<Inspection> {
  const result = await runInSandbox(
    'ffprobe',
    [
      ...['-hide_banner', '-v', 'error', ...inputArguments(mimeType)],
      ...['-threads', '1', '-select_streams', 'V', '-count_packets'],
      '-show_entries',
      'stream=codec_name,width,height,nb_read_packets,duration,color_transfer:format=duration',
      ...['-of', 'json', 'file:/source'],
    ],
    { source },
    signal,
  );
  checkResult(result);
  const { streams = [], format = {} } = JSON.parse(result.stdout) as {
    streams?: Record<string, unknown>[];
    format?: Record<string, unknown>;
  };
  const [stream] = streams;
  if (!stream) throw new MediaRejectedError('malformed_media');
  const accepted = formats[mimeType].codecs.split(',');
  if (!accepted.includes(String(stream.codec_name))) {
    throw new MediaRejectedError('unsupported_media');
  }
  const frames = number(stream.nb_read_packets);
  const durationSeconds = number(stream.duration ?? format.duration);
  return {
    width: number(stream.width),
    height: number(stream.height),
    frames,
    durationSeconds,
    frameRate: durationSeconds > 0 ? frames / durationSeconds : 0,
    colorTransfer: String(stream.color_transfer),
  };
}

const number = (value: unknown) => {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
};

function checkImage({ width, height, frames }: Inspection): void {
  if (width === 0 || height === 0 || frames === 0) {
    throw new MediaRejectedError('malformed_media');
  }
  if (
    Math.min(width, height) < MIN_SIDE ||
    Math.max(width, height) > MAX_IMAGE_SIDE ||
    width * height > MAX_IMAGE_PIXELS
  ) {
    throw new MediaRejectedError('dimensions_out_of_range');
  }
}

function checkVideo(input: Inspection): void {
  const { width, height, frames, durationSeconds, frameRate } = input;
  if (width === 0 || height === 0 || frames === 0 || durationSeconds <= 0) {
    throw new MediaRejectedError('malformed_media');
  }
  if (
    Math.min(width, height) < MIN_SIDE ||
    Math.max(width, height) > MAX_VIDEO_SIDES[0] ||
    Math.min(width, height) > MAX_VIDEO_SIDES[1]
  ) {
    throw new MediaRejectedError('dimensions_out_of_range');
  }
  if (Math.round(durationSeconds * 1000) > MAX_CLIP_DURATION_MS) {
    throw new MediaRejectedError('duration_too_long');
  }
  if (frameRate > MAX_VIDEO_FRAME_RATE + FRAME_RATE_TOLERANCE) {
    throw new MediaRejectedError('frame_rate_too_high');
  }
  // Without tone mapping these would look grey.
  if (['smpte2084', 'arib-std-b67'].includes(input.colorTransfer)) {
    throw new MediaRejectedError('unsupported_media');
  }
}

/** Fits the picture into a box, upright and never enlarged. */
const fit = (width: string, height: string, options = '') =>
  `scale=w='min(iw,${width})':h='min(ih,${height})':force_original_aspect_ratio=decrease${options},setsar=1`;

/** Removes embedded colour profiles, captions and orientation. */
const dropSideData = 'sidedata=mode=delete';

/** No screen shows more than 1920 pixels, and a player has little memory. */
const imageArguments = (mimeType: MimeType) => [
  ...['-frames:v', '1', '-vf', `${fit('1920', '1920')},${dropSideData}`],
  ...(mimeType === 'image/jpeg'
    ? ['-c:v', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '2']
    : ['-c:v', 'png', '-pix_fmt', 'rgba']),
  ...['-f', 'image2', '-update', '1'],
];

const commonRates: [string, number][] = [
  ['24000/1001', 24_000 / 1001],
  ['24', 24],
  ['25', 25],
  ['30000/1001', 30_000 / 1001],
];

/** Keeps a usual rate. Everything else becomes 30 frames per second. */
const outputRate = (rate: number) =>
  commonRates.find(([, value]) => Math.abs(rate - value) < 0.005)?.[0] ?? '30';

const videoArguments = (frameRate: number) => [
  ...['-an', '-sn', '-dn', '-t', '31'],
  '-vf',
  [
    // Turns pixels that are not square into square ones.
    `scale=w='min(iw*sar,${MAX_VIDEO_SIDES[0]})':h=ih`,
    'setsar=1',
    fit(
      'if(gt(iw,ih),1920,1080)',
      'if(gt(iw,ih),1080,1920)',
      ':force_divisible_by=2:out_range=tv:out_color_matrix=bt709',
    ),
    `fps=${outputRate(frameRate)}`,
    'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    dropSideData,
  ].join(','),
  ...['-c:v', 'libx264', '-threads:v', '2', '-preset', 'medium'],
  ...['-profile:v', 'high', '-level:v', '4.1', '-pix_fmt', 'yuv420p'],
  ...['-crf', '20', '-maxrate', '12M', '-bufsize', '24M'],
  // The encoder writes its settings into a user data unit.
  ...['-bsf:v', 'filter_units=remove_types=6'],
  ...['-movflags', '+faststart', '-f', 'mp4'],
];

/** 128 plus the signal, for a process that the kernel stopped. */
const LIMIT_EXIT_CODES = [128 + 9, 128 + 24, 128 + 25];

function checkResult({ exitCode, stderr }: SandboxResult): void {
  if (exitCode === 0) return;
  if (
    exitCode === null ||
    LIMIT_EXIT_CODES.includes(exitCode) ||
    /Cannot allocate memory|malloc of size \d+ failed|File too large/.test(
      stderr,
    )
  ) {
    throw new MediaRejectedError('processing_limit_exceeded');
  }
  throw new MediaRejectedError(
    /not on whitelist/.test(stderr) ? 'unsupported_media' : 'malformed_media',
  );
}
