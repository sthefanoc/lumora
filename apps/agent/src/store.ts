import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { localeSchema, type Locale } from '@lumora/contracts';
import type { ClockRecord } from './clock.ts';
import type { VerifiedManifest } from './manifest.ts';
import { Rejection } from './rejection.ts';

/** Increase it with every schema change and migrate older files. */
const VERSION = 1;

const SCHEMA = `
  CREATE TABLE manifest_set (
    slot TEXT PRIMARY KEY CHECK (slot IN ('active', 'previous')),
    jws TEXT NOT NULL
  ) STRICT;

  -- Rollback protection. It outlives the sets themselves.
  CREATE TABLE accepted (
    binding_id TEXT PRIMARY KEY,
    generation INTEGER NOT NULL,
    digest TEXT NOT NULL
  ) STRICT;

  CREATE TABLE activation (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    count INTEGER NOT NULL,
    locale TEXT,
    time_zone TEXT
  ) STRICT;
  INSERT INTO activation (id, count) VALUES (1, 0);

  CREATE TABLE problem (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    code TEXT NOT NULL,
    generation INTEGER,
    at_ms INTEGER
  ) STRICT;

  CREATE TABLE clock (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    boot_id TEXT NOT NULL,
    trusted_ms REAL,
    monotonic_ms REAL NOT NULL,
    offset_ms REAL NOT NULL,
    sync REAL,
    distrusted_sync REAL
  ) STRICT;

  -- An event without an outcome belongs to a play that is still open.
  CREATE TABLE playback (
    event_id TEXT PRIMARY KEY,
    binding_id TEXT NOT NULL,
    revision_id TEXT NOT NULL,
    started_ms INTEGER NOT NULL,
    played_ms INTEGER NOT NULL,
    outcome TEXT CHECK (outcome IN ('completed', 'interrupted', 'failed'))
  ) STRICT;
  CREATE INDEX playback_started ON playback (started_ms);

  CREATE TABLE loss (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    count INTEGER NOT NULL,
    first_ms INTEGER,
    last_ms INTEGER
  ) STRICT;
  INSERT INTO loss (id, count) VALUES (1, 0);
`;

export type Slot = 'active' | 'previous';

export interface Problem {
  code: string;
  generation: number | null;
  atMs: number | null;
}

/**
 * The agent's SQLite file. Each commit is flushed to the device before it
 * returns, so a committed activation or event survives a power loss.
 */
export class Store {
  readonly database: DatabaseSync;
  readonly #statements = new Map<string, StatementSync>();

  /** Throws when the file is damaged or newer than this build. */
  constructor(path: string) {
    // An import from the command line may hold the write lock for a moment.
    this.database = new DatabaseSync(path, { timeout: 5_000 });
    try {
      this.database.exec('PRAGMA journal_mode = WAL');
      this.database.exec('PRAGMA synchronous = FULL');
      const check = this.get('PRAGMA quick_check');
      if (check?.quick_check !== 'ok') throw new Error('Damaged database');
      this.transaction(() => {
        const version = this.get('PRAGMA user_version')?.user_version;
        if (version === VERSION) return;
        if (version !== 0) {
          throw new Error(`Unsupported database version ${String(version)}`);
        }
        this.database.exec(SCHEMA);
        this.database.exec(`PRAGMA user_version = ${VERSION}`);
      });
    } catch (error) {
      this.database.close();
      throw error;
    }
  }

  close(): void {
    this.database.close();
  }

  get(sql: string, ...values: (string | number | null)[]) {
    return this.#prepare(sql).get(...values);
  }

  all(sql: string, ...values: (string | number | null)[]) {
    return this.#prepare(sql).all(...values);
  }

  /** Returns the number of changed rows. */
  run(sql: string, ...values: (string | number | null)[]): number {
    return Number(this.#prepare(sql).run(...values).changes);
  }

  transaction<T>(work: () => T): T {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.database.exec('COMMIT');
      return result;
    } catch (error) {
      // SQLite rolls back by itself after some errors, such as a full disk.
      if (this.database.isTransaction) this.database.exec('ROLLBACK');
      throw error;
    }
  }

  // Manifests

