import type { OutcomeReport } from '@lumora/contracts';
import type { Store } from './store.ts';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;
/** One event per second for the whole retention period, about 200 MB. */
const MAX_EVENTS = 7 * 24 * 60 * 60;
/** More than a day of ten-second plays, a few megabytes. */
const MAX_UNSAVED = 10_000;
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

/** Events that will never be delivered. Reporting for them is incomplete. */
export interface Loss {
  count: number;
  /** Start of the earliest and latest lost play. */
  firstMs: number | null;
  lastMs: number | null;
}

/**
 * Durable queue of playback events until the service acknowledges them. It
 * describes renderer activity only.
 *
 * Outcomes that cannot be written wait in memory for the next `flush`, so each
 * play is either delivered or counted as lost, never both.
 */
export class Journal {
  readonly #store: Store;
  readonly #maxEvents: number;
  readonly #maxUnsaved: number;
  /** Last row of the earlier run, while its open plays need an outcome. */
  #earlierRow: number | null;
  readonly #unsaved = new Map<string, FinishedEvent>();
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
    this.#write(event, null);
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
    this.#store.transaction(() => {
      if (this.#earlierRow !== null) {
        this.#store.run(
          `UPDATE playback SET outcome = 'interrupted'
           WHERE outcome IS NULL AND rowid <= ?`,
          this.#earlierRow,
        );
      }
      for (const event of this.#unsaved.values()) {
        this.#write(event, event.outcome);
      }
      for (const id of this.#lostRows) {
        this.#store.run('DELETE FROM playback WHERE event_id = ?', id);
      }
      this.#addStoredLoss(this.#unsavedLoss);
    });
    this.#earlierRow = null;
    for (const id of this.#unsaved.keys()) this.#open.delete(id);
    this.#unsaved.clear();
    this.#lostRows.clear();
    this.#unsavedLoss = NO_LOSS;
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

  #write(event: PlaybackEvent, outcome: FinishedEvent['outcome'] | null) {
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
      outcome,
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
