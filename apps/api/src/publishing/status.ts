import { Prisma } from '@lumora/db';
import type { TenantScope } from '../tenancy.ts';

export type DeliveryStatus =
  'pending' | 'downloaded' | 'active' | 'expired' | 'failed';

/** What the service knows about one screen of a publication. */
export interface TargetFacts {
  screenId: string;
  /** Generations with the publication: [first, removed). */
  firstGeneration: number | null;
  removedGeneration: number | null;
  /** Whether the screen has a confirmed device that is not revoked. */
  hasDevice: boolean;
  // From the last heartbeat of that device.
  receivedAt: Date | null;
  stagedGeneration: number | null;
  errors: string[];
  /** The active generation, if this device really received it. */
  activeGeneration: number | null;
  activeValidUntil: Date | null;
  activatedAt: Date | null;
  /** When the device could first receive the publication, or its removal. */
  availableSince: Date | null;
  removalAvailableSince: Date | null;
  /** End of the last lease with the publication, on any device. */
  leaseEndsAt: Date | null;
}

interface Publication {
  /** The end of the interval or of the usage rights, if earlier. */
  endsAt: Date;
  /** When it was withdrawn or replaced. */
  endedAt: Date | null;
}

/**
 * Derives the status of one screen. Only a heartbeat makes it `downloaded`,
 * `active` or `failed`. `expired` follows from the clock, so a client shows the
 * last contact beside it (decision 0006).
 */
export function describeTarget(
  facts: TargetFacts,
  { endsAt, endedAt }: Publication,
  now: Date,
) {
  const { firstGeneration: first, removedGeneration: removed } = facts;
  const { activeGeneration: active, stagedGeneration: staged } = facts;
  const contains = (generation: number | null) =>
    generation !== null &&
    first !== null &&
    generation >= first &&
    (removed === null || generation < removed);
  const isPast = (time: Date | null) => time !== null && time <= now;
  const failure = (since: Date | null) =>
    since !== null && facts.receivedAt !== null && facts.receivedAt > since
      ? (facts.errors[0] ?? null)
      : null;
  /** It never reached a manifest, or the player confirmed its removal. */
  const isRemoved =
    endedAt !== null &&
    (first === null ||
      (removed !== null && active !== null && active >= removed));

  const delivery = (): [DeliveryStatus, string | null] => {
    if (isPast(endsAt) || isRemoved) return ['expired', null];
    if (contains(active)) {
      return isPast(facts.activeValidUntil)
        ? ['expired', 'lease_expired']
        : ['active', null];
    }
    if (!facts.hasDevice) return ['pending', 'no_device'];
    const error = failure(facts.availableSince);
    if (error !== null) return ['failed', error];
    return [contains(staged) ? 'downloaded' : 'pending', null];
  };

  const removal = (): [DeliveryStatus, string | null] => {
    if (isRemoved) return ['active', null];
    if (isPast(endsAt) || isPast(facts.leaseEndsAt)) return ['expired', null];
    if (!facts.hasDevice) return ['pending', 'no_device'];
    const error = failure(facts.removalAvailableSince);
    if (error !== null) return ['failed', error];
    const isStaged = staged !== null && removed !== null && staged >= removed;
    return [isStaged ? 'downloaded' : 'pending', null];
  };

  const [status, deliveryError] = delivery();
  const [removalStatus, removalError] =
    endedAt === null ? [null, null] : removal();
  return {
    screenId: facts.screenId,
    status,
    /**
     * Progress of the replacement without the publication, once it was
     * withdrawn or replaced. The screen can show it until this is `active` or
     * `expired`.
     */
    removalStatus,
    /** A stable code, or null. */
    error: endedAt === null ? deliveryError : removalError,
    lastContactAt: facts.receivedAt,
    /** When the player activated the generation that it shows now. */
    activatedAt: contains(active) ? facts.activatedAt : null,
    /** The latest time at which an unreachable screen can still show it. */
    leaseEndsAt: facts.leaseEndsAt,
  };
}

export type Target = ReturnType<typeof describeTarget>;

type Row = Omit<
  TargetFacts,
  | 'firstGeneration'
  | 'removedGeneration'
  | 'stagedGeneration'
  | 'activeGeneration'
> & {
  firstGeneration: bigint | null;
  removedGeneration: bigint | null;
  stagedGeneration: bigint | null;
  activeGeneration: bigint | null;
};

const toNumber = (value: bigint | null) =>
  value === null ? null : Number(value);

/** Reads the facts for every screen of a publication. */
export async function readTargets(
  { transaction, organizationId }: TenantScope,
  publicationId: string,
): Promise<TargetFacts[]> {
  const rows = await transaction.$queryRaw<Row[]>(Prisma.sql`
    SELECT t.screen_id AS "screenId",
      t.first_generation AS "firstGeneration",
      t.removed_generation AS "removedGeneration",
      b.id IS NOT NULL AS "hasDevice",
      h.received_at AS "receivedAt",
      h.staged_generation AS "stagedGeneration",
      coalesce(h.errors, '[]') AS errors,
      active.generation AS "activeGeneration",
      active.valid_until AS "activeValidUntil",
      active.activated_at AS "activatedAt",
      own.available AS "availableSince",
      own.removal_available AS "removalAvailableSince",
      lease.ends_at AS "leaseEndsAt"
    FROM public.publication_targets t
    LEFT JOIN public.bindings b
      ON b.organization_id = t.organization_id AND b.screen_id = t.screen_id
      AND b.status = 'current'
    LEFT JOIN LATERAL (
      SELECT received_at, active_generation, staged_generation,
        diagnostics -> 'errors' AS errors
      FROM public.heartbeats
      WHERE organization_id = b.organization_id AND binding_id = b.id
      ORDER BY received_at DESC, id DESC LIMIT 1
    ) h ON true
    LEFT JOIN public.manifests active
      ON active.organization_id = t.organization_id
      AND active.screen_id = t.screen_id
      AND active.binding_id = b.id
      AND active.generation = h.active_generation
    LEFT JOIN LATERAL (
      SELECT min(created_at) FILTER (WHERE t.removed_generation IS NULL
          OR generation < t.removed_generation) AS available,
        min(created_at) FILTER (
          WHERE generation >= t.removed_generation) AS removal_available
      FROM public.manifests
      WHERE organization_id = b.organization_id AND binding_id = b.id
        AND generation >= t.first_generation
    ) own ON true
    LEFT JOIN LATERAL (
      SELECT max(valid_until) AS ends_at FROM public.manifests
      WHERE organization_id = t.organization_id AND screen_id = t.screen_id
        AND generation >= t.first_generation
        AND (t.removed_generation IS NULL
          OR generation < t.removed_generation)
    ) lease ON true
    WHERE t.organization_id = ${organizationId}::uuid
      AND t.publication_id = ${publicationId}::uuid
    ORDER BY t.screen_id`);
  return rows.map((row) => ({
    ...row,
    firstGeneration: toNumber(row.firstGeneration),
    removedGeneration: toNumber(row.removedGeneration),
    stagedGeneration: toNumber(row.stagedGeneration),
    activeGeneration: toNumber(row.activeGeneration),
  }));
}
