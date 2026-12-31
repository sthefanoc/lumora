import { MAX_GAPS, type OutcomeReport } from '@lumora/contracts';
import { DRIFT_BUDGET_MS, type ClockSource } from './clock.ts';
import type { Store } from './store.ts';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;
/** One event per second for the whole retention period, about 200 MB. */
const MAX_EVENTS = 7 * 24 * 60 * 60;
/** More than a day of ten-second plays, a few megabytes. */
const MAX_UNSAVED = 10_000;
/**
 * A running agent saves its clock every 60 seconds. If more time than this
 * passed before the next start, plays may be missing.
 */
const MAX_SILENCE_MS = 90_000;
const NO_LOSS: Loss = { count: 0, firstMs: null, lastMs: null };

export interface PlaybackEvent {
  /** The play ID. */
  eventId: string;
  bindingId: string;
  revisionId: string;
  startedMs: number;
  playedMs: number;
}

export interface FinishedEvent extends PlaybackEvent {
  outcome: OutcomeReport['outcome'];
}

interface StoredEvent extends PlaybackEvent {
  outcome: FinishedEvent['outcome'] | null;
}

/** Events that will never be delivered. Reporting for them is incomplete. */
export interface Loss {
  count: number;
  /** Start of the earliest and latest lost play. */
  firstMs: number | null;
  lastMs: number | null;
}

/**
 * Time without a trustworthy record. Plays in it may be missing, and their
 * number is unknown.
 */
export interface Gap {
  /** Null when the start is unknown. */
  fromMs: number | null;
  toMs: number;
  /**
   * What is known about the end of the earlier run. It never proves that no
   * play is missing: a later run may have left no trace at all.
   *
   * - `write-failed`: an event could not be saved.
   * - `stopped`: the last thing that was saved is a normal stop.
   * - `no-saved-time`: no earlier run saved anything, as on a new player.
   */
  reason: 'write-failed' | 'stopped' | 'no-saved-time' | null;
}

/** The end of the earlier run, as the `run` table keeps it. */
interface Ending {
  reason: Gap['reason'];
  bootId: string | null;
  trustedMs: number | null;
  monotonicMs: number | null;
}

/**
 * Durable queue of playback events until the service acknowledges them. It
 * describes renderer activity only.
 *
 * Outcomes that cannot be written wait in memory for the next `flush`, so each
 * play is either delivered or counted as lost, never both. If the agent ends
 * before that, the next run records a gap.
 */
export class Journal {
  readonly #store: Store;
  readonly #maxEvents: number;
  readonly #maxUnsaved: number;
  /** Last row of the earlier run, while its open plays need an outcome. */
  #earlierRow: number | null;
  /** A null outcome belongs to an open play without a current row. */
  readonly #unsaved = new Map<string, StoredEvent>();
  #hasBegun = false;
  #isSettled = false;
  /** When this run first had trusted time, on the monotonic clock. */
  #startedAtMs: number | null = null;
  /** Plays of this run that have a row without an outcome. */
  readonly #open = new Set<string>();
  /** Plays that were counted as lost although they have a row. */
  readonly #lostRows = new Set<string>();
  #unsavedLoss = NO_LOSS;

