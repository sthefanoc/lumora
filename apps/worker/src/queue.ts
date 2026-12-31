import { setTimeout as delay } from 'node:timers/promises';
import {
  claimJob,
  LeaseLostError,
  postponeFailedJob,
  renewLease,
  withJob,
  type ClaimedJob,
  type JobKind,
  type PrismaClient,
} from '@lumora/db';
import { describeError, type Log } from './log.ts';

export interface Handler {
  /**
   * Does the work and ends the job with `finishJob` or `postponeJob`, in the
   * transaction that stores the result. It can run more than once for a job.
   * It stops when `signal` aborts. An error leads to another attempt.
   */
  run(job: ClaimedJob, signal: AbortSignal): Promise<void>;
  /** Ends a job whose attempts all failed or killed the worker. */
  giveUp(job: ClaimedJob): Promise<void>;
}

export interface QueueOptions {
  database: PrismaClient;
  handlers: Partial<Record<JobKind, Handler>>;
  log: Log;
}

export const MAX_ATTEMPTS = 5;
const POLL_MS = 1000;
/** A quarter of the lease, so that a lost renewal can be repeated. */
const RENEW_MS = 30 * 1000;

/** 30 seconds, then twice as long after every attempt. */
export const retryDelay = (attempt: number) =>
  30_000 * 2 ** Math.min(Math.max(attempt, 1) - 1, 7);

/** The worker is stopping. Not a failure of the job. */
class ShutdownError extends Error {}

/** Works on one due job. Returns false when there is none. */
export async function runNextJob(
  { database, handlers, log }: QueueOptions,
  shutdown: AbortSignal,
  renewMs = RENEW_MS,
): Promise<boolean> {
  const job = await claimJob(database, Object.keys(handlers) as JobKind[]);
  if (!job) return false;
  const handler = handlers[job.kind]!;
  const { id, kind, subjectId, attempt, organizationId } = job;
  const fields = { job: id, kind, subjectId, organizationId, attempt };
  const started = Date.now();

  const lost = new AbortController();
  const stop = new AbortController();
  const onShutdown = () => stop.abort(new ShutdownError());
  if (shutdown.aborted) onShutdown();
  shutdown.addEventListener('abort', onShutdown, { once: true });
  const renewal = setInterval(() => {
    withJob(database, job, (transaction) => renewLease(transaction, job)).catch(
      (error: unknown) => {
        if (error instanceof LeaseLostError) lost.abort(error);
        else
          log('warn', 'lease_not_renewed', {
            ...fields,
            ...describeError(error),
          });
      },
    );
  }, renewMs);

  try {
    if (attempt > MAX_ATTEMPTS) {
      log('error', 'job_given_up', fields);
      await handler.giveUp(job);
    } else {
      await handler.run(job, AbortSignal.any([lost.signal, stop.signal]));
      log('info', 'job_done', { ...fields, durationMs: Date.now() - started });
    }
  } catch (error) {
    if (error instanceof LeaseLostError) {
      // Another worker continues.
      log('warn', 'lease_lost', fields);
      return true;
    }
    const stopping = error instanceof ShutdownError;
    if (stopping) log('info', 'job_returned', fields);
    else log('error', 'job_failed', { ...fields, ...describeError(error) });
    await withJob(database, job, (transaction) =>
      postponeFailedJob(
        transaction,
        job,
        stopping
          ? { delayMs: 0, attempts: attempt - 1 }
          : { delayMs: retryDelay(attempt) },
      ),
    ).catch((failure: unknown) => {
      // The lease ends by itself, and the next claim counts the attempt.
      log('warn', 'job_not_postponed', {
        ...fields,
        ...describeError(failure),
      });
    });
  } finally {
    clearInterval(renewal);
    shutdown.removeEventListener('abort', onShutdown);
  }
  return true;
}

/** Works on one job after another until `shutdown` aborts. */
export async function runQueue(
  options: QueueOptions,
  shutdown: AbortSignal,
): Promise<void> {
  while (!shutdown.aborted) {
    let busy = false;
    try {
      busy = await runNextJob(options, shutdown);
    } catch (error) {
      options.log('error', 'queue_unavailable', describeError(error));
    }
    if (!busy) {
      await delay(POLL_MS, undefined, { signal: shutdown }).catch(() => {});
    }
  }
}
