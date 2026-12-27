import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { prisma } from './deploy.ts';

/** The PostgreSQL server of deploy/dev. Override it to use another one. */
const adminUrl =
  process.env.LUMORA_TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@127.0.0.1:55432/postgres';

export interface TestDatabase {
  /** Superuser. Bypasses row policies: only for fixtures and inspection. */
  adminUrl: string;
  /** Owner of the schema, without superuser rights. */
  ownerUrl: string;
  /** Member of the runtime role, like the API in a deployment. */
  apiUrl: string;
  /** Member of the worker role. */
  workerUrl: string;
  drop: () => Promise<void>;
}

/** Creates a migrated database with its own login roles. */
export async function createTestDatabase(
  options: { migrate: boolean } = { migrate: true },
): Promise<TestDatabase> {
  const name = `lumora_test_${randomBytes(6).toString('hex')}`;
  const owner = `${name}_owner`;
  const api = `${name}_api`;
  const worker = `${name}_worker`;
  const password = randomBytes(16).toString('hex');

  await administer(async (client) => {
    // Roles are shared by the server. The lock keeps parallel files apart.
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('lumora_test'))`);
    for (const role of ['lumora_api', 'lumora_worker', 'lumora_functions']) {
      const { rowCount } = await client.query(
        'SELECT FROM pg_roles WHERE rolname = $1',
        [role],
      );
      if (rowCount === 0) await client.query(`CREATE ROLE ${role} NOLOGIN`);
    }
    await client.query(
      `CREATE ROLE ${owner} LOGIN PASSWORD '${password}' IN ROLE lumora_functions`,
    );
    await client.query(
      `CREATE ROLE ${api} LOGIN PASSWORD '${password}' IN ROLE lumora_api`,
    );
    await client.query(
      `CREATE ROLE ${worker} LOGIN PASSWORD '${password}' IN ROLE lumora_worker`,
    );
    await client.query('COMMIT');
    await client.query(`CREATE DATABASE ${name} OWNER ${owner}`);
  });

  const url = (user: string) => {
    const result = new URL(adminUrl);
    result.pathname = name;
    result.username = user;
    result.password = password;
    return result.href;
  };
  const admin = new URL(adminUrl);
  admin.pathname = name;

  const database: TestDatabase = {
    adminUrl: admin.href,
    ownerUrl: url(owner),
    apiUrl: url(api),
    workerUrl: url(worker),
    drop: () =>
      administer(async (client) => {
        await client.query(`DROP DATABASE ${name} WITH (FORCE)`);
        await client.query(`DROP ROLE ${owner}, ${api}, ${worker}`);
      }),
  };
  if (options.migrate) {
    try {
      await prisma(database.ownerUrl, 'migrate', 'deploy');
    } catch (error) {
      await database.drop();
      throw error;
    }
  }
  return database;
}

async function administer(
  work: (client: pg.Client) => Promise<void>,
): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      'Tests need PostgreSQL. Run `pnpm dev:up` or set LUMORA_TEST_DATABASE_URL',
      { cause: error },
    );
  }
  try {
    await work(client);
  } finally {
    await client.end();
  }
}
