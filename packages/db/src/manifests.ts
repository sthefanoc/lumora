import type { Transaction } from './context.ts';
import { Prisma } from './generated/client.ts';

/** What a new manifest must contain. */
export interface ManifestSlot {
  bindingId: string;
  generation: number;
}

export interface StoredManifest {
  bindingId: string;
  generation: number;
  schema: number;
  jws: string;
  /** SHA-256 of the payload bytes. */
  digest: Uint8Array;
  issuedAt: Date;
  validUntil: Date;
}

/**
 * Reserves the next generation of a screen, lets `create` sign a manifest for
 * it and stores the result. Null when the screen has no current device, which
 * leaves the counter unchanged. If `create` fails, roll the transaction back.
 *
 * For the compiler. Its database role needs EXECUTE on
 * `app.reserve_generation` and `app.store_manifest`. The caller must have
 * confirmed that its job belongs to the organization.
 */
export async function storeManifest(
  transaction: Transaction,
  screen: { organizationId: string; screenId: string },
  create: (slot: ManifestSlot) => Promise<StoredManifest>,
): Promise<ManifestSlot | null> {
  const { organizationId, screenId } = screen;
  const [reserved] = await transaction.$queryRaw<
    { bindingId: string; generation: bigint }[]
  >(Prisma.sql`
    SELECT binding_id AS "bindingId", generation
    FROM app.reserve_generation(${organizationId}::uuid, ${screenId}::uuid)`);
  if (!reserved) return null;
  const slot = {
    bindingId: reserved.bindingId,
    generation: Number(reserved.generation),
  };

  const manifest = await create(slot);
  if (
    manifest.bindingId !== slot.bindingId ||
    manifest.generation !== slot.generation
  ) {
    throw new Error('The manifest does not match its reserved generation');
  }
  const [result] = await transaction.$queryRaw<{ stored: boolean }[]>(
    Prisma.sql`SELECT app.store_manifest(
      ${organizationId}::uuid, ${screenId}::uuid, ${slot.bindingId}::uuid,
      ${slot.generation}::bigint, ${manifest.schema}::integer, ${manifest.jws},
      ${manifest.digest}::bytea, ${manifest.issuedAt}::timestamptz,
      ${manifest.validUntil}::timestamptz) AS stored`,
  );
  // The device was revoked or replaced while the manifest was created.
  if (!result?.stored) throw new Error('The binding is no longer current');
  return slot;
}
