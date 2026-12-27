import type { Catalog } from '../messages.ts';

export default {
  slate: 'There is no information to show right now.',
  priorityNotice: 'Priority notice',
  weatherNow: '{location}: {temperature}, {condition}',
  weatherHigh: 'High {temperature}',
  weatherLow: 'Low {temperature}',
  'condition.clear': 'clear',
  'condition.partly-cloudy': 'partly cloudy',
  'condition.cloudy': 'cloudy',
  'condition.fog': 'fog',
  'condition.rain': 'rain',
  'condition.thunderstorm': 'thunderstorm',
  'condition.snow': 'snow',
  exchangeRate: '1 {base} = {value}',
  priceUp: 'up {percent}',
  priceDown: 'down {percent}',
  priceUnchanged: 'unchanged',
  observedAt: 'As of\u00A0{time}',
  delay: {
    one: 'delayed by {count} minute',
    other: 'delayed by {count} minutes',
  },
} as const satisfies Catalog;
