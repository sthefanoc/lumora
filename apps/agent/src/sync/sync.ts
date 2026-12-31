import { readFileSync } from 'node:fs';
import {
  downloadAnswerSchema,
  eventBatchAnswerSchema,
  heartbeatAnswerSchema,
  MAX_BATCH,
  type Asset,
  type HeartbeatReport,
  type PlaybackEventReport,
} from '@lumora/contracts';
import {
  acceptManifest,
  activateManifest,
  asRejection,
  readSet,
  reportRejection,
  type Content,
} from '../activate.ts';
import type { ClockSource } from '../clock.ts';
import type { Disk } from '../disk.ts';
import type { Journal } from '../journal.ts';
import type { Log } from '../log.ts';
import { ENVELOPE_MAX_LENGTH, type VerifiedManifest } from '../manifest.ts';
import type { Player } from '../player.ts';
import { Rejection } from '../rejection.ts';
import {
  DeviceClient,
  ServiceError,
  type Answer,
  type Fetch,
  type Service,
} from './client.ts';
import { Downloads } from './downloads.ts';
import type { Identity } from './identity.ts';
import { Loop } from './loop.ts';

const POLL_MS = 30_000;
const POLL_JITTER_MS = 5_000;
const HEARTBEAT_MS = 60_000;
const UPLOAD_MS = 30_000;
/** A new manifest wakes the download. */
const IDLE_MS = 60 * 60 * 1_000;
const SUPPORTED_SCHEMAS = [1];
/** The largest manifest at 70 kbit/s. It cannot continue where it stopped. */
const MANIFEST_TIMEOUT_MS = 3 * 60_000;

type Task = 'poll' | 'download' | 'heartbeat' | 'events';

export interface SyncOptions {
  service: Service;
  identity: Identity;
  softwareVersion: string;
  /** Null while the storage of the player cannot be used. */
  playback: { content: Content; journal: Journal; player: Player } | null;
  /** Why there is no playback. */
  failure: string | null;
  dataDirectory: string;
  clock: ClockSource;
  disk: Disk;
  watchNetwork: (onReturn: () => void) => () => void;
  /** The service accepted the identity. */
  onAccepted: () => void;
  onRevoked: () => void;
  log: Log;
  fetch?: Fetch;
}

/**
 * Everything that needs the service. Playback never waits for it and no answer
 * except a proven revocation removes the active set.
 *
 * Four loops run side by side, so a slow download delays neither a newer
 * manifest nor the news of a revocation.
 */
export class Sync {
  readonly #options: SyncOptions;
  readonly #client: DeviceClient;
  readonly #downloads: Downloads;
  readonly #loops = new Map<Task, Loop>();
  readonly #stopWatching: () => void;
  readonly #failures = new Map<Task, string>();
  /** Accepted, but not active yet. */
  #target: VerifiedManifest | null = null;
  /** Generation whose files are all here. */
  #staged: number | null = null;
  #isRevoked = false;