  constructor(
    store: Store,
    { maxEvents = MAX_EVENTS, maxUnsaved = MAX_UNSAVED } = {},
  ) {
    this.#store = store;
    this.#maxEvents = maxEvents;
    this.#maxUnsaved = maxUnsaved;
    this.#earlierRow = store.get(
      'SELECT max(rowid) AS last FROM playback WHERE outcome IS NULL',
    )?.last as number | null;
  }

  /** Whether `flush` has something to write. */
  get needsFlush(): boolean {
    return (
      !this.#hasBegun ||
      !this.#store.isJournalCurrent ||
      this.#earlierRow !== null ||
      this.#unsaved.size > 0 ||
      this.#unsavedLoss.count > 0
    );
  }

  /** Events that a stop or crash would lose now. */
  get unsavedCount(): number {
    return this.#unsaved.size + this.#unsavedLoss.count;
  }

  /** Records a play that has no outcome yet. */
  update(event: PlaybackEvent): void {
    try {
      this.#write({ ...event, outcome: null });
    } catch (error) {
      this.#unsaved.set(event.eventId, { ...event, outcome: null });
      this.#distrust();
      throw error;
    }
    this.#unsaved.delete(event.eventId);
    this.#open.add(event.eventId);
  }

  /** Records the outcome. When it throws, the next `flush` tries again. */
  finish(event: FinishedEvent): void {
    this.#unsaved.set(event.eventId, event);
    const [oldest] = this.#unsaved.values();
    if (oldest && this.#unsaved.size > this.#maxUnsaved) {
      this.#unsaved.delete(oldest.eventId);
      if (this.#open.delete(oldest.eventId)) this.#lostRows.add(oldest.eventId);
      this.#unsavedLoss = addLoss(this.#unsavedLoss, {
        count: 1,
        firstMs: Math.round(oldest.startedMs),
        lastMs: Math.round(oldest.startedMs),
      });
    }
    this.flush();
  }

  /**
   * Writes everything that waits in memory. Also closes the plays that were
   * open when the agent last stopped.
   */
  flush(): void {
    if (!this.needsFlush) return;
    try {
      this.#flush();
    } catch (error) {
      this.#distrust();
      throw error;
    }
    this.#store.markJournalCurrent(true);
  }

  #flush(): void {
    this.#store.transaction(() => {
      if (!this.#hasBegun) this.#begin();
      if (this.#earlierRow !== null) {
        this.#store.run(
          `UPDATE playback SET outcome = 'interrupted'
           WHERE outcome IS NULL AND rowid <= ?`,
          this.#earlierRow,
        );
      }
      for (const event of this.#unsaved.values()) {
        this.#write(event);
      }
      for (const id of this.#lostRows) {
        this.#store.run('DELETE FROM playback WHERE event_id = ?', id);
      }
      this.#addStoredLoss(this.#unsavedLoss);
    });
    this.#hasBegun = true;
    this.#earlierRow = null;
    for (const { eventId, outcome } of this.#unsaved.values()) {
      if (outcome === null) this.#open.add(eventId);
      else this.#open.delete(eventId);
    }
    this.#unsaved.clear();
    this.#lostRows.clear();
    this.#unsavedLoss = NO_LOSS;
  }

  /**
   * Leaves a trace of the failure that works on a full disk. A read-only disk
   * refuses it too. It only adds losses that the silence is too short to show.
   */
  #distrust(): void {
    try {
      this.#store.markJournalCurrent(false);
    } catch {
      // The next failed write tries again.
    }
  }

  /**
   * Keeps how the earlier run ended, before this one saves its clock. An
   * earlier end that is still pending stays.
   */
  #begin(): void {
    this.#store.run(
      `UPDATE run SET (boot_id, trusted_ms, monotonic_ms, reason) = (
         SELECT max(boot_id), max(trusted_ms), max(monotonic_ms),
           iif(run.is_stopped, 'stopped', NULL) FROM clock
       ) WHERE NOT is_pending`,
    );
    this.#store.run('UPDATE run SET is_pending = 1, is_stopped = 0');
    if (!this.#store.isJournalCurrent) {
      this.#store.run("UPDATE run SET reason = 'write-failed'");
    }
  }

  /**
   * Records a gap if nothing was saved for too long before this run. Call it
   * with trusted time until it has worked. Returns the new gap.
   */
  settle(
    nowMs: number,
    clock: Pick<ClockSource, 'bootId' | 'monotonicMs'>,
  ): Gap | null {
    const atMs = clock.monotonicMs();
    this.#startedAtMs ??= atMs;
    if (this.#isSettled || !this.#hasBegun) return null;
    const startedAtMs = this.#startedAtMs;
    // A synchronization since then corrects the start as well.
    const toMs = Math.round(nowMs - (atMs - startedAtMs));
    const gap = this.#store.transaction(() => {
      const ending = this.#store.get(
        `SELECT reason, boot_id AS bootId, trusted_ms AS trustedMs,
           monotonic_ms AS monotonicMs FROM run WHERE is_pending`,
      ) as Ending | undefined;
      this.#store.run('UPDATE run SET is_pending = 0');
      const found = ending
        ? gapAfter(ending, toMs, startedAtMs, clock.bootId)
        : null;
      if (found) this.#addGap(found);
      return found;
    });
    this.#isSettled = true;
    return gap;
  }

  #addGap({ fromMs, toMs, reason }: Gap): void {
    const { count } = this.#store.get('SELECT count(*) AS count FROM gap') as {
      count: number;
    };
    if (count >= MAX_GAPS) {
      // The two oldest become one, so no range is ever forgotten.
      const [first, second] = this.gaps() as [Gap, Gap];
      const isOpen = first.fromMs === null || second.fromMs === null;
      this.#store.run(
        `UPDATE gap SET from_ms = ?, to_ms = ?, reason = ?
         WHERE rowid = (SELECT min(rowid) FROM gap)`,
        isOpen ? null : Math.min(first.fromMs!, second.fromMs!),
        Math.max(first.toMs, second.toMs),
        first.reason === second.reason ? first.reason : null,
      );
      this.#store.run(
        `DELETE FROM gap WHERE rowid = (
           SELECT rowid FROM gap ORDER BY rowid LIMIT 1 OFFSET 1
         )`,
      );
    }
    this.#store.run('INSERT INTO gap VALUES (?, ?, ?)', fromMs, toMs, reason);
  }

  /** Records a normal stop. It is only a reason for the silence after it. */
  close(): void {
    this.flush();
    this.#store.run('UPDATE run SET is_stopped = 1');
  }

  gaps(): Gap[] {
    return this.#store
      .all(
        `SELECT from_ms AS fromMs, to_ms AS toMs, reason FROM gap
         ORDER BY rowid`,
      )
      .map((row) => ({ ...row }) as unknown as Gap);
  }

  /** Removes events that are too old or too many and counts them as lost. */
  prune(nowMs: number): void {
    this.#store.transaction(() => {
      const excess = `
        FROM playback WHERE outcome IS NOT NULL AND (
          started_ms < ? OR rowid <= (
            SELECT rowid FROM playback ORDER BY rowid DESC LIMIT 1 OFFSET ?
          )
        )`;
      const limits = [Math.round(nowMs - RETENTION_MS), this.#maxEvents];
      const removed = this.#store.get(
        `SELECT count(*) AS count, min(started_ms) AS firstMs,
           max(started_ms) AS lastMs ${excess}`,
        ...limits,
      ) as unknown as Loss;
      if (removed.count === 0) return;
      this.#store.run(`DELETE ${excess}`, ...limits);
      this.#addStoredLoss(removed);
    });
  }

  /** Removes gaps that the service has stored. */
  acknowledgeGaps(gaps: readonly Gap[]): void {
    if (gaps.length === 0) return;
    this.#store.transaction(() => {
      for (const { fromMs, toMs, reason } of gaps) {
        // One that was merged with another meanwhile stays.
        this.#store.run(
          'DELETE FROM gap WHERE from_ms IS ? AND to_ms = ? AND reason IS ?',
          fromMs,
          toMs,
          reason,
        );
      }
    });
  }

  /** Finished events that the service has not acknowledged. */
  queuedCount(): number {
    const { count } = this.#store.get(
      'SELECT count(*) AS count FROM playback WHERE outcome IS NOT NULL',
    ) as { count: number };
    let unsaved = 0;
    for (const { outcome } of this.#unsaved.values()) {
      if (outcome !== null) unsaved += 1;
    }
    return count + unsaved;
  }

  /**
   * Finished events for upload, by their start. None starts after a play that
   * is still open or not saved. An event that arrived before an older one could
   * hide that the older one was lost.
   */
  pending(limit: number): FinishedEvent[] {
    let beforeMs = Number.MAX_SAFE_INTEGER;
    for (const { startedMs } of this.#unsaved.values()) {
      beforeMs = Math.min(beforeMs, Math.round(startedMs));
    }
    return this.#store
      .all(
        `SELECT event_id AS eventId, binding_id AS bindingId,
           revision_id AS revisionId, started_ms AS startedMs,
           played_ms AS playedMs, outcome
         FROM playback WHERE outcome IS NOT NULL AND started_ms <= min(?, (
           SELECT coalesce(min(started_ms), 9e15)
           FROM playback WHERE outcome IS NULL
         ))
         ORDER BY started_ms, rowid LIMIT ?`,
        beforeMs,
        limit,
      )
      .map((row) => ({ ...row }) as unknown as FinishedEvent);
  }

  acknowledge(eventIds: readonly string[]): void {
    this.#store.transaction(() => {
      for (const id of eventIds) {
        this.#store.run(
          'DELETE FROM playback WHERE event_id = ? AND outcome IS NOT NULL',
          id,
        );
      }
    });
  }

  /** Removes events that the service refused, and counts them as lost. */
  refuse(eventIds: readonly string[]): void {
    this.#store.transaction(() => {
      for (const id of eventIds) {
        const row = this.#store.get(
          'SELECT started_ms AS ms FROM playback WHERE event_id = ?',
          id,
        ) as { ms: number } | undefined;
        if (!row) continue;
        this.#store.run('DELETE FROM playback WHERE event_id = ?', id);
        this.#addStoredLoss({ count: 1, firstMs: row.ms, lastMs: row.ms });
      }
    });
  }

  loss(): Loss {
    return addLoss(this.#storedLoss(), this.#unsavedLoss);
  }

  #addStoredLoss(added: Loss): void {
    if (added.count === 0) return;
    const loss = addLoss(this.#storedLoss(), added);
    this.#store.run(
      'UPDATE loss SET count = ?, first_ms = ?, last_ms = ?',
      loss.count,
      loss.firstMs,
      loss.lastMs,
    );
  }

  #storedLoss(): Loss {
    return this.#store.get(
      'SELECT count, first_ms AS firstMs, last_ms AS lastMs FROM loss',
    ) as unknown as Loss;
  }

  #write(event: StoredEvent) {
    // The first outcome of a play is final.
    this.#store.run(
      `INSERT INTO playback VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET started_ms = excluded.started_ms,
         played_ms = excluded.played_ms, outcome = excluded.outcome
       WHERE outcome IS NULL`,
      event.eventId,
      event.bindingId,
      event.revisionId,
      Math.round(event.startedMs),
      event.playedMs,
      event.outcome,
    );
  }
}

