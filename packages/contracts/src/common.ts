import { z } from 'zod';

export const utcTimestamp = z.iso.datetime();

export const sha256Digest = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'Expected a lowercase hexadecimal SHA-256 digest');

/** Limits count Unicode code points after NFC normalization (decision 0005). */
export const text = (maxCharacters: number) =>
  z
    .string()
    .regex(/\S/, 'Expected non-blank text')
    .refine(
      (value) => [...value.normalize('NFC')].length <= maxCharacters,
      `Expected at most ${maxCharacters} characters`,
    );

export const titleText = text(60);
export const bodyText = text(240);
export const venueName = text(60);

export const localeSchema = z.enum(['pt-BR', 'en', 'es', 'fr']);
export type Locale = z.infer<typeof localeSchema>;

export const timeZone = z
  .string()
  .refine(isIanaTimeZone, 'Expected an IANA time zone');

export const mimeType = z.enum(['image/jpeg', 'image/png', 'video/mp4']);
export type MimeType = z.infer<typeof mimeType>;

export const STILL_DURATION_MS = 10_000;
export const MAX_CLIP_DURATION_MS = 30_000;

export const mediaDuration = z.int().positive().max(MAX_CLIP_DURATION_MS);

/** A still lasts exactly ten seconds. A clip keeps its measured duration. */
export const isDurationAllowed = (type: MimeType, durationMs: number) =>
  type === 'video/mp4' || durationMs === STILL_DURATION_MS;

function isIanaTimeZone(value: string): boolean {
  // Intl also accepts raw offsets such as "-03:00", which are not zone names.
  if (!/^[A-Za-z]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
