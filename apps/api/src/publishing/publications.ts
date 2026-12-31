import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { isPublishable, Prisma } from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, invalidField } from '../errors.ts';
import {
  expectedVersion,
  idPipe,
  instant,
  pageFields,
  readCursor,
  SchemaPipe,
  toPage,
  uniqueIds,
  uuid,
} from '../http.ts';
import { Tenancy, type TenantScope } from '../tenancy.ts';
import { presentRevision as presentCampaign } from './campaigns.ts';
import { requireInterval } from './content.ts';
import { once } from './idempotency.ts';
import { presentRevision as presentNotice } from './notices.ts';
import { describeTarget, readTargets } from './status.ts';

/** Largest number of items in a manifest (decision 0012). */
const MAX_ITEMS = 500;

const createSchema = z.strictObject({
  /** The latest revision of a notice or campaign. */
  revisionId: uuid,
  /** The resolved list, exactly as the person has confirmed it. */
  screenIds: uniqueIds.min(1),
  /** The group that the list came from. */
  group: z.strictObject({ id: uuid, version: z.int().min(1) }).optional(),
  startsAt: instant,
  endsAt: instant,
});
type Input = z.infer<typeof createSchema>;

const listSchema = z.strictObject({
  ...pageFields,
  venueId: uuid.optional(),
  noticeId: uuid.optional(),
  campaignId: uuid.optional(),
  /** Leaves out what was withdrawn, replaced or is over. */
  current: z.literal('true').optional(),
});

/** Codes instead of text, so the audit history holds no authored content. */
const withdrawSchema = z.strictObject({
  reason: z.enum(['incorrect', 'outdated', 'cancelled', 'other']),
});

const contents = {
  noticeRevision: true,
  campaignRevision: { include: { decision: true, asset: true } },
} satisfies Prisma.PublicationInclude;

type Publication = Prisma.PublicationGetPayload<{ include: typeof contents }>;

/** No item is shown after the end of its usage rights (R-PUB-09). */
function effectiveEnd({ endsAt, campaignRevision }: Publication): Date {
  const rights = campaignRevision?.asset.rightsExpireAt;
  return rights && rights < endsAt ? rights : endsAt;
}

const present = (publication: Publication) => ({
  id: publication.id,
  venueId: publication.venueId,
  /** Exactly one of the two. The revision never changes. */
  notice: publication.noticeRevision && {
    id: publication.noticeId,
    revision: presentNotice(publication.noticeRevision),
  },
  campaign: publication.campaignRevision && {
    id: publication.campaignId,
    revision: presentCampaign(publication.campaignRevision),
  },
  screenIds: publication.screenIds,
  group: publication.groupId && {
    id: publication.groupId,
    version: publication.groupVersion,
  },
  startsAt: publication.startsAt,
  endsAt: publication.endsAt,
  /** Earlier than `endsAt` when the usage rights end before it. */
  effectiveEndsAt: effectiveEnd(publication),
  publishedBy: publication.publishedBy,
  publishedAt: publication.publishedAt,
  /** Set when it was withdrawn or replaced by a newer publication. */
  endedAt: publication.endedAt,
  endedBy: publication.endedBy,
  endReason: publication.endReason,
});

/**
 * Puts one exact revision on a fixed list of screens. The database creates the
 * targets and compile jobs in the same transaction (decision 0015).
 */
