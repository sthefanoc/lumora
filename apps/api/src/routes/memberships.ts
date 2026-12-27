import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { isLastAdministratorError, type Access, type Prisma } from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { ApiError, invalidField } from '../errors.ts';
import {
  afterCursor,
  atLeastOneField,
  idPipe,
  line,
  oldestFirst,
  pageSchema,
  SchemaPipe,
  toPage,
  uniqueIds,
} from '../http.ts';
import { createInvitationToken, invitationLink } from '../invitations.ts';
import { Tenancy, type TenantScope } from '../tenancy.ts';
import { CONFIG } from '../tokens.ts';

const role = z.enum(['administrator', 'editor']);

const createSchema = z.strictObject({
  name: line(100),
  role,
  venueIds: uniqueIds.default([]),
});

const updateSchema = z
  .strictObject({ role: role.optional(), venueIds: uniqueIds.optional() })
  .refine(atLeastOneField);

const fields = {
  venues: { select: { venueId: true } },
  invitation: { select: { expiresAt: true } },
} satisfies Prisma.MembershipInclude;

type Membership = Prisma.MembershipGetPayload<{ include: typeof fields }>;

const present = (membership: Membership) => ({
  id: membership.id,
  userId: membership.userId,
  name: membership.name,
  role: membership.role,
  venueIds: assignedVenueIds(membership),
  /** Membership of the inviter while the invitation is open. */
  invitedBy: membership.invitedBy,
  status: membership.userId === null ? 'invited' : 'active',
  invitationExpiresAt: membership.invitation?.expiresAt ?? null,
  createdAt: membership.createdAt,
});

/** For administrators. An operator with a grant can read. */
@Controller('memberships')
export class MembershipsController {
  readonly #tenancy: Tenancy;
  readonly #config: Config;

  constructor(
    @Inject(Tenancy) tenancy: Tenancy,
    @Inject(CONFIG) config: Config,
  ) {
    this.#tenancy = tenancy;
    this.#config = config;
  }

  @Get()
  list(
    @Req() request: FastifyRequest,
    @Query(new SchemaPipe(pageSchema)) page: z.infer<typeof pageSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireFullRead();
      const rows = await scope.transaction.membership.findMany({
        where: {
          organizationId: scope.organizationId,
          ...afterCursor(page.cursor),
        },
        include: fields,
        orderBy: oldestFirst,
        take: page.limit + 1,
      });
      return toPage(rows, page.limit, (row) => row, present);
    });
  }

  @Post()
  create(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(createSchema)) input: z.infer<typeof createSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireAdministrator();
      // Otherwise a simultaneous demotion of the caller could miss this
      // invitation, and a later promotion would make it valid again.
      await lockMemberships(scope);
      await confirmAdministrator(scope);
      const { transaction, organizationId } = scope;
      const { id: membershipId } = await transaction.membership.create({
        data: {
          organizationId,
          name: input.name,
          role: input.role,
          invitedBy: await scope.membershipId(),
        },
        select: { id: true },
      });
      await assignVenues(scope, membershipId, input.role, input.venueIds);
      const { token, tokenHash } = createInvitationToken();
      await transaction.invitation.createMany({
        data: { organizationId, membershipId, tokenHash },
      });
      await scope.audit({
        action: 'membership.created',
        targetType: 'membership',
        targetId: membershipId,
        details: { role: input.role, venueIds: input.venueIds },
      });
      const membership = present(await find(scope, membershipId));
      return {
        ...membership,
        invitationLink: invitationLink(this.#config.consoleUrl, token),
      };
    });
  }

  @Patch(':id')
  update(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(updateSchema)) input: z.infer<typeof updateSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireAdministrator();
      await lockMemberships(scope);
      const { transaction, organizationId } = scope;
      const before = await find(scope, id);
      const newRole = input.role ?? (before.role as z.infer<typeof role>);
      const venueIds =
        input.venueIds ??
        (newRole === 'administrator' ? [] : assignedVenueIds(before));

      await transaction.membershipVenue.deleteMany({
        where: { organizationId, membershipId: id },
      });
      await assignVenues(scope, id, newRole, venueIds);
      if (newRole !== 'administrator') await endDelegations(scope, before);
      await scope.audit({
        action: 'membership.updated',
        targetType: 'membership',
        targetId: id,
        details: { role: newRole, venueIds },
      });
      // Last, because the caller may give up their own rights with it.
      await keepAdministrator(
        transaction.membership.updateMany({
          where: { organizationId, id },
          data: { role: newRole },
        }),
      );
      return {
        ...present({ ...before, role: newRole }),
        venueIds,
      };
    });
  }

  /** Also withdraws an open invitation. */
  @Delete(':id')
  @HttpCode(204)
  remove(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireAdministrator();
      await lockMemberships(scope);
      const membership = await find(scope, id);
      await endDelegations(scope, membership);
      await scope.audit({
        action: 'membership.removed',
        targetType: 'membership',
        targetId: id,
        // The restore procedure needs the user if the membership is lost.
        details: { userId: membership.userId },
      });
      // Last, because the caller may remove their own membership.
      await keepAdministrator(
        scope.transaction.membership.deleteMany({
          where: { organizationId: scope.organizationId, id },
        }),
      );
    });
  }
}

