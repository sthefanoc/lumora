import type { FeedItem } from '@lumora/contracts';
import { playerMessages, type Formatter, type Translator } from '@lumora/i18n';
import { breakLines, type FontWeight } from './text.ts';

/**
 * Content that does not fit its region is split into pages. Pages change with
 * the schedule clock like notices do, so nothing is cut and nothing moves.
 */
const PAGE_MS = 10_000;

export interface Line {
  text: string;
  size: number;
  weight: FontWeight;
  /** Language of authored text, when it is known. */
  language?: string;
}

export type Page = Line[];

export interface Region {
  width: number;
  /** Lines that fit. */
  lines: number;
}

export type PlayerTranslator = Translator<keyof (typeof playerMessages)['en']>;

export const pageAt = (pages: Page[], instant: number): Page =>
  pages[Math.floor(instant / PAGE_MS) % pages.length] ?? [];

export function breakIntoLines(
  text: string,
  { width }: Region,
  style: Omit<Line, 'text'>,
): Line[] {
  return breakLines(text, style, width).map((line) => ({
    ...style,
    text: line,
  }));
}

/**
 * Puts as many groups as possible on each page. The footer repeats on every
 * page if all groups still fit beside it in one piece. Otherwise it follows
 * as a group of its own.
 */
export function paginate(
  groups: Line[][],
  footer: Line[],
  { lines }: Region,
): Page[] {
  const longest = Math.max(...groups.map((group) => group.length));
  const repeats = longest + footer.length <= lines;
  const capacity = repeats ? lines - footer.length : lines;
  const pages: Page[] = [];
  let page: Page = [];
  for (const group of repeats ? groups : [...groups, footer]) {
    if (page.length > 0 && page.length + group.length > capacity) {
      pages.push(page);
      page = [];
    }
    page = [...page, ...group];
    while (page.length > capacity) {
      pages.push(page.slice(0, capacity));
      page = page.slice(capacity);
    }
  }
  if (page.length > 0) pages.push(page);
  return repeats ? pages.map((body) => [...body, ...footer]) : pages;
}

const FEED_TEXT = { size: 40, weight: 400 } as const;
const HEADLINE_TEXT = { size: 44, weight: 700 } as const;
const STRONG_TEXT = { size: 40, weight: 700 } as const;

/** Pages of all given feeds, one after the other. */
export function feedPages(
  feeds: FeedItem[],
  region: Region,
  format: Formatter,
  translate: PlayerTranslator,
): Page[] {
  return feeds.flatMap((feed) => pagesOf(feed, region, format, translate));
}

function pagesOf(
  feed: FeedItem,
  region: Region,
  format: Formatter,
  translate: PlayerTranslator,
): Page[] {
  const provenance = [
    feed.attribution,
    translate('observedAt', { time: format.time(Date.parse(feed.observedAt)) }),
    // The delay the licence discloses. Without one, nothing claims "live".
    ...(feed.delayMinutes > 0
      ? [translate('delay', { count: feed.delayMinutes })]
      : []),
  ];
  const lines = (style: Omit<Line, 'text'>, texts: string[]) =>
    texts.length === 0 ? [] : breakIntoLines(texts.join(' · '), region, style);
  const change = (percent: string | null) =>
    percent === null ? [] : [describeChange(percent, format, translate)];

  switch (feed.feed) {
    case 'weather': {
      const degrees = (
        key: 'weatherHigh' | 'weatherLow',
        celsius: number | null,
      ) =>
        celsius === null
          ? []
          : [translate(key, { temperature: format.temperature(celsius) })];
      const groups = feed.values.map((value) => [
        ...lines(STRONG_TEXT, [
          translate('weatherNow', {
            location: value.location,
            temperature: format.temperature(value.temperatureCelsius),
            condition: translate(`condition.${value.condition}`),
          }),
        ]),
        ...lines(FEED_TEXT, [
          ...degrees('weatherHigh', value.highCelsius),
          ...degrees('weatherLow', value.lowCelsius),
        ]),
      ]);
      return paginate(groups, lines(FEED_TEXT, provenance), region);
    }
    case 'headlines':
      return paginate(
        feed.values.map(({ text, language }) =>
          lines({ ...HEADLINE_TEXT, language }, [text]),
        ),
        lines(FEED_TEXT, provenance),
        region,
      );
    case 'fx': {
      const footer = lines(FEED_TEXT, provenance);
      const rates = feed.values.map(({ base, quote, value, changePercent }) => [
        translate('exchangeRate', { base, value: format.money(value, quote) }),
        ...change(changePercent),
      ]);
      const groups = rates.map((rate) => lines(STRONG_TEXT, rate));
      if (groups.every((group) => group.length + footer.length <= region.lines))
        return paginate(groups, footer, region);
      return rates.flatMap((rate) =>
        firstFitting([lines(FEED_TEXT, [...rate, ...provenance])], region),
      );
    }
    case 'equities':
    case 'indices':
      return feed.values.flatMap((value) => {
        const price = [
          'currency' in value
            ? format.money(value.value, value.currency)
            : format.number(value.value),
          ...change(value.changePercent),
        ];
        const disclosure = [value.exchange, ...provenance];
        const footer = lines(FEED_TEXT, disclosure);
        return firstFitting(
          [
            [
              ...lines(STRONG_TEXT, [value.symbol, value.name]),
              ...lines(STRONG_TEXT, price),
              ...footer,
            ],
            [...lines(STRONG_TEXT, [value.symbol, ...price]), ...footer],
            lines(FEED_TEXT, [value.symbol, ...price, ...disclosure]),
          ],
          region,
        );
      });
  }
}

/**
 * A price never appears without its source, time and delay. It stays hidden
 * when they do not fit on the same page in any arrangement.
 */
function firstFitting(arrangements: Page[], region: Region): Page[] {
  return arrangements.filter((page) => page.length <= region.lines).slice(0, 1);
}

/** States the direction in words, never by a sign or color alone. */
function describeChange(
  percent: string,
  format: Formatter,
  translate: PlayerTranslator,
): string {
  if (!/[1-9]/.test(percent)) return translate('priceUnchanged');
  return translate(percent.startsWith('-') ? 'priceDown' : 'priceUp', {
    percent: format.percent(percent),
  });
}
