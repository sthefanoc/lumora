import { MAX_CLIP_DURATION_MS } from '@lumora/contracts';
import { z } from 'zod';
import { issue } from '../errors.ts';
import { instant, uuid } from '../http.ts';

// Messages of a device with an access token, described in docs/device-api.md.

const count = z.int().min(0).max(2_147_483_647);
/** JSON numbers are exact up to 2^53 - 1, which z.int() also enforces. */
const generation = z.int().positive();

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
  }),
  /** Codes only. Messages could contain content. */
  errors: z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/)).max(50),
});

export const MAX_BATCH = 100;

/** Items are checked one by one, so one bad event does not block the rest. */
export const eventBatchSchema = z.strictObject({
  events: z.array(z.unknown()).min(1).max(MAX_BATCH),
});

export const playbackEventSchema = (bindingId: string) =>
  z.strictObject({
    /** The play ID. */
    id: uuid,
    bindingId: uuid.refine(
      (value) => value === bindingId,
      issue('binding_mismatch'),
    ),
    revisionId: uuid,
    startedAt: instant,
    playedMs: z.int().min(0).max(MAX_CLIP_DURATION_MS),
    outcome: z.enum(['completed', 'interrupted', 'failed']),
  });
