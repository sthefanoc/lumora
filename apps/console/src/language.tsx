import type { Locale } from '@lumora/contracts';
import {
  consoleMessages,
  createTranslator,
  type ConsoleKey,
  type Translator,
} from '@lumora/i18n';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export const LANGUAGES: readonly { locale: Locale; name: string }[] = [
  { locale: 'pt-BR', name: 'Português' },
  { locale: 'en', name: 'English' },
  { locale: 'es', name: 'Español' },
  { locale: 'fr', name: 'Français' },
];

/** The language of the last person on this browser, for the time before sign-in. */
const STORAGE_KEY = 'lumora.language';

const isLocale = (value: string | null): value is Locale =>
  LANGUAGES.some(({ locale }) => locale === value);

/** Same rule as the API uses for a new person (decision 0007). */
export function initialLanguage(
  stored: string | null,
  preferred: readonly string[],
): Locale {
  if (isLocale(stored)) return stored;
  for (const tag of preferred) {
    const language = tag.toLowerCase().split('-')[0];
    const match = LANGUAGES.find(
      ({ locale }) => locale.toLowerCase().split('-')[0] === language,
    );
    if (match) return match.locale;
  }
  return 'pt-BR';
}

export interface Language {
  locale: Locale;
  /** Shows the page in this language. Saving it is up to the caller. */
  change: (locale: Locale) => void;
  t: Translator<ConsoleKey>;
  /** Date and time with the name of the zone's offset. */
  dateTime: (instant: string | number, timeZone?: string) => string;
  /** With seconds, for names that must differ. */
  exactTime: (instant: string | number, timeZone?: string) => string;
  /** Long name of an ISO weekday, 1 for Monday. */
  weekday: (day: number) => string;
  number: (value: number, options?: Intl.NumberFormatOptions) => string;
  list: (values: string[]) => string;
}

const LanguageContext = createContext<Language | null>(null);

export function useLanguage(): Language {
  const language = useContext(LanguageContext);
  if (!language) throw new Error('Expected a LanguageProvider');
  return language;
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState(() =>
    initialLanguage(localStorage.getItem(STORAGE_KEY), navigator.languages),
  );
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const change = useCallback((next: Locale) => {
    localStorage.setItem(STORAGE_KEY, next);
    setLocale(next);
  }, []);

  const language = useMemo<Language>(() => {
    const format =
      (options: Intl.DateTimeFormatOptions) =>
      (instant: string | number, timeZone?: string) =>
        new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(
          new Date(instant),
        );
    const lists = new Intl.ListFormat(locale);
    return {
      locale,
      change,
      t: createTranslator(consoleMessages, locale),
      dateTime: format({
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'shortOffset',
      }),
      exactTime: format({ dateStyle: 'medium', timeStyle: 'medium' }),
      weekday: (day) =>
        // 1 January 2024 was a Monday.
        format({ weekday: 'long' })(Date.UTC(2024, 0, day, 12), 'UTC'),
      number: (value, options) =>
        new Intl.NumberFormat(locale, options).format(value),
      list: (values) => lists.format(values),
    };
  }, [locale, change]);
  return <LanguageContext value={language}>{children}</LanguageContext>;
}
