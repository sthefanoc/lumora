import {
  displayStateSchema,
  manifestPayloadSchema,
  type FeedItem,
  type ManifestPayload,
  type MediaItem,
  type NoticeItem,
} from '@lumora/contracts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  evaluateSchedule,
  type PlaybackPosition,
  type ScheduleResult,
} from './index.ts';

const at = Date.parse;
const uuid = (digit: string) =>
  `${digit.repeat(8)}-0000-4000-8000-000000000000`;
const digest = (digit: string) => digit.repeat(64);

const notice = (id: string, change: Partial<NoticeItem> = {}): NoticeItem => ({
  id: uuid(id),
  revisionId: uuid(id),
  kind: 'notice',
  publishedAt: '2027-04-01T10:00:00Z',
  start: '2027-04-01T12:00:00Z',
  end: '2027-04-02T12:00:00Z',
  priority: 'normal',
  title: `Notice ${id}`,
  body: 'Text',
  ...change,
});

const media = (id: string, change: Partial<MediaItem> = {}): MediaItem => ({
  id: uuid(id),
  revisionId: uuid(id),
  kind: 'media',
  publishedAt: '2027-04-01T10:00:00Z',
  start: '2027-04-01T12:00:00Z',
  end: '2027-04-02T12:00:00Z',
  digest: digest('a'),
  position: 0,
  durationMs: 10_000,
  ...change,
});

const headlines = (id: string, expiry: string): FeedItem => ({
  id: uuid(id),
  kind: 'feed',
  feed: 'headlines',
  source: 'synthetic',
  attribution: 'Synthetic data',
  observedAt: '2027-04-01T12:00:00Z',
  fetchedAt: '2027-04-01T12:00:00Z',
  delayMinutes: 0,
  expiry,
  values: [
    { text: 'Text', language: 'en', publishedAt: '2027-04-01T12:00:00Z' },
  ],
});

const manifest = (
  items: ManifestPayload['items'],
  change: Partial<ManifestPayload> = {},
): ManifestPayload =>
  manifestPayloadSchema.parse({
    schema: 1,
    bindingId: uuid('0'),
    generation: 1,
    issuedAt: '2027-04-01T12:00:00Z',
    validUntil: '2027-04-05T12:00:00Z',
    timeZone: 'America/Sao_Paulo',
    locale: 'pt-BR',
    template: 'portrait-v1',
    hours: 'always',
    branding: { name: 'Example', logoDigest: null },
    assets: [
      ...new Set(items.flatMap((i) => (i.kind === 'media' ? i.digest : []))),
    ].map((used) => ({ digest: used, byteLength: 1, mimeType: 'image/png' })),
    items,
    ...change,
  });

const start: PlaybackPosition = {
  open: null,
  after: null,
  nextPlayId: uuid('9'),
};

/** Evaluates and checks the result against the loopback contract. */
function evaluate(
  payload: ManifestPayload,
  time: string,
  playback = start,
): ScheduleResult {
  const result = evaluateSchedule(payload, at(time), playback);
  displayStateSchema.parse({ ...result.state, sequence: 1 });
  return result;
}

const title = (payload: ManifestPayload, time: string) => {
  const { state } = evaluate(payload, time);
  return state.mode === 'slate' ? state.reason : (state.notice?.title ?? null);
};

const utc = (time: string) => new Date(time).toISOString();

describe('notices', () => {
  it('rotates every ten seconds by publication time, then ID', () => {
    const payload = manifest([
      notice('c', { publishedAt: '2027-04-01T09:00:00.500Z' }),
      notice('b'),
      notice('a'),
      notice('d', { publishedAt: '2027-04-01T09:00:00Z' }),
    ]);
    // 12:00:00 is a multiple of 40 seconds since the epoch.
    expect(at('2027-04-01T12:00:00Z') % 40_000).toBe(0);
    const seen = ['00', '09.999', '10', '20', '30', '40'].map((second) =>
      title(payload, `2027-04-01T12:00:${second}Z`),
    );
    expect(seen).toEqual(
      ['d', 'd', 'c', 'a', 'b', 'd'].map((id) => `Notice ${id}`),
    );
  });

  it('shows a notice in [start, end) only', () => {
    const payload = manifest([
      notice('a', {
        start: '2027-04-01T13:00:00Z',
        end: '2027-04-01T14:00:00Z',
      }),
    ]);
    expect(title(payload, '2027-04-01T12:59:59.999Z')).toBeNull();
    expect(title(payload, '2027-04-01T13:00:00Z')).toBe('Notice a');
    expect(title(payload, '2027-04-01T13:59:59.999Z')).toBe('Notice a');
    expect(title(payload, '2027-04-01T14:00:00Z')).toBeNull();
  });

  it('passes authored text through unchanged', () => {
    const text = { title: 'Água & <3', body: 'Linha 1\n5 < 10' };
    const { state } = evaluate(
      manifest([notice('a', text)]),
      '2027-04-01T12:00:00Z',
    );
    expect(state.mode === 'normal' && state.notice).toEqual(text);
  });
});

