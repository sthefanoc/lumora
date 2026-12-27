import { rmSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ManifestPayload, NoticeItem } from '@lumora/contracts';
import { activateManifest } from './activate.ts';
import { SimulatedPlayer } from './testing/player.ts';
import {
  BINDING,
  fillDisk,
  fullDiskError,
  HOUR,
  manifestWith,
  mediaItem,
  memorySource,
  MINUTE,
  openTestContent,
  SECOND,
  START,
  syntheticAsset,
  temporaryDirectory,
} from './testing/support.ts';

const files = [
  syntheticAsset('still'),
  syntheticAsset('clip', 'video/mp4'),
  syntheticAsset('last'),
];
const source = memorySource(...files);
const items = [
  mediaItem(files[0]!.asset, 0),
  mediaItem(files[1]!.asset, 1, { durationMs: 15_000 }),
  mediaItem(files[2]!.asset, 2),
];
const assets = files.map(({ asset }) => asset);
const playlist = { assets, items };
const at = (ms: number) => new Date(START + ms).toISOString();

const notice = (changes: Partial<NoticeItem> = {}): NoticeItem => ({
  id: 'c0000000-0000-4000-8000-000000000001',
  revisionId: 'd0000000-0000-4000-8000-000000000001',
  kind: 'notice',
  publishedAt: at(0),
  start: at(0),
  end: at(HOUR),
  priority: 'normal',
  title: 'Title',
  body: 'Body',
  ...changes,
});

const start = (manifest?: Partial<ManifestPayload>) =>
  SimulatedPlayer.start(
    openTestContent(temporaryDirectory()),
    manifest,
    source,
  );
const playing = (player: SimulatedPlayer) =>
  assets.findIndex(({ digest }) => digest === player.media?.digest);

describe('states', () => {
  it('repeats a state each second with the same sequence', async () => {
    const player = await start({ items: [notice()] });
    player.run(3 * SECOND);
    const [first, ...others] = player.states;
    expect(others).toHaveLength(3);
    expect(new Set(player.states.map((s) => s.sequence)).size).toBe(1);
    expect(first?.now).toBe(at(0));
    expect(player.state.now).toBe(at(3 * SECOND));
  });

  it('starts each run at another sequence', async () => {
    const player = await start();
    const { sequence } = player.state;
    await player.restart();
    expect(player.state.sequence).not.toBe(sequence);
  });

  it('shows the slate without a valid set', async () => {
    const player = await start();
    expect(player.state).toMatchObject({
      mode: 'slate',
      reason: 'no-valid-set',
      locale: 'pt-BR',
      timeZone: 'UTC',
    });
  });

  it('ends an item at its exact end, not at the next second', async () => {
    const player = await start({ items: [notice({ end: at(2_300) })] });
    player.run(2_299);
    expect(player.state).toMatchObject({ notice: { title: 'Title' } });
    player.run(1);
    expect(player.state).toMatchObject({ mode: 'normal', notice: null });
  });

  it('shows the slate at the end of the lease', async () => {
    const player = await start({ validUntil: at(MINUTE), ...playlist });
    player.run(MINUTE - 1);
    expect(player.state.mode).toBe('normal');
    player.run(1);
    expect(player.state).toMatchObject({ reason: 'lease-expired' });
  });
});

