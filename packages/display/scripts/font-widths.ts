import { openSync } from 'fontkit';
import { fileURLToPath } from 'node:url';

export const FONT_WEIGHTS = [400, 700] as const;

/**
 * Reads the advance width of every bundled character, in thousandths of the
 * font size. Characters are grouped by width to keep the generated file small.
 */
export function readFontWidths(
  weight: (typeof FONT_WEIGHTS)[number],
): Record<number, string> {
  const characters = new Map<number, number>();
  for (const subset of ['latin-ext', 'latin']) {
    const font = openSync(
      fileURLToPath(
        import.meta.resolve(
          `@fontsource/noto-sans/files/noto-sans-${subset}-${weight}-normal.woff2`,
        ),
      ),
    );
    if (!('characterSet' in font)) throw new Error('Expected a single font');
    for (const character of font.characterSet) {
      // The style sheet prefers the first file as well.
      if (characters.has(character)) continue;
      const { advanceWidth } = font.glyphForCodePoint(character);
      characters.set(
        character,
        Math.round((advanceWidth / font.unitsPerEm) * 1000),
      );
    }
  }

  const widths: Record<number, string> = {};
  for (const [character, width] of [...characters].sort(([a], [b]) => a - b)) {
    // Layout replaces control characters before it measures.
    if (character < 0x20) continue;
    widths[width] = (widths[width] ?? '') + String.fromCodePoint(character);
  }
  return widths;
}
