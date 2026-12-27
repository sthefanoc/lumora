import type { Catalog } from '../messages.ts';

export default {
  slate: 'Nenhuma informação para exibir no momento.',
  priorityNotice: 'Aviso prioritário',
  weatherNow: '{location}: {temperature}, {condition}',
  weatherHigh: 'Máx. {temperature}',
  weatherLow: 'Mín. {temperature}',
  'condition.clear': 'céu limpo',
  'condition.partly-cloudy': 'parcialmente nublado',
  'condition.cloudy': 'nublado',
  'condition.fog': 'neblina',
  'condition.rain': 'chuva',
  'condition.thunderstorm': 'tempestade',
  'condition.snow': 'neve',
  exchangeRate: '1 {base} = {value}',
  priceUp: 'alta de {percent}',
  priceDown: 'queda de {percent}',
  priceUnchanged: 'estável',
  observedAt: 'Referência:\u00A0{time}',
  delay: {
    one: 'atraso de {count} minuto',
    many: 'atraso de {count} de minutos',
    other: 'atraso de {count} minutos',
  },
} as const satisfies Catalog;
