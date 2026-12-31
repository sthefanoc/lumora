import { LeaseLostError, type JobLease, type Transaction } from './context.ts';
import { Prisma, type PrismaClient } from './generated/client.ts';

/** Later tasks add their kinds here. */
export type JobKind = 'asset.process' | 'asset.clean' | 'screen.compile';

export interface ClaimedJob extends JobLease {
  kind: JobKind;
  /** The record to work on, such as an asset or a screen. */
  subjectId: string;
  /** 1 for the first attempt. A worker that crashed used an attempt as well. */
  attempt: number;
}

/**
 * Leases the oldest due job of these kinds for two minutes, or returns null.
 * It is the only way for the worker to learn about an organization.
 */
export async function claimJob(
  database: PrismaClient,
  kinds: readonly JobKind[],
): Promise<ClaimedJob | null> {
  const [job] = await database.$queryRaw<ClaimedJob[]>(Prisma.sql`
    SELECT organization_id AS "organizationId", id, kind,
      subject_id AS "subjectId", attempt, lease_token AS "leaseToken"
    FROM app.claim_job(${[...kinds]}::text[])`);
  return job ?? null;
}

// The lease can also end inside a transaction. The policies then hide the job,
// and the error undoes everything the transaction stored.
const requireChange = (count: number) => {
  if (count === 0) throw new LeaseLostError();
};

const thisJob = ({ organizationId, id }: JobLease) => ({ organizationId, id });

/** Extends the lease to two minutes from now. */
export async function renewLease(
  transaction: Transaction,
  job: JobLease,
): Promise<void> {
  const count = await transaction.$executeRaw(Prisma.sql`
    UPDATE public.jobs SET leased_until = statement_timestamp() + interval '2 minutes'
    WHERE organization_id = ${job.organizationId}::uuid AND id = ${job.id}::uuid`);
  requireChange(count);
}

/** Call it in the transaction that stores the result. */
export async function finishJob(
  transaction: Transaction,
  job: JobLease,
): Promise<void> {
  const { count } = await transaction.job.deleteMany({ where: thisJob(job) });
  requireChange(count);
}

/** Ends the lease and makes the job available after a delay. */
export async function postponeJob(
  transaction: Transaction,
  job: JobLease,
  options: { delayMs: number; attempts?: number },
): Promise<void> {
  const { count } = await transaction.job.updateMany({
    where: thisJob(job),
    data: {
      runAt: new Date(Date.now() + options.delayMs),
      leaseToken: null,
      leasedUntil: null,
      ...(options.attempts !== undefined && { attempts: options.attempts }),
    },
  });
  requireChange(count);
}
