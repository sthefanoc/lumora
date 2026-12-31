import { describe, expect, it } from 'vitest';
import { offsetName, toInstants, toLocal } from './local-time.ts';

const iso = (instants: number[] | null) =>
  instants?.map((instant) => new Date(instant).toISOString());

describe('toInstants', () => {
  it.each([
    [
      'a zone without changes',
      'America/Sao_Paulo',
      '2027-04-01T09:00',
      ['2027-04-01T12:00:00.000Z'],
    ],
    [
      'summer time',
      'Europe/Paris',
      '2027-07-01T09:00',
      ['2027-07-01T07:00:00.000Z'],
    ],
    ['a skipped time', 'America/New_York', '2027-03-14T02:30', []],
    [
      'a repeated time',
      'America/New_York',
      '2027-11-07T01:30',
      ['2027-11-07T05:30:00.000Z', '2027-11-07T06:30:00.000Z'],
    ],
    [
      'just before a repeated hour',
      'America/New_York',
      '2027-11-07T00:59',
      ['2027-11-07T04:59:00.000Z'],
    ],
    [
      'just after a repeated hour',
      'America/New_York',
      '2027-11-07T02:00',
      ['2027-11-07T07:00:00.000Z'],
    ],
    [
      'half an hour repeated',
      'Australia/Lord_Howe',
      '2027-04-04T01:45',
      ['2027-04-03T14:45:00.000Z', '2027-04-03T15:15:00.000Z'],
    ],
    [
      'a far east zone',
      'Pacific/Kiritimati',
      '2027-01-01T00:00',
      ['2026-12-31T10:00:00.000Z'],
    ],
    ['a skipped day', 'Pacific/Apia', '2011-12-30T12:00', []],
  ] as const)('converts %s', (_, zone, local, expected) => {
    expect(iso(toInstants(local, zone))).toEqual(expected);
  });

  it.each(['', '2027-04-01', '2027-02-30T25:00', 'tomorrow'])(
    'refuses %j',
    (value) => {
      expect(toInstants(value, 'UTC')).toBeNull();
    },
  );

  it('returns the instant that a local time came from', () => {
    for (const zone of ['America/Sao_Paulo', 'Asia/Kolkata', 'Europe/Paris']) {
      for (let hour = 0; hour < 24 * 400; hour += 7) {
        const instant = Date.UTC(2027, 0, 1, hour);
        expect(toInstants(toLocal(instant, zone), zone)).toContain(instant);
      }
    }
  });
});

it.each([
  ['America/New_York', '2027-11-07T05:30:00Z', 'UTC−04:00'],
  ['America/New_York', '2027-11-07T06:30:00Z', 'UTC−05:00'],
  ['Asia/Kolkata', '2027-01-01T00:00:00Z', 'UTC+05:30'],
  ['UTC', '2027-01-01T00:00:00Z', 'UTC+00:00'],
])('names the offset of %s at %s', (zone, time, name) => {
  expect(offsetName(Date.parse(time), zone)).toBe(name);
});
