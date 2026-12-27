import type { Locale } from '@lumora/contracts';
import { describe, expect, it } from 'vitest';
import { createFormatter } from './format.ts';

/** Makes the different kinds of spaces equal, which vary with ICU data. */
const plain = (text: string) => text.replace(/[\u00A0\u202F]/g, ' ');

const instant = Date.parse('2027-04-02T01:05:00Z');

describe.each<[Locale, Record<string, string>]>([
  [
    'pt-BR',
    {
      time: '22:05',
      weekday: 'quinta-feira',
      day: '1 de abril',
      money: 'BRL 1.234,50',
      percent: '0,50%',
      temperature: '-3 °C',
    },
  ],
  [
    'en',
    {
      time: '10:05 PM',
      weekday: 'Thursday',
      day: 'April 1',
      money: 'BRL 1,234.50',
      percent: '0.50%',
      temperature: '-3°C',
    },
  ],
  [
    'es',
    {
      time: '22:05',
      weekday: 'jueves',
      day: '1 de abril',
      money: '1234,50 BRL',
      percent: '0,50 %',
      temperature: '-3 °C',
    },
  ],
  [
    'fr',
    {
      time: '22:05',
      weekday: 'jeudi',
      day: '1 avril',
      money: '1 234,50 BRL',
      percent: '0,50 %',
      temperature: '-3 °C',
    },
  ],
])('%s', (locale, expected) => {
  const format = createFormatter(locale, 'America/Sao_Paulo');

  it('formats dates in the venue zone, numbers and the original currency', () => {
    expect({
      time: plain(format.time(instant)),
      weekday: format.weekday(instant),
      day: format.day(instant),
      money: plain(format.money('1234.5', 'BRL')),
      percent: plain(format.percent('-0.50')),
      temperature: plain(format.temperature(-2.6)),
    }).toEqual(expected);
  });
});

it('keeps every digit of a value', () => {
  const format = createFormatter('en', 'UTC');
  expect(format.number('12345678901234567.123456')).toBe(
    '12,345,678,901,234,567.123456',
  );
  expect(plain(format.money('5.4321', 'BRL'))).toBe('BRL 5.4321');
  expect(plain(format.money('150', 'JPY'))).toBe('JPY 150');
  expect(format.temperature(-0.4)).toBe('0°C');
});
