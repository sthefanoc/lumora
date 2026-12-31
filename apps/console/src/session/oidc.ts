/** Authorization code flow with PKCE (decision 0007). No library is needed. */

export interface OidcConfig {
  issuer: string;
  clientId: string;
  scope: string;
  mfaAcrValues: string[];
}

export interface Provider {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  end_session_endpoint?: string;
}

export interface Tokens {
  accessToken: string;
  /** On the clock of `performance.now()`, which nobody can change. */
  expiresAt: number;
  refreshToken: string | null;
  idToken: string | null;
}

/** What must survive the visit to the identity provider. */
export interface PendingSignIn {
  state: string;
  verifier: string;
}

export class SignInError extends Error {}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
const randomValue = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export const redirectUri = () => `${location.origin}/callback`;

export async function discover(issuer: string): Promise<Provider> {
  const response = await fetch(
    `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
  );
  if (!response.ok) throw new SignInError('discovery');
  const provider = (await response.json()) as Provider;
  if (provider.issuer !== issuer) throw new SignInError('issuer');
  return provider;
}

export async function createSignIn(
  provider: Provider,
  config: OidcConfig,
  { mfa }: { mfa: boolean },
): Promise<{ url: string; pending: PendingSignIn }> {
  const pending = { state: randomValue(), verifier: randomValue() };
  const challenge = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(pending.verifier),
  );
  const url = new URL(provider.authorization_endpoint);
  const parameters = {
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: redirectUri(),
    scope: config.scope,
    state: pending.state,
    code_challenge: base64url(new Uint8Array(challenge)),
    code_challenge_method: 'S256',
    ...(mfa &&
      (config.mfaAcrValues.length > 0
        ? { acr_values: config.mfaAcrValues.join(' ') }
        : { prompt: 'login' })),
  };
  for (const [name, value] of Object.entries(parameters)) {
    url.searchParams.set(name, value);
  }
  return { url: url.href, pending };
}

/** Exchanges the answer of the identity provider for tokens. */
export async function redeem(
  provider: Provider,
  config: OidcConfig,
  pending: PendingSignIn,
  answer: URLSearchParams,
): Promise<Tokens> {
  const code = answer.get('code');
  const issuer = answer.get('iss');
  if (
    code === null ||
    answer.get('state') !== pending.state ||
    (issuer !== null && issuer !== provider.issuer)
  ) {
    throw new SignInError('answer');
  }
  return requestTokens(provider, {
    grant_type: 'authorization_code',
    client_id: config.clientId,
    redirect_uri: redirectUri(),
    code,
    code_verifier: pending.verifier,
  });
}

export const refresh = (
  provider: Provider,
  config: OidcConfig,
  refreshToken: string,
): Promise<Tokens> =>
  requestTokens(provider, {
    grant_type: 'refresh_token',
    client_id: config.clientId,
    refresh_token: refreshToken,
  });

async function requestTokens(
  provider: Provider,
  form: Record<string, string>,
): Promise<Tokens> {
  const startedAt = performance.now();
  const response = await fetch(provider.token_endpoint, {
    method: 'POST',
    body: new URLSearchParams(form),
  });
  if (!response.ok) throw new SignInError('token');
  const body = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    id_token?: string;
  };
  if (!body.access_token) throw new SignInError('token');
  return {
    accessToken: body.access_token,
    expiresAt: startedAt + (body.expires_in ?? 300) * 1000,
    // A provider that does not rotate the token leaves it out.
    refreshToken: body.refresh_token ?? form.refresh_token ?? null,
    idToken: body.id_token ?? null,
  };
}

/** Ends the session of the identity provider too, if it supports that. */
export function signOutUrl(
  provider: Provider,
  config: OidcConfig,
  idToken: string | null,
): string {
  if (!provider.end_session_endpoint) return '/';
  const url = new URL(provider.end_session_endpoint);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('post_logout_redirect_uri', `${location.origin}/`);
  if (idToken) url.searchParams.set('id_token_hint', idToken);
  return url.href;
}
