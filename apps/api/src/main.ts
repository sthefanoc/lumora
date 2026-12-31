import { assertRuntimeRole, createDatabase } from '@lumora/db';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig(process.env);
const database = createDatabase({
  role: 'lumora_api',
  url: config.databaseUrl,
});
await assertRuntimeRole(database, 'lumora_api');

const app = await createApp(config, database);
await app.listen({ host: config.host, port: config.port });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    // Finishes open requests, then closes the pool.
    void app
      .close()
      .then(() => database.$disconnect())
      .then(() => process.exit(0));
  });
}
