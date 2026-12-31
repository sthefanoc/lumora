import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  Prisma,
  revokeBindingAsOperator,
  type RevocationOutcome,
} from '@lumora/db';
import { keyFingerprint } from '@lumora/signing';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, invalidField } from '../errors.ts';
import {
  afterCursor,
  idPipe,
  oldestFirst,
  pageSchema,
  SchemaPipe,
  toPage,
} from '../http.ts';
import { requireOperator } from '../routes/organizations.ts';
import { findScreen } from '../routes/screens.ts';
import { logDenial, Tenancy, type TenantScope } from '../tenancy.ts';
import { createPairingCode, hashSecret } from './secrets.ts';

const confirmSchema = z.strictObject({ fingerprint: z.string().max(100) });
/** Codes instead of text, so the audit history holds no authored content. */
const revokeSchema = z.strictObject({
  reason: z.enum(['lost', 'compromised', 'retired', 'other']),
});

type Binding = Prisma.BindingGetPayload<object>;

interface Contact {
  bindingId: string;
  receivedAt: Date;
  queuedEvents: number;
}

const isExpired = ({ status, expiresAt }: Binding) =>
  status === 'pending' && expiresAt <= new Date();

const present = (binding: Binding, contact?: Contact) => ({
  id: binding.id,
  screenId: binding.screenId,
  /** `expired` when nobody confirmed the device within an hour. */
  status: isExpired(binding) ? 'expired' : binding.status,
  fingerprint: keyFingerprint(binding.publicKey),
  createdAt: binding.createdAt,
  /** End of the time to confirm a pending binding. */
  expiresAt: binding.status === 'pending' ? binding.expiresAt : null,
  confirmedAt: binding.confirmedAt,
  revokedAt: binding.revokedAt,
  revocationReason: binding.revocationReason,
  // A replacement loses the queued events of the current device.
  lastContactAt: contact?.receivedAt ?? null,
  queuedEvents: contact?.queuedEvents ?? null,
});

