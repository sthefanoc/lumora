import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { assetSchema, heartbeatSchema } from '@lumora/contracts';
import {
  Prisma,
  withDevice,
  type PrismaClient,
  type Transaction,
} from '@lumora/db';
import { mediaKey, Storage } from '@lumora/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { ApiError, toFieldErrors, type FieldError } from '../errors.ts';
import { SchemaPipe } from '../http.ts';
import { DATABASE } from '../tenancy.ts';
import { eventBatchSchema, ownEventSchema } from './schemas.ts';
import {
  DeviceLimitGuard,
  DeviceRoutes,
  requireDevice,
  resolveSession,
} from './session.ts';

/** A larger difference raises an alert (decision 0004). */
const MAX_CLOCK_DIFFERENCE_MS = 60_000;

/** The drift budget of a device without a network (decision 0004). */
const MAX_DRIFT_MS = 120_000;

/** For devices with an access token, about their own screen only. */
@DeviceRoutes()
@Controller('device')
export class DeviceController {
  readonly #database: PrismaClient;
  readonly #storage: Storage;

  constructor(
    @Inject(DATABASE) database: PrismaClient,
    @Inject(Storage) storage: Storage,
  ) {
    this.#database = database;
    this.#storage = storage;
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
      if (matches(request.headers['if-none-match'], etag)) {
        void reply.header('ETag', etag);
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
      void reply.header('ETag', etag);
      void reply.header('Content-Type', 'application/jose');
      return jws;
    });
  }

  /**
   * A fresh URL for a file of the device's latest manifest. Every reason to
   * refuse gives the same answer.
   */
  @Get('assets/:digest')
  asset(@Req() request: FastifyRequest, @Param('digest') digest: string) {
    const { organizationId, bindingId } = requireDevice(request);
    if (!assetSchema.shape.digest.safeParse(digest).success) {
      throw new ApiError('not_found');
    }
    return this.#run(request, { write: false }, async (transaction) => {
      const now = new Date();
      const latest = await transaction.manifest.findFirst({
        where: { organizationId, bindingId },
        orderBy: { generation: 'desc' },
        select: { generation: true, validUntil: true },
      });
      if (!latest || latest.validUntil <= now) throw new ApiError('not_found');
      const file = await transaction.manifestAsset.findFirst({
        where: {
          organizationId,
          bindingId,
          generation: latest.generation,
          digest,
          OR: [{ rightsExpireAt: null }, { rightsExpireAt: { gt: now } }],
        },
        orderBy: { rightsExpireAt: { sort: 'desc', nulls: 'first' } },
      });
      if (!file) throw new ApiError('not_found');
      return this.#storage.presignDownload(
        mediaKey(organizationId, file.assetId, file.digest),
        { notAfter: file.rightsExpireAt, now },
      );
    });
  }

  @Post('heartbeat')
  @UseGuards(DeviceLimitGuard)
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
      const { lost, gaps } = input.events;
      // A trigger updates the last contact, activation receipt and reporting gaps.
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
          playbackGaps: gaps.map(({ from, to, reason }) => ({
            from: from?.toISOString() ?? null,
            to: to.toISOString(),
            reason,
          })),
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
  @UseGuards(DeviceLimitGuard)
  @HttpCode(200)
  events(
    @Req() request: FastifyRequest,
    @Body(new SchemaPipe(eventBatchSchema))
    { events }: z.infer<typeof eventBatchSchema>,
  ) {
    const { organizationId, venueId, screenId, bindingId } =
      requireDevice(request);
    const schema = ownEventSchema(bindingId);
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
        const period = await findPeriod(transaction, organizationId, bindingId);
        const plays = valid.map((event) => ({
          ...event,
          ...checkStart(event.startedAt, period),
        }));
        // The first report of a play is final. A repeated one changes nothing.
        const stored = await transaction.playbackEvent.createManyAndReturn({
          data: plays.map((event) => ({
            ...event,
            organizationId,
            venueId,
            screenId,
          })),
          skipDuplicates: true,
          select: { startedAt: true, reportedStartedAt: true },
        });
        // Older events may still wait on the device, so an impossible time does
        // not count as delivered. Neither does one that is ahead by drift.
        const delivered = stored.flatMap(({ startedAt, reportedStartedAt }) =>
          reportedStartedAt
            ? []
            : startedAt > period.now
              ? [period.now.getTime() - MAX_DRIFT_MS]
              : [startedAt.getTime()],
        );
        if (delivered.length === 0) {
          return { acknowledged: [...acknowledged], errors };
        }
        const latest = new Date(Math.max(...delivered));
        await transaction.$executeRaw(Prisma.sql`
          UPDATE public.bindings
          SET last_event_at = greatest(last_event_at, ${latest}::timestamptz)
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
    try {
      const result = await withDevice(this.#database, device, options, work);
      if (result.accessible) return result.value;
    } catch (error) {
      // The session can end between two statements, which then find nothing or
      // are refused. That is the answer, not the error it caused.
      await resolveSession(this.#database, device.tokenHash);
      throw error;
    }
    await resolveSession(this.#database, device.tokenHash);
    throw new ApiError('invalid_token');
  }
}

/** The time in which a current device can have played something. */
interface Period {
  confirmedAt: Date;
  now: Date;
}

async function findPeriod(
  transaction: Transaction,
  organizationId: string,
  bindingId: string,
): Promise<Period> {
  const [period] = await transaction.$queryRaw<Period[]>(Prisma.sql`
    SELECT confirmed_at AS "confirmedAt", statement_timestamp() AS now
    FROM public.bindings
    WHERE organization_id = ${organizationId}::uuid AND id = ${bindingId}::uuid`);
  if (!period) throw new ApiError('invalid_token');
  return period;
}

/** Moves an impossible start into the period and keeps the reported one. */
function checkStart(startedAt: Date, { confirmedAt, now }: Period) {
  const time = startedAt.getTime();
  if (time < confirmedAt.getTime() - MAX_DRIFT_MS) {
    return { startedAt: confirmedAt, reportedStartedAt: startedAt };
  }
  if (time > now.getTime() + MAX_DRIFT_MS) {
    return { startedAt: now, reportedStartedAt: startedAt };
  }
  return { startedAt, reportedStartedAt: null };
}

/** If-None-Match uses weak comparison. */
const matches = (header: string | undefined, etag: string) =>
  header !== undefined &&
  header
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, ''))
    .some((tag) => tag === etag || tag === '*');