function addLoss(a: Loss, b: Loss): Loss {
  const known = (values: (number | null)[]) =>
    values.filter((value) => value !== null);
  const starts = known([a.firstMs, b.firstMs]);
  const ends = known([a.lastMs, b.lastMs]);
  return {
    count: a.count + b.count,
    firstMs: starts.length > 0 ? Math.min(...starts) : null,
    lastMs: ends.length > 0 ? Math.max(...ends) : null,
  };
}

/** The gap between the end of a run and the next start, if there is one. */
function gapAfter(
  { reason, bootId, trustedMs, monotonicMs }: Ending,
  toMs: number,
  startedAtMs: number,
  currentBootId: string,
): Gap | null {
  if (monotonicMs === null) {
    return { fromMs: null, toMs, reason: reason ?? 'no-saved-time' };
  }
  let fromMs: number | null;
  if (bootId === currentBootId) {
    // The monotonic clock measures the silence whatever happened to the time.
    const silenceMs = startedAtMs - monotonicMs;
    if (reason !== 'write-failed' && silenceMs <= MAX_SILENCE_MS) return null;
    fromMs = Math.floor(toMs - silenceMs);
  } else {
    // A start that is not later than the end means that the clock was set back.
    const silenceMs = trustedMs === null ? 0 : toMs - trustedMs;
    const isShort = silenceMs > 0 && silenceMs <= MAX_SILENCE_MS;
    if (reason !== 'write-failed' && isShort) return null;
    // The saved time can be ahead by the error that clock trust accepts.
    fromMs =
      trustedMs === null || silenceMs <= 0
        ? null
        : Math.floor(trustedMs - DRIFT_BUDGET_MS);
  }
  if (fromMs !== null && fromMs >= toMs) fromMs = null;
  return { fromMs, toMs, reason };
}
