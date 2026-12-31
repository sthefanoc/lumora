import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  localeSchema,
  manifestPayloadSchema,
  type Asset,
  type Locale,
  type ManifestPayload,
} from '@lumora/contracts';

/** Schedules for T01–T03. The simulation and the Raspberry Pi use the same. */

export const LOCALES = localeSchema.options;
export const BINDING = 'ba1f68be-516c-4b9f-9de5-e6e52cc646e2';
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
const LEASE_MS = 96 * HOUR;
const CLIP_MS = 4_000;

export interface MediaFile {
  name: string;
  asset: Asset;
  bytes: Buffer;
}

export interface Schedule {
  payload: ManifestPayload;
  media: MediaFile[];
}

const file = (
  name: string,
  mimeType: Asset['mimeType'],
  bytes: Buffer,
): MediaFile => ({
  name,
  bytes,
  asset: {
    digest: createHash('sha256').update(bytes).digest('hex'),
    byteLength: bytes.length,
    mimeType,
  },
});
const fixture = (name: string) =>
  readFileSync(
    fileURLToPath(import.meta.resolve(`@lumora/contracts/fixtures/${name}`)),
  );

export const still = file('still.png', 'image/png', fixture('still.png'));
export const logo = file('logo.png', 'image/png', fixture('logo.png'));
export const clipFile = (bytes: Buffer) => file('clip.mp4', 'video/mp4', bytes);
export const clip = clipFile(
  readFileSync(new URL('../media/clip.mp4', import.meta.url)),
);
/** Has the digest that the manifest names, but no decoder can show it. */
export const badClip = file(
  'undecodable.mp4',
  'video/mp4',
  Buffer.from('This file has a valid digest and is not a clip.'),
);
/** Large enough that a cut hits the download. The bytes mean nothing. */
export const bulk = (index: number, bytes: number): MediaFile =>
  file(`bulk-${index}.png`, 'image/png', Buffer.alloc(bytes, index + 1));

/** Synthetic notices of the contract fixture, translated in each language. */
export function noticesOf(locale: Locale) {
  const payload = manifestPayloadSchema.parse(
    JSON.parse(fixture(`${locale}.json`).toString()),
  );
  const notices = payload.items.filter((item) => item.kind === 'notice');
  const [normal, priority] = notices;
  if (!normal || !priority) throw new Error(`Two notices expected: ${locale}`);
  return { normal, priority };
}