@Controller('publications')
export class PublicationsController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  /** Newest first. */
  @Get()
  list(
    @Req() request: FastifyRequest,
    @Query(new SchemaPipe(listSchema)) query: z.infer<typeof listSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const position = readCursor(query.cursor);
      const rows = await scope.transaction.publication.findMany({
        where: {
          organizationId: scope.organizationId,
          ...(query.venueId !== undefined && { venueId: query.venueId }),
          ...(query.noticeId !== undefined && { noticeId: query.noticeId }),
          ...(query.campaignId !== undefined && {
            campaignId: query.campaignId,
          }),
          ...(query.current && { endedAt: null, endsAt: { gt: new Date() } }),
          ...(position && {
            OR: [
              { publishedAt: { lt: position.createdAt } },
              { publishedAt: position.createdAt, id: { lt: position.id } },
            ],
          }),
        },
        include: contents,
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      });
      return toPage(
        rows,
        query.limit,
        ({ publishedAt, id }) => ({ createdAt: publishedAt, id }),
        present,
      );
    });
  }

  @Get(':id')
  read(@Req() request: FastifyRequest, @Param('id', idPipe) id: string) {
    return this.#tenancy.organization(request, (scope) =>
      readWithTargets(scope, id),
    );
  }

  @Post()
  @HttpCode(202)
  create(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(createSchema)) input: Input,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireMember();
      const id = await once(scope, request, input, () =>
        publish(scope, request, input),
      );
      return readWithTargets(scope, id);
    });
  }

  @Post(':id/withdraw')
  @HttpCode(202)
  withdraw(
    @Req() request: FastifyRequest,
    @Param('id', idPipe) id: string,
    @Body(new SchemaPipe(withdrawSchema)) input: z.infer<typeof withdrawSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const { venueId, campaignId } = await findPublication(scope, id);
      if (campaignId !== null) scope.requireAdministrator();
      scope.requireMember();
      await once(scope, request, input, async () => {
        const { transaction, organizationId } = scope;
        await lockPublishing(scope, venueId);
        const { count } = await transaction.publication.updateMany({
          where: { organizationId, id, endedAt: null },
          data: {
            endedAt: new Date(),
            endedBy: await scope.actorId(),
            endReason: input.reason,
          },
        });
        if (count === 0) throw new ApiError('publication_ended');
        await scope.audit({
          action: 'publication.withdrawn',
          targetType: 'publication',
          targetId: id,
          details: { venueId, reason: input.reason },
        });
        return id;
      });
      return readWithTargets(scope, id);
    });
  }
}

async function publish(
  scope: TenantScope,
  request: FastifyRequest,
  input: Input,
): Promise<string> {
  const { transaction, organizationId } = scope;
  const content = await findContent(scope, input.revisionId);
  if (content.kind === 'campaign') scope.requireAdministrator();
  await requireLatest(scope, content, expectedVersion(request));

  const venueId = await requireOneVenue(scope, input.screenIds, content);
  await lockPublishing(scope, venueId);
  if (input.group) await requireGroup(scope, venueId, input);

  requireInterval(input);
  const now = new Date();
  if (input.endsAt <= now) throw invalidField('endsAt', 'must_be_future');
  if (content.kind === 'campaign') {
    requireApprovedInterval(content.revision, input, now);
  }

  const publishedBy = await scope.actorId();
  const item =
    content.kind === 'notice'
      ? { noticeId: content.id }
      : { campaignId: content.id };
  // It leaves every screen, also those that the new list does not have.
  const replaced = await transaction.publication.updateManyAndReturn({
    where: { organizationId, venueId, ...item, endedAt: null },
    data: { endedAt: now, endedBy: publishedBy, endReason: 'replaced' },
    select: { id: true },
  });
  await requireCapacity(scope, input.screenIds, now);
  const { id } = await transaction.publication.create({
    data: {
      ...item,
      ...(content.kind === 'notice'
        ? { noticeRevisionId: input.revisionId }
        : { campaignRevisionId: input.revisionId }),
      organizationId,
      venueId,
      screenIds: input.screenIds,
      groupId: input.group?.id ?? null,
      groupVersion: input.group?.version ?? null,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      publishedBy,
    },
    select: { id: true },
  });
  await scope.audit({
    action: 'publication.created',
    targetType: 'publication',
    targetId: id,
    details: {
      venueId,
      ...item,
      revisionId: input.revisionId,
      screenIds: input.screenIds,
      replaced: replaced.map((publication) => publication.id),
    },
  });
  return id;
}

type CampaignRevision = Prisma.CampaignRevisionGetPayload<{
  include: { decision: true; asset: true };
}>;
type Content =
  | { kind: 'notice'; id: string; venueId: string; number: number }
  | {
      kind: 'campaign';
      id: string;
      number: number;
      revision: CampaignRevision;
    };

