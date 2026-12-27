import type { Access } from '@lumora/db';
import { ApiError } from './errors.ts';
import type { TenantScope } from './tenancy.ts';

/** Serializes changes, so each one sees the result of the one before. */
export async function lockMemberships({
  transaction,
  organizationId,
}: TenantScope): Promise<void> {
  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(
      hashtextextended('memberships ' || ${organizationId}::uuid::text, 0))`;
}

/**
 * Call it before creating something that is valid only while its author is an
 * administrator, such as an invitation or an operator grant. Otherwise a
 * simultaneous demotion could miss it, and a later promotion would revive it.
 */
export async function lockDelegation(scope: TenantScope): Promise<void> {
  await lockMemberships(scope);
  // The role can have changed while the request waited.
  const [row] = await scope.transaction.$queryRaw<{ access: Access | null }[]>`
    SELECT app.access() AS access`;
  if (!row?.access) throw new ApiError('not_found');
  if (row.access !== 'administrator') throw new ApiError('forbidden');
}