@Controller()
export class BindingsController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Post('screens/:id/pairings')
  pair(@Req() request: FastifyRequest, @Param('id', idPipe) screenId: string) {
    return this.#tenancy.organization(request, async (scope) => {
      const { venueId } = await findScreen(scope, screenId);
      scope.requireAdministrator();
      const code = createPairingCode();
      const codeHash = hashSecret(code);
      const [pairing] = await scope.transaction.$queryRaw<
        { expiresAt: Date }[]
      >(Prisma.sql`
        INSERT INTO public.pairings
          (organization_id, venue_id, screen_id, code_hash)
        VALUES (${scope.organizationId}::uuid, ${venueId}::uuid,
          ${screenId}::uuid, ${codeHash}::bytea)
        ON CONFLICT (organization_id, screen_id) DO UPDATE
        SET code_hash = ${codeHash}::bytea, created_at = DEFAULT,
          expires_at = DEFAULT
        RETURNING expires_at AS "expiresAt"`);
      await scope.audit({
        action: 'pairing.created',
        targetType: 'screen',
        targetId: screenId,
        details: { venueId },
      });
      return { code, expiresAt: pairing?.expiresAt };
    });
  }

  @Get('screens/:id/bindings')
  list(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) screenId: string,
    @Query(new SchemaPipe(pageSchema)) page: z.infer<typeof pageSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      await findScreen(scope, screenId);
      const rows = await scope.transaction.binding.findMany({
        where: {
          organizationId: scope.organizationId,
          screenId,
          ...afterCursor(page.cursor),
        },
        orderBy: oldestFirst,
        take: page.limit + 1,
      });
      const contacts = await findContacts(scope, rows);
      return toPage(
        rows,
        page.limit,
        (row) => row,
        (row) => present(row, contacts.get(row.id)),
      );
    });
  }

  @Post('bindings/:id/confirm')
  @HttpCode(200)
  confirm(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(confirmSchema)) input: z.infer<typeof confirmSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const { transaction, organizationId } = scope;
      const { screenId, venueId, publicKey } = await findBinding(scope, id);
      scope.requireAdministrator();
      if (
        withoutSeparators(input.fingerprint) !==
        withoutSeparators(keyFingerprint(publicKey))
      ) {
        throw invalidField('fingerprint', 'fingerprint_mismatch');
      }

      // Two confirmations for one screen follow each other.
      await transaction.$executeRaw(Prisma.sql`
        SELECT pg_advisory_xact_lock(
          hashtextextended('bindings ' || ${screenId}, 0))`);
      const replaced = await transaction.$queryRaw<{ id: string }[]>(Prisma.sql`
        UPDATE public.bindings
        SET status = 'revoked', revoked_at = clock_timestamp(),
          revocation_reason = 'replaced'
        WHERE organization_id = ${organizationId}::uuid
          AND screen_id = ${screenId}::uuid AND id <> ${id}::uuid
          AND status <> 'revoked'
        RETURNING id`);
      const confirmed = await transaction.$executeRaw(Prisma.sql`
        UPDATE public.bindings
        SET status = 'current', confirmed_at = clock_timestamp()
        WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid
          AND status = 'pending' AND expires_at > clock_timestamp()`);
      // The error also undoes the revocations above.
      if (confirmed === 0) throw new ApiError('binding_not_pending');

      for (const previous of replaced) {
        await scope.audit({
          action: 'binding.revoked',
          targetType: 'binding',
          targetId: previous.id,
          details: { venueId, screenId, reason: 'replaced' },
        });
      }
      await scope.audit({
        action: 'binding.confirmed',
        targetType: 'binding',
        targetId: id,
        details: { venueId, screenId },
      });
      return present(await findBinding(scope, id));
    });
  }

  /** For administrators of the organization and for platform operators. */
  @Post('bindings/:id/revoke')
  @HttpCode(200)
  async revoke(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(revokeSchema))
    { reason }: z.infer<typeof revokeSchema>,
  ) {
    const result = await this.#revokeAsOperator(request, id, reason);
    if (result) return { id, status: 'revoked' };

    return this.#tenancy.organization(
      request,
      async (scope) => {
        const { screenId, venueId } = await findBinding(scope, id);
        scope.requireAdministrator();
        const count = await scope.transaction.$executeRaw(Prisma.sql`
        UPDATE public.bindings
        SET status = 'revoked', revoked_at = clock_timestamp(),
          revocation_reason = ${reason}
        WHERE organization_id = ${scope.organizationId}::uuid
          AND id = ${id}::uuid AND status <> 'revoked'`);
        // A repeated request changes nothing and succeeds.
        if (count > 0) {
          await scope.audit({
            action: 'binding.revoked',
            targetType: 'binding',
            targetId: id,
            details: { venueId, screenId, reason },
          });
        }
        return { id, status: 'revoked' };
      },
      { urgent: true },
    );
  }

  /** Undefined when the caller is not an operator. */
  #revokeAsOperator(
    request: FastifyRequest,
    bindingId: string,
    reason: string,
  ): Promise<RevocationOutcome | undefined> {
    return this.#tenancy.identity(
      request,
      async (scope) => {
        const operator = await scope.transaction.platformOperator.findFirst({
          select: { id: true },
        });
        if (!operator) return undefined;
        const operatorId = await requireOperator(scope, request);
        const result = await revokeBindingAsOperator(scope.transaction, {
          bindingId,
          reason,
        });
        if (result.outcome === 'unknown') {
          const error = new ApiError('not_found');
          logDenial(request, error, {
            operatorId,
            organizationId: null,
            grantId: null,
          });
          throw error;
        }
        if (result.outcome === 'revoked') {
          scope.logRecorded({
            organizationId: result.organizationId,
            actorOperatorId: operatorId,
            action: 'binding.revoked',
            targetType: 'binding',
            targetId: bindingId,
            details: { reason },
          });
        }
        return result;
      },
      { urgent: true },
    );
  }
}

const withoutSeparators = (fingerprint: string) =>
  fingerprint.toLowerCase().replace(/[\s:-]/g, '');

async function findBinding(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Binding> {
  const binding = await transaction.binding.findFirst({
    where: { organizationId, id },
  });
  if (!binding) throw new ApiError('not_found');
  return binding;
}

/** The latest heartbeat of each binding. */
async function findContacts(
  { transaction, organizationId }: TenantScope,
  bindings: { id: string }[],
): Promise<Map<string, Contact>> {
  const rows = await transaction.$queryRaw<Contact[]>(Prisma.sql`
    SELECT h.binding_id AS "bindingId", h.received_at AS "receivedAt",
      h.queued_events AS "queuedEvents"
    FROM unnest(${bindings.map(({ id }) => id)}::uuid[]) AS b (id)
    CROSS JOIN LATERAL (
      SELECT * FROM public.heartbeats latest
      WHERE latest.organization_id = ${organizationId}::uuid
        AND latest.binding_id = b.id
      ORDER BY latest.received_at DESC LIMIT 1) h`);
  return new Map(rows.map((row) => [row.bindingId, row]));
}