async function findContent(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Content> {
  const where = { organizationId, id };
  const notice = await transaction.noticeRevision.findFirst({ where });
  if (notice) {
    const { noticeId, venueId, number } = notice;
    return { kind: 'notice', id: noticeId, venueId, number };
  }
  const revision = await transaction.campaignRevision.findFirst({
    where,
    include: { decision: true, asset: true },
  });
  if (!revision) throw invalidField('revisionId', 'reference_not_found');
  const { campaignId, number } = revision;
  return { kind: 'campaign', id: campaignId, number, revision };
}

/**
 * The version that the person saw must still be the current one. The lock makes
 * a simultaneous edit wait, and orders two publications of the same content.
 */
async function requireLatest(
  { transaction, organizationId }: TenantScope,
  { kind, id, number }: Content,
  expected: number,
): Promise<void> {
  const table =
    kind === 'notice'
      ? Prisma.sql`public.notices`
      : Prisma.sql`public.campaigns`;
  const [row] = await transaction.$queryRaw<{ version: number }[]>(Prisma.sql`
    SELECT version FROM ${table}
    WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid
    FOR NO KEY UPDATE`);
  // The policies hide it from someone who may no longer write.
  if (!row) throw new ApiError('forbidden');
  if (row.version !== expected || number !== expected) {
    throw new ApiError('version_mismatch');
  }
}

/** A publication covers one venue. For a notice that is its own. */
async function requireOneVenue(
  { transaction, organizationId }: TenantScope,
  screenIds: string[],
  content: Content,
): Promise<string> {
  const screens = await transaction.screen.findMany({
    where: { organizationId, id: { in: screenIds } },
    select: { venueId: true },
  });
  if (screens.length !== screenIds.length) {
    throw invalidField('screenIds', 'reference_not_found');
  }
  const venueId =
    content.kind === 'notice' ? content.venueId : screens[0]!.venueId;
  if (screens.some((screen) => screen.venueId !== venueId)) {
    throw invalidField('screenIds', 'different_venue');
  }
  return venueId;
}

/** The person must have confirmed the members that the group has now. */
async function requireGroup(
  { transaction, organizationId }: TenantScope,
  venueId: string,
  { group, screenIds }: Input,
): Promise<void> {
  const current = await transaction.screenGroup.findFirst({
    where: { organizationId, venueId, id: group!.id },
    include: { screens: { select: { screenId: true } } },
  });
  const listed = new Set(screenIds);
  if (
    current?.version !== group!.version ||
    !current.screens.every(({ screenId }) => listed.has(screenId))
  ) {
    throw new ApiError('target_group_changed');
  }
}

function requireApprovedInterval(
  { decision, startsAt, endsAt, asset }: CampaignRevision,
  input: Input,
  now: Date,
): void {
  if (decision?.decision !== 'approved') {
    throw new ApiError('approval_required');
  }
  if (input.startsAt < startsAt) {
    throw invalidField('startsAt', 'outside_approved_interval');
  }
  if (input.endsAt > endsAt) {
    throw invalidField('endsAt', 'outside_approved_interval');
  }
  const { rightsExpireAt } = asset;
  if (
    !isPublishable(asset, now) ||
    (rightsExpireAt && rightsExpireAt <= input.startsAt)
  ) {
    throw new ApiError('asset_not_publishable');
  }
}

/** A manifest above the limit could not be compiled, so nobody may cause it. */
async function requireCapacity(
  { transaction, organizationId }: TenantScope,
  screenIds: string[],
  now: Date,
): Promise<void> {
  const full = await transaction.$queryRaw<unknown[]>(Prisma.sql`
    SELECT 1 FROM public.publication_targets t
    JOIN public.publications p
      ON p.organization_id = t.organization_id AND p.id = t.publication_id
    WHERE t.organization_id = ${organizationId}::uuid
      AND t.screen_id = ANY (${screenIds}::uuid[])
      AND p.ended_at IS NULL AND p.ends_at > ${now}::timestamptz
    GROUP BY t.screen_id HAVING count(*) >= ${MAX_ITEMS} LIMIT 1`);
  if (full.length > 0) throw new ApiError('schedule_full');
}

/** The triggers of the schedule use the same lock. */
async function lockPublishing(
  { transaction }: TenantScope,
  venueId: string,
): Promise<void> {
  await transaction.$executeRaw(
    Prisma.sql`SELECT app.lock_publishing(${venueId}::uuid)`,
  );
}

async function findPublication(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Publication> {
  const publication = await transaction.publication.findFirst({
    where: { organizationId, id },
    include: contents,
  });
  if (!publication) throw new ApiError('not_found');
  return publication;
}

async function readWithTargets(scope: TenantScope, id: string) {
  const publication = await findPublication(scope, id);
  const now = new Date();
  const state = {
    endsAt: effectiveEnd(publication),
    endedAt: publication.endedAt,
  };
  const targets = await readTargets(scope, id);
  return {
    ...present(publication),
    targets: targets.map((facts) => describeTarget(facts, state, now)),
  };
}