describe('priority notices', () => {
  const urgent = (id: string, change: Partial<NoticeItem> = {}) =>
    notice(id, {
      priority: 'priority',
      start: '2027-04-01T13:00:00Z',
      end: '2027-04-01T14:00:00Z',
      ...change,
    });

  it('replaces the layout, then the loop resumes', () => {
    const payload = manifest([
      notice('a'),
      media('b'),
      headlines('c', '2027-04-01T14:00:00Z'),
      urgent('d'),
    ]);
    const { state, play } = evaluate(payload, '2027-04-01T13:00:00Z');
    expect(state).toMatchObject({
      mode: 'priority',
      notice: { title: 'Notice d' },
      media: null,
      feeds: [],
      until: utc('2027-04-01T14:00:00Z'),
    });
    expect(play).toBeNull();
    expect(evaluate(payload, '2027-04-01T12:59:59.999Z').state.mode).toBe(
      'normal',
    );
    expect(evaluate(payload, '2027-04-01T14:00:00Z').state.mode).toBe('normal');
  });

  it('prefers the newest publication, then the lowest ID', () => {
    const newest = { publishedAt: '2027-04-01T11:00:00Z' };
    const payload = manifest([
      urgent('a'),
      urgent('c', newest),
      urgent('b', { ...newest, end: '2027-04-01T13:30:00Z' }),
    ]);
    expect(title(payload, '2027-04-01T13:00:00Z')).toBe('Notice b');
    expect(title(payload, '2027-04-01T13:30:00Z')).toBe('Notice c');
  });

  it('does not appear outside operating hours', () => {
    const payload = manifest([urgent('a')], {
      hours: [{ day: 4, open: '09:00', close: '10:30' }],
    });
    expect(title(payload, '2027-04-01T13:29:59Z')).toBe('Notice a');
    expect(title(payload, '2027-04-01T13:30:00Z')).toBe('outside-hours');
  });
});

describe('media', () => {
  const payload = manifest([
    media('a', { position: 2 }),
    media('c', { position: 1 }),
    media('b', { position: 1 }),
  ]);
  const time = '2027-04-01T12:00:00Z';

  it('plays by position, then ID, and starts again', () => {
    const seen: string[] = [];
    let after: PlaybackPosition['after'] = null;
    for (let count = 0; count < 4; count += 1) {
      const { play } = evaluate(payload, time, { ...start, after });
      seen.push(play!.item.id[0]!);
      after = play!.item;
    }
    expect(seen).toEqual(['b', 'c', 'a', 'b']);
  });

  it('starts a play with the supplied ID and keeps it while it is open', () => {
    const first = evaluate(payload, time);
    expect(first.play?.playId).toBe(start.nextPlayId);
    const later = evaluate(payload, '2027-04-01T12:00:05Z', {
      open: first.play,
      after: null,
      nextPlayId: uuid('8'),
    });
    expect(later.play).toEqual(first.play);
    expect(later.state).toMatchObject({
      media: {
        playId: start.nextPlayId,
        digest: digest('a'),
        mimeType: 'image/png',
        durationMs: 10_000,
      },
    });
  });

  const open = { playId: uuid('7'), item: media('b', { position: 1 }) };

  it('keeps an open play through a renewal that adds and moves items', () => {
    const renewed = manifest([
      media('b', { position: 5 }),
      media('d', { position: 0 }),
    ]);
    const { play } = evaluate(renewed, time, { ...start, open });
    expect(play).toMatchObject({ playId: open.playId, item: { position: 5 } });
  });

  it.each([
    ['removed', [media('c', { position: 1 })]],
    [
      'replaced by a new revision',
      [
        media('b', { position: 1, revisionId: uuid('6') }),
        media('c', { position: 1 }),
      ],
    ],
    [
      'expired',
      [
        media('b', { position: 1, end: '2027-04-01T12:00:05Z' }),
        media('c', { position: 1 }),
      ],
    ],
  ])('continues with the next item when the open one is %s', (_, items) => {
    const { play } = evaluate(manifest(items), '2027-04-01T12:00:05Z', {
      ...start,
      open,
    });
    expect(play).toMatchObject({
      playId: start.nextPlayId,
      item: { id: uuid('c') },
    });
  });

  it('repeats a single item as a new play', () => {
    const single = manifest([media('a')]);
    const { play } = evaluate(single, time, { ...start, after: media('a') });
    expect(play).toEqual({ playId: start.nextPlayId, item: media('a') });
  });
});

