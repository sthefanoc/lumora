import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/client.ts';

/** Group roles of the services. A login role is a member of exactly one. */
export type RuntimeRole = 'lumora_api' | 'lumora_worker';

/** Total time of a transaction of a job, enforced by the worker itself. */
export const JOB_TRANSACTION_MS = 2000;

/**
 * Limits in milliseconds that PostgreSQL enforces, also when the process hangs
 * or its host is gone. A stalled worker holds a job for at most
 * JOB_TRANSACTION_MS and one worker limit. The API waits longer than that for
 * a lock, so a change survives a stalled worker, but not longer than the five
 * seconds that Prisma gives a transaction.
 */
export const TIMEOUTS: Record<
  RuntimeRole,
  { statement: number; lock: number; idleInTransaction: number }
> = {
  lumora_api: { statement: 4500, lock: 4000, idleInTransaction: 2000 },
  lumora_worker: { statement: 1500, lock: 1500, idleInTransaction: 1500 },
};

export interface DatabaseOptions {
  /** The service that connects. It decides the time limits. */
  role: RuntimeRole;
  /** Connection string of a login role that is a member of a runtime role. */
  url: string;
  maxConnections?: number;
}

/**
 * The runtime connection. Query it only through the functions in context.ts:
 * without a context, row policies return nothing and reject every write.
 */
export function createDatabase({
  role,
  url,
  maxConnections = 10,
}: DatabaseOptions): PrismaClient {
  const { statement, lock, idleInTransaction } = TIMEOUTS[role];
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url,
      max: maxConnections,
      statement_timeout: statement,
      lock_timeout: lock,
      idle_in_transaction_session_timeout: idleInTransaction,
    }),
    // Messages of database errors can contain values. The caller logs codes.
    log: [],
    errorFormat: 'minimal',
  });
}

/**
 * Rejects a connection that could bypass row policies: a superuser, a role
 * with BYPASSRLS, the owner of the tables, the other service or a member of any.
 */
export async function assertRuntimeRole(
  database: PrismaClient,
  runtimeRole: RuntimeRole,
): Promise<void> {
  const otherRole =
    runtimeRole === 'lumora_api' ? 'lumora_worker' : 'lumora_api';
  const [role] = await database.$queryRaw<
    { runtime: boolean; privileged: boolean }[]
  >(Prisma.sql`
    SELECT
      pg_has_role(current_user, ${runtimeRole}, 'USAGE') AS runtime,
      EXISTS (
        SELECT FROM pg_roles r
        WHERE pg_has_role(current_user, r.oid, 'MEMBER')
          AND (r.rolsuper OR r.rolbypassrls OR r.rolname IN ('lumora_functions', ${otherRole})
            OR EXISTS (
              SELECT FROM pg_class c
              WHERE c.relowner = r.oid
                AND c.relnamespace = 'public'::regnamespace))
      ) AS privileged`);
  if (!role?.runtime || role.privileged) {
    throw new Error(
      `The database role must be a member of ${runtimeRole} without elevated privileges`,
    );
  }
}
