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
import {
  afterCursor,
  atLeastOneField,
  changedFields,
  expectedVersion,
  idPipe,
  instant,
  oldestFirst,
  pageFields,
  SchemaPipe,
  setVersion,
  toPage,
  uuid,
  withoutUndefined,
} from '../http.ts';
import { Tenancy, type TenantScope } from '../tenancy.ts';
import {
  noticeBody,
  noticeTitle,
  requireFittingText,
  requireInterval,
} from './content.ts';

const draft = z.strictObject({
  title: noticeTitle,
  body: noticeBody,
  priority: z.enum(['normal', 'priority']),
  /** The console fills the interval of the publication from these. */
  startsAt: instant,
  endsAt: instant,
});
const createSchema = draft.extend({ venueId: uuid });
const updateSchema = draft.partial().refine(atLeastOneField);
const listSchema = z.strictObject({ ...pageFields, venueId: uuid.optional() });

/** Only the latest revision, which has the number of the version. */
const latest = {
  revisions: { orderBy: { number: 'desc' }, take: 1 },
} satisfies Prisma.NoticeInclude;

type Notice = Prisma.NoticeGetPayload<{ include: typeof latest }>;

export const presentRevision = (
  revision: Prisma.NoticeRevisionGetPayload<object>,
) => ({
  id: revision.id,
  number: revision.number,
  title: revision.title,
  body: revision.body,
  priority: revision.priority,
  startsAt: revision.startsAt,
  endsAt: revision.endsAt,
  authorId: revision.authorId,
  createdAt: revision.createdAt,
});

const present = (notice: Notice) => ({
  id: notice.id,
  venueId: notice.venueId,
  version: notice.version,
  revision: presentRevision(notice.revisions[0]!),
  createdAt: notice.createdAt,
  updatedAt: notice.updatedAt,
});

/** Editors write notices of their venues. Saving one changes no screen. */
@Controller('notices')
export class NoticesController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Get()
  list(
    @Req() request: FastifyRequest,
    @Query(new SchemaPipe(listSchema)) page: z.infer<typeof listSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const rows = await scope.transaction.notice.findMany({
        where: {
          organizationId: scope.organizationId,
          ...(page.venueId !== undefined && { venueId: page.venueId }),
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
    @Body(new SchemaPipe(createSchema)) input: z.infer<typeof createSchema>,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireMember();
      const { transaction, organizationId } = scope;
      const { venueId, ...content } = input;
      const venue = await transaction.venue.findFirst({
        where: { organizationId, id: venueId },
        select: { id: true },
      });
      if (!venue) throw invalidField('venueId', 'reference_not_found');
      requireInterval(content);
      requireFittingText(content);
      const { id } = await transaction.notice.create({
        data: { organizationId, venueId },
        select: { id: true },
      });
      const revision = await transaction.noticeRevision.create({
        data: {
          ...content,
          organizationId,
          venueId,
          noticeId: id,
          number: 1,
          authorId: await scope.actorId(),
        },
        select: { id: true },
      });
      await scope.audit({
        action: 'notice.created',
        targetType: 'notice',
        targetId: id,
        details: { venueId, revisionId: revision.id },
      });
      const notice = await findNotice(scope, id);
      setVersion(reply, notice.version);
      return present(notice);
    });
  }

  @Get(':id')
  read(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('id', idPipe) id: string,
  ) {
    return this.#tenancy.organization(request, async (scope) => {
      const notice = await findNotice(scope, id);
      setVersion(reply, notice.version);
      return present(notice);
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
      await findNotice(scope, id);
      scope.requireMember();
      const { transaction, organizationId } = scope;
      const version = expectedVersion(request);
      const { count } = await transaction.notice.updateMany({
        where: { organizationId, id, version },
        data: { version: { increment: 1 }, updatedAt: new Date() },
      });
      if (count === 0) throw new ApiError('version_mismatch');
      // The row is locked now, so this is the revision that the caller edited.
      const { venueId, revisions } = await findNotice(scope, id);
      const { title, body, priority, startsAt, endsAt } = revisions[0]!;
      const content = {
        ...{ title, body, priority, startsAt, endsAt },
        ...withoutUndefined(input),
      };
      requireInterval(content);
      requireFittingText(content);
      const revision = await transaction.noticeRevision.create({
        data: {
          ...content,
          organizationId,
          venueId,
          noticeId: id,
          number: version + 1,
          authorId: await scope.actorId(),
        },
        select: { id: true },
      });
      await scope.audit({
        action: 'notice.updated',
        targetType: 'notice',
        targetId: id,
        details: {
          venueId,
          revisionId: revision.id,
          fields: changedFields(input),
        },
      });
      const notice = await findNotice(scope, id);
      setVersion(reply, notice.version);
      return present(notice);
    });
  }
}

async function findNotice(
  { transaction, organizationId }: TenantScope,
  id: string,
): Promise<Notice> {
  const notice = await transaction.notice.findFirst({
    where: { organizationId, id },
    include: latest,
  });
  if (!notice) throw new ApiError('not_found');
  return notice;
}
