import type { OutcomeReport } from '@lumora/contracts';
import type { Store } from './store.ts';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;
/** One event per second for the whole retention period, about 200 MB. */
const MAX_EVENTS = 7 * 24 * 60 * 60;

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
 */
export class Journal {
  readonly #store: Store;
  readonly #maxEvents: number;
  /** Events that could not be written, for example because the disk is full. */
  #unwritten: Loss = { count: 0, firstMs: null, lastMs: null };

  /** Closes the plays that were open when the agent stopped. */
  constructor(store: Store, maxEvents = MAX_EVENTS) {
    this.#store = store;
    this.#maxEvents = maxEvents;
    store.run(
      "UPDATE playback SET outcome = 'interrupted' WHERE outcome IS NULL",
    );
  }

  /** Records a play that has no outcome yet. */
  update(event: PlaybackEvent): void {
    this.#write(event, null);
  }

  /** Records the outcome. Returns whether the event is durable. */
  finish(event: FinishedEvent): boolean {
    try {
      this.#write(event, event.outcome);
    } catch {
      this.#unwritten = addLoss(this.#unwritten, {
        count: 1,
        firstMs: event.startedMs,
        lastMs: event.startedMs,
      });
      return false;
    }
    return true;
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
      if (removed.count > 0) this.#store.run(`DELETE ${excess}`, ...limits);

      const loss = addLoss(addLoss(this.#stored(), removed), this.#unwritten);
      this.#store.run(
        'UPDATE loss SET count = ?, first_ms = ?, last_ms = ?',
        loss.count,
        loss.firstMs,
        loss.lastMs,
      );
    });
    this.#unwritten = { count: 0, firstMs: null, lastMs: null };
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
    return addLoss(this.#stored(), this.#unwritten);
  }

  #stored(): Loss {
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
