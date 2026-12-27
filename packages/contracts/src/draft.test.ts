import { describe, expect, it } from 'vitest';
import { noticeDraftTextSchema } from './index.ts';

const codes = (draft: { title?: string; body?: string }) =>
  noticeDraftTextSchema
    .safeParse({ title: 'Title', body: 'Body', ...draft })
    .error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`);

describe('noticeDraftTextSchema', () => {
  it.each(['5 < 10', '<3', '< b>', 'a > b', '&lt;b&gt;', '**bold**', 'Água'])(
    'accepts %j',
    (text) => {
      expect(codes({ title: text, body: text })).toBeUndefined();
    },
  );

  it.each(['<b>', '</b', '<!-- x', '<!DOCTYPE', '<?xml', 'a<Script'])(
    'rejects markup in %j',
    (text) => {
      expect(codes({ title: text, body: text })).toEqual([
        'title: markup_not_allowed',
        'body: markup_not_allowed',
      ]);
    },
  );

  it.each([
    '\t',
    '\r',
    '\0',
    '\u007f',
    '\u0085',
    '\u2028',
    '\u2029',
    '\u202a',
    '\u202e',
    '\u2066',
    '\u2069',
  ])('rejects control character %j', (character) => {
    const text = `a${character}b`;
    expect(codes({ title: text, body: text })).toEqual([
      'title: control_character_not_allowed',
      'body: control_character_not_allowed',
    ]);
  });

  it('allows line feeds in the body only', () => {
    expect(codes({ body: 'a\nb' })).toBeUndefined();
    expect(codes({ title: 'a\nb' })).toEqual([
      'title: control_character_not_allowed',
    ]);
  });

  it('applies the text limits', () => {
    const title = 'a'.repeat(60);
    const body = 'a'.repeat(240);
    expect(codes({ title, body })).toBeUndefined();
    expect(codes({ title: `${title}a`, body: `${body}a` })).toHaveLength(2);
    expect(codes({ title: '', body: ' ' })).toHaveLength(2);
  });
});
