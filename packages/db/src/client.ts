import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/client.ts';

export interface DatabaseOptions {
  /** Connection string of a login role that is a member of `lumora_api`. */
  url: string;
  maxConnections?: number;
}

/**
 * The runtime connection. Query it only through the functions in context.ts:
 * without a context, row policies return nothing and reject every write.
 */
export function createDatabase({
  url,
  maxConnections = 10,
}: DatabaseOptions): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, max: maxConnections }),
    // Messages of database errors can contain values. The caller logs codes.
    log: [],
    errorFormat: 'minimal',
  });
}

/**
 * Rejects a connection that could bypass row policies: a superuser, a role
 * with BYPASSRLS, the owner of the tables or a member of either.
 */
export async function assertRuntimeRole(database: PrismaClient): Promise<void> {
  const [role] = await database.$queryRaw<
    { runtime: boolean; privileged: boolean }[]
  >(Prisma.sql`
    SELECT
      pg_has_role(current_user, 'lumora_api', 'USAGE') AS runtime,
      EXISTS (
        SELECT FROM pg_roles r
        WHERE pg_has_role(current_user, r.oid, 'MEMBER')
          AND (r.rolsuper OR r.rolbypassrls OR r.rolname = 'lumora_functions'
            OR EXISTS (
              SELECT FROM pg_class c
              WHERE c.relowner = r.oid
                AND c.relnamespace = 'public'::regnamespace))
      ) AS privileged`);
  if (!role?.runtime || role.privileged) {
    throw new Error(
      'The database role must be a member of lumora_api without elevated privileges',
    );
  }
}
