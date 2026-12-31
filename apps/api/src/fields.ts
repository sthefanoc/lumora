import {
  assetSchema,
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

/** The digest names a normalized image of the organization. */
export const branding = z.strictObject({
  name: line(60),
  logoDigest: assetSchema.shape.digest.nullable(),
});
