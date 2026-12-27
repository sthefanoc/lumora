import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Prisma } from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { lockDelegation } from '../delegation.ts';
import { ApiError, invalidField } from '../errors.ts';
import {
  afterCursor,
  idPipe,
  instant,
  oldestFirst,
  pageSchema,
  SchemaPipe,
  toPage,
  uuid,
} from '../http.ts';
import { Tenancy } from '../tenancy.ts';

const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

const createSchema = z.strictObject({
  operatorId: uuid,
  expiresAt: instant,
});

const present = (grant: Prisma.AccessGrantGetPayload<object>) => ({
  id: grant.id,
  operatorId: grant.operatorId,
  grantedBy: grant.grantedBy,
  createdAt: grant.createdAt,
  expiresAt: grant.expiresAt,
  endedAt: grant.endedAt,
});

/** Temporary read access for one platform operator. */
@Controller('access-grants')
export class AccessGrantsController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Get()
  list(
    @Req() request: FastifyRequest,
    @Query(new SchemaPipe(pageSchema)) page: z.infer<typeof pageSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireFullRead();
      const rows = await scope.transaction.accessGrant.findMany({
        where: {
          organizationId: scope.organizationId,
          ...afterCursor(page.cursor),
        },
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
      const duration = input.expiresAt.getTime() - Date.now();
      if (duration <= 0) throw invalidField('expiresAt', 'must_be_future');
      if (duration > MAX_DURATION_MS) {
        throw invalidField('expiresAt', 'exceeds_24_hours');
      }
      await lockDelegation(scope);
      const grant = await scope.transaction.accessGrant
        .create({
          data: {
            organizationId: scope.organizationId,
            grantedBy: await scope.actorId(),
            ...input,
          },
        })
        .catch((error: unknown) => {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2003'
          ) {
            throw invalidField('operatorId', 'reference_not_found');
          }
          throw error;
        });
      await scope.audit({
        action: 'access_grant.created',
        targetType: 'access_grant',
        targetId: grant.id,
        details: {
          operatorId: grant.operatorId,
          expiresAt: grant.expiresAt.toISOString(),
        },
      });
      return present(grant);
    });
  }

  /** Repeating the request has no further effect. */
  @Delete(':id')
  @HttpCode(204)
  end(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireAdministrator();
      const where = { organizationId: scope.organizationId, id };
      const { count } = await scope.transaction.accessGrant.updateMany({
        where: { ...where, endedAt: null },
        data: { endedAt: new Date() },
      });
      if (count === 0) {
        const grant = await scope.transaction.accessGrant.findFirst({ where });
        if (!grant) throw new ApiError('not_found');
        return;
      }
      await scope.audit({
        action: 'access_grant.ended',
        targetType: 'access_grant',
        targetId: id,
      });
    });
  }
}
