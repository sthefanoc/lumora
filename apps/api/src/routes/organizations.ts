import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { createOrganization, listOrganizations } from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { ApiError } from '../errors.ts';
import { line, pageSchema, readCursor, SchemaPipe, toPage } from '../http.ts';
import { createInvitationToken, invitationLink } from '../invitations.ts';
import { CONFIG } from '../tokens.ts';
import { Tenancy, type IdentityScope } from '../tenancy.ts';

const createSchema = z.strictObject({
  name: line(100),
  administratorName: line(100),
});

/** For platform operators. Returns no tenant content. */
@Controller('organizations')
export class OrganizationsController {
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
    const after = readCursor(page.cursor);
    return this.#tenancy.identity(request, async (scope) => {
      await requireOperator(scope);
      const rows = await listOrganizations(scope.transaction, {
        after,
        limit: page.limit + 1,
      });
      return toPage(
        rows,
        page.limit,
        (row) => row,
        (row) => row,
      );
    });
  }

  @Post()
  create(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(createSchema)) input: z.infer<typeof createSchema>,
  ) {
    return this.#tenancy.identity(request, async (scope) => {
      const operatorId = await requireOperator(scope);
      const { token, tokenHash } = createInvitationToken();
      const created = await createOrganization(scope.transaction, {
        ...input,
        tokenHash,
      });
      scope.logRecorded({
        organizationId: created.id,
        actorOperatorId: operatorId,
        action: 'organization.created',
        targetType: 'organization',
        targetId: created.id,
      });
      return {
        id: created.id,
        name: input.name,
        createdAt: created.createdAt,
        administratorInvitation: {
          membershipId: created.membershipId,
          link: invitationLink(this.#config.consoleUrl, token),
          expiresAt: created.invitationExpiresAt,
        },
      };
    });
  }
}

async function requireOperator({
  transaction,
  person,
}: IdentityScope): Promise<string> {
  const operator = await transaction.platformOperator.findFirst({
    select: { id: true },
  });
  if (!operator) throw new ApiError('forbidden');
  if (!person.mfa) throw new ApiError('mfa_required');
  return operator.id;
}
