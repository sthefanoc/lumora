import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  createOrganization,
  listOrganizations,
  reissueFirstInvitation,
} from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from '../config.ts';
import { ApiError } from '../errors.ts';
import {
  idPipe,
  line,
  pageSchema,
  readCursor,
  SchemaPipe,
  toPage,
} from '../http.ts';
import { createInvitationToken, invitationLink } from '../invitations.ts';
import { CONFIG } from '../tokens.ts';
import { logDenial, Tenancy, type IdentityScope } from '../tenancy.ts';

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
      const operatorId = await requireOperator(scope, request);
      const rows = await listOrganizations(scope.transaction, {
        after,
        limit: page.limit + 1,
      });
      scope.logRecorded({
        actorOperatorId: operatorId,
        action: 'organizations.listed',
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
      const operatorId = await requireOperator(scope, request);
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

  /** Replaces the expired first invitation while nobody has joined. */
  @Post(':id/administrator-invitation')
  reissue(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) organizationId: string,
  ) {
    return this.#tenancy.identity(request, async (scope) => {
      const operatorId = await requireOperator(scope, request);
      const { token, tokenHash } = createInvitationToken();
      const result = await reissueFirstInvitation(scope.transaction, {
        organizationId,
        tokenHash,
      });
      if (result.outcome !== 'reissued') {
        const error = new ApiError(refusals[result.outcome]);
        logDenial(request, error, {
          operatorId,
          organizationId,
          grantId: null,
        });
        throw error;
      }
      scope.logRecorded({
        organizationId,
        actorOperatorId: operatorId,
        action: 'invitation.reissued',
        targetType: 'membership',
        targetId: result.membershipId,
      });
      return {
        membershipId: result.membershipId,
        link: invitationLink(this.#config.consoleUrl, token),
        expiresAt: result.invitationExpiresAt,
      };
    });
  }
}

const refusals = {
  unknown: 'not_found',
  has_member: 'organization_has_member',
  not_expired: 'invitation_not_expired',
} as const;

export async function requireOperator(
  { transaction, person }: IdentityScope,
  request: FastifyRequest,
): Promise<string> {
  const operator = await transaction.platformOperator.findFirst({
    select: { id: true },
  });
  if (!operator) throw new ApiError('forbidden');
  if (!person.mfa) {
    const error = new ApiError('mfa_required');
    logDenial(request, error, {
      operatorId: operator.id,
      organizationId: null,
      grantId: null,
    });
    throw error;
  }
  return operator.id;
}
