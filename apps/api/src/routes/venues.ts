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
import { ApiError, invalidField } from '../errors.ts';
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
import { findUsableAsset, requireAsset } from '../publishing/content.ts';
import { Tenancy, type TenantScope } from '../tenancy.ts';

const createSchema = z.strictObject({
  name: line(60),
  timeZone,
  locale,
  hours,
  branding,
});
const updateSchema = createSchema.partial().refine(atLeastOneField);

const fields = {
  logo: { select: { digest: true } },
} satisfies Prisma.VenueInclude;

type Venue = Prisma.VenueGetPayload<{ include: typeof fields }>;

const present = (venue: Venue) => ({
  id: venue.id,
  name: venue.name,
  timeZone: venue.timeZone,
  locale: venue.locale,
  hours: venue.hours,
  branding: {
    name: venue.brandingName,
    logoDigest: venue.logo?.digest ?? null,
  },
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
    @Res({ passthrough: true }) reply: FastifyReply,
    @Body(new SchemaPipe(createSchema)) input: z.infer<typeof createSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireAdministrator();
      const { branding: brand, ...rest } = input;
      const venue = await scope.transaction.venue.create({
        data: {
          organizationId: scope.organizationId,
          ...rest,
          brandingName: brand.name,
          logoAssetId: await findLogo(scope, brand.logoDigest),
        },
        include: fields,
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
      const before = await findVenue(scope, id);
      scope.requireAdministrator();
      const { branding: brand, ...rest } = input;
      const { count } = await scope.transaction.venue.updateMany({
        where: {
          organizationId: scope.organizationId,
          id,
          version: expectedVersion(request),
        },
        data: {
          ...withoutUndefined(rest),
          ...(brand && { brandingName: brand.name }),
          ...(brand && {
            logoAssetId: await findLogo(scope, brand.logoDigest, before),
          }),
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
    include: fields,
  });
  if (!venue) throw new ApiError('not_found');
  return venue;
}

async function findLogo(
  scope: TenantScope,
  digest: string | null,
  venue?: Venue,
): Promise<string | null> {
  if (digest === null) return null;
  const field = 'branding.logoDigest';
  const asset = await findUsableAsset(scope, { digest });
  // A logo whose rights have ended may stay when only the name changes. The
  // compiler leaves it out.
  if (!asset && venue?.logo?.digest === digest) return venue.logoAssetId;
  const { id, mimeType } =
    asset ?? (await requireAsset(scope, { digest }, field));
  if (mimeType === 'video/mp4') {
    throw invalidField(field, 'asset_type_not_allowed');
  }
  return id;
}
