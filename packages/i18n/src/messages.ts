import type { Locale } from '@lumora/contracts';

/**
 * A message is text with `{name}` placeholders, or one text for each plural
 * category of its language, selected by the number in `count`.
 */
export type Message =
  string | (Partial<Record<Intl.LDMLPluralRule, string>> & { other: string });

export type Catalog = Readonly<Record<string, Message>>;

/** The same keys in every language. */
export type Catalogs<Key extends string = string> = Readonly<
  Record<Locale, Readonly<Record<Key, Message>>>
>;

export type Translator<Key extends string> = (
  key: Key,
  values?: Readonly<Record<string, string | number>>,
) => string;

const placeholder = /\{(\w+)\}/g;

export function createTranslator<Key extends string>(
  catalogs: Catalogs<Key>,
  locale: Locale,
): Translator<Key> {
  const catalog = catalogs[locale];
  const plurals = new Intl.PluralRules(locale);
  const numbers = new Intl.NumberFormat(locale);

  return (key, values = {}) => {
    const message = catalog[key];
    const text =
      typeof message === 'string'
        ? message
        : (message[plurals.select(Number(values.count))] ?? message.other);
    return text.replace(placeholder, (_, name: string) => {
      const value = values[name];
      if (value === undefined) {
        throw new Error(`Missing value "${name}" for message "${key}"`);
      }
      return typeof value === 'number' ? numbers.format(value) : value;
    });
  };
}

/** Differences that would show a wrong or missing text in some language. */
export function catalogProblems(catalogs: Catalogs): string[] {
  const languages = Object.entries(catalogs);
  const keys = new Set(
    languages.flatMap(([, catalog]) => Object.keys(catalog)),
  );
  const problems: string[] = [];

  for (const key of keys) {
    const signatures = new Set<string>();
    for (const [locale, catalog] of languages) {
      const message = catalog[key];
      if (message === undefined) {
        problems.push(`${locale}: missing ${key}`);
        continue;
      }
      const texts =
        typeof message === 'string' ? [message] : Object.values(message);
      if (texts.some((text) => text.trim() === '')) {
        problems.push(`${locale}: empty ${key}`);
      }
      for (const text of texts) {
        const names = [...text.matchAll(placeholder)].map(([, name]) => name);
        signatures.add([...new Set(names)].sort().join());
        if (/[{}]/.test(text.replace(placeholder, ''))) {
          problems.push(`${locale}: malformed placeholder in ${key}`);
        }
      }
      if (typeof message !== 'string') {
        const { pluralCategories } = new Intl.PluralRules(
          locale,
        ).resolvedOptions();
        for (const category of pluralCategories) {
          if (!(category in message)) {
            problems.push(`${locale}: missing ${category} form of ${key}`);
          }
        }
      }
    }
    if (signatures.size > 1) problems.push(`placeholders differ in ${key}`);
  }
  return problems;
}
