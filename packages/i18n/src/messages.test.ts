import { describe, expect, it } from 'vitest';
import { consoleMessages, playerMessages } from './index.ts';
import { catalogProblems, createTranslator, type Catalog } from './messages.ts';

const locales = ['pt-BR', 'en', 'es', 'fr'] as const;

// Add every new area here.
it.each([
  ['player', playerMessages],
  ['console', consoleMessages],
])('has a complete %s catalog', (_, catalogs) => {
  expect(Object.keys(catalogs)).toEqual(locales);
  expect(catalogProblems(catalogs)).toEqual([]);
});

describe('catalogProblems', () => {
  const check = (en: Catalog, fr: Catalog) =>
    catalogProblems({ 'pt-BR': en, en, es: en, fr });

  it.each<[string, Catalog, Catalog, string]>([
    ['a missing key', { a: 'A', b: 'B' }, { a: 'A' }, 'fr: missing b'],
    ['an extra key', { a: 'A' }, { a: 'A', b: 'B' }, 'en: missing b'],
    ['an empty text', { a: 'A' }, { a: ' ' }, 'fr: empty a'],
    [
      'a different placeholder',
      { a: '{time}' },
      { a: '{heure}' },
      'placeholders differ in a',
    ],
    [
      'a broken placeholder',
      { a: '{time}' },
      { a: '{time} {' },
      'fr: malformed placeholder in a',
    ],
    [
      'a missing plural form',
      { a: { one: '1', many: '2', other: '2' } },
      { a: { one: '1', other: '2' } },
      'fr: missing many form of a',
    ],
  ])('finds %s', (_, en, fr, problem) => {
    expect(check(en, fr)).toContain(problem);
  });
});

describe('createTranslator', () => {
  it.each([
    ['pt-BR', 0, 'atraso de 0 minuto'],
    ['pt-BR', 1, 'atraso de 1 minuto'],
    ['pt-BR', 15, 'atraso de 15 minutos'],
    ['en', 0, 'delayed by 0 minutes'],
    ['en', 1, 'delayed by 1 minute'],
    ['en', 1500, 'delayed by 1,500 minutes'],
    ['es', 1, 'retraso de 1 minuto'],
    ['es', 15, 'retraso de 15 minutos'],
    ['fr', 0, 'différé de 0 minute'],
    ['fr', 15, 'différé de 15 minutes'],
  ] as const)('selects the plural form in %s for %d', (locale, count, text) => {
    expect(createTranslator(playerMessages, locale)('delay', { count })).toBe(
      text,
    );
  });

  it('rejects a missing value and never interprets inserted text', () => {
    const translate = createTranslator(playerMessages, 'en');
    expect(() => translate('observedAt')).toThrow('Missing value "time"');
    expect(translate('observedAt', { time: '{time} $& $1' })).toBe(
      'As of\u00A0{time} $& $1',
    );
  });
});
