import {
  finishJob,
  postponeFailedJob,
  postponeJob,
  storeManifest,
  withJob,
  type PrismaClient,
} from '@lumora/db';
import { signManifest, type ManifestKey } from '@lumora/signing';
import type { Handler } from '../queue.ts';
import { readSchedule, recordContents, recordRemovals } from './schedule.ts';

const HOUR_MS = 60 * 60 * 1000;

/**
 * Twice a day. The requirement is once, so one missed renewal leaves a screen
 * without a network at least 72 hours of its 96-hour lease.
 */
export const RENEWAL_MS = 12 * HOUR_MS;

export interface CompilerOptions {
  database: PrismaClient;
  key: ManifestKey;
  now?: () => Date;
}

/**
 * Creates the next manifest of one screen and makes the job due again for the
 * renewal of the lease. Everything happens in one transaction that holds the
 * lock on the job:
 *
 * - Two workers never compile the same screen at the same time.
 * - A crash leaves neither a used generation nor a lost change.
 * - A change that commits meanwhile makes the job due again (decision 0015).
 */
export function compileScreens({
  database,
  key,
  now = () => new Date(),
}: CompilerOptions): Handler {
  return {
    async run(job, signal) {
      signal.throwIfAborted();
      const { organizationId, subjectId: screenId } = job;
      await withJob(database, job, async (transaction) => {
        const { venueId, generation: last } =
          await transaction.screen.findFirstOrThrow({
            where: { organizationId, id: screenId },
            select: { venueId: true, generation: true },
          });
        const screen = { organizationId, venueId, screenId };
        const schedule = await readSchedule(transaction, screen, now());
        const slot = await storeManifest(transaction, screen, (reserved) =>
          signManifest({ ...schedule.content, ...reserved }, key),
        );
        if (slot) {
          await recordContents(transaction, screen, slot, schedule);
          await postponeJob(transaction, job, {
            delayMs: RENEWAL_MS,
            attempts: 0,
          });
        } else {
          // Without a device there is nothing to renew. The confirmation of the
          // next one creates the job again, with a higher generation.
          await recordRemovals(
            transaction,
            screen,
            Number(last ?? 0) + 1,
            schedule.publicationIds,
          );
          await finishJob(transaction, job);
        }
      });
    },
    /** The queue logs it as an error. The screen keeps its last manifest. */
    giveUp: (job) =>
      withJob(database, job, (transaction) =>
        postponeFailedJob(transaction, job, {
          delayMs: HOUR_MS,
          attempts: 0,
        }),
      ),
  };
}
