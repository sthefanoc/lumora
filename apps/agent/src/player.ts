import { randomInt, randomUUID } from 'node:crypto';
import {
  PLAY_GRACE_MS,
  STATE_INTERVAL_MS,
  type Asset,
  type DisplayState,
  type OutcomeReport,
  type ProgressReport,
} from '@lumora/contracts';
import {
  createSlate,
  type evaluateSchedule,
  type MediaCursor,
  type OpenPlay,
  type ScheduledState,
} from '@lumora/schedule';
import { earliestTime, readSet, type Content } from './activate.ts';
import { TrustedClock, type ClockSource } from './clock.ts';
import { Journal } from './journal.ts';
import { messageOf, type Log } from './log.ts';
import type { VerifiedManifest } from './manifest.ts';
import { storageCodeOf } from './storage-error.ts';
import type { Store } from './store.ts';

/** A renderer without any report for this long is at fault, not the file. */
const RENDERER_SILENCE_MS = 10_000;
/** Media that failed is left out this long, so it cannot fail in a loop. */
const FAILED_MEDIA_MS = 60_000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1_000;
const REOPEN_INTERVAL_MS = 10_000;
/** Time that a report may be ahead of the agent's own measurement. */
const REPORT_TOLERANCE_MS = 500;

/** The newest `/v1/state` response. */
export interface Connection {
  send(state: DisplayState): void;
  close(): void;
}

/** What the loopback server needs. */
export interface Playback {
  connect(connection: Connection): void;
  disconnect(connection: Connection): void;
  progress(report: ProgressReport): void;
  /** Returns false when the report cannot be true. */
  outcome(report: OutcomeReport): boolean;
  /** A verified file of the active set. */
  media(digest: string): Promise<{ path: string; asset: Asset } | null>;
}

export interface PlayerOptions {
  content: Content;
  journal: Journal;
  clock: ClockSource;
  /** No real time is earlier than the build. */
  buildTimeMs: number;
  schedule: typeof evaluateSchedule;
  /** Calls `step` after the delay. A new call replaces the previous one. */
  wake: (delayMs: number) => void;
  /** Called when the player has chosen the set that it shows. */
  onSelected?: () => void;
  log: Log;
}

/** The part of a heartbeat that only the player knows. */
export interface Health {
  nowMs: number | null;
  clockSource: TrustedClock['source'];
  /** The set that it shows. */
  set: VerifiedManifest | null;
  /** Last report of the renderer. */
  lastProgressMs: number | null;
  /** What prevents writing now. */
  storageCode: string | null;
}

interface Play extends OpenPlay {
  /** First state with the play, on the schedule and monotonic clocks. */
  sentMs: number;
  sentAtMs: number;
  /** Whether a report has fixed `startedMs`. */
  reported: boolean;
  startedMs: number;
  playedMs: number;
  /** When the agent took it off the screen, while it waits for its outcome. */
  removedAtMs: number | null;
}

/**
 * Decides when plays start and end, and sends the display state. The rules are
 * in docs/player-loopback.md. It has no timers of its own: `wake` asks the
 * caller for the next `step`.
 */
export class Player implements Playback {
  readonly #options: PlayerOptions;
  readonly #content: Content;
  readonly #clock: TrustedClock;

  #set: VerifiedManifest | null;
  #activationCount = -1;
  /** Files that did not match their digest since the last activation. */
  readonly #damaged = new Set<string>();
  #needsLoad = false;
  #loading = false;

  #connection: Connection | null = null;
  #sequence = randomInt(1, 2 ** 47);
  #lastState: string | null = null;

  #open: Play | null = null;
  /** Plays by ID that still accept an outcome, including the open one. */
  readonly #plays = new Map<string, Play>();
  #after: MediaCursor | null = null;
  readonly #failed = new Map<string, number>();
  #progressAtMs = -Infinity;
  #lastProgressMs: number | null = null;
  #prunedAtMs = -Infinity;
  #reopenedAtMs: number;
  #storageCode: string | null = null;
  /** For a slate without a set. */
  #venue: ReturnType<Store['venue']>;

