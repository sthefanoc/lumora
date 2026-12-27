import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  Prisma,
  withDevice,
  type PrismaClient,
  type Transaction,
} from '@lumora/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { ApiError, toFieldErrors, type FieldError } from '../errors.ts';
import { SchemaPipe } from '../http.ts';
import { DATABASE } from '../tenancy.ts';
import {
  eventBatchSchema,
  heartbeatSchema,
  playbackEventSchema,
} from './schemas.ts';
import { DeviceRoutes, requireDevice } from './session.ts';

/** A larger difference raises an alert (decision 0004). */
const MAX_CLOCK_DIFFERENCE_MS = 60_000;

/** For devices with an access token, about their own screen only. */
@DeviceRoutes()
@Controller('device')
export class DeviceController {
  readonly #database: PrismaClient;

  constructor(@Inject(DATABASE) database: PrismaClient) {
    this.#database = database;
  }

  @Get('manifest')
  manifest(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { organizationId, screenId, bindingId } = requireDevice(request);
    return this.#run(request, { write: false }, async (transaction) => {
      const latest = await transaction.manifest.findFirst({
        where: { organizationId, bindingId },
        orderBy: { generation: 'desc' },
        select: { generation: true, payloadDigest: true },
      });
      if (!latest) throw new ApiError('manifest_not_available');
      const etag = `"${Buffer.from(latest.payloadDigest).toString('hex')}"`;
      void reply.header('ETag', etag);
      if (matches(request.headers['if-none-match'], etag)) {
        void reply.status(304);
        return undefined;
      }
      const { jws } = await transaction.manifest.findUniqueOrThrow({
        where: {
          organizationId_screenId_generation: {
            organizationId,
            screenId,
            generation: latest.generation,
          },
        },
        select: { jws: true },
      });
      void reply.header('Content-Type', 'application/jose');
      return jws;
    });
  }

  @Post('heartbeat')
  @HttpCode(200)
  heartbeat(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(heartbeatSchema))
    input: z.infer<typeof heartbeatSchema>,
  ) {
    const { organizationId, venueId, screenId, bindingId } =
      requireDevice(request);
    return this.#run(request, { write: true }, async (transaction) => {
      const serverTime = new Date();
      const clockDifferenceMs = input.sentAt.getTime() - serverTime.getTime();
      const { lost } = input.events;
      // A trigger updates the last contact, activation receipt and lost events.
      const { id } = await transaction.heartbeat.create({
        data: {
          organizationId,
          venueId,
          screenId,
          bindingId,
          activeGeneration: input.active?.generation ?? null,
          activatedAt: input.active?.activatedAt ?? null,
          stagedGeneration: input.stagedGeneration,
          highestAcceptedGeneration: input.highestAcceptedGeneration,
          supportedSchemas: input.supportedSchemas,
          queuedEvents: input.events.queued,
          lostEvents: lost?.count ?? 0,
          lostFrom: lost?.from ?? null,
          lostTo: lost?.to ?? null,
          diagnostics: {
            softwareVersion: input.softwareVersion,
            clock: { ...input.clock, differenceMs: clockDifferenceMs },
            lastProgressAt:
              input.renderer.lastProgressAt?.toISOString() ?? null,
            disk: input.disk,
            temperatureCelsius: input.temperatureCelsius,
            errors: input.errors,
          },
        },
        select: { id: true },
      });

      const screen = await transaction.screen.findFirstOrThrow({
        where: { organizationId, id: screenId },
        select: { generation: true },
      });
      const issuedGeneration = Number(screen.generation ?? 0);
      const alert = (code: string, details: object) => {
        request.log.warn(
          {
            alert: { code, organizationId, screenId, bindingId, ...details },
          },
          'device alert',
        );
      };
      if (input.highestAcceptedGeneration > issuedGeneration) {
        // Never adopted from the device. An operator advances the counter.
        alert('generation_behind', {
          issuedGeneration,
          highestAcceptedGeneration: input.highestAcceptedGeneration,
        });
      }
      if (Math.abs(clockDifferenceMs) > MAX_CLOCK_DIFFERENCE_MS) {
        alert('clock_difference', { differenceMs: clockDifferenceMs });
      }
      return { id, serverTime };
    });
  }

  @Post('events')
  @HttpCode(200)
  events(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(eventBatchSchema))
    { events }: z.infer<typeof eventBatchSchema>,
  ) {
    const { organizationId, venueId, screenId, bindingId } =
      requireDevice(request);
    const schema = playbackEventSchema(bindingId);
    const valid: z.infer<typeof schema>[] = [];
    const acknowledged = new Set<string>();
    const errors: {
      index: number;
      id: string | null;
      fieldErrors: FieldError[];
    }[] = [];
    events.forEach((event, index) => {
      const result = schema.safeParse(event, { reportInput: true });
      if (result.success) {
        valid.push(result.data);
        // As sent, so that the player finds it in its queue.
        acknowledged.add((event as { id: string }).id);
      } else {
        const id = schema.shape.id.safeParse(
          (event as { id?: unknown } | null)?.id,
        );
        errors.push({
          index,
          id: id.success ? id.data : null,
          fieldErrors: result.error.issues.flatMap((entry) =>
            toFieldErrors(entry),
          ),
        });
      }
    });

    return this.#run(request, { write: true }, async (transaction) => {
      if (valid.length > 0) {
        // The first report of a play is final. A repeated one changes nothing.
        await transaction.playbackEvent.createMany({
          data: valid.map((event) => ({
            ...event,
            organizationId,
            venueId,
            screenId,
          })),
          skipDuplicates: true,
        });
        const latest = new Date(
          Math.max(...valid.map(({ startedAt }) => startedAt.getTime())),
        );
        await transaction.$executeRaw(Prisma.sql`
          UPDATE public.bindings
          SET last_event_at = greatest(last_event_at,
            least(${latest}::timestamptz, statement_timestamp()))
          WHERE organization_id = ${organizationId}::uuid
            AND id = ${bindingId}::uuid`);
      }
      return { acknowledged: [...acknowledged], errors };
    });
  }

  async #run<T>(
    request: FastifyRequest,
    options: { write: boolean },
    work: (transaction: Transaction) => Promise<T>,
  ): Promise<T> {
    const device = requireDevice(request);
    const result = await withDevice(this.#database, device, options, work);
    // Ended since the guard checked it. The next request learns why.
    if (!result.accessible) throw new ApiError('invalid_token');
    return result.value;
  }
}

/** If-None-Match uses weak comparison. */
const matches = (header: string | undefined, etag: string) =>
  header !== undefined &&
  header
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .some((tag) => tag === etag || tag === '*');
