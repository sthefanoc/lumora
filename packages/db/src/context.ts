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

/** The settings end with the transaction, so a pooled connection is clean. */
async function setContext(
  transaction: Transaction,
  context: 'identity' | 'member' | 'grant',
  options: ContextOptions & { organizationId?: string },
): Promise<void> {
  const { issuer, subject } = options.identity;
  await transaction.$executeRaw(Prisma.sql`
    SELECT
      set_config('lumora.context', ${context}, true),
      set_config('lumora.issuer', ${issuer}, true),
      set_config('lumora.subject', ${subject}, true),
      set_config('lumora.organization_id', ${options.organizationId ?? ''}, true),
      set_config('lumora.request_id', ${options.requestId ?? ''}, true)`);
}
