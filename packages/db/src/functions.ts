import { Prisma } from './generated/client.ts';
import type { Transaction } from './context.ts';

// Typed access to the restricted functions of decision 0007 for people. All of
// them need the identity context.

export type InvitationOutcome =
  | { outcome: 'accepted'; organizationId: string; membershipId: string }
  | { outcome: 'invalid' | 'already_member' };

export async function acceptInvitation(
  transaction: Transaction,
  tokenHash: Uint8Array,
): Promise<InvitationOutcome> {
  const [row] = await transaction.$queryRaw<InvitationOutcome[]>(Prisma.sql`
    SELECT outcome,
      accepted_organization_id AS "organizationId",
      accepted_membership_id AS "membershipId"
    FROM app.accept_invitation(${tokenHash}::bytea)`);
  if (!row) throw new Error('accept_invitation returned no row');
  return row;
}

export interface CreatedOrganization {
  id: string;
  createdAt: Date;
  membershipId: string;
  invitationExpiresAt: Date;
}

export async function createOrganization(
  transaction: Transaction,
  input: { name: string; administratorName: string; tokenHash: Uint8Array },
): Promise<CreatedOrganization> {
  const [row] = await transaction.$queryRaw<CreatedOrganization[]>(Prisma.sql`
    SELECT organization_id AS id, created_at AS "createdAt",
      membership_id AS "membershipId",
      invitation_expires_at AS "invitationExpiresAt"
    FROM app.create_organization(
      ${input.name}, ${input.administratorName}, ${input.tokenHash}::bytea)`);
  if (!row) throw new Error('create_organization returned no row');
  return row;
}

export type ReissueOutcome =
  | { outcome: 'reissued'; membershipId: string; invitationExpiresAt: Date }
  | { outcome: 'unknown' | 'has_member' | 'not_expired' };

export async function reissueFirstInvitation(
  transaction: Transaction,
  input: { organizationId: string; tokenHash: Uint8Array },
): Promise<ReissueOutcome> {
  const [row] = await transaction.$queryRaw<ReissueOutcome[]>(Prisma.sql`
    SELECT outcome, membership_id AS "membershipId",
      invitation_expires_at AS "invitationExpiresAt"
    FROM app.reissue_first_invitation(
      ${input.organizationId}::uuid, ${input.tokenHash}::bytea)`);
  if (!row) throw new Error('reissue_first_invitation returned no row');
  return row;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  createdAt: Date;
}

export function listOrganizations(
  transaction: Transaction,
  input: { after: { createdAt: Date; id: string } | null; limit: number },
): Promise<OrganizationSummary[]> {
  const { after, limit } = input;
  return transaction.$queryRaw<OrganizationSummary[]>(Prisma.sql`
    SELECT id, name, created_at AS "createdAt"
    FROM app.list_organizations(
      ${after?.createdAt ?? null}::timestamptz, ${after?.id ?? null}::uuid,
      ${limit}::integer)`);
}

/** The database refused to remove the last active administrator. */
export function isLastAdministratorError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  const { driverAdapterError } = (error.meta ?? {}) as {
    driverAdapterError?: { cause?: { originalCode?: string } };
  };
  return driverAdapterError?.cause?.originalCode === 'LU001';
}
