import { describe, expect, it } from 'vitest';
import { toCsv } from './csv.ts';
import { describe as describeError, parse } from './errors.ts';
import { hours, timeZone } from './fields.ts';
import { line } from './http.ts';
import { preferredLanguage } from './tenancy.ts';

describe('preferredLanguage', () => {
  it.each([
    [undefined, 'pt-BR'],
    ['', 'pt-BR'],
    ['de-DE,de;q=0.9', 'pt-BR'],
    ['*', 'pt-BR'],
    ['en-US,en;q=0.9', 'en'],
    ['pt-PT', 'pt-BR'],
    ['de, fr;q=0.8, es;q=0.9', 'es'],
    ['fr;q=0, es;q=0.1', 'es'],
    ['es-419', 'es'],
  ])('%s gives %s', (header, language) => {
    expect(preferredLanguage(header)).toBe(language);
  });
});

describe('line', () => {
  it('normalizes and trims', () => {
    expect(parse(line(5), '  Cafe\u0301 ')).toBe('Café');
  });

  it('counts code points', () => {
    expect(parse(line(2), '🏢🏢')).toBe('🏢🏢');
  });

  it.each([
    ['   ', 'too_short'],
    ['abcdef', 'too_long'],
    ['a\nb', 'control_character_not_allowed'],
    ['a\u202Eb', 'control_character_not_allowed'],
    ['a\0b', 'control_character_not_allowed'],
    ['\uD800', 'invalid_value'],
    [7, 'invalid_value'],
    [undefined, 'required'],
  ])('rejects %j with %s', (value, code) => {
    expect(() => parse(line(5), value)).toThrow(
      expect.objectContaining({
        code: 'invalid_request',
        fieldErrors: [{ path: '', code }],
      }) as Error,
    );
  });
});

describe('venue fields', () => {
  it.each(['America/Sao_Paulo', 'UTC', 'Europe/Paris'])(
    'accepts %s',
    (zone) => {
      expect(parse(timeZone, zone)).toBe(zone);
    },
  );

  it.each(['-03:00', 'Brazil/Nowhere', ''])('rejects the zone %j', (zone) => {
    expect(() => parse(timeZone, zone)).toThrow();
  });

  it('accepts hours past midnight', () => {
    const value = [{ day: 6, open: '08:00', close: '02:00' }];
    expect(parse(hours, value)).toEqual(value);
  });

  it.each([
    [[]],
    ['never'],
    [[{ day: 0, open: '08:00', close: '09:00' }]],
    [[{ day: 1, open: '8:00', close: '09:00' }]],
    [[{ day: 1, open: '08:00', close: '24:00' }]],
  ])('rejects the hours %j', (value) => {
    expect(() => parse(hours, value)).toThrow();
  });
});

describe('toCsv', () => {
  it('quotes values and disarms formulas', () => {
    expect(
      toCsv(
        ['a', 'b'],
        [
          { a: 'x "y", z', b: null },
          { a: '=1+1', b: '@x' },
        ],
      ),
    ).toBe('"a","b"\r\n"x ""y"", z",""\r\n"\'=1+1","\'@x"\r\n');
  });
});

describe('describe', () => {
  it('drops the message of an error, which can contain values', () => {
    const error = Object.assign(new TypeError('secret\nvalue'), { code: 'X1' });
    const text = JSON.stringify(describeError(error));
    expect(text).toContain('"type":"TypeError","code":"X1"');
    expect(text).not.toMatch(/secret|value/);
  });
});
