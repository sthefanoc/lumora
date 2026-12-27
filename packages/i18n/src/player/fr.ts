import type { Catalog } from '../messages.ts';

// French puts a no-break space (\u00A0) before a colon.
export default {
  slate: 'Aucune information à afficher pour le moment.',
  priorityNotice: 'Avis prioritaire',
  weatherNow: '{location}\u00A0: {temperature}, {condition}',
  weatherHigh: 'Max. {temperature}',
  weatherLow: 'Min. {temperature}',
  'condition.clear': 'ciel dégagé',
  'condition.partly-cloudy': 'partiellement nuageux',
  'condition.cloudy': 'nuageux',
  'condition.fog': 'brouillard',
  'condition.rain': 'pluie',
  'condition.thunderstorm': 'orage',
  'condition.snow': 'neige',
  exchangeRate: '1 {base} = {value}',
  priceUp: 'en hausse de {percent}',
  priceDown: 'en baisse de {percent}',
  priceUnchanged: 'inchangé',
  observedAt: 'Relevé\u00A0:\u00A0{time}',
  delay: {
    one: 'différé de {count} minute',
    many: 'différé de {count} de minutes',
    other: 'différé de {count} minutes',
  },
} as const satisfies Catalog;
