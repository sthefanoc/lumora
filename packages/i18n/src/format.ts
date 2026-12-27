import type { Locale } from '@lumora/contracts';

/** Formats values for a display language in the venue's time zone. */
export interface Formatter {
  time(instant: number): string;
  weekday(instant: number): string;
  /** Day and month. */
  day(instant: number): string;
  temperature(celsius: number): string;
  /** Keeps every digit of a decimal string. */
  number(value: string): string;
  /** Keeps every digit and shows the ISO 4217 code. */
  money(value: string, currency: string): string;
  /** Without a sign. The caller states the direction in words. */
  percent(value: string): string;
}

// The runtime accepts decimal strings without a loss of precision.
const exact = (value: string) => value as Intl.StringNumericLiteral;
const decimals = (value: string) =>
  Math.min(100, value.split('.')[1]?.length ?? 0);

export function createFormatter(locale: Locale, timeZone: string): Formatter {
  const date = (options: Intl.DateTimeFormatOptions) => {
    const formatter = new Intl.DateTimeFormat(locale, { timeZone, ...options });
    return (instant: number) => formatter.format(instant);
  };
  const temperature = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'celsius',
    maximumFractionDigits: 0,
    signDisplay: 'negative',
  });
  const number = (value: string, options: Intl.NumberFormatOptions = {}) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals(value),
      maximumFractionDigits: decimals(value),
      ...options,
    }).format(exact(value));

  return {
    time: date({ timeStyle: 'short' }),
    weekday: date({ weekday: 'long' }),
    day: date({ day: 'numeric', month: 'long' }),
    temperature: (celsius) => temperature.format(celsius),
    number: (value) => number(value),
    money: (value, currency) => {
      const digits = Math.max(
        decimals(value),
        new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
        }).resolvedOptions().minimumFractionDigits ?? 0,
      );
      return number(value, {
        style: 'currency',
        currency,
        currencyDisplay: 'code',
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
    },
    percent: (value) =>
      number(value, {
        style: 'unit',
        unit: 'percent',
        signDisplay: 'never',
      }),
  };
}
