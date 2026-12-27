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
import { ApiError } from '../errors.ts';
import { branding, hours, locale, timeZone } from '../fields.ts';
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

const createSchema = z.strictObject({
  name: line(60),
  timeZone,
  locale,
  hours,
  branding,
});
const updateSchema = createSchema.partial().refine(atLeastOneField);

type Venue = Prisma.VenueGetPayload<object>;

const present = (venue: Venue) => ({
  id: venue.id,
  name: venue.name,
  timeZone: venue.timeZone,
  locale: venue.locale,
  hours: venue.hours,
  branding: { name: venue.brandingName, logoDigest: null },
  version: venue.version,
  createdAt: venue.createdAt,
  updatedAt: venue.updatedAt,
});

/** Row policies limit editors to assigned venues. */
@Controller('venues')
export class VenuesController {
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
      const rows = await scope.transaction.venue.findMany({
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
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body(new SchemaPipe(createSchema)) input: z.infer<typeof createSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireAdministrator();
      const { branding: brand, ...fields } = input;
      const venue = await scope.transaction.venue.create({
        data: {
          organizationId: scope.organizationId,
          ...fields,
          brandingName: brand.name,
        },
      });
      await scope.audit({
        action: 'venue.created',
        targetType: 'venue',
        targetId: venue.id,
      });
      setVersion(reply, venue.version);
      return present(venue);
    });
  }

  @Get(':id')
  read(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) id: string,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const venue = await findVenue(scope, id);
      setVersion(reply, venue.version);
      return present(venue);
    });
  }

  @Patch(':id')
  update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(updateSchema)) input: z.infer<typeof updateSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      await findVenue(scope, id);
      scope.requireAdministrator();
      const { branding: brand, ...fields } = input;
      const { count } = await scope.transaction.venue.updateMany({
        where: {
          organizationId: scope.organizationId,
          id,
          version: expectedVersion(request),
        },
        data: {
          ...withoutUndefined(fields),
          ...(brand && { brandingName: brand.name }),
          version: { increment: 1 },
          updatedAt: new Date(),
        },
      });
      if (count === 0) throw new ApiError('version_mismatch');
      await scope.audit({
        action: 'venue.updated',
        targetType: 'venue',
        targetId: id,
        details: { fields: changedFields(input) },
      });
      const venue = await findVenue(scope, id);
      setVersion(reply, venue.version);
      return present(venue);
    });
  }
}

export async function findVenue(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Venue> {
  const venue = await transaction.venue.findFirst({
    where: { organizationId, id },
  });
  if (!venue) throw new ApiError('not_found');
  return venue;
}
