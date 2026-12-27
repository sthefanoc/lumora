import { z } from 'zod';

/**
 * Decoded payload of the signed v1 device manifest, as specified in
 * docs/architecture.md. Objects reject unknown fields: a shape change needs a
 * new schema number, so a player never activates a payload it only partly
 * understands.
 *
 * Signature, binding, lease and generation checks need player state and belong
 * to the agent.
 */

const utcTimestamp = z.iso.datetime();

const sha256Digest = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'Expected a lowercase hexadecimal SHA-256 digest');

const timeZone = z
  .string()
  .refine(isIanaTimeZone, 'Expected an IANA time zone');

/** Text limits in docs/design.md count characters, not UTF-16 code units. */
const text = (maxCharacters: number) =>
  z
    .string()
    .regex(/\S/, 'Expected non-blank text')
    .refine(
      (value) => [...value].length <= maxCharacters,
      `Expected at most ${maxCharacters} characters`,
    );

export const localeSchema = z.enum(['pt-BR', 'en', 'es', 'fr']);

export const assetSchema = z.strictObject({
  digest: sha256Digest,
  byteLength: z.int().positive(),
  mimeType: z.enum(['image/jpeg', 'image/png', 'video/mp4']),
});

/** Eligible during [start, end). */
const interval = { start: utcTimestamp, end: utcTimestamp };

const isBefore = (earlier: string, later: string) =>
  Date.parse(earlier) < Date.parse(later);

export const noticeItemSchema = z
  .strictObject({
    id: z.uuid(),
    kind: z.literal('notice'),
    priority: z.enum(['normal', 'priority']),
    title: text(60),
    body: text(240),
    ...interval,
  })
  .refine((item) => isBefore(item.start, item.end), {
    path: ['end'],
    error: 'end must be after start',
  });

export const mediaItemSchema = z
  .strictObject({
    id: z.uuid(),
    kind: z.literal('media'),
    digest: sha256Digest,
    position: z.int().nonnegative(),
    durationMs: z.int().positive().max(30_000),
    ...interval,
  })
  .refine((item) => isBefore(item.start, item.end), {
    path: ['end'],
    error: 'end must be after start',
  });

/** The specification does not define the displayed feed values yet. */
export const feedItemSchema = z
  .strictObject({
    id: z.uuid(),
    kind: z.literal('feed'),
    source: z.string().regex(/\S/, 'Expected a source'),
    observedAt: utcTimestamp,
    expiry: utcTimestamp,
  })
  .refine((item) => isBefore(item.observedAt, item.expiry), {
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
    timeZone,
    locale: localeSchema,
    template: z.literal('portrait-v1'),
    /** The specification only defines "always" so far. */
    hours: z.literal('always'),
    validUntil: utcTimestamp,
    assets: z.array(assetSchema),
    items: z.array(manifestItemSchema),
  })
  .superRefine(({ assets, items }, context) => {
    const digests = new Set<string>();
    assets.forEach(({ digest }, index) => {
      if (digests.has(digest)) {
        context.addIssue({
          code: 'custom',
          path: ['assets', index, 'digest'],
          message: 'Duplicate asset digest',
        });
      }
      digests.add(digest);
    });

    const ids = new Set<string>();
    items.forEach((item, index) => {
      const id = item.id.toLowerCase();
      if (ids.has(id)) {
        context.addIssue({
          code: 'custom',
          path: ['items', index, 'id'],
          message: 'Duplicate item ID',
        });
      }
      ids.add(id);
      if (item.kind === 'media' && !digests.has(item.digest)) {
        context.addIssue({
          code: 'custom',
          path: ['items', index, 'digest'],
          message: 'Digest is not listed in assets',
        });
      }
    });
  });

export type Locale = z.infer<typeof localeSchema>;
export type Asset = z.infer<typeof assetSchema>;
export type NoticeItem = z.infer<typeof noticeItemSchema>;
export type MediaItem = z.infer<typeof mediaItemSchema>;
export type FeedItem = z.infer<typeof feedItemSchema>;
export type ManifestItem = z.infer<typeof manifestItemSchema>;
export type ManifestPayload = z.infer<typeof manifestPayloadSchema>;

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
