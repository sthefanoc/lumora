import {
  applyDecorators,
  Inject,
  Injectable,
  UseGuards,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import {
  resolveDeviceToken,
  type DeviceSession,
  type PrismaClient,
} from '@lumora/db';
import type { FastifyRequest } from 'fastify';
import { bearerToken, Public } from '../authentication.ts';
import { ApiError } from '../errors.ts';
import { RateLimits } from '../rate-limits.ts';
import { DATABASE } from '../tenancy.ts';
import { hashSecret } from './secrets.ts';

declare module 'fastify' {
  interface FastifyRequest {
    device: DeviceSession | null;
  }
}

/** Accepts only the access token of a device with a current binding. */
@Injectable()
export class DeviceGuard implements CanActivate {
  readonly #database: PrismaClient;

  constructor(@Inject(DATABASE) database: PrismaClient) {
    this.#database = database;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const token = bearerToken(request);
    if (token === undefined) throw new ApiError('invalid_token');
    request.device = await resolveSession(this.#database, hashSecret(token));
    return true;
  }
}

/** Throws when the token or the binding has ended. */
export async function resolveSession(
  database: PrismaClient,
  tokenHash: Uint8Array,
): Promise<DeviceSession> {
  const device = await resolveDeviceToken(database, tokenHash);
  if (!device) throw new ApiError('invalid_token');
  if (device.status !== 'current') throw new ApiError('binding_revoked');
  const { organizationId, venueId, screenId, bindingId } = device;
  return { tokenHash, organizationId, venueId, screenId, bindingId };
}

/** Limits the writes of one device. It runs before validation. */
@Injectable()
export class DeviceLimitGuard implements CanActivate {
  readonly #limits: RateLimits;

  constructor(@Inject(RateLimits) limits: RateLimits) {
    this.#limits = limits;
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const isHeartbeat = request.routeOptions.url?.endsWith('/heartbeat');
    this.#limits.consumeForBinding(
      isHeartbeat ? 'heartbeats' : 'eventBatches',
      requireDevice(request).bindingId,
    );
    return true;
  }
}

/** A route for devices. The token of a person does not open it. */
export const DeviceRoutes = () =>
  applyDecorators(Public(), UseGuards(DeviceGuard));

export function requireDevice(request: FastifyRequest): DeviceSession {
  if (!request.device) throw new ApiError('invalid_token');
  return request.device;
}
