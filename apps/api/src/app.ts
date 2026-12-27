import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import type { PrismaClient } from '@lumora/db';
import { Storage } from '@lumora/storage';
import { LogController, type FastifyServerOptions } from 'fastify';
import { AssetsController } from './assets/assets.ts';
import { AuthenticationGuard, TokenVerifier } from './authentication.ts';
import type { Config } from './config.ts';
import { BindingsController } from './devices/bindings.ts';
import { DeviceController } from './devices/delivery.ts';
import { DevicesController } from './devices/identity.ts';
import { OperatorDevicesController } from './devices/operator.ts';
import { DeviceGuard } from './devices/session.ts';
import { describe, ErrorFilter } from './errors.ts';
import { CampaignsController } from './publishing/campaigns.ts';
import { NoticesController } from './publishing/notices.ts';
import { PublicationsController } from './publishing/publications.ts';
import { RateLimits } from './rate-limits.ts';
import { AccessGrantsController } from './routes/access-grants.ts';
import { AuditEventsController } from './routes/audit-events.ts';
import { GroupsController } from './routes/groups.ts';
import { HealthController } from './routes/health.ts';
import { InvitationsController } from './routes/invitations.ts';
import { MeController } from './routes/me.ts';
import { MembershipsController } from './routes/memberships.ts';
import { OrganizationsController } from './routes/organizations.ts';
import { ScreensController } from './routes/screens.ts';
import { VenuesController } from './routes/venues.ts';
import { DATABASE, Tenancy } from './tenancy.ts';
import { CONFIG } from './tokens.ts';

@Module({
  controllers: [
    AccessGrantsController,
    AssetsController,
    AuditEventsController,
    BindingsController,
    CampaignsController,
    DeviceController,
    DevicesController,
    GroupsController,
    HealthController,
    InvitationsController,
    MeController,
    MembershipsController,
    NoticesController,
    OperatorDevicesController,
    OrganizationsController,
    PublicationsController,
    ScreensController,
    VenuesController,
  ],
  providers: [
    DeviceGuard,
    RateLimits,
    Tenancy,
    { provide: APP_GUARD, useClass: AuthenticationGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
class AppModule {
  static create(config: Config, database: PrismaClient): DynamicModule {
    return {
      module: AppModule,
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DATABASE, useValue: database },
        { provide: Storage, useValue: new Storage(config.storage) },
        { provide: TokenVerifier, useValue: new TokenVerifier(config.oidc) },
      ],
    };
  }
}

/** Fastify logs some errors itself. Their messages can repeat input. */
const serializeError = (error: unknown) => ({
  type: 'Error',
  message: '',
  stack: '',
  ...describe(error),
});

/** `logStream` receives the JSON log lines instead of standard output. */
export async function createApp(
  config: Config,
  database: PrismaClient,
  logStream?: { write: (line: string) => void },
): Promise<NestFastifyApplication> {
  const options: FastifyServerOptions = {
    logger: {
      level: 'info',
      // Requests are logged by the hook below, without headers, query or body.
      serializers: { req: () => ({}), res: () => ({}), err: serializeError },
      ...(logStream && { stream: logStream }),
    },
    logController: new LogController({
      disableRequestLogging: true,
      requestIdLogLabel: 'requestId',
    }),
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    // Decides which address the rate limits count.
    trustProxy:
      config.trustedProxies.length > 0 ? [...config.trustedProxies] : false,
  };
  const adapter = new FastifyAdapter(options);
  const server = adapter.getInstance();
  server.decorateRequest('person', null);
  server.decorateRequest('device', null);
  server.addHook('onRequest', async (request, reply) => {
    void reply
      .header('X-Request-Id', request.id)
      .header('Cache-Control', 'no-store');
  });
  server.addHook('onResponse', async (request, reply) => {
    request.log.info(
      {
        method: request.method,
        // The pattern, because a path could contain anything.
        route: request.routeOptions.url ?? null,
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      'request',
    );
  });

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.create(config, database),
    adapter,
    { logger: false, abortOnError: false },
  );
  app.setGlobalPrefix('v1', { exclude: ['healthz'] });
  return app;
}
