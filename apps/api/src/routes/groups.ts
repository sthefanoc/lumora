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
  Res,
} from '@nestjs/common';
import type { Prisma } from '@lumora/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, invalidField } from '../errors.ts';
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
  uniqueIds,
} from '../http.ts';
import { Tenancy, type TenantScope } from '../tenancy.ts';
import { findVenue } from './venues.ts';

const createSchema = z.strictObject({
  name: line(60),
  screenIds: uniqueIds,
});
const updateSchema = createSchema.partial().refine(atLeastOneField);

const fields = {
  screens: { select: { screenId: true } },
} satisfies Prisma.ScreenGroupInclude;

type Group = Prisma.ScreenGroupGetPayload<{ include: typeof fields }>;

const present = (group: Group) => ({
  id: group.id,
  venueId: group.venueId,
  name: group.name,
  screenIds: group.screens.map(({ screenId }) => screenId),
  /** Changes with every edit, so publishing can detect a changed group. */
  version: group.version,
  createdAt: group.createdAt,
  updatedAt: group.updatedAt,
});

@Controller()
export class GroupsController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Get('venues/:id/groups')
  list(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) venueId: string,
    @Query(new SchemaPipe(pageSchema)) page: z.infer<typeof pageSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      await findVenue(scope, venueId);
      const rows = await scope.transaction.screenGroup.findMany({
        where: {
          organizationId: scope.organizationId,
          venueId,
          ...afterCursor(page.cursor),
        },
        include: fields,
        orderBy: oldestFirst,
        take: page.limit + 1,
      });
      return toPage(rows, page.limit, (row) => row, present);
    });
  }

  @Post('venues/:id/groups')
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) venueId: string,
    @Body(new SchemaPipe(createSchema)) input: z.infer<typeof createSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      await findVenue(scope, venueId);
      scope.requireAdministrator();
      const { id } = await scope.transaction.screenGroup.create({
        data: {
          organizationId: scope.organizationId,
          venueId,
          name: input.name,
        },
        select: { id: true },
      });
      await addScreens(scope, { groupId: id, venueId }, input.screenIds);
      await scope.audit({
        action: 'group.created',
        targetType: 'group',
        targetId: id,
        details: { venueId, screenIds: input.screenIds },
      });
      const group = await findGroup(scope, id);
      setVersion(reply, group.version);
      return present(group);
    });
  }

  @Patch('groups/:id')
  update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(updateSchema)) input: z.infer<typeof updateSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const { transaction, organizationId } = scope;
      const { venueId } = await findGroup(scope, id);
      scope.requireAdministrator();
      const { count } = await transaction.screenGroup.updateMany({
        where: { organizationId, id, version: expectedVersion(request) },
        data: {
          ...(input.name !== undefined && { name: input.name }),
          version: { increment: 1 },
          updatedAt: new Date(),
        },
      });
      if (count === 0) throw new ApiError('version_mismatch');
      if (input.screenIds) {
        await transaction.screenGroupMember.deleteMany({
          where: { organizationId, groupId: id },
        });
        await addScreens(scope, { groupId: id, venueId }, input.screenIds);
      }
      await scope.audit({
        action: 'group.updated',
        targetType: 'group',
        targetId: id,
        details: {
          venueId,
          fields: changedFields(input),
          ...(input.screenIds && { screenIds: input.screenIds }),
        },
      });
      const group = await findGroup(scope, id);
      setVersion(reply, group.version);
      return present(group);
    });
  }

  @Delete('groups/:id')
  @HttpCode(204)
  remove(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) {
    return this.#tenancy.organization(request, async (scope) => {
      const { venueId } = await findGroup(scope, id);
      scope.requireAdministrator();
      const { count } = await scope.transaction.screenGroup.deleteMany({
        where: {
          organizationId: scope.organizationId,
          id,
          version: expectedVersion(request),
        },
      });
      if (count === 0) throw new ApiError('version_mismatch');
      await scope.audit({
        action: 'group.removed',
        targetType: 'group',
        targetId: id,
        details: { venueId },
      });
    });
  }
}

async function findGroup(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Group> {
  const group = await transaction.screenGroup.findFirst({
    where: { organizationId, id },
    include: fields,
  });
  if (!group) throw new ApiError('not_found');
  return group;
}

/** A group contains screens of its own venue only. */
async function addScreens(
  { transaction, organizationId }: TenantScope,
  group: { groupId: string; venueId: string },
  screenIds: string[],
): Promise<void> {
  const found = await transaction.screen.count({
    where: { organizationId, venueId: group.venueId, id: { in: screenIds } },
  });
  if (found !== screenIds.length) {
    throw invalidField('screenIds', 'reference_not_found');
  }
  await transaction.screenGroupMember.createMany({
    data: screenIds.map((screenId) => ({ organizationId, ...group, screenId })),
  });
}
