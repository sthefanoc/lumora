import { createPublicKey, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { evaluateSchedule } from '@lumora/schedule';
import { CASES, kitSchedules, type KitOptions } from './kit.ts';
import {
  HOUR,
  labKey,
  LOCALES,
  noticesOf,
  QUOTES_MS,
  signSchedule,
  T02,
} from './schedules.ts';

const startMs = Date.parse('2027-05-01T10:00:00Z');
const options = (locale: KitOptions['locale']): KitOptions => ({
  locale,
  startMs,
  generation: 5,
  endMs: HOUR,
  clip: { path: import.meta.filename, durationMs: 30_000 },
});

describe.each(LOCALES)('kitSchedules in %s', (locale) => {
  it.each(CASES)('makes valid schedules for %s in ascending order', (name) => {
    const schedules = [...kitSchedules(name, options(locale)).values()];
    expect(schedules.length).toBeGreaterThan(0);
    schedules.forEach(({ payload }, index) => {
      expect(payload.generation).toBe(5 + index);
      expect(payload.locale).toBe(locale);
    });
  });

  it('shows 18 quotes for the measurement of the CPU', () => {
    const { payload } = kitSchedules('quotes', options(locale)).get(
      'schedule',
    )!;
    const at = (ms: number) =>
      evaluateSchedule(payload, startMs + ms, {
        open: null,
        after: null,
        nextPlayId: 'f0000000-0000-4000-8000-000000000001',
      }).state;
    const quotes = (ms: number) => {
      const state = at(ms);
      if (state.mode !== 'normal') throw new Error('Expected content');
      return state.feeds.flatMap((feed) => [...feed.values]).length;
    };
    expect(quotes(0)).toBe(18);
    expect(quotes(QUOTES_MS - 1)).toBe(18);
    expect(quotes(QUOTES_MS)).toBe(0);
  });

  it('gives T02 overlapping priorities and a clip that ends', () => {
    const { payload } = kitSchedules('t02', options(locale)).get('schedule')!;
    const at = (ms: number) =>
      evaluateSchedule(payload, startMs + ms, {
        open: null,
        after: null,
        nextPlayId: 'f0000000-0000-4000-8000-000000000001',
      }).state;
    const { normal, priority } = noticesOf(locale);
    const titleAt = (ms: number) => {
      const state = at(ms);
      return state.mode === 'slate' ? state.reason : state.notice?.title;
    };
    expect(titleAt(0)).toBe(normal.title);
    expect(titleAt(T02.first[0])).toBe(`${priority.title} 1`);
    expect(titleAt(T02.second[0])).toBe(`${priority.title} 2`);
    expect(titleAt(T02.second[1])).toBe(`${priority.title} 1`);
    expect(titleAt(T02.first[1])).toBe(normal.title);
    expect(titleAt(95 * HOUR)).toBe(normal.title);
    expect(titleAt(96 * HOUR)).toBe('lease-expired');
  });
});

describe('labKey', () => {
  it('signs with the key of the PEM file', () => {
    const lab = labKey();
    const pem = lab.privateKey.export({ type: 'pkcs8', format: 'pem' });
    const schedule = kitSchedules('t01', options('en')).get('schedule')!;
    const jws = signSchedule(schedule, labKey(pem.toString()));
    const [header, payload, signature] = jws.split('.') as [
      string,
      string,
      string,
    ];
    expect(
      verify(
        null,
        Buffer.from(`${header}.${payload}`),
        createPublicKey({ key: lab.jwk, format: 'jwk' }),
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);
  });
});