  /**
   * Records the manifest as the newest one of its binding. An older one is
   * refused from here on, even when this one is never activated. The same
   * generation is accepted again only with identical bytes (decision 0003).
   */
  accept(manifest: VerifiedManifest): void {
    const { generation } = manifest.payload;
    const bindingId = manifest.payload.bindingId.toLowerCase();
    this.transaction(() => {
      const highest = this.#highest(bindingId);
      if (highest && generation < highest.generation) {
        throw new Rejection(
          'old-generation',
          `Generation ${generation} is below ${highest.generation}`,
        );
      }
      if (highest?.generation === generation) {
        if (highest.digest === manifest.digest) return;
        throw new Rejection(
          'generation-conflict',
          `Generation ${generation} was accepted with other content`,
        );
      }
      this.run(
        `INSERT INTO accepted VALUES (?, ?, ?)
         ON CONFLICT DO UPDATE SET
           generation = excluded.generation, digest = excluded.digest`,
        bindingId,
        generation,
        manifest.digest,
      );
    });
  }

  highestAccepted(bindingId: string): number | null {
    return this.#highest(bindingId.toLowerCase())?.generation ?? null;
  }

  #highest(bindingId: string) {
    return this.get(
      'SELECT generation, digest FROM accepted WHERE binding_id = ?',
      bindingId,
    ) as { generation: number; digest: string } | undefined;
  }

  /**
   * Makes the manifest active in one transaction. Its files must already be
   * durable.
   *
   * @param replaced The set to keep for recovery, or null to keep the one that
   * is there because the active set is damaged.
   */
  activate(manifest: VerifiedManifest, replaced: string | null): void {
    const put = `INSERT INTO manifest_set VALUES (?, ?)
                 ON CONFLICT DO UPDATE SET jws = excluded.jws`;
    this.transaction(() => {
      if (replaced !== null) this.run(put, 'previous', replaced);
      this.run(put, 'active', manifest.jws);
      this.run(
        'UPDATE activation SET count = count + 1, locale = ?, time_zone = ?',
        manifest.payload.locale,
        manifest.payload.timeZone,
      );
      this.run('DELETE FROM problem');
    });
  }

  /** Changes with every activation, also one made by another process. */
  activationCount(): number {
    return this.get('SELECT count FROM activation')?.count as number;
  }

  manifest(slot: Slot): string | null {
    const row = this.get('SELECT jws FROM manifest_set WHERE slot = ?', slot);
    return (row?.jws as string | undefined) ?? null;
  }

  /** Language and zone of the last activated set, for the slate. */
  venue(): { locale: Locale; timeZone: string } {
    const row = this.get('SELECT locale, time_zone FROM activation');
    return typeof row?.time_zone === 'string'
      ? {
          locale: localeSchema.parse(row.locale),
          timeZone: row.time_zone,
        }
      : UNKNOWN_VENUE;
  }

  /** Why the last update did not activate, or what is wrong with the set. */
  problem(): Problem | null {
    const row = this.get(
      'SELECT code, generation, at_ms AS atMs FROM problem',
    ) as Problem | undefined;
    return row ? { ...row } : null;
  }

  reportProblem({ code, generation, atMs }: Problem): void {
    this.run(
      'INSERT OR REPLACE INTO problem VALUES (1, ?, ?, ?)',
      code,
      generation,
      atMs === null ? null : Math.round(atMs),
    );
  }

  // Clock

  clock(): ClockRecord | null {
    const row = this.get(
      `SELECT boot_id AS bootId, trusted_ms AS trustedMs,
         monotonic_ms AS monotonicMs, offset_ms AS offsetMs, sync,
         distrusted_sync AS distrustedSync
       FROM clock`,
    ) as ClockRecord | undefined;
    return row ? { ...row } : null;
  }

  saveClock(record: ClockRecord): void {
    this.run(
      'INSERT OR REPLACE INTO clock VALUES (1, ?, ?, ?, ?, ?, ?)',
      record.bootId,
      record.trustedMs,
      record.monotonicMs,
      record.offsetMs,
      record.sync,
      record.distrustedSync,
    );
  }

  #prepare(sql: string): StatementSync {
    let statement = this.#statements.get(sql);
    if (!statement) {
      statement = this.database.prepare(sql);
      this.#statements.set(sql, statement);
    }
    return statement;
  }
}

export const UNKNOWN_VENUE = { locale: 'pt-BR', timeZone: 'UTC' } as const;
