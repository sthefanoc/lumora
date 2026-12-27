import { z } from 'zod';
import {
  bodyText,
  isDurationAllowed,
  localeSchema,
  mediaDuration,
  mimeType,
  sha256Digest,
  timeZone,
  titleText,
  utcTimestamp,
  venueName,
} from './common.ts';

/**
 * Schema 1 of the signed device manifest, as defined in decision 0012. Objects
 * reject unknown fields: a shape change needs a new schema number, so a player
 * never activates a payload it only partly understands.
 *
 * Signature, binding, clock and generation order checks need player state and
 * belong to the agent.
 */

export const MANIFEST_MAX_BYTES = 1024 * 1024;
export const MAX_LEASE_MS = 96 * 60 * 60 * 1000;

/** The protected header holds exactly these members. */
export const manifestHeaderSchema = z.strictObject({
  alg: z.literal('EdDSA'),
  kid: z.string().min(1),
  typ: z.literal('lumora-manifest+jws'),
});

export const assetSchema = z.strictObject({
  digest: sha256Digest,
  byteLength: z.int().positive(),
  mimeType,
});

const localTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM from 00:00 to 23:59');

/**
 * Venue-local interval that includes `open` and excludes `close`. A `close`
 * that is not later than `open` falls on the next day.
 */
export const openingIntervalSchema = z.strictObject({
  /** ISO weekday: 1 is Monday, 7 is Sunday. */
  day: z.int().min(1).max(7),
  open: localTime,
  close: localTime,
});

export const hoursSchema = z.union([
  z.literal('always'),
  z.array(openingIntervalSchema).min(1),
]);

export const brandingSchema = z.strictObject({
  name: venueName,
  logoDigest: sha256Digest.nullable(),
});

const elapsedMs = (from: string, to: string) =>
  Date.parse(to) - Date.parse(from);

/** Fields shared by notices and media. Eligible during [start, end). */
const revisionFields = {
  /** Stable across revisions. Breaks ties. */
  id: z.uuid(),
  /** Used by playback events and activation receipts. */
  revisionId: z.uuid(),
  publishedAt: utcTimestamp,
  start: utcTimestamp,
  end: utcTimestamp,
};

const hasInterval = (item: { start: string; end: string }) =>
  elapsedMs(item.start, item.end) > 0;
const intervalError = { path: ['end'], error: 'end must be after start' };

export const noticeItemSchema = z
  .strictObject({
    ...revisionFields,
    kind: z.literal('notice'),
    priority: z.enum(['normal', 'priority']),
    title: titleText,
    body: bodyText,
  })
  .refine(hasInterval, intervalError);

export const mediaItemSchema = z
  .strictObject({
    ...revisionFields,
    kind: z.literal('media'),
    digest: sha256Digest,
    position: z.int().nonnegative(),
    durationMs: mediaDuration,
  })
  .refine(hasInterval, intervalError);

/** Provisional: feed values and timestamps follow once decision 0012 merges. */
export const feedItemSchema = z
  .strictObject({
    id: z.uuid(),
    kind: z.literal('feed'),
    source: z.string().regex(/\S/, 'Expected a source'),
    observedAt: utcTimestamp,
    expiry: utcTimestamp,
  })
  .refine((item) => elapsedMs(item.observedAt, item.expiry) > 0, {
    path: ['expiry'],
    error: 'expiry must be after observedAt',
  });

export const manifestItemSchema = z.discriminatedUnion('kind', [
  noticeItemSchema,
  mediaItemSchema,
  feedItemSchema,
]);

export const manifestPayloadSchema = z
  .strictObject({
    schema: z.literal(1),
    bindingId: z.uuid(),
    generation: z.int().positive(),
    issuedAt: utcTimestamp,
    /** End of the lease on the schedule as a whole. */
    validUntil: utcTimestamp,
    timeZone,
    locale: localeSchema,
    template: z.literal('portrait-v1'),
    hours: hoursSchema,
    branding: brandingSchema,
    assets: z.array(assetSchema),
    items: z.array(manifestItemSchema).max(500),
  })
  .superRefine((payload, context) => {
    const report = (path: (string | number)[], message: string) => {
      context.addIssue({ code: 'custom', path, message });
    };

    const lease = elapsedMs(payload.issuedAt, payload.validUntil);
    if (lease <= 0) report(['validUntil'], 'validUntil must be after issuedAt');
    if (lease > MAX_LEASE_MS) report(['validUntil'], 'Lease exceeds 96 hours');

    const assets = new Map<string, Asset>();
    payload.assets.forEach((asset, index) => {
      if (assets.has(asset.digest)) {
        report(['assets', index, 'digest'], 'Duplicate asset digest');
      }
      assets.set(asset.digest, asset);
    });

    const used = new Set<string>();
    const use = (digest: string, path: (string | number)[]) => {
      used.add(digest);
      const asset = assets.get(digest);
      if (!asset) report(path, 'Digest is not listed in assets');
      return asset;
    };

    const { logoDigest } = payload.branding;
    if (logoDigest !== null) use(logoDigest, ['branding', 'logoDigest']);

    const ids = new Set<string>();
    payload.items.forEach((item, index) => {
      const id = item.id.toLowerCase();
      if (ids.has(id)) report(['items', index, 'id'], 'Duplicate item ID');
      ids.add(id);

      if (item.kind !== 'media') return;
      const asset = use(item.digest, ['items', index, 'digest']);
      if (asset && !isDurationAllowed(asset.mimeType, item.durationMs)) {
        report(['items', index, 'durationMs'], 'A still lasts 10,000 ms');
      }
    });

    payload.assets.forEach(({ digest }, index) => {
      if (!used.has(digest)) report(['assets', index], 'Asset is not used');
    });
  });

export type ManifestHeader = z.infer<typeof manifestHeaderSchema>;
export type Asset = z.infer<typeof assetSchema>;
export type OpeningInterval = z.infer<typeof openingIntervalSchema>;
export type Hours = z.infer<typeof hoursSchema>;
export type Branding = z.infer<typeof brandingSchema>;
export type NoticeItem = z.infer<typeof noticeItemSchema>;
export type MediaItem = z.infer<typeof mediaItemSchema>;
export type FeedItem = z.infer<typeof feedItemSchema>;
export type ManifestItem = z.infer<typeof manifestItemSchema>;
export type ManifestPayload = z.infer<typeof manifestPayloadSchema>;
