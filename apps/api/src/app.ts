import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import type { PrismaClient } from '@lumora/db';
import { LogController, type FastifyServerOptions } from 'fastify';
import { AuthenticationGuard, TokenVerifier } from './authentication.ts';
import type { Config } from './config.ts';
import { describe, ErrorFilter } from './errors.ts';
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
    AuditEventsController,
    GroupsController,
    HealthController,
    InvitationsController,
    MeController,
    MembershipsController,
    OrganizationsController,
    ScreensController,
    VenuesController,
  ],
  providers: [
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
  };
  const adapter = new FastifyAdapter(options);
  const server = adapter.getInstance();
  server.decorateRequest('person', null);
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