describe('time', () => {
  it('shows the slate within a second of an unexplained jump', async () => {
    const player = await start({ items: [notice()] });
    player.clock.rtc = null;
    player.clock.jump(-HOUR);
    player.run(SECOND);
    expect(player.state).toMatchObject({ reason: 'untrusted-time' });
  });

  it.each(['with', 'without'])(
    'never brings expired content back after a jump, %s a hardware clock',
    async (hardware) => {
      const player = await start({ items: [notice({ end: at(MINUTE) })] });
      if (hardware === 'without') {
        player.clock.rtc = null;
        player.clock.synchronize(START);
      }
      player.run(MINUTE + SECOND);
      player.states = [];
      for (const jump of [-10 * SECOND, -50 * SECOND, -HOUR]) {
        player.clock.jump(jump);
        player.run(2 * MINUTE);
        await player.restart();
        player.run(2 * MINUTE);
      }
      expect(player.states.length).toBeGreaterThan(700);
      const visible = player.states.filter(
        (state) => state.mode !== 'slate' && state.notice !== null,
      );
      expect(visible).toEqual([]);
    },
  );

  it('does not bring expired content back after a reboot', async () => {
    const player = await start({ items: [notice({ end: at(MINUTE) })] });
    player.run(2 * MINUTE);
    player.clock.rtc = START + 30 * SECOND;
    await player.reboot(0);
    expect(player.state).toMatchObject({ mode: 'normal', notice: null });
  });

  it('keeps playing for 72 hours offline with drift and reboots', async () => {
    const player = await start({ validUntil: at(96 * HOUR), ...playlist });
    // Only for speed. The crash test covers durability.
    player.content.store.database.exec('PRAGMA synchronous = OFF');
    player.clock.rtcDriftPpm = -300;
    for (let period = 0; period < 6; period += 1) {
      player.states = [];
      player.run(12 * HOUR);
      expect(player.states.every((state) => state.mode === 'normal')).toBe(
        true,
      );
      await player.reboot();
    }
    player.states = [];
    player.run(25 * HOUR);
    expect(player.state).toMatchObject({ reason: 'lease-expired' });
    const content = player.states.filter(({ mode }) => mode !== 'slate');
    expect(Date.parse(content.at(-1)?.now ?? '')).toBeLessThan(
      START + 96 * HOUR,
    );
    // Three plays take 35 seconds.
    const plays = player.journal.pending(100_000);
    expect(plays.length).toBeGreaterThan((95 * HOUR * 3) / 35_000);
    expect(player.journal.loss().count).toBe(0);
  }, 60_000);
});

describe('plays', () => {
  it('plays the sequence and journals each play', async () => {
    const player = await start(playlist);
    const order: number[] = [];
    for (const ms of [10_000, 15_000, 10_000, 1]) {
      order.push(playing(player));
      player.run(ms);
    }
    expect(order).toEqual([0, 1, 2, 0]);
    const events = player.journal.pending(10);
    expect(events).toMatchObject([
      { startedMs: START, playedMs: 10_000, outcome: 'completed' },
      { startedMs: START + 10_000, playedMs: 15_000, outcome: 'completed' },
      { startedMs: START + 25_000, playedMs: 10_000, outcome: 'completed' },
    ]);
    expect(events.map((event) => event.revisionId)).toEqual(
      items.map((item) => item.revisionId),
    );
    expect(events[0]?.bindingId).toBe(BINDING);
    expect(new Set(events.map((event) => event.eventId)).size).toBe(3);
  });

  it('gives a repeated item a new play ID', async () => {
    const player = await start({ assets: [assets[0]!], items: [items[0]!] });
    const first = player.media?.playId;
    player.run(10_000);
    expect(player.media?.playId).not.toBe(first);
  });

  it('records an interruption by a priority notice', async () => {
    const urgent = notice({
      priority: 'priority',
      start: at(4_000),
      end: at(MINUTE),
    });
    const player = await start({ assets, items: [...items, urgent] });
    const playId = player.media!.playId;
    player.run(4_000);
    expect(player.state.mode).toBe('priority');
    player.player.outcome({ playId, outcome: 'interrupted', playedMs: 4_000 });
    expect(player.journal.pending(10)).toMatchObject([
      { eventId: playId, outcome: 'interrupted', playedMs: 4_000 },
    ]);
    player.run(56_000);
    expect(playing(player)).toBe(1);
  });

  it('waits five seconds for the outcome of a removed play', async () => {
    const player = await start({
      assets: [assets[0]!],
      items: [{ ...items[0]!, end: at(4_000) }],
    });
    const playId = player.media!.playId;
    player.run(3_000);
    player.player.progress({
      sequence: player.state.sequence,
      playId,
      playedMs: 3_000,
    });
    player.run(5_999);
    expect(player.journal.pending(10)).toEqual([]);
    player.run(1);
    expect(player.journal.pending(10)).toMatchObject([
      { outcome: 'interrupted', playedMs: 3_000 },
    ]);
  });

  it('ignores unknown and repeated outcomes', async () => {
    const player = await start(playlist);
    const playId = player.media!.playId;
    player.run(10_000);
    const { sequence } = player.state;
    player.player.outcome({ playId, outcome: 'failed', playedMs: 0 });
    player.player.outcome({ playId: BINDING, outcome: 'failed', playedMs: 0 });
    expect(player.state.sequence).toBe(sequence);
    expect(player.journal.pending(10)).toMatchObject([
      { outcome: 'completed' },
    ]);
  });

  it('continues an open play across a renewal', async () => {
    const player = await start(playlist);
    const playId = player.media?.playId;
    player.run(4_000);
    await activateManifest(
      player.content,
      manifestWith({ generation: 2, ...playlist, validUntil: at(90 * HOUR) }),
      source,
      START,
    );
    player.run(SECOND);
    await player.settle();
    expect(player.logged.filter((e) => e === 'set-selected')).toHaveLength(2);
    expect(player.media?.playId).toBe(playId);
  });
});

