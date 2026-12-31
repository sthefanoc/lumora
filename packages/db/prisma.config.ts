import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema',
  migrations: { path: 'prisma/migrations' },
  // Migrations run as the schema owner, never as the API's role. The value is
  // empty for commands that need no database, such as `prisma generate`.
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? '' },
});
