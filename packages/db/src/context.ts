import { JOB_TRANSACTION_MS } from './client.ts';
import { Prisma, type PrismaClient } from './generated/client.ts';

/** A person whose token the caller has verified. */
export interface Identity {
  issuer: string;
  subject: string;
}

export type Transaction = Prisma.TransactionClient;

/** Access to one organization, as confirmed by the database. */
export type Access = 'administrator' | 'editor' | 'operator';

interface ContextOptions {
  identity: Identity;
  /** Recorded by the audit entries of restricted functions. */
  requestId?: string;
}

/** Runs `work` with access to the caller's own records only. */
export function withIdentity<T>(
  database: PrismaClient,
  options: ContextOptions,
  work: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  return database.$transaction(async (transaction) => {
    await setContext(transaction, 'identity', options);
    return work(transaction);
  });
}

export type TenantResult<T> =
  { accessible: true; value: T } | { accessible: false };

/**
 * Runs `work` in one organization, through the caller's membership or, without
 * one, an active operator grant. The database confirms the access and checks
 * it again in every statement.
 */
export async function withOrganization<T>(
  database: PrismaClient,
  options: ContextOptions & { organizationId: string },
  work: (transaction: Transaction, access: Access) => Promise<T>,
): Promise<TenantResult<T>> {
  for (const context of ['member', 'grant'] as const) {
    const result = await database.$transaction(
      async (transaction): Promise<TenantResult<T>> => {
        await setContext(transaction, context, options);
        const [row] = await transaction.$queryRaw<{ access: Access | null }[]>(
          Prisma.sql`SELECT app.access() AS access`,
        );
        if (!row?.access) return { accessible: false };
        return { accessible: true, value: await work(transaction, row.access) };
      },
    );
    if (result.accessible) return result;
  }
  return { accessible: false };
}

/** Whether the caller can reach the organization, in short transactions. */
export async function hasAccess(
  database: PrismaClient,
  options: ContextOptions & { organizationId: string },
): Promise<boolean> {
  const { accessible } = await withOrganization(database, options, () =>
    Promise.resolve(),
  );
  return accessible;
}

/** A device with a resolved access token. */
export interface DeviceSession {
  tokenHash: Uint8Array;
  organizationId: string;
  venueId: string;
  screenId: string;
  bindingId: string;
}

/**
 * Runs `work` for one device. The database derives the binding from the token
 * in every statement and shows nothing once it is revoked. With `write`, a
 * revocation waits until the transaction ends. Not accessible when the binding
 * has ended.
 */
export function withDevice<T>(
  database: PrismaClient,
  { tokenHash, organizationId, bindingId }: DeviceSession,
  options: { write: boolean },
  work: (transaction: Transaction) => Promise<T>,
): Promise<TenantResult<T>> {
  return database.$transaction(async (transaction) => {
    await configure(transaction, {
      context: 'device',
      device_token: Buffer.from(tokenHash).toString('hex'),
    });
    const lock = options.write ? Prisma.sql`FOR NO KEY UPDATE` : Prisma.empty;
    const rows = await transaction.$queryRaw<unknown[]>(Prisma.sql`
      SELECT 1 FROM public.bindings
      WHERE organization_id = ${organizationId}::uuid
        AND id = ${bindingId}::uuid ${lock}`);
    if (rows.length === 0) return { accessible: false };
    return { accessible: true, value: await work(transaction) };
  });
}

/** A job that `claimJob` leased to this worker. */
export interface JobLease {
  organizationId: string;
  id: string;
  leaseToken: string;
}

/** Another worker may have the job now, so nothing more may be written. */
export class LeaseLostError extends Error {
  constructor() {
    super('The lease of the job has ended');
    this.name = 'LeaseLostError';
  }
}

/**
 * Runs `work` in the organization of a leased job. The database derives the
 * organization from the lease in every statement. The lock on the job keeps
 * other workers from claiming it until the transaction ends, so a result is
 * stored either under a valid lease or not at all. Changes of a schedule wait
 * for the lock, so the transaction must be short.
 */
export function withJob<T>(
  database: PrismaClient,
  { organizationId, id, leaseToken }: JobLease,
  work: (transaction: Transaction) => Promise<T>,
): Promise<T> {
  return database.$transaction(
    async (transaction) => {
      await configure(transaction, {
        context: 'worker',
        organization_id: organizationId,
        job_id: id,
        lease_token: leaseToken,
      });
      // The columns are compared again after waiting for a lock.
      const rows = await transaction.$queryRaw<unknown[]>(Prisma.sql`
      SELECT 1 FROM public.jobs
      WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid
        AND lease_token = ${leaseToken}::uuid
        AND leased_until > statement_timestamp()
      FOR UPDATE`);
      if (rows.length === 0) throw new LeaseLostError();
      return withinLimit(work(transaction));
    },
    { timeout: JOB_TRANSACTION_MS },
  );
}

/** Prisma rolls back in time, but waits for work that never ends. */
async function withinLimit<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('The transaction of the job took too long')),
      JOB_TRANSACTION_MS,
    );
  });
  try {
    return await Promise.race([work, limit]);
  } finally {
    clearTimeout(timer);
  }
}

function setContext(
  transaction: Transaction,
  context: 'identity' | 'member' | 'grant',
  options: ContextOptions & { organizationId?: string },
): Promise<void> {
  return configure(transaction, {
    context,
    issuer: options.identity.issuer,
    subject: options.identity.subject,
    organization_id: options.organizationId ?? '',
    request_id: options.requestId ?? '',
  });
}

/** The settings end with the transaction, so a pooled connection is clean. */
async function configure(
  transaction: Transaction,
  settings: Record<string, string>,
): Promise<void> {
  const calls = Object.entries(settings).map(
    ([name, value]) =>
      Prisma.sql`set_config(${`lumora.${name}`}, ${value}, true)`,
  );
  await transaction.$executeRaw(Prisma.sql`SELECT ${Prisma.join(calls)}`);
}