  /** Call `load` before the first `step`. */
  constructor(options: PlayerOptions) {
    const { store } = options.content;
    this.#options = options;
    this.#content = options.content;
    // Damage to its files is found later, but the time it was issued counts.
    this.#set = readSet(options.content, 'active');
    this.#venue = store.venue();
    this.#reopenedAtMs = options.clock.monotonicMs();
    this.#clock = new TrustedClock(
      options.clock,
      {
        clock: () => store.clock(),
        // A saved time also means that the journal was complete until then.
        saveClock: (record) =>
          this.#attempt(() => {
            options.journal.flush();
            store.saveClock(record);
          }),
      },
      () => earliestTime(options.buildTimeMs, this.#set),
      options.log,
    );
  }

  /** Trusted schedule time, or null. */
  now(): number | null {
    return this.#clock.now();
  }

  health(): Health {
    return {
      nowMs: this.#clock.now(),
      clockSource: this.#clock.source,
      set: this.#set,
      lastProgressMs: this.#lastProgressMs,
      storageCode: this.#storageCode,
    };
  }

  /** Ends the connection of the page, which then opens a new one. */
  release(): void {
    this.#connection?.close();
    this.#connection = null;
  }

  /** Selects the active set, or the previous one if that one is damaged. */
  async load(): Promise<void> {
    const count = this.#content.store.activationCount();
    let set: VerifiedManifest | null = null;
    for (const slot of ['active', 'previous'] as const) {
      const candidate = readSet(this.#content, slot);
      if (candidate && (await this.#isComplete(candidate))) {
        set = candidate;
        break;
      }
      if (slot === 'active' && this.#content.store.manifest(slot) !== null) {
        this.#reportProblem('damaged-set', candidate);
      }
    }
    this.#options.log('set-selected', {
      generation: set?.payload.generation ?? null,
    });
    this.#set = set;
    this.#venue = this.#content.store.venue();
    this.#activationCount = count;
    if (set) void this.#verifyAll(set);
    this.#options.onSelected?.();
  }

  /** Compares the clocks, applies what is due and sends the state. */
  step(): void {
    this.#clock.tick();
    this.#restoreStorage();
    this.#settleJournal();
    this.#attempt(() => {
      this.#reload();
    });
    this.#prune();
    this.#update();
  }

  /** Tries to save what is in memory before the agent stops. */
  stop(): void {
    const { journal, log } = this.#options;
    this.#restoreStorage();
    if (journal.needsFlush) {
      log('events-lost', { count: journal.unsavedCount });
      return;
    }
    // The next run measures the silence from here.
    this.#clock.save();
    this.#attempt(() => {
      journal.close();
    });
  }

  connect(connection: Connection): void {
    this.#connection?.close();
    this.#connection = connection;
    if (this.#open) {
      this.#after = this.#open.item;
      this.#finish(this.#open, 'interrupted');
    }
    this.#lastState = null;
    this.#update();
  }

  disconnect(connection: Connection): void {
    if (this.#connection === connection) this.#connection = null;
  }

  progress({ playId, playedMs }: ProgressReport): void {
    this.#progressAtMs = this.#monotonicMs();
    this.#lastProgressMs = this.#clock.now() ?? this.#options.clock.wallMs();
    const play = playId === null ? undefined : this.#plays.get(playId);
    if (!play) return;
    this.#report(play, playedMs);
    this.#attempt(() => {
      this.#options.journal.update(this.#eventOf(play));
    });
  }

  outcome({ playId, outcome, playedMs }: OutcomeReport): boolean {
    const play = this.#plays.get(playId);
    if (!play) return true;
    this.#report(play, playedMs);
    // Both the report and the agent's own measurement must cover the item.
    // Otherwise the play still ends, but it does not count as complete.
    const isPlausible =
      outcome !== 'completed' ||
      (playedMs === play.item.durationMs && play.playedMs === playedMs);
    if (!isPlausible) this.#options.log('implausible-outcome', { playedMs });
    this.#finish(play, isPlausible ? outcome : 'interrupted');
    this.#update();
    return isPlausible;
  }

  async media(digest: string): Promise<{ path: string; asset: Asset } | null> {
    const asset = this.#set?.payload.assets.find((a) => a.digest === digest);
    if (!asset) return null;
    if (!(await this.#content.cache.verify(asset))) {
      this.#reportDamage(digest);
      return null;
    }
    return { path: this.#content.cache.path(digest), asset };
  }

  /** Loads again after an activation or when damage was found. */
  #reload(): void {
    if (this.#loading) return;
    const isActivated =
      this.#activationCount !== this.#content.store.activationCount();
    if (!isActivated && !this.#needsLoad) return;
    if (isActivated) this.#damaged.clear();
    this.#needsLoad = false;
    this.#loading = true;
    this.load()
      .then(() => {
        this.#update();
      })
      .catch((error: unknown) => {
        this.#needsLoad = true;
        this.#options.log('load-failed', { message: messageOf(error) });
      })
      .finally(() => {
        this.#loading = false;
      });
  }

  /** A quick check, so a long playlist does not delay a cold start. */
  async #isComplete({ payload }: VerifiedManifest): Promise<boolean> {
    for (const asset of payload.assets) {
      if (this.#damaged.has(asset.digest)) return false;
      if (!(await this.#content.cache.has(asset))) return false;
    }
    return true;
  }

  /**
   * Reads every file once in the background. Until then each file is verified
   * before it is first served.
   */
  async #verifyAll(set: VerifiedManifest): Promise<void> {
    for (const asset of set.payload.assets) {
      if (this.#set !== set) return;
      if (!(await this.#content.cache.verify(asset))) {
        this.#reportDamage(asset.digest);
        return;
      }
    }
  }

  #reportDamage(digest: string): void {
    if (this.#damaged.has(digest)) return;
    this.#damaged.add(digest);
    // The next step selects a set without the damaged file.
    this.#needsLoad = true;
    this.#options.log('damaged-file', { digest });
  }

  #update(): void {
    const atMs = this.#monotonicMs();
    this.#endOverduePlays(atMs);

    const nowMs = this.#clock.now();
    // The next whole second starts a rotation, an item or the next repeat.
    const clockMs = nowMs ?? this.#options.clock.wallMs();
    let delayMs = STATE_INTERVAL_MS - (clockMs % STATE_INTERVAL_MS);

    if (this.#connection) {
      const state = this.#evaluate(nowMs, atMs);
      this.#send(state);
      if (state.until !== null) {
        delayMs = Math.min(delayMs, Date.parse(state.until) - clockMs);
      }
    }
    for (const play of this.#plays.values()) {
      delayMs = Math.min(delayMs, deadlineOf(play) - atMs);
    }
    this.#options.wake(Math.max(1, Math.ceil(delayMs)));
  }

  #evaluate(nowMs: number | null, atMs: number): ScheduledState {
    if (nowMs === null || !this.#set) {
      this.#show(null, 0, atMs);
      return createSlate(
        nowMs === null ? 'untrusted-time' : 'no-valid-set',
        nowMs ?? this.#options.clock.wallMs(),
        this.#set?.payload ?? this.#venue,
      );
    }
    const { state, play } = this.#options.schedule(
      this.#withoutFailedMedia(this.#set.payload, atMs),
      nowMs,
      { open: this.#open, after: this.#after, nextPlayId: randomUUID() },
    );
    this.#show(play, nowMs, atMs);
    return state;
  }

  #withoutFailedMedia(payload: VerifiedManifest['payload'], atMs: number) {
    for (const [revisionId, failedAtMs] of this.#failed) {
      if (atMs - failedAtMs >= FAILED_MEDIA_MS) this.#failed.delete(revisionId);
    }
    if (this.#failed.size === 0) return payload;
    return {
      ...payload,
      items: payload.items.filter(
        (item) => item.kind !== 'media' || !this.#failed.has(item.revisionId),
      ),
    };
  }

  /** Opens the play in the new state and removes the one it replaces. */
  #show(play: OpenPlay | null, nowMs: number, atMs: number): void {
    if (play?.playId === this.#open?.playId) {
      // A renewal can change the position of the item that plays.
      if (play && this.#open) this.#open.item = play.item;
      return;
    }
    if (this.#open) {
      this.#after = this.#open.item;
      this.#open.removedAtMs = atMs;
      this.#open = null;
    }
    if (!play) return;
    this.#open = {
      ...play,
      sentMs: nowMs,
      sentAtMs: atMs,
      reported: false,
      startedMs: nowMs,
      playedMs: 0,
      removedAtMs: null,
    };
    const opened = this.#open;
    this.#plays.set(play.playId, opened);
    this.#attempt(() => {
      this.#options.journal.update(this.#eventOf(opened));
    });
  }

  #endOverduePlays(atMs: number): void {
    for (const play of [...this.#plays.values()]) {
      if (atMs < deadlineOf(play)) continue;
      const rendererIsSilent = atMs - this.#progressAtMs > RENDERER_SILENCE_MS;
      this.#finish(
        play,
        play.removedAtMs !== null || rendererIsSilent
          ? 'interrupted'
          : 'failed',
      );
    }
  }

  /** The first report fixes the start. Played time never decreases. */
  #report(play: Play, playedMs: number): void {
    const elapsedMs = Math.floor(this.#monotonicMs() - play.sentAtMs);
    const shownMs = Math.min(
      playedMs,
      play.item.durationMs,
      elapsedMs + REPORT_TOLERANCE_MS,
    );
    if (!play.reported) {
      play.reported = true;
      play.startedMs =
        play.sentMs + this.#monotonicMs() - play.sentAtMs - shownMs;
    }
    play.playedMs = Math.max(play.playedMs, shownMs);
  }

  #finish(play: Play, outcome: OutcomeReport['outcome']): void {
    this.#plays.delete(play.playId);
    if (this.#open === play) {
      this.#after = play.item;
      this.#open = null;
    }
    if (outcome === 'failed') {
      this.#failed.set(play.item.revisionId, this.#monotonicMs());
      this.#options.log('media-failed', { revisionId: play.item.revisionId });
    }
    this.#attempt(() => {
      this.#options.journal.finish({ ...this.#eventOf(play), outcome });
    });
  }

  #eventOf(play: Play) {
    return {
      eventId: play.playId,
      bindingId: this.#content.bindingId,
      revisionId: play.item.revisionId,
      startedMs: play.startedMs,
      playedMs: play.playedMs,
    };
  }

  #send(state: ScheduledState): void {
    const key = JSON.stringify({ ...state, now: null });
    if (key !== this.#lastState) this.#sequence += 1;
    this.#lastState = key;
    this.#connection?.send({ ...state, sequence: this.#sequence });
  }

  #settleJournal(): void {
    const nowMs = this.#clock.now();
    if (nowMs === null) return;
    this.#attempt(() => {
      const gap = this.#options.journal.settle(nowMs, this.#options.clock);
      if (gap) this.#options.log('reporting-incomplete', { ...gap });
    });
  }

  #prune(): void {
    const nowMs = this.#clock.now();
    const atMs = this.#monotonicMs();
    if (nowMs === null || atMs - this.#prunedAtMs < PRUNE_INTERVAL_MS) return;
    this.#prunedAtMs = atMs;
    this.#attempt(() => {
      this.#options.journal.prune(nowMs);
    });
  }

  #reportProblem(code: string, set: VerifiedManifest | null): void {
    const generation = set?.payload.generation ?? null;
    this.#options.log(code, { generation });
    this.#content.store.reportProblem('content', {
      code,
      generation,
      atMs: this.#clock.now(),
    });
  }

  #monotonicMs(): number {
    return this.#options.clock.monotonicMs();
  }

  /** Writes what is still in memory, first with a new connection if needed. */
  #restoreStorage(): void {
    const { store } = this.#content;
    const { journal } = this.#options;
    const atMs = this.#monotonicMs();
    if (store.isLimited && atMs - this.#reopenedAtMs >= REOPEN_INTERVAL_MS) {
      this.#reopenedAtMs = atMs;
      this.#attempt(() => {
        store.reopen();
      });
    }
    this.#attempt(() => {
      journal.flush();
      store.saveProblems();
      if (this.#storageCode !== null) this.#options.log('storage-restored');
      this.#storageCode = null;
    });
  }

  /**
   * Runs storage work that playback does not depend on. A failure is recorded
   * once with its code and the work is tried again later.
   */
  #attempt(work: () => void): boolean {
    try {
      work();
      return true;
    } catch (error) {
      const code = storageCodeOf(error) ?? 'storage-unavailable';
      if (code !== this.#storageCode) {
        this.#storageCode = code;
        this.#options.log(code, { message: messageOf(error) });
        this.#content.store.reportProblem('storage', {
          code,
          generation: null,
          // The clock itself saves its first record while it is constructed.
          atMs: this.#clock?.now() ?? null,
        });
      }
      return false;
    }
  }
}

const deadlineOf = (play: Play): number =>
  play.removedAtMs === null
    ? play.sentAtMs + play.item.durationMs + PLAY_GRACE_MS
    : play.removedAtMs + PLAY_GRACE_MS;
