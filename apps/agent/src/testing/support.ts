import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  manifestPayloadSchema,
  type Asset,
  type Locale,
  type ManifestPayload,
} from '@lumora/contracts';
import { onTestFinished } from 'vitest';
import type { Content } from '../activate.ts';
import type { ClockSource } from '../clock.ts';
import { systemDisk, type Disk } from '../disk.ts';
import { pinKeys } from '../manifest.ts';
import { MediaCache, type MediaSource } from '../media-cache.ts';
import { Store } from '../store.ts';

/** Test doubles. Production code must not import this directory. */

const HEADER = { alg: 'EdDSA', kid: 'test', typ: 'lumora-manifest+jws' };

export const fixtureDirectory = dirname(
  createRequire(import.meta.url).resolve('@lumora/contracts/fixtures/en.jws'),
);
const readFixture = (name: string) =>
  readFileSync(join(fixtureDirectory, name), 'utf8');

export const fixtureJws = (locale: Locale) => readFixture(`${locale}.jws`);
export const fixturePayload = (locale: Locale = 'en'): ManifestPayload =>
  manifestPayloadSchema.parse(JSON.parse(readFixture(`${locale}.json`)));
export const fixtureKey = JSON.parse(readFixture('public-key.json')) as {
  kid: string;
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
};

export const { bindingId: BINDING, issuedAt } = fixturePayload();
/** Start of the lease of every fixture. */
export const START = Date.parse(issuedAt);
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

const encode = (value: unknown) =>
  Buffer.from(
    value instanceof Uint8Array ? value : JSON.stringify(value),
  ).toString('base64url');

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
export const testKey = {
  kid: HEADER.kid,
  x: publicKey.export({ format: 'jwk' }).x as string,
};

/** Signs any payload, also an invalid one. */
export function signManifest(payload: unknown, header: object = HEADER) {
  const input = `${encode(header)}.${encode(payload)}`;
  const signature = sign(null, Buffer.from(input), privateKey);
  return `${input}.${signature.toString('base64url')}`;
}

/** Manifest of the English fixture with changes, without media by default. */
export function manifestWith(changes: Partial<ManifestPayload> = {}) {
  return signManifest({
    ...fixturePayload(),
    hours: 'always',
    branding: { name: 'Example Residence', logoDigest: null },
    assets: [],
    items: [],
    ...changes,
  });
}

/** Synthetic media: bytes that only have the right digest. */
export function syntheticAsset(content: string, mimeType = 'image/png') {
  const bytes = Buffer.from(content);
  const asset = {
    digest: createHash('sha256').update(bytes).digest('hex'),
    byteLength: bytes.length,
    mimeType: mimeType as Asset['mimeType'],
  };
  return { asset, bytes };
}

/** Yields several chunks, so an import can stop in the middle of a file. */
export const memorySource =
  (...files: { asset: Asset; bytes: Buffer }[]): MediaSource =>
  (asset) => {
    const file = files.find((f) => f.asset.digest === asset.digest);
    if (!file) return Promise.resolve(null);
    const { bytes } = file;
    const middle = Math.ceil(bytes.length / 2);
    return Promise.resolve(
      // eslint-disable-next-line @typescript-eslint/require-await
      (async function* () {
        yield bytes.subarray(0, middle);
        yield bytes.subarray(middle);
      })(),
    );
  };

export function mediaItem(
  asset: Asset,
  position: number,
  changes: Partial<
    Extract<ManifestPayload['items'][number], { kind: 'media' }>
  > = {},
) {
  const suffix = String(position + 1).padStart(12, '0');
  return {
    id: `a0000000-0000-4000-8000-${suffix}`,
    revisionId: `b0000000-0000-4000-8000-${suffix}`,
    kind: 'media' as const,
    publishedAt: issuedAt,
    start: issuedAt,
    end: new Date(START + 1_000 * HOUR).toISOString(),
    digest: asset.digest,
    position,
    durationMs: 10_000,
    ...changes,
  };
}

export function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'lumora-agent-'));
  onTestFinished(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  return directory;
}

/** The real disk with a fixed size, so tests do not depend on the host. */
export const simulatedDisk = (): Disk => ({
  ...systemDisk,
  space: () => Promise.resolve({ total: 1e9, available: 1e9 }),
});

export function openTestContent(
  directory: string,
  disk: Disk = simulatedDisk(),
): Content {
  const store = new Store(join(directory, 'agent.db'));
  onTestFinished(() => {
    if (store.database.isOpen) store.close();
  });
  return {
    directory,
    store,
    cache: new MediaCache(directory, disk),
    keys: pinKeys([testKey, fixtureKey]),
    bindingId: BINDING,
  };
}

/** The error of SQLite on a full disk. */
export const fullDiskError = () =>
  Object.assign(new Error('database or disk is full'), {
    code: 'ERR_SQLITE_ERROR',
    errcode: 13,
  });

/** Makes every write to the database fail until the result is called. */
export function fillDisk(store: Store): () => void {
  store.run = () => {
    throw fullDiskError();
  };
  return () => {
    Reflect.deleteProperty(store, 'run');
  };
}

/** Clocks of a simulated device. No evidence for real hardware. */
export class SimulatedClock implements ClockSource {
  bootId = 'boot-1';
  #boots = 1;
  #monotonic = 5_000;
  #wall: number;
  #sync: number | null = null;
  rtc: number | null;
  /** Rate of the hardware clock relative to the system clock. */
  rtcDriftPpm = 0;

  constructor(startMs: number) {
    this.#wall = startMs;
    this.rtc = startMs;
  }

  wallMs = () => this.#wall;
  monotonicMs = () => this.#monotonic;
  synchronizedMs = () => this.#sync;
  rtcMs = () => this.rtc;

  advance(ms: number): void {
    this.#monotonic += ms;
    this.#wall += ms;
    this.#advanceRtc(ms);
  }

  /** Someone sets the system clock. */
  jump(ms: number): void {
    this.#wall += ms;
  }

  synchronize(trueMs: number): void {
    this.#wall = trueMs;
    this.#sync = trueMs;
  }

  /** Sets the system clock from the hardware clock, as the image does. */
  reboot(downMs = 30 * SECOND): void {
    this.#advanceRtc(downMs);
    this.#boots += 1;
    this.bootId = `boot-${this.#boots}`;
    this.#monotonic = 5_000;
    this.#sync = null;
    if (this.rtc !== null) this.#wall = this.rtc;
  }

  #advanceRtc(ms: number): void {
    if (this.rtc !== null) this.rtc += ms * (1 + this.rtcDriftPpm / 1e6);
  }
}
