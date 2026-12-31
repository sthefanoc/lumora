import { createHash } from 'node:crypto';
import { Prisma } from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, invalidField } from '../errors.ts';
import type { TenantScope } from '../tenancy.ts';

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

const responseSchema = z.object({ publicationId: z.uuid() });

/**
 * Runs `work` once for each actor and key, and remembers the publication that
 * it changed for 24 hours. A repeated request waits for the first one. A
 * request that failed left nothing behind, so it can be repeated.
 */
export async function once(
  scope: TenantScope,
  request: FastifyRequest,
  body: object,
  work: () => Promise<string>,
): Promise<string> {
  const { transaction, organizationId } = scope;
  const key = request.headers[IDEMPOTENCY_HEADER.toLowerCase()];
  if (key === undefined) throw invalidField(IDEMPOTENCY_HEADER, 'required');
  if (typeof key !== 'string' || !/^[\x21-\x7E]{1,255}$/.test(key)) {
    throw invalidField(IDEMPOTENCY_HEADER, 'invalid_value');
  }
  const actorId = await scope.actorId();
  const requestHash = createHash('sha256')
    .update(
      JSON.stringify([
        request.method,
        request.url,
        request.headers['if-match'] ?? null,
        body,
      ]),
    )
    .digest();

  // JSON separates the parts, because a key can contain any character.
  const lock = JSON.stringify(['request', organizationId, actorId, key]);
  await transaction.$executeRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`,
  );
  // The policy allows this for the caller's own expired keys only.
  await transaction.$executeRaw(Prisma.sql`
    DELETE FROM public.idempotency_keys
    WHERE organization_id = ${organizationId}::uuid
      AND actor_id = ${actorId}::uuid
      AND expires_at <= statement_timestamp()`);
  const earlier = await transaction.idempotencyKey.findFirst({
    where: { organizationId, actorId, key },
  });
  if (earlier) {
    if (!requestHash.equals(earlier.requestHash)) {
      throw new ApiError('idempotency_key_reused');
    }
    return responseSchema.parse(earlier.response).publicationId;
  }

  const publicationId = await work();
  await transaction.idempotencyKey.createMany({
    data: {
      organizationId,
      actorId,
      key,
      requestHash,
      response: { publicationId },
    },
  });
  return publicationId;
}
