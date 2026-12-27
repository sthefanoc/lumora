import {
  closeSync,
  existsSync,
  fsyncSync,
  openSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { localeSchema, type Locale } from '@lumora/contracts';
import type { ClockRecord } from './clock.ts';
import type { VerifiedManifest } from './manifest.ts';
import { Rejection } from './rejection.ts';
import { StorageError, storageCodeOf } from './storage-error.ts';

/**
 * Increase it with every schema change and migrate older files. Version 1 was
 * never deployed, so it has no migration.
 */
const VERSION = 3;

/** Statements that lead from each version to the next one. */
const MIGRATIONS: Record<number, string> = {
  2: 'ALTER TABLE activation ADD COLUMN activated_ms INTEGER',
};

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
    time_zone TEXT,
    activated_ms INTEGER
  ) STRICT;
  INSERT INTO activation (id, count) VALUES (1, 0);

  CREATE TABLE problem (
    area TEXT PRIMARY KEY CHECK (area IN ('content', 'storage')),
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

  -- How the earlier run ended, with the last time it saved. It is pending until
  -- trusted time shows how long nothing was saved.
  CREATE TABLE run (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    is_stopped INTEGER NOT NULL,
    is_pending INTEGER NOT NULL,
    reason TEXT,
    boot_id TEXT,
    trusted_ms REAL,
    monotonic_ms REAL
  ) STRICT;
  INSERT INTO run (id, is_stopped, is_pending) VALUES (1, 0, 0);

  CREATE TABLE gap (
    from_ms INTEGER,
    to_ms INTEGER NOT NULL,
    reason TEXT
  ) STRICT;
`;

export type Slot = 'active' | 'previous';

/** An update or a stored set, or the disk and the database. */
export type ProblemArea = 'content' | 'storage';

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
  database: DatabaseSync;
  readonly #path: string;
  readonly #timeoutMs: number;
  readonly #statements = new Map<string, StatementSync>();
  readonly #unsavedProblems = new Map<ProblemArea, Problem>();
  /** Whether writes cannot succeed before `reopen`. */
  #isLimited = false;

  /**
   * On a disk that is full or read-only the stored sets can still be read, so
   * the player continues and only writes fail.
   *
   * @param timeoutMs How long a call may wait for another process. The agent
   * uses a short time, because waiting stops its display states.
   * @throws an error with a code from `storageCodeOf`.
   */
  constructor(path: string, timeoutMs = 5_000) {
    this.#path = path;
    this.#timeoutMs = timeoutMs;
    this.database = this.#open(true);
  }

  close(): void {
    this.#statements.clear();
    if (this.database.isOpen) this.database.close();
  }

  /** Whether `reopen` could make writes work again. */
  get isLimited(): boolean {
    return this.#isLimited;
  }

  reopen(): void {
    this.close();
    // Reading the whole file again would stop the display states.
    this.database = this.#open(false);
  }

  /**
   * Records outside the database that this player has one. Without the record,
   * an empty file would look like a new player, and the highest accepted
   * generation would be forgotten.
   */
  markProvisioned(): void {
    if (existsSync(this.#marker)) return;
    writeMarker(this.#marker);
  }

  /**
   * Whether the database held every playback event when the last write ended.
   * This is a file because a full disk still allows its removal.
   */
  get isJournalCurrent(): boolean {
    return existsSync(this.#journalMarker);
  }

  markJournalCurrent(isCurrent: boolean): void {
    if (this.isJournalCurrent === isCurrent) return;
    if (isCurrent) {
      writeMarker(this.#journalMarker);
    } else {
      rmSync(this.#journalMarker);
      flushPath(dirname(this.#journalMarker));
    }
  }

  get #journalMarker(): string {
    return join(dirname(this.#path), 'journal-current');
  }

  get #marker(): string {
    return join(dirname(this.#path), 'provisioned');
  }

  #open(isChecked: boolean): DatabaseSync {
    let failure: unknown;
    for (const mode of ['normal', 'exclusive', 'read-only'] as const) {
      try {
        const database = this.#openAs(mode, isChecked);
        this.#isLimited = mode !== 'normal';
        return database;
      } catch (error) {
        // The first error says what is wrong. The others follow from the mode.
        failure ??= error;
        const code = storageCodeOf(failure);
        if (code !== 'insufficient-storage' && code !== 'storage-unavailable') {
          break;
        }
      }
    }
    this.#isLimited = true;
    throw failure;
  }

  /**
   * SQLite normally needs a new shared memory file. It does without one when
   * no other process may use the database, and needs nothing at all when the
   * database cannot change.
   */
  #openAs(
    mode: 'normal' | 'exclusive' | 'read-only',
    isChecked: boolean,
  ): DatabaseSync {
    if (mode === 'read-only' && hasContent(`${this.#path}-wal`)) {
      throw new Error('The latest commits are only in the log');
    }
    const database =
      mode === 'read-only'
        ? new DatabaseSync(
            new URL(`${pathToFileURL(this.#path).href}?immutable=1`),
            { readOnly: true },
          )
        : new DatabaseSync(this.#path, { timeout: this.#timeoutMs });
    try {
      if (mode === 'exclusive') {
        database.exec('PRAGMA locking_mode = EXCLUSIVE');
      }
      // In this order, because another process may be creating the database.
      const wasProvisioned = this.#wasProvisioned();
      const hasMedia = existsSync(this.#media);
      const isNew = versionOf(database) === 0;
      if (isNew && wasProvisioned) {
        throw new StorageError('history-lost', 'The database is empty');
      }
      // An import accepts a generation before it creates the media directory.
      if (!isNew && hasMedia && !hasAccepted(database)) {
        throw new StorageError('history-lost', 'No generation was accepted');
      }
      if (mode !== 'read-only') {
        database.exec('PRAGMA journal_mode = WAL');
        database.exec('PRAGMA synchronous = FULL');
      }
      if (isNew) {
        this.markJournalCurrent(true);
        createSchema(database);
      }
      if (mode !== 'read-only') migrate(database);
      const version = versionOf(database);
      if (version !== VERSION) {
        throw new StorageError(
          'storage-unsupported',
          `Unknown database version ${version}`,
        );
      }
      if (
        isChecked &&
        database.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok'
      ) {
        throw new StorageError('storage-damaged', 'The check failed');
      }
      try {
        this.markProvisioned();
      } catch (error) {
        // An import marks it again before it accepts a generation.
        if (isNew) throw error;
      }
      return database;
    } catch (error) {
      database.close();
      throw error;
    }
  }

  #wasProvisioned(): boolean {
    return existsSync(this.#marker) || existsSync(this.#media);
  }

  get #media(): string {
    return join(dirname(this.#path), 'media');
  }

  get(sql: string, ...values: (string | number | null)[]) {
    return this.#prepare(sql).get(...values);
  }

  all(sql: string, ...values: (string | number | null)[]) {
    return this.#prepare(sql).all(...values);
  }

  /** Returns the number of changed rows. */
  run(sql: string, ...values: (string | number | null)[]): number {
    return this.#writing(() =>
      Number(this.#prepare(sql).run(...values).changes),
    );
  }

  /** A connection that became read-only stays so until it is opened again. */
  #writing<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (storageCodeOf(error) === 'storage-unavailable') {
        this.#isLimited = true;
      }
      throw error;
    }
  }

  transaction<T>(work: () => T): T {
    this.#writing(() => {
      this.database.exec('BEGIN IMMEDIATE');
    });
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
  activate(
    manifest: VerifiedManifest,
    replaced: string | null,
    nowMs: number | null = null,
  ): void {
    const put = `INSERT INTO manifest_set VALUES (?, ?)
                 ON CONFLICT DO UPDATE SET jws = excluded.jws`;
    this.transaction(() => {
      if (replaced !== null) this.run(put, 'previous', replaced);
      this.run(put, 'active', manifest.jws);
      this.run(
        `UPDATE activation SET count = count + 1, locale = ?, time_zone = ?,
           activated_ms = ?`,
        manifest.payload.locale,
        manifest.payload.timeZone,
        nowMs === null ? null : Math.round(nowMs),
      );
      this.run("DELETE FROM problem WHERE area = 'content'");
    });
    this.#unsavedProblems.delete('content');
  }

  /** Changes with every activation, also one made by another process. */
  activationCount(): number {
    return this.get('SELECT count FROM activation')?.count as number;
  }

  /** When the active set was activated, or null when that is unknown. */
  activatedMs(): number | null {
    return this.get('SELECT activated_ms FROM activation')?.activated_ms as
      number | null;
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

  /**
   * Why the last update did not activate or the set is not used, or the last
   * storage failure.
   */
  problem(area: ProblemArea): Problem | null {
    const unsaved = this.#unsavedProblems.get(area);
    if (unsaved) return unsaved;
    const row = this.get(
      'SELECT code, generation, at_ms AS atMs FROM problem WHERE area = ?',
      area,
    ) as Problem | undefined;
    return row ? { ...row } : null;
  }

  /** The last update has no problem any more. */
  clearContentProblem(): void {
    if (this.problem('content') === null) return;
    this.run("DELETE FROM problem WHERE area = 'content'");
    this.#unsavedProblems.delete('content');
  }

  /** Never throws. Keeps in memory what cannot be written yet. */
  reportProblem(area: ProblemArea, { atMs, ...problem }: Problem): void {
    this.#unsavedProblems.set(area, {
      ...problem,
      atMs: atMs === null ? null : Math.round(atMs),
    });
    try {
      this.saveProblems();
    } catch {
      // The player calls `saveProblems` again.
    }
  }

  saveProblems(): void {
    for (const [area, { code, generation, atMs }] of this.#unsavedProblems) {
      this.run(
        'INSERT OR REPLACE INTO problem VALUES (?, ?, ?, ?)',
        area,
        code,
        generation,
        atMs,
      );
      this.#unsavedProblems.delete(area);
    }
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

const versionOf = (database: DatabaseSync): number =>
  Number(database.prepare('PRAGMA user_version').get()?.user_version);

const hasAccepted = (database: DatabaseSync): boolean =>
  database.prepare('SELECT 1 FROM accepted LIMIT 1').get() !== undefined;

function createSchema(database: DatabaseSync): void {
  database.exec('BEGIN IMMEDIATE');
  // Another process may have created it in the meantime.
  if (versionOf(database) === 0) {
    database.exec(SCHEMA);
    database.exec(`PRAGMA user_version = ${VERSION}`);
  }
  database.exec('COMMIT');
}

function migrate(database: DatabaseSync): void {
  if (!(versionOf(database) in MIGRATIONS)) return;
  database.exec('BEGIN IMMEDIATE');
  for (;;) {
    // Another process may have migrated it in the meantime.
    const version = versionOf(database);
    const statements = MIGRATIONS[version];
    if (statements === undefined) break;
    database.exec(statements);
    database.exec(`PRAGMA user_version = ${version + 1}`);
  }
  database.exec('COMMIT');
}

function writeMarker(path: string): void {
  closeSync(openSync(path, 'w'));
  flushPath(path);
  flushPath(dirname(path));
}

function flushPath(path: string): void {
  const file = openSync(path, 'r');
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

const hasContent = (path: string): boolean =>
  (statSync(path, { throwIfNoEntry: false })?.size ?? 0) > 0;
