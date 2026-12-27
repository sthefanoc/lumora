import { rmSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, onTestFinished } from 'vitest';
import { Journal } from './journal.ts';
import { storageCodeOf } from './storage-error.ts';
import { Store } from './store.ts';
import { temporaryDirectory } from './testing/support.ts';

const RECORD = {
  bootId: 'boot',
  trustedMs: 1,
  monotonicMs: 1,
  offsetMs: 0,
  sync: null,
  distrustedSync: null,
};

function setUp() {
  const path = join(temporaryDirectory(), 'agent.db');
  const open = () => {
    const store = new Store(path);
    onTestFinished(() => store.close());
    return store;
  };
  const store = open();
  store.saveClock(RECORD);
  store.close();
  return { path, open };
}

describe('a database of version 1', () => {
  function setUpOlder() {
    const { path, open } = setUp();
    const database = new DatabaseSync(path);
    database.exec('DROP TABLE run; DROP TABLE gap; PRAGMA user_version = 1');
    database.close();
    rmSync(join(dirname(path), 'journal-current'), { force: true });
    return { path, open };
  }

  it('is migrated and keeps its content', () => {
    const store = setUpOlder().open();
    expect(store.clock()).toEqual(RECORD);
    const journal = new Journal(store);
    journal.flush();
    // What an older release did is unknown, but no sign of a loss.
    expect(journal.settle(2)).toBeNull();
  });

  it('is read while nothing can be written', () => {
    const { path, open } = setUpOlder();
    symlinkSync('missing/log', `${path}-wal`);
    const store = open();
    expect(store.clock()).toEqual(RECORD);
    rmSync(`${path}-wal`);
    store.reopen();
    expect(new Journal(store).gaps()).toEqual([]);
  });
});

// Obstacles stand in for a full and a read-only disk, which need a mount.
describe('a disk that takes no new files', () => {
  it('opens the database without shared memory', () => {
    const { path, open } = setUp();
    symlinkSync('missing/memory', `${path}-shm`);
    const store = open();
    expect(store.clock()).toEqual(RECORD);
    expect(store.isLimited).toBe(true);

    rmSync(`${path}-shm`);
    store.reopen();
    expect(store.isLimited).toBe(false);
    open().saveClock({ ...RECORD, trustedMs: 2 });
    expect(store.clock()?.trustedMs).toBe(2);
  });

  it('reads the database when nothing can be written', () => {
    const { path, open } = setUp();
    symlinkSync('missing/log', `${path}-wal`);
    const store = open();
    expect(store.clock()).toEqual(RECORD);
    expect(store.isLimited).toBe(true);
    let failure: unknown;
    try {
      store.saveClock(RECORD);
    } catch (error) {
      failure = error;
    }
    expect(storageCodeOf(failure)).toBe('storage-unavailable');

    rmSync(`${path}-wal`);
    store.reopen();
    store.saveClock(RECORD);
  });
});

it.each([
  [{ code: 'ENOSPC' }, 'insufficient-storage'],
  [{ code: 'EROFS' }, 'storage-unavailable'],
  [{ code: 'ENOENT' }, null],
  [{ code: 'ERR_SQLITE_ERROR', errcode: 13 }, 'insufficient-storage'],
  [{ code: 'ERR_SQLITE_ERROR', errcode: 4874 }, 'insufficient-storage'],
  [{ code: 'ERR_SQLITE_ERROR', errcode: 261 }, 'storage-busy'],
  [{ code: 'ERR_SQLITE_ERROR', errcode: 778 }, 'storage-unavailable'],
  [{ code: 'ERR_SQLITE_ERROR', errcode: 26 }, 'storage-damaged'],
  [{ code: 'ERR_SQLITE_ERROR', errcode: 1 }, null],
])('gives %o a stable code', (fields, code) => {
  expect(storageCodeOf(Object.assign(new Error(), fields))).toBe(code);
});
