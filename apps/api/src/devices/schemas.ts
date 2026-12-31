import { MAX_BATCH, playbackEventSchema } from '@lumora/contracts';
import { z } from 'zod';
import { issue } from '../errors.ts';

/** Items are checked one by one, so one bad event does not block the rest. */
export const eventBatchSchema = z.strictObject({
  events: z.array(z.unknown()).min(1).max(MAX_BATCH),
});

export const ownEventSchema = (bindingId: string) =>
  playbackEventSchema.extend({
    bindingId: playbackEventSchema.shape.bindingId.refine(
      (value) => value === bindingId,
      issue('binding_mismatch'),
    ),
  });
