import { localeSchema } from '@lumora/contracts';
import { z } from 'zod';
import { issue } from './errors.ts';
import { line } from './http.ts';

export const locale = localeSchema;

export const timeZone = z
  .string()
  .max(64)
  .refine((value) => {
    // Intl also accepts raw offsets such as "-03:00", which are not zone names.
    if (!/^[A-Za-z]/.test(value)) return false;
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, issue('invalid_value'));

const localTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Weekly format of decision 0004. */
export const hours = z.union([
  z.literal('always'),
  z
    .array(
      z.strictObject({
        day: z.int().min(1).max(7),
        open: localTime,
        close: localTime,
      }),
    )
    .min(1)
    .max(100),
]);

/** A logo needs an uploaded asset, which does not exist yet. */
export const branding = z.strictObject({
  name: line(60),
  logoDigest: z.null(),
});