describe('faults of the renderer and media', () => {
  it('leaves failed media out for a minute', async () => {
    const player = await start(playlist);
    player.render = ({ digest, durationMs }) =>
      digest === assets[1]?.digest
        ? { afterMs: 0, outcome: 'failed' }
        : { afterMs: durationMs, outcome: 'completed' };
    player.run(MINUTE);
    const failures = player.journal
      .pending(100)
      .filter(({ outcome }) => outcome === 'failed');
    expect(failures).toHaveLength(1);
    player.run(MINUTE);
    expect(
      player.journal.pending(100).filter((e) => e.outcome === 'failed'),
    ).toHaveLength(2);
  });

  it('shows branding when all media failed', async () => {
    const player = await start();
    player.render = () => ({ afterMs: 0, outcome: 'failed' });
    await activateManifest(
      player.content,
      manifestWith({ generation: 1, ...playlist }),
      source,
      START,
    );
    player.run(SECOND);
    await player.settle();
    player.run(SECOND);
    expect(player.state).toMatchObject({ mode: 'normal', media: null });
    expect(player.journal.pending(100)).toHaveLength(3);
  });

  it.each([
    ['failed', 'the renderer still reports', true],
    ['interrupted', 'the renderer is silent', false],
  ])('ends a play without outcome as %s when %s', async (outcome, _, alive) => {
    const player = await start();
    player.render = () => null;
    await activateManifest(
      player.content,
      manifestWith({ generation: 1, ...playlist }),
      source,
      START,
    );
    player.run(SECOND);
    await player.settle();
    const first = player.media!.playId;
    for (let elapsed = 0; elapsed < 15; elapsed += 5) {
      if (alive) {
        player.player.progress({
          sequence: player.state.sequence,
          playId: first,
          playedMs: 2_000,
        });
      }
      player.run(5 * SECOND);
    }
    expect(player.journal.pending(1)).toMatchObject([
      { eventId: first, outcome, playedMs: alive ? 2_000 : 0 },
    ]);
    expect(playing(player)).toBe(1);
  });

  it('restarts with the next item on a new connection', async () => {
    const player = await start(playlist);
    const playId = player.media!.playId;
    let closed = false;
    player.connection!.close = () => (closed = true);
    player.run(3_000);
    player.player.progress({
      sequence: player.state.sequence,
      playId,
      playedMs: 3_000,
    });
    player.connect();
    expect(closed).toBe(true);
    expect(playing(player)).toBe(1);
    expect(player.journal.pending(10)).toMatchObject([
      { eventId: playId, outcome: 'interrupted', playedMs: 3_000 },
    ]);
  });

  it('starts no play without a connection', async () => {
    const player = await start(playlist);
    player.player.disconnect(player.connection!);
    player.run(HOUR);
    expect(player.journal.pending(10)).toHaveLength(1);
  });

  it('plays on while nothing can be written and saves it later', async () => {
    const player = await start(playlist);
    const { store } = player.content;
    const release = fillDisk(store);
    player.run(30 * SECOND);
    expect(playing(player)).toBe(2);
    expect(player.logged.filter((e) => e === 'insufficient-storage')).toEqual([
      'insufficient-storage',
    ]);
    expect(store.problem('storage')?.code).toBe('insufficient-storage');
    release();
    player.run(SECOND);
    expect(player.logged).toContain('storage-restored');
    expect(player.journal.pending(10)).toMatchObject([
      { outcome: 'completed', playedMs: 10_000 },
      { outcome: 'completed', playedMs: 15_000 },
    ]);
    expect(player.journal.loss().count).toBe(0);
  });

  it('plays on when the database cannot be read', async () => {
    const player = await start(playlist);
    const { store } = player.content;
    store.close();
    player.run(30 * SECOND);
    expect(playing(player)).toBe(2);
    store.reopen();
    player.run(SECOND);
    expect(player.journal.pending(10)).toHaveLength(2);
  });

  it.each([
    ['no played time', 10_000, 0],
    ['half of the played time', 10_000, 5_000],
    ['more time than has passed', 1_000, 10_000],
  ])('rejects a completed play with %s', async (_, afterMs, playedMs) => {
    const player = await start(playlist);
    player.render = () => null;
    player.connect();
    const { playId } = player.media!;
    player.run(afterMs);
    const report = { playId, outcome: 'completed', playedMs } as const;
    expect(player.player.outcome(report)).toBe(false);
    expect(playing(player)).toBe(2);
    const event = player.journal
      .pending(10)
      .find(({ eventId }) => eventId === playId);
    expect(event).toMatchObject({ outcome: 'interrupted' });
    expect(event?.playedMs).toBeLessThanOrEqual(afterMs + 500);
  });
});

