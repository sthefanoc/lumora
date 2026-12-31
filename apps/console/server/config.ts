import { isIP } from 'node:net';
import { z } from 'zod';

/** What the page reads from `/config.json`. Nothing in it is secret. */
export interface PublicConfig {
  issuer: string;
  clientId: string;
  scope: string;
  /** Asks the identity provider for MFA. Empty when it always requires it. */
  mfaAcrValues: string[];
}

export interface ServerConfig {
  host: string;
  port: number;
  public: PublicConfig;
  /** Origins that the page may contact besides its own. */
  identityOrigins: string[];
  storageOrigin: string;
  /** Development only. Elsewhere the reverse proxy sends `/v1` to the API. */
  apiProxyUrl: string | null;
}

const list = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(/[\s,]+/)
      .map((entry) => entry.trim())
      .filter((entry) => entry !== ''),
  );

const isLoopback = (url: string) =>
  URL.canParse(url) &&
  ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);

const isPublic = (url: string) => {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname } = new URL(url);
  return (
    protocol === 'https:' &&
    hostname.includes('.') &&
    isIP(hostname.replace(/^\[|\]$/g, '')) === 0 &&
    !/\.(localhost|test|example|invalid|local)$/.test(hostname)
  );
};

/** Strict, because a `;` in a host is valid but would end a policy directive. */
const isOrigin = (value: string) =>
  /^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(value) &&
  URL.canParse(value) &&
  new URL(value).origin === value;
const origin = z.string().refine(isOrigin, 'Expected an origin');

const schema = z
  .object({
    LUMORA_ENV: z.enum(['development', 'staging', 'production']),
    HOST: z.string().min(1).optional(),
    PORT: z.coerce.number().int().min(0).max(65_535).default(8080),
    OIDC_ISSUER: z
      .url({ protocol: /^https?$/ })
      .refine(
        (url) => URL.canParse(url) && isOrigin(new URL(url).origin),
        'Expected a host name',
      ),
    OIDC_CLIENT_ID: z.string().min(1),
    OIDC_SCOPE: z.string().min(1).default('openid'),
    OIDC_MFA_ACR_VALUES: list,
    OIDC_ORIGINS: list.pipe(z.array(origin)),
    STORAGE_ENDPOINT: origin,
    API_PROXY_URL: origin.optional(),
  })
  .superRefine((env, context) => {
    const report = (name: keyof typeof env, message: string) => {
      context.addIssue({ code: 'custom', path: [name], message });
    };
    const urls = [
      ['OIDC_ISSUER', env.OIDC_ISSUER],
      ['STORAGE_ENDPOINT', env.STORAGE_ENDPOINT],
      ...env.OIDC_ORIGINS.map((value) => ['OIDC_ORIGINS', value] as const),
    ] as const;
    if (env.LUMORA_ENV === 'development') {
      for (const [name, url] of urls) {
        if (!isLoopback(url)) {
          report(name, 'Development uses loopback addresses only');
        }
      }
      if (env.API_PROXY_URL && !isLoopback(env.API_PROXY_URL)) {
        report('API_PROXY_URL', 'Development uses loopback addresses only');
      }
      if (env.HOST !== undefined && env.HOST !== '127.0.0.1') {
        report('HOST', 'Development listens on 127.0.0.1 only');
      }
      return;
    }
    for (const [name, url] of urls) {
      if (!isPublic(url)) {
        report(name, 'Expected HTTPS and a public host name');
      }
    }
    if (env.API_PROXY_URL) {
      report('API_PROXY_URL', 'Only development forwards requests');
    }
  });

/** Reports the names of invalid variables, never their values. */
export function loadConfig(env: NodeJS.ProcessEnv): ServerConfig {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map(
      ({ path, message }) => `${path.join('.')}: ${message}`,
    );
    throw new Error(`Invalid configuration\n${problems.join('\n')}`);
  }
  const { data } = result;
  const isDevelopment = data.LUMORA_ENV === 'development';
  return {
    host: data.HOST ?? (isDevelopment ? '127.0.0.1' : '0.0.0.0'),
    port: data.PORT,
    public: {
      issuer: data.OIDC_ISSUER,
      clientId: data.OIDC_CLIENT_ID,
      scope: data.OIDC_SCOPE,
      mfaAcrValues: data.OIDC_MFA_ACR_VALUES,
    },
    identityOrigins: [
      ...new Set([new URL(data.OIDC_ISSUER).origin, ...data.OIDC_ORIGINS]),
    ],
    storageOrigin: data.STORAGE_ENDPOINT,
    apiProxyUrl: data.API_PROXY_URL ?? null,
  };
}