  constructor(options: SyncOptions) {
    this.#options = options;
    this.#client = new DeviceClient(
      options.service,
      options.identity,
      options.onAccepted,
      options.fetch,
    );
    this.#downloads = new Downloads(options.dataDirectory, options.fetch);
    this.#run('heartbeat', (signal) => this.#sendHeartbeat(signal));
    const { playback } = options;
    if (playback) {
      this.#run('poll', (signal) => this.#poll(playback, signal));
      this.#run('download', (signal) => this.#download(playback, signal));
      this.#run('events', (signal) => this.#sendEvents(playback, signal));
    }
    this.#stopWatching = options.watchNetwork(() => {
      options.log('network-returned');
      this.#client.reset();
      for (const loop of this.#loops.values()) loop.restart();
    });
  }

  /** Sends a heartbeat now, for example after an activation. */
  report(): void {
    this.#loops.get('heartbeat')?.nudge();
  }

  async stop(): Promise<void> {
    this.#stopWatching();
    const stopped = [...this.#loops.values()].map((loop) => loop.stop());
    this.#client.reset();
    await Promise.all(stopped);
  }

  #run(task: Task, run: (signal: AbortSignal) => Promise<number>): void {
    const { log } = this.#options;
    this.#loops.set(
      task,
      new Loop({
        run,
        random: Math.random,
        onSuccess: () => {
          if (!this.#failures.delete(task)) return;
          log('sync-restored', { task });
          // The others wait up to five minutes after the same outage.
          for (const loop of this.#loops.values()) loop.retry();
        },
        onFailure: (error) => {
          const code = codeOf(error);
          if (this.#failures.get(task) === code) return;
          this.#failures.set(task, code);
          log('sync-failed', { task, code });
        },
        onRevoked: () => {
          if (this.#isRevoked) return;
          this.#isRevoked = true;
          this.#options.onRevoked();
        },
      }),
    );
  }

  async #poll(
    { content, player }: NonNullable<SyncOptions['playback']>,
    signal: AbortSignal,
  ): Promise<number> {
    const delayMs = pollDelay(Math.random());
    const active = readSet(content, 'active');
    const isComplete = active !== null && (await isStored(content, active));
    // Damaged files are fetched again without a new manifest.
    if (active && !isComplete && !this.#target) this.#setTarget(active);

    const known = this.#target ?? active;
    let answer: Answer;
    try {
      answer = await this.#client.request('GET', '/device/manifest', {
        signal,
        maxBytes: ENVELOPE_MAX_LENGTH,
        totalMs: MANIFEST_TIMEOUT_MS,
        ...(known && { headers: { 'If-None-Match': `"${known.digest}"` } }),
      });
    } catch (error) {
      if (
        error instanceof ServiceError &&
        error.code === 'manifest_not_available'
      ) {
        return delayMs;
      }
      throw error;
    }
    if (answer.status !== 304) {
      const manifest = acceptManifest(content, answer.text, player.now());
      // The download may have activated it while this answer was on its way.
      const { digest } = manifest;
      if (
        digest !== this.#target?.digest &&
        digest !== readSet(content, 'active')?.digest
      ) {
        this.#setTarget(manifest);
        return delayMs;
      }
    }
    // An earlier answer that was refused does not matter any more.
    if (isComplete && !this.#target) content.store.clearContentProblem();
    return delayMs;
  }

  #setTarget(manifest: VerifiedManifest): void {
    this.#target = manifest;
    this.#staged = null;
    this.#options.log('manifest-accepted', {
      generation: manifest.payload.generation,
    });
    // Files that both manifests need continue where they stopped.
    this.#loops.get('download')?.restart();
  }

  async #download(
    { content, player }: NonNullable<SyncOptions['playback']>,
    signal: AbortSignal,
  ): Promise<number> {
    const target = this.#target;
    if (!target) return IDLE_MS;
    const { generation, assets } = target.payload;
    let hasProgress = false;
    try {
      const missing: Asset[] = [];
      for (const asset of assets) {
        if (!(await content.cache.verify(asset))) missing.push(asset);
      }
      await this.#downloads.keepOnly(missing);
      const kept = new Set(
        [target, readSet(content, 'active'), readSet(content, 'previous')]
          .flatMap((set) => set?.payload.assets ?? [])
          .map(({ digest }) => digest),
      );
      while (missing.length > 0) {
        signal.throwIfAborted();
        const [asset] = missing as [Asset];
        // Again for each file, because the disk can fill up meanwhile.
        const bytes = missing.reduce((sum, a) => sum + a.byteLength, 0);
        const received = await this.#downloads.receivedBytes(missing);
        await content.cache.makeRoom(bytes - received, kept);
        await this.#downloads.receive(
          asset,
          () => this.#downloadUrl(asset.digest, signal),
          signal,
          () => {
            hasProgress = true;
          },
        );
        await this.#adopt(content, asset);
        missing.shift();
      }
      signal.throwIfAborted();
      this.#staged = generation;
      // Every file is in the cache, so there is nothing to supply.
      await activateManifest(
        content,
        target.jws,
        () => Promise.resolve(null),
        player.now(),
      );
    } catch (error) {
      if (signal.aborted) throw error;
      const reported = reportRejection(
        content.store,
        error,
        target,
        player.now(),
      );
      if (reported instanceof Rejection) this.report();
      else if (hasProgress) this.#loops.get('download')?.resetFailures();
      throw reported;
    }
    this.#options.log('activated', { generation });
    if (this.#target === target) {
      this.#target = null;
      this.#staged = null;
    }
    return IDLE_MS;
  }

  async #adopt({ cache }: Content, asset: Asset): Promise<void> {
    try {
      await cache.adopt(asset, this.#downloads.path(asset.digest));
    } catch (error) {
      if (error instanceof Rejection) {
        await this.#downloads.discard(asset.digest);
      }
      throw error;
    }
    await this.#downloads.discard(asset.digest);
  }

  async #downloadUrl(digest: string, signal: AbortSignal): Promise<string> {
    try {
      const answer = await this.#client.request(
        'GET',
        `/device/assets/${digest}`,
        { signal },
      );
      const { url } = answer.json(downloadAnswerSchema);
      // Only a service without TLS, as in development, may name such an address.
      if (
        new URL(url).protocol !== 'https:' &&
        !this.#options.service.url.startsWith('http:')
      ) {
        throw new ServiceError(answer.status, 'unexpected-answer');
      }
      return url;
    } catch (error) {
      // The file belongs only to a newer manifest, or to none.
      if (error instanceof ServiceError && error.code === 'not_found') {
        this.#loops.get('poll')?.nudge();
      }
      throw error;
    }
  }

  async #sendHeartbeat(signal: AbortSignal): Promise<number> {
    const { playback } = this.#options;
    const gaps = playback?.journal.gaps() ?? [];
    const body = await this.#describe(gaps);
    const answer = await this.#client.request('POST', '/device/heartbeat', {
      body,
      signal,
    });
    // Only a receipt proves that the gaps are stored.
    answer.json(heartbeatAnswerSchema);
    playback?.journal.acknowledgeGaps(gaps);
    return HEARTBEAT_MS;
  }

  async #describe(gaps: ReturnType<Journal['gaps']>): Promise<HeartbeatReport> {
    const { playback, failure, clock, disk } = this.#options;
    const { store } = playback?.content ?? {};
    const health = playback?.player.health();
    const loss = playback?.journal.loss();
    const set = health?.set;
    const { total, available } = await disk.space(this.#options.dataDirectory);
    const errors = [
      failure,
      // First, because the console shows it for a publication that waits.
      store?.problem('content')?.code,
      health?.storageCode,
    ].filter((code) => typeof code === 'string');
    return {
      sentAt: toInstant(clock.wallMs()),
      clock: {
        trusted: (health?.nowMs ?? null) !== null,
        source: health?.clockSource ?? 'none',
      },
      softwareVersion: this.#options.softwareVersion,
      supportedSchemas: SUPPORTED_SCHEMAS,
      active: set
        ? {
            generation: set.payload.generation,
            activatedAt:
              store?.manifest('active') === set.jws
                ? toInstantOrNull(store.activatedMs())
                : null,
          }
        : null,
      stagedGeneration: this.#staged,
      highestAcceptedGeneration:
        store?.highestAccepted(this.#options.identity.bindingId) ?? 0,
      renderer: {
        lastProgressAt: toInstantOrNull(health?.lastProgressMs ?? null),
      },
      disk: { totalBytes: total, freeBytes: available },
      temperatureCelsius: readTemperature(),
      events: {
        queued: playback?.journal.queuedCount() ?? 0,
        lost:
          loss && loss.firstMs !== null && loss.lastMs !== null
            ? {
                count: loss.count,
                from: toInstant(loss.firstMs),
                to: toInstant(loss.lastMs),
              }
            : null,
        gaps: gaps.map(({ fromMs, toMs, reason }) => ({
          from: toInstantOrNull(fromMs),
          to: toInstant(toMs),
          reason,
        })),
      },
      errors: [...new Set(errors)],
    };
  }

  async #sendEvents(
    { journal }: NonNullable<SyncOptions['playback']>,
    signal: AbortSignal,
  ): Promise<number> {
    const batch = journal.pending(MAX_BATCH);
    if (batch.length === 0) return UPLOAD_MS;
    const events = batch.map((event): PlaybackEventReport => ({
      id: event.eventId,
      bindingId: event.bindingId,
      revisionId: event.revisionId,
      startedAt: toInstant(event.startedMs),
      playedMs: event.playedMs,
      outcome: event.outcome,
    }));
    const answer = await this.#client.request('POST', '/device/events', {
      body: { events },
      signal,
    });
    const result = answer.json(eventBatchAnswerSchema);
    const acknowledged = new Set(result.acknowledged);
    const refused = new Set(result.errors.map(({ index }) => index));
    const ids = batch.map(({ eventId }) => eventId);
    const done = ids.filter((id) => acknowledged.has(id));
    const lost = ids.filter(
      (id, index) => refused.has(index) && !acknowledged.has(id),
    );
    if (done.length + lost.length === 0) {
      throw new ServiceError(answer.status, 'unexpected-answer');
    }
    journal.acknowledge(done);
    if (lost.length > 0) {
      journal.refuse(lost);
      this.#options.log('events-refused', { count: lost.length });
    }
    return batch.length === MAX_BATCH ? 0 : UPLOAD_MS;
  }
}

