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

/** A logo needs an uploaded asset, which does not exist yet. */
export const branding = z.strictObject({
  name: line(60),
  logoDigest: z.null(),
});
