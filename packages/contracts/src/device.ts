import { z } from 'zod';
import { MAX_CLIP_DURATION_MS } from './common.ts';

/**
 * Messages between a player and the API. docs/device-api.md has the rules.
 *
 * Schemas of requests turn times into `Date`. The player sends the input form.
 */

/** Lowercase, like the database prints it, so equal IDs are equal strings. */
export const uuid = z.uuid().transform((value) => value.toLowerCase());

/** An instant with `Z` or an offset, as required by decision 0004. */
export const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .refine((value) => {
    // The database and the JSON format do not cover every year of a Date.
    const year = value.getUTCFullYear();
    return year >= 1970 && year <= 9999;
  });

const count = z.int().min(0).max(2_147_483_647);
/** JSON numbers are exact up to 2^53 - 1, which z.int() also enforces. */
const generation = z.int().positive();

/** Gaps in one heartbeat, and the most that a player keeps. */
export const MAX_GAPS = 100;

export const heartbeatSchema = z.strictObject({
  /** Wall clock of the device when it sent the heartbeat. */
  sentAt: instant,
  clock: z.strictObject({
    trusted: z.boolean(),
    /** What the trust rests on (decision 0004). */
    source: z.enum(['synchronized', 'rtc', 'none']),
  }),
  softwareVersion: z.string().regex(/^[\w.+-]{1,64}$/),
  supportedSchemas: z.array(z.int().min(1).max(1000)).min(1).max(20),
  /** The active set, or null while there is none. */
  active: z
    .strictObject({ generation, activatedAt: instant.nullable() })
    .nullable(),
  stagedGeneration: generation.nullable(),
  /** 0 before the first accepted manifest. */
  highestAcceptedGeneration: z.int().min(0),
  renderer: z.strictObject({
    /** Latest frame progress, or null since the agent started. */
    lastProgressAt: instant.nullable(),
  }),
  disk: z.strictObject({
    totalBytes: z.int().min(0),
    freeBytes: z.int().min(0),
  }),
  /** Null when the hardware has no sensor. */
  temperatureCelsius: z.number().min(-100).max(200).nullable(),
  events: z.strictObject({
    queued: count,
    /** Total that the player had to drop since it was paired. */
    lost: z
      .strictObject({ count: count.min(1), from: instant, to: instant })
      .refine(({ from, to }) => from <= to, { path: ['to'] })
      .nullable(),
    /**
     * Times without a trustworthy record, where an unknown number of plays may
     * be missing. The player repeats each one until a heartbeat succeeds.
     */
    gaps: z
      .array(
        z
          .strictObject({
            /** Null when the start is unknown. */
            from: instant.nullable(),
            to: instant,
            reason: z
              .enum(['write-failed', 'stopped', 'no-saved-time'])
              .nullable(),
          })
          .refine(({ from, to }) => from === null || from < to, {
            path: ['to'],
          }),
      )
      .max(MAX_GAPS),
  }),
  /** Codes only. Messages could contain content. */
  errors: z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)).max(50),
});

export type HeartbeatReport = z.input<typeof heartbeatSchema>;

/** Events in one upload. */
export const MAX_BATCH = 100;

export const playbackEventSchema = z.strictObject({
  /** The play ID. */
  id: uuid,
  bindingId: uuid,
  revisionId: uuid,
  startedAt: instant,
  playedMs: z.int().min(0).max(MAX_CLIP_DURATION_MS),
  outcome: z.enum(['completed', 'interrupted', 'failed']),
});

export type PlaybackEventReport = z.input<typeof playbackEventSchema>;

// Answers. A player ignores fields that it does not know, so that the API can
// add some.

const time = z.iso.datetime({ offset: true });

export const claimAnswerSchema = z.object({
  bindingId: z.uuid(),
  expiresAt: time,
});

export const challengeAnswerSchema = z.object({
  nonce: z.string().regex(/^[\w-]{43}$/),
  expiresAt: time,
});

export const tokenAnswerSchema = z.object({
  accessToken: z.string().regex(/^[\w-]{1,512}$/),
});

export const downloadAnswerSchema = z.object({ url: z.url() });

export const heartbeatAnswerSchema = z.object({
  id: z.uuid(),
  serverTime: time,
});

export const eventBatchAnswerSchema = z.object({
  acknowledged: z.array(z.string()).max(MAX_BATCH),
  errors: z
    .array(z.object({ index: z.int().min(0), id: z.string().nullable() }))
    .max(MAX_BATCH),
});

export const errorAnswerSchema = z.object({ code: z.string() });
