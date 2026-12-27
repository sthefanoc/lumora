import { Controller, Get, Inject, Query, Req, Res } from '@nestjs/common';
import type { Prisma } from '@lumora/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { toCsv } from '../csv.ts';
import {
  instant,
  pageFields,
  readCursor,
  SchemaPipe,
  toPage,
  uuid,
} from '../http.ts';
import { Tenancy } from '../tenancy.ts';

const querySchema = z.strictObject({
  ...pageFields,
  format: z.enum(['json', 'csv']).default('json'),
  action: z
    .string()
    .regex(/^[a-z_.]{1,100}$/)
    .optional(),
  actorId: uuid.optional(),
  targetId: uuid.optional(),
  /** Inclusive start and exclusive end. */
  from: instant.optional(),
  to: instant.optional(),
});

type AuditEvent = Prisma.AuditEventGetPayload<object>;

const present = (event: AuditEvent) => ({
  id: event.id,
  occurredAt: event.occurredAt,
  actorType: event.actorOperatorId === null ? 'member' : 'operator',
  actorId: event.actorOperatorId ?? event.actorUserId,
  action: event.action,
  targetType: event.targetType,
  targetId: event.targetId,
  details: event.details,
  requestId: event.requestId,
});

/** Newest first, for administrators and operators with a grant. */
@Controller('audit-events')
export class AuditEventsController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Get()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Query(new SchemaPipe(querySchema)) query: z.infer<typeof querySchema>,
  ) {
    const position = readCursor(query.cursor);
    return this.#tenancy.organization(request, async (scope) => {
      scope.requireFullRead();
      const filters: Prisma.AuditEventWhereInput[] = [];
      if (position) {
        const { createdAt: occurredAt, id } = position;
        filters.push({
          OR: [
            { occurredAt: { lt: occurredAt } },
            { occurredAt, id: { lt: id } },
          ],
        });
      }
      if (query.actorId) {
        filters.push({
          OR: [
            { actorUserId: query.actorId },
            { actorOperatorId: query.actorId },
          ],
        });
      }
      if (query.action) filters.push({ action: query.action });
      if (query.targetId) filters.push({ targetId: query.targetId });
      if (query.from) filters.push({ occurredAt: { gte: query.from } });
      if (query.to) filters.push({ occurredAt: { lt: query.to } });

      const rows = await scope.transaction.auditEvent.findMany({
        where: { organizationId: scope.organizationId, AND: filters },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      });
      const page = toPage(
        rows,
        query.limit,
        ({ occurredAt, id }) => ({ createdAt: occurredAt, id }),
        present,
      );
      if (query.format === 'json') return page;

      // A CSV page has no room for the cursor, so a header carries it.
      if (page.nextCursor !== null) {
        void reply.header('X-Next-Cursor', page.nextCursor);
      }
      void reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header(
          'Content-Disposition',
          'attachment; filename="audit-events.csv"',
        );
      return toCsv(
        [
          'id',
          'occurredAt',
          'actorType',
          'actorId',
          'action',
          'targetType',
          'targetId',
          'details',
          'requestId',
        ],
        page.items.map((item) => ({
          ...item,
          occurredAt: item.occurredAt.toISOString(),
          details: JSON.stringify(item.details),
        })),
      );
    });
  }
}
