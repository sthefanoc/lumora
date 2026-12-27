import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { listDeviceHealth, type DeviceHealth } from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pageFields, readCursor, SchemaPipe, toPage, uuid } from '../http.ts';
import { requireOperator } from '../routes/organizations.ts';
import { Tenancy } from '../tenancy.ts';

const querySchema = z.strictObject({
  ...pageFields,
  organizationId: uuid.optional(),
});

const toNumber = (value: bigint | null) =>
  value === null ? null : Number(value);

const present = (device: DeviceHealth) => ({
  bindingId: device.bindingId,
  organizationId: device.organizationId,
  screenId: device.screenId,
  confirmedAt: device.confirmedAt,
  lastContactAt: device.lastContactAt,
  issuedGeneration: Number(device.issuedGeneration),
  activeGeneration: toNumber(device.activeGeneration),
  stagedGeneration: toNumber(device.stagedGeneration),
  highestAcceptedGeneration: toNumber(device.highestAcceptedGeneration),
  /** The counter fell behind the player, as after a restore (decision 0003). */
  generationBehind:
    (device.highestAcceptedGeneration ?? 0n) > device.issuedGeneration,
  supportedSchemas: device.supportedSchemas,
  queuedEvents: device.queuedEvents,
  lostEvents: device.lostEvents,
  diagnostics: device.diagnostics,
});

/** For platform operators. Returns no names and no tenant content. */
@Controller('operator/devices')
export class OperatorDevicesController {
  readonly #tenancy: Tenancy;

  constructor(@Inject(Tenancy) tenancy: Tenancy) {
    this.#tenancy = tenancy;
  }

  @Get()
  list(
    @Req() request: FastifyRequest,
    @Query(new SchemaPipe(querySchema)) query: z.infer<typeof querySchema>,
  ) {
    const after = readCursor(query.cursor);
    return this.#tenancy.identity(request, async (scope) => {
      const operatorId = await requireOperator(scope, request);
      const rows = await listDeviceHealth(scope.transaction, {
        organizationId: query.organizationId ?? null,
        after,
        limit: query.limit + 1,
      });
      scope.logRecorded({
        actorOperatorId: operatorId,
        action: 'devices.listed',
      });
      return toPage(
        rows,
        query.limit,
        ({ createdAt, bindingId }) => ({ createdAt, id: bindingId }),
        present,
      );
    });
  }
}
