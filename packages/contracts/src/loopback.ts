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
} from './common.ts';
import { feedItemSchema } from './feed.ts';
import { brandingSchema } from './manifest.ts';

/**
 * Interface between the player agent and the renderer on the same device, as
 * defined in decision 0014. The semantics are in docs/player-loopback.md.
 *
 * Objects reject unknown fields so that binding, generation or credential data
 * cannot reach the renderer by accident.
 */

export const loopbackPaths = {
  /** GET, server-sent events. Each one is a complete `DisplayState`. */
  state: '/v1/state',
  /** GET, a verified file of the active set. */
  media: (digest: string) => `/media/${digest}`,
  /** POST, a `ProgressReport` as JSON. */
  progress: '/v1/progress',
  /** POST, an `OutcomeReport` as JSON. */
  outcome: '/v1/outcome',
} as const;

/** The agent sends a state on every change and at least this often. */
export const STATE_INTERVAL_MS = 1_000;
/** The renderer shows its bundled slate after this long without a state. */
export const STATE_TIMEOUT_MS = 3_000;
/** Time a new state may take after `until` before the slate appears. */
export const UNTIL_GRACE_MS = 500;
/**
 * Time an outcome may take, after `durationMs` for the current play and after
 * its removal for a play the agent removed.
 */
export const PLAY_GRACE_MS = 5_000;
/** The renderer reports progress at least this often. */
export const PROGRESS_INTERVAL_MS = 5_000;

const commonFields = {
  /**
   * Starts at a random number in each agent run and increases with every
   * change. A repeated state keeps its number.
   */
  sequence: z.int().positive(),
  /** Schedule clock of the agent when it sent the state. */
  now: utcTimestamp,
  locale: localeSchema,
  timeZone,
  template: z.literal('portrait-v1'),
};

const contentFields = {
  ...commonFields,
  /** Earliest end of anything in the state. */
  until: utcTimestamp,
  branding: brandingSchema,
};

const hasTimeLeft = (state: { now: string; until: string }) =>
  Date.parse(state.now) < Date.parse(state.until);
const untilError = { path: ['until'], error: 'until must be after now' };

const visibleNotice = z.strictObject({ title: titleText, body: bodyText });

export const currentMediaSchema = z
  .strictObject({
    /** New for every play, also when the same item repeats. */
    playId: z.uuid(),
    digest: sha256Digest,
    mimeType,
    durationMs: mediaDuration,
  })
  .refine((media) => isDurationAllowed(media.mimeType, media.durationMs), {
    path: ['durationMs'],
    error: 'A still lasts 10,000 ms',
  });

export const slateStateSchema = z.strictObject({
  mode: z.literal('slate'),
  ...commonFields,
  /** A slate has no content to hide. */
  until: z.null(),
  /** For diagnosis. Never displayed. */
  reason: z.enum([
    'untrusted-time',
    'no-valid-set',
    'lease-expired',
    'outside-hours',
  ]),
});

/** A priority notice replaces the full layout, so nothing else is visible. */
export const priorityStateSchema = z
  .strictObject({
    mode: z.literal('priority'),
    ...contentFields,
    notice: visibleNotice,
    media: z.null(),
    feeds: z.array(feedItemSchema).max(0),
  })
  .refine(hasTimeLeft, untilError);

export const normalStateSchema = z
  .strictObject({
    mode: z.literal('normal'),
    ...contentFields,
    /** Branding fills the region when there is no notice or media. */
    notice: visibleNotice.nullable(),
    media: currentMediaSchema.nullable(),
    feeds: z.array(feedItemSchema),
  })
  .refine(hasTimeLeft, untilError)
  .refine(
    ({ until, feeds }) =>
      feeds.every((feed) => Date.parse(until) <= Date.parse(feed.expiry)),
    { path: ['until'], error: 'until must not be after a feed expiry' },
  );

export const displayStateSchema = z.discriminatedUnion('mode', [
  slateStateSchema,
  priorityStateSchema,
  normalStateSchema,
]);

const playedMs = z.int().nonnegative().max(MAX_CLIP_DURATION_MS);

export const progressReportSchema = z
  .strictObject({
    /** State on screen, or null while the renderer shows its own slate. */
    sequence: z.int().positive().nullable(),
    playId: z.uuid().nullable(),
    playedMs,
  })
  .refine((report) => report.playId !== null || report.playedMs === 0, {
    path: ['playedMs'],
    error: 'Expected 0 without a play ID',
  })
  .refine((report) => report.sequence !== null || report.playId === null, {
    path: ['playId'],
    error: 'Expected null while the renderer shows its own slate',
  });

export const outcomeReportSchema = z.strictObject({
  playId: z.uuid(),
  outcome: z.enum(['completed', 'interrupted', 'failed']),
  playedMs,
});

export type CurrentMedia = z.infer<typeof currentMediaSchema>;
export type SlateState = z.infer<typeof slateStateSchema>;
export type PriorityState = z.infer<typeof priorityStateSchema>;
export type NormalState = z.infer<typeof normalStateSchema>;
export type DisplayState = z.infer<typeof displayStateSchema>;
export type ProgressReport = z.infer<typeof progressReportSchema>;
export type OutcomeReport = z.infer<typeof outcomeReportSchema>;
