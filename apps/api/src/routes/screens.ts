import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Prisma } from '@lumora/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, issue } from '../errors.ts';
import {
  afterCursor,
  atLeastOneField,
  changedFields,
  expectedVersion,
  idPipe,
  line,
  oldestFirst,
  pageSchema,
  SchemaPipe,
  setVersion,
  toPage,
  withoutUndefined,
} from '../http.ts';
import { Tenancy, type TenantScope } from '../tenancy.ts';
import { findVenue } from './venues.ts';

const createSchema = z.strictObject({
  placement: line(60),
  // The landscape template arrives with R-FLEET-01.
  orientation: z
    .enum(['portrait', 'landscape'])
    .refine(
      (value) => value === 'portrait',
      issue('orientation_not_available'),
    ),
});
const updateSchema = createSchema.partial().refine(atLeastOneField);

type Screen = Prisma.ScreenGetPayload<object>;

const present = (screen: Screen) => ({
  id: screen.id,
  venueId: screen.venueId,
  placement: screen.placement,
  orientation: screen.orientation,
  /** Null until a device of this screen has contacted the service. */
  lastContactAt: screen.lastContactAt,
  version: screen.version,
  createdAt: screen.createdAt,
  updatedAt: screen.updatedAt,
});

@Controller()
export class ScreensController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Get('venues/:id/screens')
  list(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) venueId: string,
    @Query(new SchemaPipe(pageSchema)) page: z.infer<typeof pageSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      await findVenue(scope, venueId);
      const rows = await scope.transaction.screen.findMany({
        where: {
          organizationId: scope.organizationId,
          venueId,
          ...afterCursor(page.cursor),
        },
        orderBy: oldestFirst,
        take: page.limit + 1,
      });
      return toPage(rows, page.limit, (row) => row, present);
    });
  }

  @Post('venues/:id/screens')
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) venueId: string,
    @Body(new SchemaPipe(createSchema)) input: z.infer<typeof createSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      await findVenue(scope, venueId);
      scope.requireAdministrator();
      const screen = await scope.transaction.screen.create({
        data: { organizationId: scope.organizationId, venueId, ...input },
      });
      await scope.audit({
        action: 'screen.created',
        targetType: 'screen',
        targetId: screen.id,
        details: { venueId },
      });
      setVersion(reply, screen.version);
      return present(screen);
    });
  }

  @Get('screens/:id')
  read(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) id: string,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const screen = await findScreen(scope, id);
      setVersion(reply, screen.version);
      return present(screen);
    });
  }

  @Patch('screens/:id')
  update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(updateSchema)) input: z.infer<typeof updateSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const { venueId } = await findScreen(scope, id);
      scope.requireAdministrator();
      const { count } = await scope.transaction.screen.updateMany({
        where: {
          organizationId: scope.organizationId,
          id,
          version: expectedVersion(request),
        },
        data: {
          ...withoutUndefined(input),
          version: { increment: 1 },
          updatedAt: new Date(),
        },
      });
      if (count === 0) throw new ApiError('version_mismatch');
      await scope.audit({
        action: 'screen.updated',
        targetType: 'screen',
        targetId: id,
        details: { venueId, fields: changedFields(input) },
      });
      const screen = await findScreen(scope, id);
      setVersion(reply, screen.version);
      return present(screen);
    });
  }
}

export async function findScreen(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Screen> {
  const screen = await transaction.screen.findFirst({
    where: { organizationId, id },
  });
  if (!screen) throw new ApiError('not_found');
  return screen;
}
