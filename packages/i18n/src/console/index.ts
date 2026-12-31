import type { Catalogs } from '../messages.ts';
import en from './en.ts';
import es from './es.ts';
import fr from './fr.ts';
import ptBR from './pt-BR.ts';

/** Text of the management console, in the language of the person. */
export type ConsoleKey = keyof typeof ptBR;

export const consoleMessages: Catalogs<ConsoleKey> = {
  'pt-BR': ptBR,
  en,
  es,
  fr,
};
