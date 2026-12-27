import type { FeedItem } from '@lumora/contracts';
import {
  createFormatter,
  createTranslator,
  playerMessages,
} from '@lumora/i18n';
import { describe, expect, it } from 'vitest';
import { feedPages, pageAt, paginate, type Line } from './pages.ts';

const line = (text: string): Line => ({ text, size: 40, weight: 400 });
const texts = (pages: Line[][]) =>
  pages.map((page) => page.map(({ text }) => text).join(' '));

describe('paginate', () => {
  const split = (groups: string[], footer: string, lines: number) =>
    texts(
      paginate(
        groups.map((group) => [...group].map(line)),
        [...footer].map(line),
        { width: 0, lines },
      ),
    );

  it('repeats the footer beside groups that stay in one piece', () => {
    expect(split(['ab', 'c', 'd'], 'z', 3)).toEqual(['a b z', 'c d z']);
  });

  it('gives a footer that does not fit its own place', () => {
    expect(split(['ab', 'cd'], 'yz', 3)).toEqual(['a b', 'c d', 'y z']);
    expect(split(['abcd'], 'z', 3)).toEqual(['a b c', 'd z']);
  });
});

it('changes the page every ten seconds of the schedule clock', () => {
  const pages = [[line('a')], [line('b')]];
  const seen = [0, 9_999, 10_000, 20_000].map((at) => pageAt(pages, at));
  expect(texts(seen)).toEqual(['a', 'a', 'b', 'a']);
});

describe('feedPages', () => {
  const show = (feed: object, lines = 3) =>
    texts(
      feedPages(
        [
          {
            attribution: 'Source',
            observedAt: '2027-04-01T11:43:00Z',
            fetchedAt: '2027-04-01T11:59:00Z',
            delayMinutes: 0,
            ...feed,
          } as FeedItem,
        ],
        { width: 972, lines },
        createFormatter('en', 'America/Sao_Paulo'),
        createTranslator(playerMessages, 'en'),
      ),
    ).map((text) => text.replace(/[\u00A0\u202F]/g, ' '));

  const rate = (changePercent: string | null) =>
    show({
      feed: 'fx',
      values: [{ base: 'USD', quote: 'BRL', value: '5.4321', changePercent }],
    });

  it.each([
    ['1.20', ' · up 1.20%'],
    ['-0.05', ' · down 0.05%'],
    ['-0.00', ' · unchanged'],
    [null, ''],
  ])('states a change of %s in words', (change, words) => {
    expect(rate(change)).toEqual([
      `1 USD = BRL 5.4321${words} Source · As of 8:43 AM`,
    ]);
  });

  it('shows exchange, currency, observation time and delay of each quote', () => {
    const quote = {
      symbol: 'EX',
      name: 'Example',
      exchange: 'Exchange',
      currency: 'BRL',
      value: '12.34',
      changePercent: null,
    };
    expect(
      show({
        feed: 'equities',
        delayMinutes: 15,
        values: [quote, { ...quote, symbol: 'EY' }],
      }),
    ).toEqual(
      ['EX', 'EY'].map(
        (symbol) =>
          `${symbol} · BRL 12.34 Exchange · Source · As of 8:43 AM · delayed by 15 minutes`,
      ),
    );
  });

  describe.each(['pt-BR', 'en', 'es', 'fr'] as const)(
    'prices in %s',
    (locale) => {
      const format = createFormatter(locale, 'America/Sao_Paulo');
      const translate = createTranslator(playerMessages, locale);
      const pages = (feed: object) =>
        texts(
          feedPages(
            [
              {
                observedAt: '2027-04-01T14:43:00Z',
                fetchedAt: '2027-04-01T14:59:00Z',
                delayMinutes: 15,
                ...feed,
              } as FeedItem,
            ],
            { width: 972, lines: 3 },
            format,
            translate,
          ),
        );
      const quote = {
        symbol: 'PETR4',
        name: 'Petrobras PN',
        exchange: 'B3 – Brasil, Bolsa, Balcão',
        currency: 'BRL',
        value: '36.12',
        changePercent: '-1.25',
      };
      const rate = {
        base: 'USD',
        quote: 'BRL',
        value: '5.4321',
        changePercent: '0.50',
      };
      const attribution = 'Dados fornecidos por Exemplo S.A';
      const disclosure = [
        attribution,
        translate('observedAt', {
          time: format.time(Date.parse('2027-04-01T14:43:00Z')),
        }),
        translate('delay', { count: 15 }),
      ];

      it('never appear without their disclosure', () => {
        const equities = pages({
          feed: 'equities',
          attribution,
          values: [quote],
        });
        expect(equities).toHaveLength(1);
        const fx = pages({
          feed: 'fx',
          attribution,
          values: Array(6).fill(rate),
        });
        expect(fx.length).toBeGreaterThan(0);
        const compact = (text: string) => text.replace(/[\s\u00A0]+/g, '');
        for (const page of [...equities, ...fx]) {
          for (const part of disclosure) {
            expect(compact(page)).toContain(compact(part));
          }
        }
        expect(compact(equities[0]!)).toContain(compact(quote.exchange));
        expect(equities[0]).toContain('PETR4');
        expect(equities[0]).toMatch(/36[.,]12/);
      });

      it('stay hidden when the disclosure does not fit', () => {
        const long = { attribution: 'W'.repeat(80) };
        const value = { ...quote, exchange: 'W'.repeat(40) };
        expect(pages({ feed: 'equities', ...long, values: [value] })).toEqual(
          [],
        );
        expect(pages({ feed: 'indices', ...long, values: [value] })).toEqual(
          [],
        );
        const wide = { ...rate, value: '1'.repeat(40) };
        expect(pages({ feed: 'fx', ...long, values: [wide] })).toEqual([]);
      });
    },
  );
});