describe('until', () => {
  const until = (payload: ManifestPayload, time = '2027-04-01T12:00:05Z') =>
    evaluate(payload, time).state.until;

  it('is the earliest end of anything on screen', () => {
    const early = { end: '2027-04-01T12:30:00Z' };
    const feed = headlines('f', '2027-04-01T13:00:00Z');
    expect(until(manifest([]))).toBe(utc('2027-04-05T12:00:00Z'));
    expect(until(manifest([feed]))).toBe(utc('2027-04-01T13:00:00Z'));
    expect(until(manifest([feed, notice('a', early)]))).toBe(utc(early.end));
    expect(until(manifest([feed, media('a', early)]))).toBe(utc(early.end));
    expect(
      until(
        manifest([feed], {
          hours: [{ day: 4, open: '08:00', close: '09:15' }],
        }),
      ),
    ).toBe(utc('2027-04-01T12:15:00Z'));
  });

  it('ignores rotation, items not on screen and items about to start', () => {
    const payload = manifest([
      notice('a'),
      notice('b', { end: '2027-04-01T12:00:15Z' }),
      media('a', { id: uuid('c'), position: 0 }),
      media('d', { position: 1, end: '2027-04-01T12:00:15Z' }),
      notice('e', { priority: 'priority', start: '2027-04-01T12:00:20Z' }),
    ]);
    expect(title(payload, '2027-04-01T12:00:05Z')).toBe('Notice a');
    expect(until(payload)).toBe(utc('2027-04-02T12:00:00Z'));
  });
});

describe('feeds and fallback', () => {
  it('hides a feed at its expiry', () => {
    const payload = manifest([headlines('a', '2027-04-01T13:00:00Z')]);
    const feeds = (time: string) => {
      const { state } = evaluate(payload, time);
      return state.mode === 'normal' ? state.feeds.length : null;
    };
    expect(feeds('2027-04-01T12:59:59.999Z')).toBe(1);
    expect(feeds('2027-04-01T13:00:00Z')).toBe(0);
  });

  it('keeps branding under a valid lease without items', () => {
    expect(evaluate(manifest([]), '2027-04-01T12:00:00Z').state).toEqual({
      mode: 'normal',
      now: utc('2027-04-01T12:00:00Z'),
      until: utc('2027-04-05T12:00:00Z'),
      locale: 'pt-BR',
      timeZone: 'America/Sao_Paulo',
      template: 'portrait-v1',
      branding: { name: 'Example', logoDigest: null },
      notice: null,
      media: null,
      feeds: [],
    });
  });

  it('shows only a slate without venue content at the lease end', () => {
    const payload = manifest([
      notice('a', { end: '2027-05-01T00:00:00Z' }),
      media('b', { end: '2027-05-01T00:00:00Z' }),
    ]);
    expect(title(payload, '2027-04-05T11:59:59.999Z')).toBe('Notice a');
    expect(evaluate(payload, '2027-04-05T12:00:00Z')).toEqual({
      state: {
        mode: 'slate',
        now: utc('2027-04-05T12:00:00Z'),
        until: null,
        locale: 'pt-BR',
        timeZone: 'America/Sao_Paulo',
        template: 'portrait-v1',
        reason: 'lease-expired',
      },
      play: null,
    });
  });
});

it.each(['pt-BR', 'en', 'es', 'fr'])('evaluates the %s fixture', (locale) => {
  const payload = manifestPayloadSchema.parse(
    JSON.parse(
      readFileSync(
        new URL(
          import.meta.resolve(`@lumora/contracts/fixtures/${locale}.json`),
        ),
        'utf8',
      ),
    ),
  );
  const modes = [
    '2027-04-01T12:00:10Z',
    '2027-04-02T15:00:00Z',
    '2027-04-02T15:01:00Z',
    '2027-04-03T03:00:00Z',
    '2027-04-05T12:00:00Z',
  ].map((time) => evaluate(payload, time).state.mode);
  expect(modes).toEqual(['normal', 'priority', 'normal', 'slate', 'slate']);
});
