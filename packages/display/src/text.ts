import { fontWidths } from './font-widths.ts';

/**
 * Line breaking with the widths of the bundled font. It gives the same result
 * in a browser and on a server. The style sheet disables kerning and
 * ligatures, so the sum of the widths is the width on screen.
 */

export type FontWeight = 400 | 700;

export interface TextStyle {
  weight: FontWeight;
  /** Pixels. */
  size: number;
}

/**
 * Assumed widths of characters that the bundled font lacks. They come from
 * system fonts, so these are upper limits. Some symbols and scripts have
 * glyphs of up to three times the font size.
 */
const COMMON_WIDTH = 1750;
const RARE_WIDTH = 3000;
const startsCommon =
  /^(?:[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}\p{Regional_Indicator}\d#*]|.\uFE0F)/u;

const widths = Object.fromEntries(
  Object.entries(fontWidths).map(([weight, groups]) => [
    weight,
    new Map(
      Object.entries(groups).flatMap(([width, characters]) =>
        [...characters].map((character) => [character, Number(width)] as const),
      ),
    ),
  ]),
) as Record<FontWeight, Map<string, number>>;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

export function measureText(text: string, { weight, size }: TextStyle): number {
  const known = widths[weight];
  let total = 0;
  for (const { segment } of graphemes.segment(text)) {
    const characters = [...segment].map((character) => known.get(character));
    if (characters.includes(undefined)) {
      // One glyph for the whole cluster, for example a flag.
      total += startsCommon.test(segment) ? COMMON_WIDTH : RARE_WIDTH;
    } else {
      for (const width of characters) total += width!;
    }
  }
  return (total * size) / 1000;
}

/** Replaces or removes everything that is not visible text. */
export function normalizeText(text: string): string {
  return (
    text
      .normalize('NFC')
      // Ligatures for whole words, far wider than any other character.
      .replace(/\uFDFD/g, 'بسم الله الرحمن الرحيم')
      .replace(/[\uFB00-\uFB06\uFDF0-\uFDFC]/g, (ligature) =>
        ligature.normalize('NFKC'),
      )
      .replace(/\r\n?|[\u2028\u2029]/g, '\n')
      // Zero-width characters and controls of the text direction.
      .replace(
        /[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g,
        '',
      )
      // The font lacks narrow and fixed-width spaces.
      .replace(/[\u2007\u202F]/g, '\u00A0')
      .replace(/[^\S\n\u00A0]|(?!\n)\p{Cc}/gu, ' ')
  );
}

/**
 * Breaks at spaces and after hyphens. A word that is wider than a line breaks
 * between characters. Every line feed starts a line.
 */
export function breakLines(
  text: string,
  style: TextStyle,
  width: number,
): string[] {
  return normalizeText(text)
    .split('\n')
    .flatMap((paragraph) => breakParagraph(paragraph, style, width));
}

function breakParagraph(
  paragraph: string,
  style: TextStyle,
  width: number,
): string[] {
  const fits = (line: string) => measureText(line, style) <= width;
  const words = paragraph.match(/[^ -]*-+(?=[^ -])|[^ ]+| +/g) ?? [];
  const lines: string[] = [];
  let line = '';

  for (const word of words) {
    if (fits((line + word).trimEnd())) {
      line += word;
      continue;
    }
    if (line.trim() !== '') lines.push(line.trimEnd());
    line = '';
    if (word.trim() === '') continue;
    for (const { segment } of graphemes.segment(word)) {
      if (line !== '' && !fits(line + segment)) {
        lines.push(line);
        line = '';
      }
      line += segment;
    }
  }
  if (line.trim() !== '' || lines.length === 0) lines.push(line.trimEnd());
  return lines;
}
