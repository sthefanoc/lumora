import { describe, expect, it } from 'vitest';
import { feedItemSchema } from './index.ts';
import { problems } from './testing.ts';

const quote = { value: '12.34', changePercent: '-0.50' };
const listed = { symbol: 'EXMP3', name: 'Example', exchange: 'Exchange' };
const kinds = {
  weather: {
    limitMinutes: 120,
    max: 1,
    value: {
      location: 'Example City',
      temperatureCelsius: -1.5,
      highCelsius: 3,
      lowCelsius: null,
      condition: 'snow',
    },
  },
  headlines: {
    limitMinutes: 120,
    max: 5,
    value: {
      text: 'a'.repeat(120),
      language: 'pt-BR',
      publishedAt: '2027-04-01T11:00:00Z',
    },
  },
  fx: {
    limitMinutes: 15,
    max: 6,
    value: { base: 'USD', quote: 'BRL', ...quote },
  },
  equities: {
    limitMinutes: 15,
    max: 6,
    value: { ...listed, currency: 'BRL', ...quote },
  },
  indices: { limitMinutes: 15, max: 6, value: { ...listed, ...quote } },
};
type Feed = keyof typeof kinds;
const feeds = Object.keys(kinds) as Feed[];

const observedAt = '2027-04-01T12:00:00Z';
const after = (minutes: number, ms = 0) =>
  new Date(Date.parse(observedAt) + minutes * 60_000 + ms).toISOString();

const item = (feed: Feed, change: object = {}) => ({
  id: '5b0c6f1c-9a43-4b7e-8a57-0d9a4d1f2c22',
  kind: 'feed',
  feed,
  source: 'synthetic',
  attribution: 'Synthetic data',
  observedAt,
  fetchedAt: after(1),
  delayMinutes: 0,
  expiry: after(kinds[feed].limitMinutes),
  values: [kinds[feed].value],
  ...change,
});
const check = (feed: Feed, change?: object) =>
  problems(feedItemSchema, item(feed, change));
const checkValue = (feed: Feed, change: object) =>
  check(feed, { values: [{ ...kinds[feed].value, ...change }] });

describe('feedItemSchema', () => {
  it.each(feeds)('%s expires at most its limit after release', (feed) => {
    const { limitMinutes } = kinds[feed];
    expect(check(feed)).toEqual([]);
    expect(check(feed, { expiry: after(limitMinutes, 1) })).toEqual(['expiry']);

    const delayMinutes = 15;
    const expiry = after(limitMinutes + delayMinutes);
    expect(check(feed, { delayMinutes, expiry })).toEqual([]);
    expect(
      check(feed, { delayMinutes, expiry: after(limitMinutes + 15, 1) }),
    ).toEqual(['expiry']);
  });

  it('does not let a later fetch extend expiry', () => {
    expect(check('fx', { fetchedAt: after(10), expiry: after(20) })).toEqual([
      'expiry',
    ]);
  });

  it.each(feeds)('%s limits the number of values', (feed) => {
    const { max, value } = kinds[feed];
    const values = (count: number) => ({
      values: Array.from({ length: count }, () => value),
    });
    expect(check(feed, values(0))).toEqual(['values']);
    expect(check(feed, values(max))).toEqual([]);
    expect(check(feed, values(max + 1))).toEqual(['values']);
  });

  it.each(feeds)('%s requires every value field and no other', (feed) => {
    const { value } = kinds[feed];
    for (const field of Object.keys(value)) {
      expect(checkValue(feed, { [field]: undefined })).toEqual([
        `values.0.${field}`,
      ]);
    }
    expect(checkValue(feed, { extra: 1 })).toEqual(['values.0']);
  });

  it.each([
    'id',
    'source',
    'attribution',
    'observedAt',
    'fetchedAt',
    'delayMinutes',
    'expiry',
    'values',
  ])('requires %s', (field) => {
    expect(check('fx', { [field]: undefined })).toEqual([field]);
  });

  it.each([
    ['an unknown feed', { feed: 'sports' }, 'feed'],
    ['expiry at observation', { expiry: observedAt }, 'expiry'],
    [
      'a negative delay',
      { delayMinutes: -1, expiry: after(5) },
      'delayMinutes',
    ],
    ['a fractional delay', { delayMinutes: 0.5 }, 'delayMinutes'],
    ['a blank source', { source: ' ' }, 'source'],
    [
      'an 81 character attribution',
      { attribution: 'a'.repeat(81) },
      'attribution',
    ],
  ])('rejects %s', (_name, change, path) => {
    expect(check('fx', change)).toEqual([path]);
  });

  it.each<[Feed, string, unknown]>([
    ['weather', 'location', 'a'.repeat(41)],
    ['weather', 'temperatureCelsius', '22'],
    ['weather', 'condition', 'hail'],
    ['headlines', 'text', 'a'.repeat(121)],
    ['headlines', 'language', 'not a tag'],
    ['headlines', 'publishedAt', '2027-04-01'],
    ['fx', 'base', 'usd'],
    ['fx', 'quote', 'REAL'],
    ['fx', 'value', 5.1],
    ['fx', 'value', '1,25'],
    ['fx', 'value', '1e3'],
    ['fx', 'changePercent', '+0.5'],
    ['equities', 'symbol', 'a'.repeat(41)],
    ['equities', 'name', ''],
    ['equities', 'currency', 'R$'],
    ['indices', 'exchange', 'a'.repeat(41)],
  ])('rejects %s with %s %j', (feed, field, value) => {
    expect(checkValue(feed, { [field]: value })).toEqual([`values.0.${field}`]);
  });

  it.each<[Feed, string, number]>([
    ['weather', 'location', 40],
    ['headlines', 'text', 120],
    ['equities', 'symbol', 40],
    ['equities', 'name', 40],
    ['equities', 'exchange', 40],
    ['indices', 'symbol', 40],
    ['indices', 'name', 40],
    ['indices', 'exchange', 40],
  ])('limits %s %s to %i characters', (feed, field, limit) => {
    const lengths = [0, 1, limit, limit + 1].map((length) =>
      checkValue(feed, { [field]: 'a'.repeat(length) }),
    );
    const error = [`values.0.${field}`];
    expect(lengths).toEqual([error, [], [], error]);
  });

  it('accepts an attribution of 80 characters', () => {
    expect(check('fx', { attribution: 'a'.repeat(80) })).toEqual([]);
  });

  it.each([
    'clear',
    'partly-cloudy',
    'cloudy',
    'fog',
    'rain',
    'thunderstorm',
    'snow',
  ])('accepts the condition %s', (condition) => {
    expect(checkValue('weather', { condition })).toEqual([]);
  });

  it('accepts an unknown change', () => {
    expect(checkValue('equities', { changePercent: null })).toEqual([]);
  });
});
