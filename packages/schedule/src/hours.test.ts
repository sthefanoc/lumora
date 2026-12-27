import type { Hours } from '@lumora/contracts';
import { describe, expect, it } from 'vitest';
import { closesAt, isOpen } from './hours.ts';

const at = Date.parse;
const HOUR = 3_600_000;
const zone = 'America/Sao_Paulo'; // UTC-3 all year

describe('isOpen', () => {
  // 2027-04-01 is a Thursday.
  it.each([
    ['before opening', '2027-04-01T08:59:59.999Z', false],
    ['at opening', '2027-04-01T09:00:00Z', true],
    ['just before closing', '2027-04-02T01:59:59.999Z', true],
    ['at closing', '2027-04-02T02:00:00Z', false],
    ['on a day without an entry', '2027-04-02T15:00:00Z', false],
  ])('includes the opening and excludes the closing time: %s', (...args) => {
    const [, instant, open] = args;
    const hours: Hours = [{ day: 4, open: '06:00', close: '23:00' }];
    expect(isOpen(hours, zone, at(instant))).toBe(open);
  });

  it('continues an interval past midnight, also from Sunday to Monday', () => {
    const hours: Hours = [{ day: 7, open: '20:00', close: '02:00' }];
    expect(isOpen(hours, zone, at('2027-04-05T04:59:59Z'))).toBe(true);
    expect(isOpen(hours, zone, at('2027-04-05T05:00:00Z'))).toBe(false);
    // The same local time on Sunday belongs to Saturday, which is closed.
    expect(isOpen(hours, zone, at('2027-04-04T04:00:00Z'))).toBe(false);
  });

  it('treats equal opening and closing times as 24 hours', () => {
    const hours: Hours = [{ day: 4, open: '09:00', close: '09:00' }];
    expect(isOpen(hours, zone, at('2027-04-01T11:59:59Z'))).toBe(false);
    expect(isOpen(hours, zone, at('2027-04-01T12:00:00Z'))).toBe(true);
    expect(isOpen(hours, zone, at('2027-04-02T11:59:59Z'))).toBe(true);
    expect(isOpen(hours, zone, at('2027-04-02T12:00:00Z'))).toBe(false);
  });

  it('is always open for "always"', () => {
    expect(isOpen('always', zone, 0)).toBe(true);
  });
});

describe('closesAt', () => {
  const now = at('2027-04-01T12:00:10.250Z');
  const limit = now + 96 * HOUR;

  it('returns the exact closing time', () => {
    const hours: Hours = [{ day: 4, open: '06:00', close: '23:00' }];
    expect(closesAt(hours, zone, now, limit)).toBe(at('2027-04-02T02:00:00Z'));
  });

  it('merges overlapping and adjacent intervals', () => {
    const hours: Hours = [
      { day: 4, open: '06:00', close: '12:00' },
      { day: 4, open: '10:00', close: '00:00' },
      { day: 5, open: '00:00', close: '01:30' },
    ];
    expect(closesAt(hours, zone, now, limit)).toBe(at('2027-04-02T04:30:00Z'));
  });

  it('stops at the limit', () => {
    const everyDay: Hours = [1, 2, 3, 4, 5, 6, 7].map((day) => ({
      day,
      open: '00:00',
      close: '00:00',
    }));
    expect(closesAt(everyDay, zone, now, limit)).toBe(limit);
    expect(closesAt('always', zone, now, limit)).toBe(limit);
    expect(closesAt(everyDay, 'America/New_York', now, limit)).toBe(limit);
  });

  // Local clocks change on these dates, by an hour or by 30 minutes.
  const changes = [
    ['America/New_York', '2027-03-14T04:00:00Z'],
    ['America/New_York', '2027-11-07T03:00:00Z'],
    ['Europe/Paris', '2027-03-27T22:00:00Z'],
    ['Australia/Lord_Howe', '2027-04-03T12:00:00Z'],
  ] as const;
  const closings = ['01:00', '01:30', '02:00', '02:30', '03:00', '04:00'];

  it.each(changes)('agrees with isOpen around %s, %s', (timeZone, from) => {
    const start = at(from);
    const end = start + 12 * HOUR;
    for (const close of closings) {
      const hours: Hours = [
        { day: 6, open: '18:00', close },
        { day: 7, open: '18:00', close },
      ];
      let expected = start;
      while (expected < end && isOpen(hours, timeZone, expected)) {
        expected += 60_000;
      }
      expect(closesAt(hours, timeZone, start, end), close).toBe(expected);
    }
  });
});
