import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';

// Test-only OpenID Connect issuer. Anyone can sign in as anyone, so it exists
// for development and automated tests only. It refuses an issuer URL that is
// not loopback HTTP, and the API accepts such a URL only in development. The
// key is new at every start.
//
// It uses nothing but Node.js, so the container needs no installation.

export interface IssuerOptions {
  /** Base URL that the browser and the API use. */
  issuer: string;
  audience: string;
  clientId: string;
  redirectUris: readonly string[];
  /** Subjects offered by the sign-in page. */
  subjects: readonly string[];
}

interface Authorization {
  subject: string;
  mfa: boolean;
  nonce: string | null;
  /** The client asked for the scope `offline_access`. */
  offline: boolean;
  codeChallenge: string;
  redirectUri: string;
  expiresAt: number;
}

export interface TestIssuer {
  server: Server;
  /** Signs any claims, for tests of the API's verification. */
  signToken: (
    claims: Record<string, unknown>,
    options?: { header?: Record<string, unknown>; key?: KeyObject },
  ) => string;
  accessClaims: (subject: string, mfa: boolean) => Record<string, unknown>;
}

const TOKEN_LIFETIME_S = 15 * 60;
const MFA_ACR = 'mfa';

export function createTestIssuer(options: IssuerOptions): TestIssuer {
  const { issuer, audience, clientId } = options;
  const { protocol, hostname, pathname, href } = new URL(issuer);
  if (
    protocol !== 'http:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(hostname) ||
    pathname !== '/' ||
    href !== `${issuer}/`
  ) {
    throw new Error('The test issuer needs a loopback HTTP origin');
  }

  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const publicJwk = createPublicKey(privateKey).export({ format: 'jwk' });
  const kid = createHash('sha256')
    .update(JSON.stringify(publicJwk))
    .digest('base64url');
  const codes = new Map<string, Authorization>();
  const sessions = new Map<string, { subject: string; mfa: boolean }>();
  const refreshTokens = new Map<string, { subject: string; mfa: boolean }>();

  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');

  const signToken: TestIssuer['signToken'] = (claims, signing = {}) => {
    const header = { alg: 'ES256', kid, typ: 'at+jwt', ...signing.header };
    const input = `${encode(header)}.${encode(claims)}`;
    const signature = sign('sha256', Buffer.from(input), {
      key: signing.key ?? privateKey,
      dsaEncoding: 'ieee-p1363',
    });
    return `${input}.${signature.toString('base64url')}`;
  };

  const accessClaims: TestIssuer['accessClaims'] = (subject, mfa) => {
    const now = Math.floor(Date.now() / 1000);
    return {
      iss: issuer,
      aud: audience,
      sub: subject,
      client_id: clientId,
      iat: now,
      exp: now + TOKEN_LIFETIME_S,
      acr: mfa ? MFA_ACR : 'pwd',
      amr: mfa ? ['pwd', 'otp'] : ['pwd'],
    };
  };

  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? '/', issuer);
    // The console calls these endpoints from its own origin.
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'Authorization');
    response.setHeader('Cache-Control', 'no-store');

    switch (`${request.method} ${url.pathname}`) {
      case 'GET /.well-known/openid-configuration':
        return json(response, 200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          end_session_endpoint: `${issuer}/logout`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['ES256'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
          acr_values_supported: [MFA_ACR],
        });
      case 'GET /jwks':
        return json(response, 200, {
          keys: [{ ...publicJwk, kid, alg: 'ES256', use: 'sig' }],
        });
      case 'GET /authorize':
      case 'POST /authorize':
        return authorize(request, response, url.searchParams);
      case 'POST /token':
        return token(response, new URLSearchParams(await readBody(request)));
      case 'GET /logout':
        response.setHeader('Set-Cookie', 'session=; Path=/; Max-Age=0');
        return html(response, 200, '<p>Signed out of the test issuer.</p>');
      default:
        return json(response, 404, { error: 'not_found' });
    }
  }

  async function authorize(
    request: IncomingMessage,
    response: ServerResponse,
    query: URLSearchParams,
  ): Promise<void> {
    const redirectUri = query.get('redirect_uri') ?? '';
    if (
      query.get('client_id') !== clientId ||
      !options.redirectUris.includes(redirectUri)
    ) {
      // Without a known redirect URI the error must not leave this page.
      return html(response, 400, '<p>Unknown client or redirect URI.</p>');
    }
    const redirect = (parameters: Record<string, string>) => {
      const target = new URL(redirectUri);
      const state = query.get('state');
      const all = { ...parameters, ...(state !== null && { state }) };
      for (const [name, value] of Object.entries(all)) {
        target.searchParams.set(name, value);
      }
      response.writeHead(303, { Location: target.href }).end();
    };
    const codeChallenge = query.get('code_challenge');
    if (
      query.get('response_type') !== 'code' ||
      query.get('code_challenge_method') !== 'S256' ||
      !codeChallenge
    ) {
      return redirect({ error: 'invalid_request' });
    }

    const needsMfa = (query.get('acr_values') ?? '')
      .split(' ')
      .includes(MFA_ACR);
    let person: { subject: string; mfa: boolean } | undefined;
    if (request.method === 'POST') {
      const form = new URLSearchParams(await readBody(request));
      const subject = form.get('subject') ?? '';
      if (options.subjects.includes(subject)) {
        person = { subject, mfa: form.get('mfa') === 'on' };
      }
    } else if (query.get('prompt') !== 'login') {
      const session = sessions.get(sessionId(request) ?? '');
      if (session && (session.mfa || !needsMfa)) person = session;
    }
    if (!person) {
      if (query.get('prompt') === 'none') {
        return redirect({ error: 'login_required' });
      }
      return html(response, 200, signInPage(options.subjects, needsMfa));
    }

    const session = randomBytes(16).toString('hex');
    sessions.set(session, person);
    response.setHeader(
      'Set-Cookie',
      `session=${session}; Path=/; HttpOnly; SameSite=Lax`,
    );
    const code = randomBytes(16).toString('hex');
    codes.set(code, {
      ...person,
      nonce: query.get('nonce'),
      offline: (query.get('scope') ?? '').split(' ').includes('offline_access'),
      codeChallenge,
      redirectUri,
      expiresAt: Date.now() + 60_000,
    });
    redirect({ code });
  }

  function createRefreshToken(person: { subject: string; mfa: boolean }) {
    const value = randomBytes(16).toString('hex');
    refreshTokens.set(value, person);
    return value;
  }

  function token(response: ServerResponse, form: URLSearchParams): void {
    if (form.get('grant_type') === 'refresh_token') {
      const old = form.get('refresh_token') ?? '';
      const person = refreshTokens.get(old);
      // Each refresh token works once.
      refreshTokens.delete(old);
      if (!person || form.get('client_id') !== clientId) {
        return json(response, 400, { error: 'invalid_grant' });
      }
      const claims = accessClaims(person.subject, person.mfa);
      return json(response, 200, {
        access_token: signToken(claims),
        token_type: 'Bearer',
        expires_in: TOKEN_LIFETIME_S,
        refresh_token: createRefreshToken(person),
      });
    }

    const code = form.get('code') ?? '';
    const authorization = codes.get(code);
    codes.delete(code);
    const challenge = createHash('sha256')
      .update(form.get('code_verifier') ?? '')
      .digest('base64url');
    if (
      !authorization ||
      form.get('grant_type') !== 'authorization_code' ||
      form.get('client_id') !== clientId ||
      form.get('redirect_uri') !== authorization.redirectUri ||
      challenge !== authorization.codeChallenge ||
      authorization.expiresAt < Date.now()
    ) {
      return json(response, 400, { error: 'invalid_grant' });
    }
    const { subject, mfa, nonce, offline } = authorization;
    const claims = accessClaims(subject, mfa);
    json(response, 200, {
      access_token: signToken(claims),
      token_type: 'Bearer',
      expires_in: TOKEN_LIFETIME_S,
      ...(offline && { refresh_token: createRefreshToken({ subject, mfa }) }),
      id_token: signToken(
        { ...claims, aud: clientId, ...(nonce !== null && { nonce }) },
        { header: { typ: 'JWT' } },
      ),
    });
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      console.error(error);
      if (!response.headersSent) json(response, 500, { error: 'server_error' });
    });
  });
  return { server, signToken, accessClaims };
}

function json(response: ServerResponse, status: number, body: object): void {
  response
    .writeHead(status, { 'Content-Type': 'application/json' })
    .end(JSON.stringify(body));
}

function html(response: ServerResponse, status: number, body: string): void {
  response
    .writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' })
    .end(
      `<!doctype html><html lang="en"><title>Test issuer</title><h1>Test issuer</h1>${body}</html>`,
    );
}

function signInPage(subjects: readonly string[], mfa: boolean): string {
  const buttons = subjects
    .map((subject) => {
      const text = subject.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
      return `<p><button name="subject" value="${text}">${text}</button></p>`;
    })
    .join('');
  return `<p>For development only. No password is checked.</p>
<form method="post">
<p><label><input type="checkbox" name="mfa"${mfa ? ' checked' : ''}>
Report multi-factor authentication</label></p>
${buttons}</form>`;
}

function sessionId(request: IncomingMessage): string | undefined {
  return /(?:^|;\s*)session=(\w+)/.exec(request.headers.cookie ?? '')?.[1];
}

async function readBody(request: IncomingMessage): Promise<string> {
  let body = '';
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > 10_000) throw new Error('Request too large');
  }
  return body;
}