async function find(scope: TenantScope, id: string): Promise<Membership> {
  const membership = await scope.transaction.membership.findFirst({
    where: { organizationId: scope.organizationId, id },
    include: fields,
  });
  if (!membership) throw new ApiError('not_found');
  return membership;
}

async function assignVenues(
  { transaction, organizationId }: TenantScope,
  membershipId: string,
  memberRole: z.infer<typeof role>,
  venueIds: string[],
): Promise<void> {
  if (venueIds.length === 0) return;
  if (memberRole === 'administrator') {
    throw invalidField('venueIds', 'administrator_has_all_venues');
  }
  const found = await transaction.venue.count({
    where: { organizationId, id: { in: venueIds } },
  });
  if (found !== venueIds.length) {
    throw invalidField('venueIds', 'reference_not_found');
  }
  await transaction.membershipVenue.createMany({
    data: venueIds.map((venueId) => ({
      organizationId,
      membershipId,
      venueId,
    })),
  });
}

const assignedVenueIds = (membership: Membership) =>
  membership.venues.map(({ venueId }) => venueId);

/**
 * Withdraws the open invitations and operator grants of an administrator who
 * loses that role. The database does not honor either one afterwards, also if
 * a concurrent request adds one. This step records what ended.
 */
async function endDelegations(
  scope: TenantScope,
  membership: Membership,
): Promise<void> {
  const { transaction, organizationId } = scope;
  if (membership.role !== 'administrator' || membership.userId === null) return;

  // One statement, so a member who joins at the same moment is kept.
  const invited = await transaction.$queryRaw<{ id: string }[]>`
    DELETE FROM memberships
    WHERE organization_id = ${organizationId}::uuid
      AND invited_by = ${membership.id}::uuid AND user_id IS NULL
    RETURNING id`;
  for (const { id } of invited) {
    await scope.audit({
      action: 'membership.removed',
      targetType: 'membership',
      targetId: id,
      details: { userId: null, invitedBy: membership.id },
    });
  }

  const now = new Date();
  const grants = await transaction.accessGrant.updateManyAndReturn({
    where: {
      organizationId,
      grantedBy: membership.userId,
      endedAt: null,
      expiresAt: { gt: now },
    },
    data: { endedAt: now },
    select: { id: true },
  });
  for (const { id } of grants) {
    await scope.audit({
      action: 'access_grant.ended',
      targetType: 'access_grant',
      targetId: id,
    });
  }
}

/** Serializes changes, so each one sees the result of the one before. */
async function lockMemberships({
  transaction,
  organizationId,
}: TenantScope): Promise<void> {
  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(
      hashtextextended('memberships ' || ${organizationId}::uuid::text, 0))`;
}

/** The caller's role can have changed while the request waited for the lock. */
async function confirmAdministrator({
  transaction,
}: TenantScope): Promise<void> {
  const [row] = await transaction.$queryRaw<{ access: Access | null }[]>`
    SELECT app.access() AS access`;
  if (!row?.access) throw new ApiError('not_found');
  if (row.access !== 'administrator') throw new ApiError('forbidden');
}

/** The database enforces the rule. This only translates its refusal. */
async function keepAdministrator(change: Promise<unknown>): Promise<void> {
  try {
    await change;
  } catch (error) {
    if (isLastAdministratorError(error)) {
      throw new ApiError('last_administrator');
    }
    throw error;
  }
}
