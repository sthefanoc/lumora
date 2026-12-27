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
    const tokenHash = hashSecret(token);
    const device = await resolveDeviceToken(this.#database, tokenHash);
    if (!device) throw new ApiError('invalid_token');
    if (device.status !== 'current') throw new ApiError('binding_revoked');
    const { organizationId, venueId, screenId, bindingId } = device;
    request.device = {
      tokenHash,
      organizationId,
      venueId,
      screenId,
      bindingId,
    };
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
