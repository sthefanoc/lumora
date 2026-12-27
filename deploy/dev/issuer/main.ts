import { createTestIssuer } from './issuer.ts';
import settings from './settings.json' with { type: 'json' };

const port = Number(new URL(settings.issuer).port);
// The container publishes this port on the host's loopback address only.
createTestIssuer(settings).server.listen(port, '0.0.0.0', () => {
  console.log(`Test issuer at ${settings.issuer}`);
});
process.once('SIGTERM', () => process.exit(0));
