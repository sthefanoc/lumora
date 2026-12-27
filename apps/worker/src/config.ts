import {
  readStorageConfig,
  storageVariables,
  type StorageConfig,
} from '@lumora/storage';
import { z } from 'zod';

export interface Config {
  environment: 'development' | 'staging' | 'production';
  databaseUrl: string;
  storage: StorageConfig;
}

const isLoopback = (value: string) =>
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(value).hostname);

const environmentSchema = z
  .object({
    LUMORA_ENV: z.enum(['development', 'staging', 'production']),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    ...storageVariables,
  })
  .superRefine((env, context) => {
    const report = (name: keyof typeof env, message: string) => {
      context.addIssue({ code: 'custom', path: [name], message });
    };
    if (env.LUMORA_ENV === 'development') {
      for (const name of ['DATABASE_URL', 'STORAGE_ENDPOINT'] as const) {
        if (!isLoopback(env[name])) {
          report(name, 'Development uses loopback addresses only');
        }
      }
    } else if (
      !env.STORAGE_ENDPOINT.startsWith('https://') ||
      isLoopback(env.STORAGE_ENDPOINT)
    ) {
      report('STORAGE_ENDPOINT', 'Expected HTTPS and a public host name');
    }
  });

/** Reports the names of invalid variables, never their values. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const result = environmentSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      ({ path, message }) => `${path.join('.')}: ${message}`,
    );
    throw new Error(`Invalid configuration\n${problems.join('\n')}`);
  }
  return {
    environment: result.data.LUMORA_ENV,
    databaseUrl: result.data.DATABASE_URL,
    storage: readStorageConfig(result.data),
  };
}
