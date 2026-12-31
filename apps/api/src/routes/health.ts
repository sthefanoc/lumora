import { Controller, Get, Inject } from '@nestjs/common';
import type { PrismaClient } from '@lumora/db';
import { Public } from '../authentication.ts';
import { DATABASE } from '../tenancy.ts';

/** For load balancers and supervisors. Fails while the database is away. */
@Controller('healthz')
export class HealthController {
  readonly #database: PrismaClient;

  constructor(@Inject(DATABASE) database: PrismaClient) {
    this.#database = database;
  }

  @Public()
  @Get()
  async check() {
    await this.#database.$queryRaw`SELECT 1`;
    return { status: 'ok' };
  }
}