describe('evidence after a stop or crash', () => {
  // `restart` and `reboot` do not stop the player first, like a crash. The first
  // gap of every player is the time before its first run.
  const gapsOf = (player: SimulatedPlayer) => player.journal.gaps().slice(1);

  /** A disk that refuses everything, also the removal of a file. */
  function denyWrites({ content: { store } }: SimulatedPlayer): () => void {
    const release = fillDisk(store);
    store.markJournalCurrent = () => {
      throw fullDiskError();
    };
    return () => {
      release();
      Reflect.deleteProperty(store, 'markJournalCurrent');
    };
  }

  it('does not vouch for the time before the first run', async () => {
    const player = await start(playlist);
    const gap = { fromMs: null, toMs: START, reason: 'no-saved-time' };
    expect(player.journal.gaps()).toEqual([gap]);
    expect(player.logged).toContain('reporting-incomplete');
  });

  it('flags a first run that could save nothing', async () => {
    const content = openTestContent(temporaryDirectory());
    await activateManifest(content, manifestWith(playlist), source, START);
    const player = new SimulatedPlayer(content);
    const release = denyWrites(player);
    await player.restart();
    player.run(HOUR);
    release();
    await player.restart();
    expect(player.journal.gaps()).toEqual([
      { fromMs: null, toMs: START + HOUR, reason: 'no-saved-time' },
    ]);
  });

  it('flags plays that a full disk refused, once it has space', async () => {
    const player = await start(playlist);
    player.run(90 * SECOND);
    const release = fillDisk(player.content.store);
    // Less than the silence that is always flagged.
    player.run(40 * SECOND);
    release();
    await player.restart();
    // An outcome at 60 seconds moves the saving of the clock to the next one.
    const gap = {
      fromMs: START + 61 * SECOND,
      toMs: START + 130 * SECOND,
      reason: 'write-failed',
    };
    expect(gapsOf(player)).toEqual([gap]);

    player.run(MINUTE);
    await player.restart();
    expect(gapsOf(player)).toEqual([gap]);
  });

  it('flags them when the disk stays full over a restart', async () => {
    const player = await start(playlist);
    const release = fillDisk(player.content.store);
    player.run(30 * SECOND);
    await player.restart();
    player.run(30 * SECOND);
    expect(gapsOf(player)).toEqual([]);
    release();
    await player.restart();
    expect(gapsOf(player)).toEqual([
      { fromMs: START, toMs: START + MINUTE, reason: 'write-failed' },
    ]);
  });

  it('flags a crash on a disk that refused everything', async () => {
    const player = await start(playlist);
    const release = denyWrites(player);
    player.run(2 * MINUTE);
    release();
    await player.restart();
    expect(gapsOf(player)).toEqual([
      { fromMs: START, toMs: START + 2 * MINUTE, reason: null },
    ]);
  });

  it('flags it also when the run before had stopped normally', async () => {
    const player = await start(playlist);
    player.run(5 * MINUTE + 30 * SECOND);
    player.player.stop();
    const release = denyWrites(player);
    await player.restart();
    player.run(10 * MINUTE);
    release();
    await player.reboot(6 * HOUR);
    const fromMs = START + 5 * MINUTE + 30 * SECOND;
    expect(gapsOf(player)).toEqual([
      {
        fromMs: fromMs - 2 * MINUTE,
        toMs: fromMs + 10 * MINUTE + 6 * HOUR,
        reason: 'stopped',
      },
    ]);
  });

  describe.each([
    ['full', ({ content }: SimulatedPlayer) => fillDisk(content.store)],
    ['read-only', denyWrites],
  ])('with a %s disk and a clock that is corrected', (_, fail) => {
    /** Loses the plays from minute 7 to 17. The clock is 12 minutes ahead. */
    async function losePlays() {
      const player = await start(playlist);
      player.run(7 * MINUTE);
      const release = fail(player);
      player.run(MINUTE);
      const trueMs = player.clock.wallMs() - 12 * MINUTE;
      player.clock.synchronize(trueMs);
      player.clock.rtc = trueMs;
      player.run(9 * MINUTE);
      release();
      return player;
    }

    it('covers the lost plays in the same boot', async () => {
      const player = await losePlays();
      await player.restart();
      const [gap] = gapsOf(player);
      expect(gap?.toMs).toBe(START + 5 * MINUTE);
      expect(gap?.fromMs).toBeLessThanOrEqual(START - 5 * MINUTE);
      expect(gap?.fromMs).toBeGreaterThan(START - 7 * MINUTE);
    });

    it('leaves the start open after a reboot', async () => {
      const player = await losePlays();
      await player.reboot(MINUTE);
      player.clock.synchronize(player.clock.wallMs());
      await player.restart();
      expect(gapsOf(player)).toMatchObject([{ fromMs: null }]);
    });
  });

  it('corrects the end when the clock changes before it is saved', async () => {
    const player = await start(playlist);
    player.run(7 * MINUTE);
    const release = fillDisk(player.content.store);
    await player.restart();
    player.run(MINUTE);
    player.clock.synchronize(player.clock.wallMs() - 12 * MINUTE);
    player.run(MINUTE);
    release();
    player.run(SECOND);
    expect(gapsOf(player)).toMatchObject([{ toMs: START - 5 * MINUTE }]);
  });

  it('waits for trusted time', async () => {
    const player = await start(playlist);
    const release = fillDisk(player.content.store);
    player.run(30 * SECOND);
    release();
    const { rtc } = player.clock;
    player.clock.rtc = null;
    await player.reboot();
    player.run(SECOND);
    expect(gapsOf(player)).toEqual([]);
    // A normal stop in the meantime must not hide it.
    player.player.stop();
    await player.restart();
    player.clock.synchronize(rtc! + HOUR);
    player.run(SECOND);
    expect(gapsOf(player)).toMatchObject([
      { fromMs: START - 2 * MINUTE, reason: 'write-failed' },
    ]);
  });

  it('flags events that a normal stop could not save', async () => {
    const player = await start(playlist);
    const release = fillDisk(player.content.store);
    player.run(30 * SECOND);
    player.player.stop();
    release();
    await player.restart();
    expect(gapsOf(player)).toMatchObject([{ reason: 'write-failed' }]);
  });

  it('flags nothing after a short interruption', async () => {
    const player = await start(playlist);
    player.run(59 * SECOND);
    await player.reboot();
    const release = fillDisk(player.content.store);
    player.run(30 * SECOND);
    release();
    player.run(SECOND);
    await player.restart();
    player.run(59 * SECOND);
    // The time is saved at the stop, so all 90 seconds are left.
    player.player.stop();
    await player.reboot(80 * SECOND);
    expect(gapsOf(player)).toEqual([]);
  });

  it('keeps every range when there are many', async () => {
    const player = await start(playlist);
    for (let day = 0; day < 110; day += 1) {
      player.player.stop();
      await player.reboot(HOUR);
    }
    const gaps = player.journal.gaps();
    expect(gaps).toHaveLength(100);
    expect(gaps[0]).toEqual({
      fromMs: null,
      toMs: START + 11 * HOUR,
      reason: null,
    });
    expect(gaps[1]?.fromMs).toBe(START + 11 * HOUR - 2 * MINUTE);
  });
});

