import type { Catalogs } from '../messages.ts';
import en from './en.ts';
import es from './es.ts';
import fr from './fr.ts';
import ptBR from './pt-BR.ts';

/** Text of the player and its previews. */
export const playerMessages: Catalogs<keyof typeof ptBR> = {
  'pt-BR': ptBR,
  en,
  es,
  fr,
};
