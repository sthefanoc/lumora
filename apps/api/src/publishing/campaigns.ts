import {
  Body,
  Controller,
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
import { isPublishable, type Prisma } from '@lumora/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, invalidField } from '../errors.ts';
import {
  afterCursor,
  atLeastOneField,
  changedFields,
  expectedVersion,
  idPipe,
  instant,
  line,
  oldestFirst,
  pageSchema,
  SchemaPipe,
  setVersion,
  toPage,
  uuid,
  withoutUndefined,
} from '../http.ts';
import { Tenancy, type TenantScope } from '../tenancy.ts';
import { requireAsset, requireInterval } from './content.ts';

const draft = z.strictObject({
  name: line(60),
  assetId: uuid,
  /** Place in the media sequence of a screen. */
  position: z.int().min(0).max(1_000_000),
  /** Publications must lie within the approved interval. */
  startsAt: instant,
  endsAt: instant,
});
const updateSchema = draft.partial().refine(atLeastOneField);
const decisionSchema = z.strictObject({ revisionId: uuid });

/**
 * The latest revision that the caller sees. For an administrator that is the
 * current one, for an editor the last one that was published in their venues.
 */
const latest = {
  revisions: {
    orderBy: { number: 'desc' },
    take: 1,
    include: { decision: true },
  },
} satisfies Prisma.CampaignInclude;

type Campaign = Prisma.CampaignGetPayload<{ include: typeof latest }>;
type Revision = Campaign['revisions'][number];

export const presentRevision = (revision: Revision) => ({
  id: revision.id,
  number: revision.number,
  name: revision.name,
  assetId: revision.assetId,
  position: revision.position,
  startsAt: revision.startsAt,
  endsAt: revision.endsAt,
  authorId: revision.authorId,
  createdAt: revision.createdAt,
  approval: {
    /** `pending`, `approved` or `rejected`. */
    status: revision.decision?.decision ?? 'pending',
    decidedBy: revision.decision?.decidedBy ?? null,
    decidedAt: revision.decision?.decidedAt ?? null,
  },
});

const present = (campaign: Campaign) => ({
  id: campaign.id,
  version: campaign.version,
  revision: presentRevision(campaign.revisions[0]!),
  createdAt: campaign.createdAt,
  updatedAt: campaign.updatedAt,
});

/** Administrators manage campaigns. Editors read what their venues show. */
@Controller('campaigns')
export class CampaignsController {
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
      const rows = await scope.transaction.campaign.findMany({
        where: {
          organizationId: scope.organizationId,
          ...afterCursor(page.cursor),
        },
        include: latest,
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
    @Body(new SchemaPipe(draft)) input: z.infer<typeof draft>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireAdministrator();
      const { transaction, organizationId } = scope;
      requireInterval(input);
      await requireAsset(scope, { id: input.assetId }, 'assetId');
      const { id } = await transaction.campaign.create({
        data: { organizationId },
        select: { id: true },
      });
      const revision = await transaction.campaignRevision.create({
        data: {
          ...input,
          organizationId,
          campaignId: id,
          number: 1,
          authorId: await scope.actorId(),
        },
        select: { id: true },
      });
      await scope.audit({
        action: 'campaign.created',
        targetType: 'campaign',
        targetId: id,
        details: { revisionId: revision.id, assetId: input.assetId },
      });
      const campaign = await findCampaign(scope, id);
      setVersion(reply, campaign.version);
      return present(campaign);
    });
  }

  @Get(':id')
  read(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) id: string,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const campaign = await findCampaign(scope, id);
      setVersion(reply, campaign.version);
      return present(campaign);
    });
  }

  /** Creates a revision without approval. Publications keep the old one. */
  @Patch(':id')
  update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(updateSchema)) input: z.infer<typeof updateSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      await findCampaign(scope, id);
      scope.requireAdministrator();
      const { transaction, organizationId } = scope;
      const version = expectedVersion(request);
      const { count } = await transaction.campaign.updateMany({
        where: { organizationId, id, version },
        data: { version: { increment: 1 }, updatedAt: new Date() },
      });
      if (count === 0) throw new ApiError('version_mismatch');
      // The row is locked now, so this is the revision that the caller edited.
      const { revisions } = await findCampaign(scope, id);
      const { name, assetId, position, startsAt, endsAt } = revisions[0]!;
      const content = {
        ...{ name, assetId, position, startsAt, endsAt },
        ...withoutUndefined(input),
      };
      requireInterval(content);
      if (input.assetId !== undefined) {
        await requireAsset(scope, { id: input.assetId }, 'assetId');
      }
      const revision = await transaction.campaignRevision.create({
        data: {
          ...content,
          organizationId,
          campaignId: id,
          number: version + 1,
          authorId: await scope.actorId(),
        },
        select: { id: true },
      });
      await scope.audit({
        action: 'campaign.updated',
        targetType: 'campaign',
        targetId: id,
        details: { revisionId: revision.id, fields: changedFields(input) },
      });
      const campaign = await findCampaign(scope, id);
      setVersion(reply, campaign.version);
      return present(campaign);
    });
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(decisionSchema)) input: z.infer<typeof decisionSchema>,
  ) {
    return this.#decide(request, id, input.revisionId, 'approved');
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(decisionSchema)) input: z.infer<typeof decisionSchema>,
  ) {
    return this.#decide(request, id, input.revisionId, 'rejected');
  }

  /** The first decision is final. Another one needs a new revision. */
  #decide(
    request: FastifyRequest,
    id: string,
    revisionId: string,
    decision: 'approved' | 'rejected',
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      await findCampaign(scope, id);
      scope.requireAdministrator();
      const { transaction, organizationId } = scope;
      const find = () =>
        transaction.campaignRevision.findFirst({
          where: { organizationId, campaignId: id, id: revisionId },
          include: { decision: true, asset: true },
        });
      const revision = await find();
      if (!revision) throw invalidField('revisionId', 'reference_not_found');
      if (
        !revision.decision &&
        decision === 'approved' &&
        !isPublishable(revision.asset, new Date())
      ) {
        throw new ApiError('asset_not_publishable');
      }
      const decidedBy = await scope.actorId();
      const { count } = await transaction.campaignDecision.createMany({
        data: { organizationId, revisionId, decision, decidedBy },
        skipDuplicates: true,
      });
      if (count > 0) {
        await scope.audit({
          action: `campaign.${decision}`,
          targetType: 'campaign',
          targetId: id,
          details: {
            revisionId,
            assetId: revision.assetId,
            /** Allowed for house media (decision 0006), but visible. */
            ownRevision: revision.authorId === decidedBy,
          },
        });
      }
      const decided = await find();
      if (decided?.decision?.decision !== decision) {
        throw new ApiError('already_decided');
      }
      return { campaignId: id, revision: presentRevision(decided) };
    });
  }
}

async function findCampaign(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Campaign> {
  const campaign = await transaction.campaign.findFirst({
    where: { organizationId, id },
    include: latest,
  });
  if (!campaign) throw new ApiError('not_found');
  return campaign;
}