const id = (group: string, index: number) =>
  `${group}0000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.000Z$/, 'Z');

export interface ScheduleOptions {
  locale: Locale;
  /** Start of the lease. */
  startMs: number;
  generation: number;
}

export function schedule(
  { locale, startMs, generation }: ScheduleOptions,
  items: ManifestPayload['items'],
  media: MediaFile[],
): Schedule {
  return {
    media,
    payload: manifestPayloadSchema.parse({
      schema: 1,
      bindingId: BINDING,
      generation,
      issuedAt: iso(startMs),
      validUntil: iso(startMs + LEASE_MS),
      timeZone: 'America/Sao_Paulo',
      locale,
      template: 'portrait-v1',
      hours: 'always',
      branding: { name: 'Example Residence', logoDigest: null },
      assets: media.map(({ asset }) => asset),
      items,
    } satisfies ManifestPayload),
  };
}

/** A notice from `fromMs` to `toMs` after the start of the lease. */
export function notice(
  { locale, startMs }: ScheduleOptions,
  index: number,
  fromMs: number,
  toMs: number,
  change: {
    priority?: 'normal' | 'priority';
    suffix?: string;
    publishedMs?: number;
  } = {},
): ManifestPayload['items'][number] {
  const { priority = 'normal', suffix = '', publishedMs = 0 } = change;
  const { title, body } = noticesOf(locale)[priority];
  return {
    id: id('a', index),
    revisionId: id('b', index),
    kind: 'notice',
    publishedAt: iso(startMs + publishedMs),
    start: iso(startMs + fromMs),
    end: iso(startMs + toMs),
    priority,
    title: `${title}${suffix}`,
    body,
  };
}

export function mediaItem(
  { startMs }: ScheduleOptions,
  { asset }: MediaFile,
  position: number,
  toMs: number = LEASE_MS,
): ManifestPayload['items'][number] {
  return {
    id: id('c', position),
    revisionId: id('d', position),
    kind: 'media',
    publishedAt: iso(startMs),
    start: iso(startMs),
    end: iso(startMs + toMs),
    digest: asset.digest,
    position,
    durationMs: asset.mimeType === 'video/mp4' ? CLIP_MS : 10_000,
  };
}

/** T01: one notice and one still. */
export const coldBoot = (options: ScheduleOptions): Schedule =>
  schedule(
    options,
    [notice(options, 1, 0, LEASE_MS), mediaItem(options, still, 0)],
    [still],
  );

/** Times of T02 after the start of the lease. */
export const T02 = {
  first: [2 * HOUR, 2 * HOUR + 20 * MINUTE],
  /** Inside the first and published later, so it takes over and gives back. */
  second: [2 * HOUR + 5 * MINUTE, 2 * HOUR + 15 * MINUTE],
  clipEnd: 3 * HOUR + 30 * SECOND,
} as const;

/** T02: overlapping priority notices, an expiring clip, then plain content. */
export const longDisconnection = (options: ScheduleOptions): Schedule =>
  schedule(
    options,
    [
      notice(options, 1, 0, LEASE_MS),
      notice(options, 2, ...T02.first, { priority: 'priority', suffix: ' 1' }),
      notice(options, 3, ...T02.second, {
        priority: 'priority',
        suffix: ' 2',
        publishedMs: SECOND,
      }),
      mediaItem(options, clip, 0, T02.clipEnd),
      mediaItem(options, still, 1),
    ],
    [clip, still],
  );

/** Only one notice, which ends after `endMs`. For the measurement of expiry. */
export const expiry = (options: ScheduleOptions, endMs: number): Schedule =>
  schedule(options, [notice(options, 1, 0, endMs)], []);

/** Values of one quote feed at most, and the feeds that have quotes. */
const QUOTES = 6;
/** The longest time that a quote stays visible with this delay. */
export const QUOTES_MS = 30 * MINUTE;
const QUOTE_DELAY_MINUTES = 15;

/**
 * The most quotes that one feed of each kind can hold, 18 in total, beside a
 * notice and a still. All values are invented.
 */
export function manyQuotes(options: ScheduleOptions): Schedule {
  const { startMs } = options;
  const common = (position: number) => ({
    id: id('e', position),
    kind: 'feed' as const,
    source: 'synthetic',
    attribution: 'Synthetic data for a lab measurement',
    observedAt: iso(startMs),
    fetchedAt: iso(startMs),
    delayMinutes: QUOTE_DELAY_MINUTES,
    expiry: iso(startMs + QUOTES_MS),
  });
  const quote = (index: number) => ({
    value: `${1234 + index}.56`,
    changePercent: `${index % 2 === 0 ? '' : '-'}1.${index + 1}5`,
  });
  const company = (index: number) => ({
    symbol: `TEST${index + 1}`,
    name: `Synthetic Company ${index + 1}`,
    exchange: 'Example Exchange',
  });
  const indexes = Array.from({ length: QUOTES }, (_, index) => index);
  const currencies = ['USD', 'EUR', 'GBP', 'JPY', 'CHF', 'ARS'];
  return schedule(
    options,
    [
      notice(options, 1, 0, LEASE_MS),
      mediaItem(options, still, 0),
      {
        ...common(1),
        feed: 'fx',
        values: indexes.map((index) => ({
          base: currencies[index]!,
          quote: 'BRL',
          ...quote(index),
        })),
      },
      {
        ...common(2),
        feed: 'equities',
        values: indexes.map((index) => ({
          ...company(index),
          currency: 'BRL',
          ...quote(index),
        })),
      },
      {
        ...common(3),
        feed: 'indices',
        values: indexes.map((index) => ({
          ...company(index),
          ...quote(index),
        })),
      },
    ],
    [still],
  );
}

/** T03: replaces the notice and needs new files. */
export const replacement = (
  options: ScheduleOptions,
  files: MediaFile[],
): Schedule =>
  schedule(
    options,
    [
      notice(options, 9, 0, LEASE_MS, { suffix: ' +' }),
      ...files.map((media, index) => mediaItem(options, media, index)),
    ],
    files,
  );

export interface LabKey {
  privateKey: KeyObject;
  jwk: { kid: string; kty: 'OKP'; crv: 'Ed25519'; x: string };
}

const KID = 'lab';

/** Without a PEM file it makes a new key that exists only in this process. */
export function labKey(pem?: string): LabKey {
  const privateKey = pem
    ? createPrivateKey(pem)
    : generateKeyPairSync('ed25519').privateKey;
  const { x } = createPublicKey(privateKey).export({ format: 'jwk' });
  if (x === undefined) throw new Error('Expected an Ed25519 key');
  return { privateKey, jwk: { kid: KID, kty: 'OKP', crv: 'Ed25519', x } };
}

export function signSchedule({ payload }: Schedule, key: LabKey): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = { alg: 'EdDSA', kid: KID, typ: 'lumora-manifest+jws' };
  const input = `${encode(header)}.${encode(payload)}`;
  const signature = sign(null, Buffer.from(input), key.privateKey);
  return `${input}.${signature.toString('base64url')}`;
}

/** Writes the directory that `lumora-import` reads. */
export function writeSchedule(
  directory: string,
  value: Schedule,
  key: LabKey,
): void {
  const media = join(directory, 'media');
  mkdirSync(media, { recursive: true });
  writeFileSync(join(directory, 'schedule.jws'), signSchedule(value, key));
  for (const { name, bytes } of value.media) {
    writeFileSync(join(media, name), bytes);
  }
}
