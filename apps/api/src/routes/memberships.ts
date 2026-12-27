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
import type { Prisma } from '@lumora/db';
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
  venueIds: membership.venues.map(({ venueId }) => venueId),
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
      const { transaction, organizationId } = scope;
      const { id: membershipId } = await transaction.membership.create({
        data: { organizationId, name: input.name, role: input.role },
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
      const before = await find(scope, id);
      const newRole = input.role ?? (before.role as z.infer<typeof role>);
      if (newRole !== 'administrator') await keepAdministrator(scope, before);

      if (newRole !== before.role) {
        await scope.transaction.membership.updateMany({
          where: { organizationId: scope.organizationId, id },
          data: { role: newRole },
        });
      }
      if (input.venueIds !== undefined || newRole === 'administrator') {
        await scope.transaction.membershipVenue.deleteMany({
          where: { organizationId: scope.organizationId, membershipId: id },
        });
        await assignVenues(scope, id, newRole, input.venueIds ?? []);
      }
      const after = await find(scope, id);
      await scope.audit({
        action: 'membership.updated',
        targetType: 'membership',
        targetId: id,
        details: {
          role: after.role,
          venueIds: after.venues.map(({ venueId }) => venueId),
        },
      });
      return present(after);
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
      await keepAdministrator(scope, membership);
      await scope.transaction.membership.deleteMany({
        where: { organizationId: scope.organizationId, id },
      });
      await scope.audit({
        action: 'membership.removed',
        targetType: 'membership',
        targetId: id,
        // The restore procedure needs the user if the membership is lost.
        details: { userId: membership.userId },
      });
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

/** Two administrators who remove each other must not both succeed. */
async function lockMemberships({
  transaction,
  organizationId,
}: TenantScope): Promise<void> {
  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended('memberships ' || ${organizationId}, 0))`;
}

/** An organization without an administrator could not recover by itself. */
async function keepAdministrator(
  { transaction, organizationId }: TenantScope,
  membership: Membership,
): Promise<void> {
  if (membership.role !== 'administrator' || membership.userId === null) return;
  const others = await transaction.membership.count({
    where: {
      organizationId,
      role: 'administrator',
      userId: { not: null },
      id: { not: membership.id },
    },
  });
  if (others === 0) throw new ApiError('last_administrator');
}
