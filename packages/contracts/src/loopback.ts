import { z } from 'zod';
import {
  bodyText,
  isDurationAllowed,
  localeSchema,
  MAX_CLIP_DURATION_MS,
  mediaDuration,
  mimeType,
  sha256Digest,
  timeZone,
  titleText,
  utcTimestamp,
  venueName,
} from './common.ts';
import { feedItemSchema } from './manifest.ts';

/**
 * Contract between the player agent and the renderer on the same device. The
 * semantics are in docs/player-loopback.md.
 *
 * Objects reject unknown fields so that binding, generation or credential data
 * cannot reach the renderer by accident.
 */

export const loopbackPaths = {
  /** GET, server-sent events. Each message is one `ScreenState`. */
  state: '/v1/state',
  /** POST, one `RendererReport` as JSON. */
  reports: '/v1/reports',
  /** GET, an asset of the active set. */
  asset: (digest: string) => `/v1/assets/${digest}`,
} as const;

/** The agent repeats the current state at least this often. */
export const STATE_INTERVAL_MS = 5_000;
/** The renderer shows its own slate after this long without a state. */
export const STATE_TIMEOUT_MS = 15_000;
/** The renderer reports progress at least this often. */
export const PROGRESS_INTERVAL_MS = 5_000;

const noticeViewSchema = z.strictObject({ title: titleText, body: bodyText });

export const slateViewSchema = z.strictObject({
  kind: z.literal('slate'),
  reason: z.enum([
    'untrusted-time',
    'no-valid-set',
    'lease-expired',
    'outside-hours',
  ]),
  locale: localeSchema,
});

const contentFields = {
  template: z.literal('portrait-v1'),
  locale: localeSchema,
  /** Earliest instant at which something in this view stops being eligible. */
  showUntil: utcTimestamp,
};

/** A priority notice replaces the full layout. */
export const priorityViewSchema = z.strictObject({
  kind: z.literal('priority'),
  ...contentFields,
  notice: noticeViewSchema,
});

export const playbackSchema = z
  .strictObject({
    /** New for every play, also when the same item repeats. */
    playbackId: z.uuid(),
    digest: sha256Digest,
    mimeType,
    durationMs: mediaDuration,
  })
  .refine((media) => isDurationAllowed(media.mimeType, media.durationMs), {
    path: ['durationMs'],
    error: 'A still lasts 10,000 ms',
  });

export const loopViewSchema = z.strictObject({
  kind: z.literal('loop'),
  ...contentFields,
  timeZone,
  branding: z.strictObject({
    name: venueName,
    logoDigest: sha256Digest.nullable(),
  }),
  /** Branding fills the region when there is no media or notice. */
  media: playbackSchema.nullable(),
  notice: noticeViewSchema.nullable(),
  feeds: z.array(feedItemSchema),
});

export const screenStateSchema = z.strictObject({
  /** Changes with every new state. A repeated state keeps its ID. */
  stateId: z.uuid(),
  view: z.discriminatedUnion('kind', [
    slateViewSchema,
    priorityViewSchema,
    loopViewSchema,
  ]),
});

const playedMs = z.int().nonnegative().max(MAX_CLIP_DURATION_MS);

export const progressReportSchema = z.strictObject({
  type: z.literal('progress'),
  /** State on screen, or null while the renderer shows its own slate. */
  stateId: z.uuid().nullable(),
  /** Frames rendered since the page loaded. */
  frames: z.int().nonnegative(),
  playback: z.strictObject({ playbackId: z.uuid(), playedMs }).nullable(),
});

export const playbackStartedReportSchema = z.strictObject({
  type: z.literal('playback-started'),
  playbackId: z.uuid(),
});

const endedFields = {
  type: z.literal('playback-ended'),
  playbackId: z.uuid(),
  playedMs,
};

export const playbackEndedReportSchema = z.discriminatedUnion('outcome', [
  z.strictObject({ ...endedFields, outcome: z.literal('completed') }),
  z.strictObject({ ...endedFields, outcome: z.literal('interrupted') }),
  z.strictObject({
    ...endedFields,
    outcome: z.literal('failed'),
    reason: z.enum(['load', 'decode']),
  }),
]);

export const rendererReportSchema = z.discriminatedUnion('type', [
  progressReportSchema,
  playbackStartedReportSchema,
  playbackEndedReportSchema,
]);

export type SlateView = z.infer<typeof slateViewSchema>;
export type PriorityView = z.infer<typeof priorityViewSchema>;
export type LoopView = z.infer<typeof loopViewSchema>;
export type Playback = z.infer<typeof playbackSchema>;
export type ScreenState = z.infer<typeof screenStateSchema>;
export type ProgressReport = z.infer<typeof progressReportSchema>;
export type PlaybackStartedReport = z.infer<typeof playbackStartedReportSchema>;
export type PlaybackEndedReport = z.infer<typeof playbackEndedReportSchema>;
export type RendererReport = z.infer<typeof rendererReportSchema>;
