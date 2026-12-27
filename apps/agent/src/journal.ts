import type { OutcomeReport } from '@lumora/contracts';
import type { Store } from './store.ts';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;
/** One event per second for the whole retention period, about 200 MB. */
const MAX_EVENTS = 7 * 24 * 60 * 60;
/** More than a day of ten-second plays, a few megabytes. */
const MAX_UNSAVED = 10_000;
/**
 * A running agent saves its clock every 60 seconds. If more time than this
 * passed before the next start, it may have played without saving.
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
  /** Null when the agent never saved a trusted time before it. */
  fromMs: number | null;
  toMs: number;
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
  /** First trusted time of this run. */
  #startedMs: number | null = null;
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
   * refuses it too. Then only the silence shows that something is missing.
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
   * earlier end that was never judged stays.
   */
  #begin(): void {
    this.#store.run(
      `UPDATE run SET
         last_saved_ms = CASE WHEN is_unsettled THEN last_saved_ms
           ELSE (SELECT CAST(trusted_ms AS INTEGER) FROM clock) END,
         is_unsettled = is_unsettled OR is_running OR ?1,
         is_suspect = is_suspect OR ?1,
         is_running = 1`,
      this.#store.isJournalCurrent ? 0 : 1,
    );
  }

  /**
   * Records a gap if the earlier run may have lost events. Call it with trusted
   * time until it has worked. Returns the new gap.
   */
  settle(nowMs: number): Gap | null {
    this.#startedMs ??= Math.round(nowMs);
    if (this.#isSettled || !this.#hasBegun) return null;
    const toMs = this.#startedMs;
    const gap = this.#store.transaction(() => {
      const run = this.#store.get(
        `SELECT is_suspect AS isSuspect, last_saved_ms AS fromMs FROM run
         WHERE is_unsettled`,
      ) as { isSuspect: number; fromMs: number | null } | undefined;
      if (!run) return null;
      this.#store.run('UPDATE run SET is_unsettled = 0, is_suspect = 0');
      const { fromMs } = run;
      const isSilent = fromMs !== null && toMs - fromMs > MAX_SILENCE_MS;
      if (!run.isSuspect && !isSilent) return null;
      // A synchronization can have set the time back.
      const start = fromMs === null ? null : Math.min(fromMs, toMs);
      this.#store.run('INSERT INTO gap VALUES (?, ?)', start, toMs);
      return { fromMs: start, toMs };
    });
    this.#isSettled = true;
    return gap;
  }

  /** Records a normal stop, after which silence means nothing. */
  close(): void {
    this.flush();
    this.#store.run('UPDATE run SET is_running = 0');
  }

  gaps(): Gap[] {
    return this.#store
      .all('SELECT from_ms AS fromMs, to_ms AS toMs FROM gap ORDER BY rowid')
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

  /** Oldest finished events, for upload. */
  pending(limit: number): FinishedEvent[] {
    return this.#store
      .all(
        `SELECT event_id AS eventId, binding_id AS bindingId,
           revision_id AS revisionId, started_ms AS startedMs,
           played_ms AS playedMs, outcome
         FROM playback WHERE outcome IS NOT NULL ORDER BY rowid LIMIT ?`,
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
