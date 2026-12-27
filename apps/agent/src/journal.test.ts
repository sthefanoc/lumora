import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Journal, type FinishedEvent } from './journal.ts';
import { Store } from './store.ts';
import {
  BINDING,
  fillDisk,
  HOUR,
  START,
  temporaryDirectory,
} from './testing/support.ts';

const DAY = 24 * HOUR;
const event = (id: string, startedMs = START): FinishedEvent => ({
  eventId: id,
  bindingId: BINDING,
  revisionId: 'revision',
  startedMs,
  playedMs: 10_000,
  outcome: 'completed',
});

function setUp(limits?: { maxEvents?: number; maxUnsaved?: number }) {
  const path = join(temporaryDirectory(), 'agent.db');
  const store = new Store(path);
  return { path, store, journal: new Journal(store, limits) };
}

it('flushes every commit to the device', () => {
  const { store } = setUp();
  expect(store.get('PRAGMA journal_mode')).toEqual({ journal_mode: 'wal' });
  // 2 is FULL. Without it a power loss can undo the last commits.
  expect(store.get('PRAGMA synchronous')).toEqual({ synchronous: 2 });
});

describe('Journal', () => {
  it('keeps events with all fields across a restart', () => {
    const { path, store, journal } = setUp();
    journal.finish(event('a'));
    store.close();
    expect(new Journal(new Store(path)).pending(10)).toEqual([event('a')]);
  });

  it('records a play that was open at a crash as interrupted', () => {
    const { path, store, journal } = setUp();
    journal.update({ ...event('a'), playedMs: 4_000 });
    expect(journal.pending(10)).toEqual([]);
    store.close();
    const next = new Journal(new Store(path));
    next.flush();
    expect(next.pending(10)).toEqual([
      { ...event('a'), playedMs: 4_000, outcome: 'interrupted' },
    ]);
  });

  it('keeps the first outcome', () => {
    const { journal } = setUp();
    journal.finish(event('a'));
    journal.finish({ ...event('a'), outcome: 'failed', playedMs: 0 });
    journal.update({ ...event('a'), playedMs: 1 });
    expect(journal.pending(10)).toEqual([event('a')]);
  });

  it('returns the oldest events and removes only acknowledged ones', () => {
    const { journal } = setUp();
    for (const id of ['a', 'b', 'c']) journal.finish(event(id));
    expect(journal.pending(2).map((e) => e.eventId)).toEqual(['a', 'b']);
    journal.acknowledge(['a', 'unknown']);
    expect(journal.pending(10).map((e) => e.eventId)).toEqual(['b', 'c']);
    expect(journal.loss().count).toBe(0);
  });

  it('keeps seven days and counts what it drops', () => {
    const { path, store, journal } = setUp();
    journal.finish(event('old', START));
    journal.finish(event('older', START - DAY));
    journal.finish(event('kept', START + 1));
    journal.prune(START + 7 * DAY + 1);
    expect(journal.pending(10).map((e) => e.eventId)).toEqual(['kept']);

    const loss = { count: 2, firstMs: START - DAY, lastMs: START };
    expect(journal.loss()).toEqual(loss);
    store.close();
    expect(new Journal(new Store(path)).loss()).toEqual(loss);
  });

  it('bounds the number of events', () => {
    const { journal } = setUp({ maxEvents: 2 });
    for (const id of ['a', 'b', 'c', 'd']) journal.finish(event(id));
    journal.prune(START);
    expect(journal.pending(10).map((e) => e.eventId)).toEqual(['c', 'd']);
    expect(journal.loss().count).toBe(2);
  });

  it('delivers an outcome later when the disk was full', () => {
    const { store, journal } = setUp();
    journal.update({ ...event('a'), playedMs: 0 });
    const release = fillDisk(store);
    expect(() => journal.finish(event('a'))).toThrow('full');
    expect(() => journal.finish(event('b'))).toThrow('full');
    expect(journal.unsavedCount).toBe(2);
    release();
    journal.flush();
    expect(journal.pending(10)).toEqual([event('a'), event('b')]);
    expect(journal.loss().count).toBe(0);
    expect(journal.needsFlush).toBe(false);
  });

  it('counts each play once, as lost or as delivered', () => {
    const { path, store, journal } = setUp({ maxUnsaved: 2 });
    journal.update(event('a'));
    const release = fillDisk(store);
    for (const id of ['a', 'b', 'c', 'd']) {
      expect(() => journal.finish(event(id))).toThrow('full');
    }
    expect(journal.loss().count).toBe(2);
    release();
    journal.flush();
    store.close();

    const next = new Journal(new Store(path));
    next.flush();
    expect(next.pending(10).map((e) => e.eventId)).toEqual(['c', 'd']);
    expect(next.loss()).toEqual({ count: 2, firstMs: START, lastMs: START });
  });

  it('starts on a full disk and closes the earlier play later', () => {
    const { path, store, journal } = setUp();
    journal.update(event('a'));
    store.close();

    const full = new Store(path);
    const release = fillDisk(full);
    const next = new Journal(full);
    expect(() => next.flush()).toThrow('full');
    release();
    next.update(event('b'));
    next.flush();
    expect(next.pending(10)).toEqual([
      { ...event('a'), outcome: 'interrupted' },
    ]);
  });
});
