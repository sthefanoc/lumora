import path from 'node:path';
import { loadConfig } from './config.ts';
import { createConsoleServer } from './server.ts';

const config = loadConfig(process.env);
const server = await createConsoleServer(
  config,
  path.resolve(import.meta.dirname, '../dist'),
);
server.listen(config.port, config.host, () => {
  console.log(JSON.stringify({ message: 'console_started' }));
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
