import type { Catalog } from '../messages.ts';

export default {
  slate: 'No hay información para mostrar en este momento.',
  priorityNotice: 'Aviso prioritario',
  weatherNow: '{location}: {temperature}, {condition}',
  weatherHigh: 'Máx. {temperature}',
  weatherLow: 'Mín. {temperature}',
  'condition.clear': 'despejado',
  'condition.partly-cloudy': 'parcialmente nublado',
  'condition.cloudy': 'nublado',
  'condition.fog': 'niebla',
  'condition.rain': 'lluvia',
  'condition.thunderstorm': 'tormenta',
  'condition.snow': 'nieve',
  exchangeRate: '1 {base} = {value}',
  priceUp: 'sube {percent}',
  priceDown: 'baja {percent}',
  priceUnchanged: 'sin cambios',
  observedAt: 'Referencia:\u00A0{time}',
  delay: {
    one: 'retraso de {count} minuto',
    many: 'retraso de {count} de minutos',
    other: 'retraso de {count} minutos',
  },
} as const satisfies Catalog;