describe('damaged sets', () => {
  async function withTwoSets() {
    const player = await start({
      assets: [assets[0]!],
      items: [items[0]!, notice({ title: 'Previous' })],
    });
    await activateManifest(
      player.content,
      manifestWith({
        generation: 2,
        assets: [assets[2]!],
        items: [items[2]!, notice({ title: 'Active' })],
      }),
      source,
      START,
    );
    return player;
  }

  it('uses the previous set when a file is missing', async () => {
    const player = await withTwoSets();
    rmSync(player.content.cache.path(assets[2]!.digest));
    await player.restart();
    expect(player.state).toMatchObject({ notice: { title: 'Previous' } });
    expect(player.content.store.highestAccepted(BINDING)).toBe(2);
    expect(player.content.store.problem('content')).toMatchObject({
      code: 'damaged-set',
      generation: 2,
    });
  });

  it('never serves a file with wrong content and changes the set', async () => {
    const player = await withTwoSets();
    const { digest } = assets[2]!;
    writeFileSync(player.content.cache.path(digest), 'LAST');
    // A new run has not verified any file yet.
    const { content } = player;
    const next = new SimulatedPlayer({
      ...content,
      cache: openTestContent(content.directory).cache,
    });
    await next.restart();
    expect(await next.player.media(digest)).toBeNull();
    next.run(SECOND);
    await next.settle();
    expect(next.state).toMatchObject({ notice: { title: 'Previous' } });

    await activateManifest(
      next.content,
      manifestWith({ generation: 3, assets: [assets[2]!], items: [items[2]!] }),
      source,
      START,
    );
    next.run(SECOND);
    await next.settle();
    expect(playing(next)).toBe(2);
  });

  it('shows the slate when both sets are damaged', async () => {
    const player = await withTwoSets();
    for (const { digest } of [assets[0]!, assets[2]!]) {
      rmSync(player.content.cache.path(digest));
    }
    await player.restart();
    expect(player.state).toMatchObject({
      reason: 'no-valid-set',
      locale: 'en',
    });
  });

  it('serves only files of the set in use', async () => {
    const player = await start(playlist);
    expect(await player.player.media('0'.repeat(64))).toBeNull();
    expect(await player.player.media(assets[0]!.digest)).toMatchObject({
      asset: assets[0],
    });
  });
});
