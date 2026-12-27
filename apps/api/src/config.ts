import { isIP } from 'node:net';
import {
  readStorageConfig,
  storageVariables,
  type StorageConfig,
} from '@lumora/storage';
import { z } from 'zod';

export interface Config {
  environment: 'development' | 'staging' | 'production';
  host: string;
  port: number;
  databaseUrl: string;
  oidc: {
    issuer: string;
    audience: string;
    /** A token proves MFA with any of these `acr` or `amr` values. */
    mfaAcrValues: readonly string[];
    mfaAmrValues: readonly string[];
  };
  consoleUrl: string;
  storage: StorageConfig;
  /** Uploads of one organization that wait for a file or for the worker. */
  pendingUploadLimit: number;
  /** Proxies whose X-Forwarded-For names the real source address. */
  trustedProxies: readonly string[];
  /** Requests per minute (decision 0008). */
  rateLimits: {
    claims: number;
    deviceAuthentication: number;
    deviceTokens: number;
    eventBatches: number;
    heartbeats: number;
    failedSignIns: number;
  };
}

const list = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ''),
  );

/** An IP address, or a network in CIDR form. */
const isNetwork = (value: string) => {
  const [address = '', prefix, ...rest] = value.split('/');
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  if (prefix === undefined) return true;
  // A prefix of 0 would trust everyone.
  return (
    /^[1-9]\d{0,2}$/.test(prefix) &&
    Number(prefix) <= (version === 4 ? 32 : 128)
  );
};

const limit = (value: number) =>
  z.coerce.number().int().min(1).max(100_000).default(value);

const url = z.url({ protocol: /^https?$/ }).refine((value) => {
  const { username, password, search, hash } = new URL(value);
  return !username && !password && !search && !hash;
}, 'Expected a URL without credentials, query or fragment');

const isLoopback = (value: string) => {
  const { hostname } = new URL(value);
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
};

/** Names that public DNS never resolves, and addresses instead of names. */
const isLocalOrTestHost = (value: string) => {
  const hostname = new URL(value).hostname.replace(/\.$/, '');
  return (
    isLoopback(value) ||
    isIP(hostname.replace(/^\[|\]$/g, '')) !== 0 ||
    !hostname.includes('.') ||
    /\.(localhost|test|example|invalid|local)$/.test(hostname)
  );
};

const environmentSchema = z
  .object({
    LUMORA_ENV: z.enum(['development', 'staging', 'production']),
    HOST: z.string().min(1).optional(),
    PORT: z.coerce.number().int().min(0).max(65_535).default(8080),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    OIDC_ISSUER: url,
    OIDC_AUDIENCE: z.string().min(1),
    OIDC_MFA_ACR_VALUES: list,
    OIDC_MFA_AMR_VALUES: list,
    CONSOLE_URL: url,
    ...storageVariables,
    TRUSTED_PROXIES: list.refine(
      (values) => values.every(isNetwork),
      'Expected IP addresses or networks',
    ),
    PENDING_UPLOAD_LIMIT: limit(20),
    RATE_LIMIT_CLAIMS: limit(10),
    RATE_LIMIT_DEVICE_AUTHENTICATION: limit(600),
    RATE_LIMIT_DEVICE_TOKENS: limit(10),
    RATE_LIMIT_EVENT_BATCHES: limit(120),
    RATE_LIMIT_HEARTBEATS: limit(10),
    RATE_LIMIT_FAILED_SIGN_INS: limit(30),
  })
  .superRefine((env, context) => {
    const report = (name: keyof typeof env, message: string) => {
      context.addIssue({ code: 'custom', path: [name], message });
    };
    if (
      env.OIDC_MFA_ACR_VALUES.length === 0 &&
      env.OIDC_MFA_AMR_VALUES.length === 0
    ) {
      report('OIDC_MFA_ACR_VALUES', 'Set this or OIDC_MFA_AMR_VALUES');
    }

    // The test issuer signs in anyone. It serves only loopback HTTP, which the
    // other environments refuse, and development refuses everything else.
    if (env.LUMORA_ENV === 'development') {
      for (const name of [
        'DATABASE_URL',
        'OIDC_ISSUER',
        'CONSOLE_URL',
        'STORAGE_ENDPOINT',
      ] as const) {
        if (!isLoopback(env[name])) {
          report(name, 'Development uses loopback addresses only');
        }
      }
      if (env.HOST !== undefined && env.HOST !== '127.0.0.1') {
        report('HOST', 'Development listens on 127.0.0.1 only');
      }
      return;
    }
    // Browsers and players use the storage endpoint in signed URLs.
    for (const name of [
      'OIDC_ISSUER',
      'CONSOLE_URL',
      'STORAGE_ENDPOINT',
    ] as const) {
      if (!env[name].startsWith('https://') || isLocalOrTestHost(env[name])) {
        report(name, 'Expected HTTPS and a public host name');
      }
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
  const { data } = result;
  return {
    environment: data.LUMORA_ENV,
    host:
      data.HOST ??
      (data.LUMORA_ENV === 'development' ? '127.0.0.1' : '0.0.0.0'),
    port: data.PORT,
    databaseUrl: data.DATABASE_URL,
    oidc: {
      issuer: data.OIDC_ISSUER,
      audience: data.OIDC_AUDIENCE,
      mfaAcrValues: data.OIDC_MFA_ACR_VALUES,
      mfaAmrValues: data.OIDC_MFA_AMR_VALUES,
    },
    consoleUrl: data.CONSOLE_URL.replace(/\/$/, ''),
    storage: readStorageConfig(data),
    pendingUploadLimit: data.PENDING_UPLOAD_LIMIT,
    trustedProxies: data.TRUSTED_PROXIES,
    rateLimits: {
      claims: data.RATE_LIMIT_CLAIMS,
      deviceAuthentication: data.RATE_LIMIT_DEVICE_AUTHENTICATION,
      deviceTokens: data.RATE_LIMIT_DEVICE_TOKENS,
      eventBatches: data.RATE_LIMIT_EVENT_BATCHES,
      heartbeats: data.RATE_LIMIT_HEARTBEATS,
      failedSignIns: data.RATE_LIMIT_FAILED_SIGN_INS,
    },
  };
}
