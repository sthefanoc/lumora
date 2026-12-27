import type { Transaction } from './context.ts';
import { Prisma, type PrismaClient } from './generated/client.ts';

// Typed access to the restricted functions of decision 0007 for devices. The
// first five run before a device context can exist, each in its own statement.

export type BindingStatus = 'pending' | 'current' | 'revoked';

export type ClaimOutcome =
  | { outcome: 'claimed'; bindingId: string; expiresAt: Date }
  | { outcome: 'invalid' | 'key_in_use' };

/** Consumes a pairing code. */
export async function claimDevice(
  database: PrismaClient,
  input: { codeHash: Uint8Array; publicKey: Uint8Array },
): Promise<ClaimOutcome> {
  const [row] = await database.$queryRaw<ClaimOutcome[]>(Prisma.sql`
    SELECT outcome, binding_id AS "bindingId", binding_expires_at AS "expiresAt"
    FROM app.claim_device(${input.codeHash}::bytea, ${input.publicKey}::bytea)`);
  if (!row) throw new Error('claim_device returned no row');
  return row;
}

/** Returns the expiry, also for an unknown binding. */
export async function createChallenge(
  database: PrismaClient,
  input: { bindingId: string; nonceHash: Uint8Array },
): Promise<Date> {
  const [row] = await database.$queryRaw<{ expiresAt: Date }[]>(Prisma.sql`
    SELECT app.create_challenge(
      ${input.bindingId}::uuid, ${input.nonceHash}::bytea) AS "expiresAt"`);
  if (!row) throw new Error('create_challenge returned no row');
  return row.expiresAt;
}

export interface RedeemedChallenge {
  expiresAt: Date;
  publicKey: Uint8Array;
  /** `expired` is a pending binding that nobody confirmed in time. */
  status: BindingStatus | 'expired';
}

/** Consumes a nonce. Undefined when it is unknown, used or expired. */
export async function redeemChallenge(
  database: PrismaClient,
  input: { bindingId: string; nonceHash: Uint8Array },
): Promise<RedeemedChallenge | undefined> {
  const [row] = await database.$queryRaw<RedeemedChallenge[]>(Prisma.sql`
    SELECT challenge_expires_at AS "expiresAt", public_key AS "publicKey",
      binding_status AS status
    FROM app.redeem_challenge(
      ${input.bindingId}::uuid, ${input.nonceHash}::bytea)`);
  return row;
}

export type TokenOutcome =
  | { outcome: 'issued'; expiresAt: Date }
  | { outcome: 'limited'; retryAfterSeconds: number }
  | { outcome: 'not_current' };

/** Call it only after a valid signature. */
export async function issueDeviceToken(
  database: PrismaClient,
  input: { bindingId: string; tokenHash: Uint8Array; limitPerMinute: number },
): Promise<TokenOutcome> {
  const [row] = await database.$queryRaw<TokenOutcome[]>(Prisma.sql`
    SELECT outcome, token_expires_at AS "expiresAt",
      retry_after_seconds AS "retryAfterSeconds"
    FROM app.issue_device_token(${input.bindingId}::uuid,
      ${input.tokenHash}::bytea, ${input.limitPerMinute}::integer)`);
  if (!row) throw new Error('issue_device_token returned no row');
  return row;
}

export interface ResolvedDevice {
  organizationId: string;
  venueId: string;
  screenId: string;
  bindingId: string;
  status: BindingStatus;
}

/** Undefined for an unknown or expired token. */
export async function resolveDeviceToken(
  database: PrismaClient,
  tokenHash: Uint8Array,
): Promise<ResolvedDevice | undefined> {
  const [row] = await database.$queryRaw<ResolvedDevice[]>(Prisma.sql`
    SELECT organization_id AS "organizationId", venue_id AS "venueId",
      screen_id AS "screenId", binding_id AS "bindingId",
      binding_status AS status
    FROM app.resolve_device_token(${tokenHash}::bytea)`);
  return row;
}

// The remaining functions need the identity context of an operator.

export type RevocationOutcome =
  | { outcome: 'revoked'; organizationId: string }
  | { outcome: 'already_revoked' | 'unknown' };

export async function revokeBindingAsOperator(
  transaction: Transaction,
  input: { bindingId: string; reason: string },
): Promise<RevocationOutcome> {
  const [row] = await transaction.$queryRaw<RevocationOutcome[]>(Prisma.sql`
    SELECT outcome, organization_id AS "organizationId"
    FROM app.revoke_binding(${input.bindingId}::uuid, ${input.reason})`);
  if (!row) throw new Error('revoke_binding returned no row');
  return row;
}

export interface DeviceHealth {
  bindingId: string;
  organizationId: string;
  screenId: string;
  createdAt: Date;
  confirmedAt: Date;
  issuedGeneration: bigint;
  /** The remaining fields are null before the first heartbeat. */
  lastContactAt: Date | null;
  activeGeneration: bigint | null;
  stagedGeneration: bigint | null;
  highestAcceptedGeneration: bigint | null;
  supportedSchemas: number[] | null;
  queuedEvents: number | null;
  lostEvents: number | null;
  diagnostics: Prisma.JsonValue;
}

export function listDeviceHealth(
  transaction: Transaction,
  input: {
    organizationId: string | null;
    after: { createdAt: Date; id: string } | null;
    limit: number;
  },
): Promise<DeviceHealth[]> {
  const { organizationId, after, limit } = input;
  return transaction.$queryRaw<DeviceHealth[]>(Prisma.sql`
    SELECT binding_id AS "bindingId", organization_id AS "organizationId",
      screen_id AS "screenId", created_at AS "createdAt",
      confirmed_at AS "confirmedAt", last_contact_at AS "lastContactAt",
      issued_generation AS "issuedGeneration",
      active_generation AS "activeGeneration",
      staged_generation AS "stagedGeneration",
      highest_accepted_generation AS "highestAcceptedGeneration",
      supported_schemas AS "supportedSchemas",
      queued_events AS "queuedEvents", lost_events AS "lostEvents", diagnostics
    FROM app.list_device_health(
      ${organizationId}::uuid, ${after?.createdAt ?? null}::timestamptz,
      ${after?.id ?? null}::uuid, ${limit}::integer)`);
}
