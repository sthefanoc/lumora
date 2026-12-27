import { describe, expect, it } from 'vitest';
import { FONT_WEIGHTS, readFontWidths } from '../scripts/font-widths.ts';
import { fontWidths } from './font-widths.ts';
import {
  layoutNotice,
  layoutPriorityNotice,
  noticeOverflows,
} from './notice.ts';
import { REGIONS } from './template.ts';
import { breakLines, measureText, normalizeText } from './text.ts';

const style = { weight: 400, size: 40 } as const;

it.each(FONT_WEIGHTS)('has the widths of the bundled font at %d', (weight) => {
  // Run "pnpm --filter @lumora/display measure-font" after a font update.
  expect(fontWidths[weight]).toEqual(readFontWidths(weight));
});

describe('breakLines', () => {
  const lines = (text: string, characters: number) =>
    breakLines(text, style, measureText('m'.repeat(characters), style));

  it('breaks at spaces and after hyphens and keeps line feeds', () => {
    expect(lines('mmm mmm mmm', 7)).toEqual(['mmm mmm', 'mmm']);
    expect(lines('mmmm-mmmm', 6)).toEqual(['mmmm-', 'mmmm']);
    expect(lines('m\n\nm\r\nm', 6)).toEqual(['m', '', 'm', 'm']);
    expect(lines('', 6)).toEqual(['']);
  });

  it('breaks a word that is wider than a line, but no accent', () => {
    expect(lines('mmmmmmmm m', 3)).toEqual(['mmm', 'mmm', 'mm', 'm']);
    // Tilde on x has no composed form.
    expect(lines('x\u0303'.repeat(4), 1)).toEqual([
      'x\u0303',
      'x\u0303',
      'x\u0303',
      'x\u0303',
    ]);
  });

  it('never exceeds the width and loses no word', () => {
    const text =
      'Señor, à partir de 14\u00A0h, verifique a pressão da água: reposição imediata… 5 < 10 & <3';
    for (let width = 60; width < 900; width += 37) {
      const result = breakLines(text, style, width);
      for (const line of result) {
        expect(measureText(line, style)).toBeLessThanOrEqual(width);
      }
      expect(result.join('').replaceAll(' ', '')).toBe(
        text.replaceAll(' ', ''),
      );
    }
  });

  it('does not break at a no-break space', () => {
    expect(lines('mm mm\u00A0mm', 6)).toEqual(['mm', 'mm\u00A0mm']);
  });

  it('assumes a wide glyph for characters the font lacks', () => {
    expect(measureText('🛗', style)).toBe(70);
    expect(measureText('🇧🇷', style)).toBe(70);
    expect(measureText('電梯', style)).toBe(140);
    expect(measureText('⸻', style)).toBe(120);
  });
});

it('removes invisible characters', () => {
  expect(normalizeText('a\u202Eb\u200Bc\u0007d\te\u202Ff')).toBe(
    'abc d e\u00A0f',
  );
});

it('spells out ligatures that stand for whole words', () => {
  expect(normalizeText('\uFDFD').split(' ')).toHaveLength(4);
  expect(normalizeText('\uFDFA').split(' ')).toHaveLength(4);
  expect(normalizeText('\uFB03')).toBe('ffi');
});

describe('noticeOverflows', () => {
  it.each(['⸻', '\uFDFD', '𒐫'])('rejects many wide characters: %s', (wide) => {
    expect(noticeOverflows({ title: 'Title', body: wide.repeat(100) })).toBe(
      true,
    );
  });

  const limit = {
    title: 'Interrupção programada do fornecimento de água quente hoje',
    body: 'A manutenção preventiva da caldeira ocorrerá na quinta-feira, entre 9h e 17h. Durante esse período, não haverá água quente nos apartamentos dos blocos A, B e C. Em caso de dúvida, fale com a administração do condomínio pelo ramal 1234.',
  };

  it('accepts ordinary text near the character limits', () => {
    expect(limit.title.length).toBeGreaterThan(55);
    expect(limit.body.length).toBeGreaterThan(230);
    expect(noticeOverflows(limit)).toBe(false);
  });

  it('rejects wide text and too many lines', () => {
    expect(
      noticeOverflows({ title: 'W'.repeat(60), body: 'W'.repeat(240) }),
    ).toBe(true);
    expect(noticeOverflows({ title: 'Title', body: 'a\n'.repeat(12) })).toBe(
      true,
    );
  });

  it('judges the unexpanded region, whatever the current layout is', () => {
    const notice = { title: 'Title', body: 'a\n'.repeat(12) };
    const expanded = REGIONS.notice + REGIONS.headlines + REGIONS.quotes;
    expect(layoutNotice(notice, expanded).overflows).toBe(false);
    expect(noticeOverflows(notice)).toBe(true);
  });

  it('cuts text that a schedule contains nevertheless', () => {
    const { titleLines, bodyLines, title, body, gap } = layoutNotice(
      { title: 'W'.repeat(60), body: 'W'.repeat(240) },
      REGIONS.notice,
    );
    expect(bodyLines.at(-1)).toMatch(/…$/);
    expect(
      titleLines.length * title.lineHeight +
        gap +
        bodyLines.length * body.lineHeight,
    ).toBeLessThanOrEqual(REGIONS.notice * 0.9);
  });

  it('uses larger text when there is room', () => {
    const short = { title: 'Água', body: 'Volta às 14h.' };
    const normal = layoutNotice(short, REGIONS.notice);
    expect(normal.body.size).toBeGreaterThan(
      layoutNotice(limit, REGIONS.notice).body.size,
    );
    expect(layoutPriorityNotice(short).body.size).toBeGreaterThan(
      normal.body.size,
    );
  });
});