async function isStored(
  { cache }: Content,
  { payload }: VerifiedManifest,
): Promise<boolean> {
  for (const asset of payload.assets) {
    if (!(await cache.verify(asset))) return false;
  }
  return true;
}

/** @param random From 0 to 1. Players must not poll at the same time. */
export const pollDelay = (random: number): number =>
  POLL_MS + (random * 2 - 1) * POLL_JITTER_MS;

/** A stable code for the log. Messages could contain an address. */
export function codeOf(error: unknown): string {
  if (error instanceof ServiceError) return error.code;
  const rejection = asRejection(error);
  if (rejection) return rejection.code;
  const { cause } = error as { cause?: { code?: unknown } };
  if (typeof cause?.code === 'string') return cause.code;
  return error instanceof Error ? error.name : 'unknown';
}

const toInstant = (ms: number): string => new Date(ms).toISOString();
const toInstantOrNull = (ms: number | null): string | null =>
  ms === null ? null : toInstant(ms);

/** Processor temperature, or null on a computer without this sensor. */
function readTemperature(): number | null {
  try {
    const text = readFileSync(
      '/sys/class/thermal/thermal_zone0/temp',
      'utf8',
    ).trim();
    const celsius = Number(text) / 1_000;
    return text !== '' && celsius >= -100 && celsius <= 200 ? celsius : null;
  } catch {
    return null;
  }
}
