import {
  hoursSchema,
  localeSchema,
  manifestPayloadSchema,
} from '@lumora/contracts';
import { z } from 'zod';
import { line } from './http.ts';

// Venue fields that end up in a manifest use the rules of its schema.

export const locale = localeSchema;
export const timeZone = manifestPayloadSchema.shape.timeZone;

export const hours = hoursSchema.refine(
  (value) => value === 'always' || value.length <= 100,
);

/**
 * M2-04 enables logos. It accepts the digest of a publishable image of the
 * organization, and keeps a logo in use from being deleted.
 */
export const branding = z.strictObject({
  name: line(60),
  logoDigest: z.null(),
});
