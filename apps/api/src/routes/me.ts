import { Body, Controller, Get, Inject, Patch, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { locale } from '../fields.ts';
import { SchemaPipe } from '../http.ts';
import { Tenancy, type IdentityScope } from '../tenancy.ts';

const updateSchema = z.strictObject({ consoleLanguage: locale });

@Controller('me')
export class MeController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Get()
  read(@Req() request: FastifyRequest) {
    return this.#tenancy.identity(request, readProfile);
  }

  @Patch()
  update(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(updateSchema)) input: z.infer<typeof updateSchema>,
  ) {
    return this.#tenancy.identity(request, async (scope) => {
      const { id } = await scope.user();
      await scope.transaction.user.updateMany({ where: { id }, data: input });
      return readProfile(scope);
    });
  }
}

async function readProfile({ transaction, person, user }: IdentityScope) {
  const { id, consoleLanguage } = await user();
  const memberships = await transaction.membership.findMany({
    include: {
      organization: { select: { name: true } },
      venues: { select: { venueId: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const operator = await transaction.platformOperator.findFirst({
    select: { id: true },
  });
  const grants = operator
    ? await transaction.accessGrant.findMany({
        where: { endedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { expiresAt: 'asc' },
      })
    : [];
  return {
    id,
    consoleLanguage,
    /** Whether this token allows administrator and operator actions. */
    mfa: person.mfa,
    memberships: memberships.map((membership) => ({
      id: membership.id,
      organizationId: membership.organizationId,
      organizationName: membership.organization.name,
      role: membership.role,
      venueIds: membership.venues.map(({ venueId }) => venueId),
    })),
    operator: operator && {
      id: operator.id,
      accessGrants: grants.map((grant) => ({
        id: grant.id,
        organizationId: grant.organizationId,
        expiresAt: grant.expiresAt,
      })),
    },
  };
}
