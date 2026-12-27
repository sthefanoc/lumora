import { generateKeyPairSync, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, TestService } from './testing.ts';

let service: TestService;

beforeAll(async () => {
  service = await TestService.start();
}, 60_000);

afterAll(() => service.stop());

const read = (token: string) =>
  new Client(service.app, token).request('GET', '/me');

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

describe('access token', () => {
  it('is accepted from the issuer for this API', async () => {
    const claims = service.issuer.accessClaims('valid', true);
    const { status, body, headers } = await read(
      service.issuer.signToken(claims),
    );
    expect(status).toBe(200);
    expect(body).toMatchObject({ mfa: true, memberships: [], operator: null });
    expect(headers['cache-control']).toBe('no-store');
  });

  const now = () => Math.floor(Date.now() / 1000);
  it.each<[string, () => Record<string, unknown>]>([
    ['another issuer', () => ({ iss: 'http://127.0.0.1:1' })],
    ['a similar issuer', () => ({ iss: `${service.issuerUrl}/` })],
    ['another audience', () => ({ aud: 'other-api' })],
    ['the audience of an ID token', () => ({ aud: 'lumora-console' })],
    ['no audience', () => ({ aud: undefined })],
    ['a past expiry', () => ({ exp: now() - 10 })],
    ['no expiry', () => ({ exp: undefined })],
    ['a future start', () => ({ nbf: now() + 60 })],
    ['no issue time', () => ({ iat: undefined })],
    ['no subject', () => ({ sub: undefined })],
    ['an empty subject', () => ({ sub: '' })],
    ['a numeric subject', () => ({ sub: 7 })],
    ['NUL in the subject', () => ({ sub: 'a\0b' })],
    ['a lone surrogate in the subject', () => ({ sub: 'a\uD800' })],
    ['a long subject', () => ({ sub: 'x'.repeat(256) })],
  ])('is rejected with %s', async (_, change) => {
    const claims = {
      ...service.issuer.accessClaims('changed', true),
      ...change(),
    };
    expect(await read(service.issuer.signToken(claims))).toMatchObject({
      status: 401,
      body: { code: 'invalid_token', fieldErrors: [] },
    });
  });

  it('is rejected when anything but the key of the issuer signed it', async () => {
    const claims = service.issuer.accessClaims('forged', true);
    const { privateKey, publicKey } = generateKeyPairSync('ec', {
      namedCurve: 'P-256',
    });
    const valid = service.issuer.signToken(claims);
    const [header = '', , signature = ''] = valid.split('.');
    const { kid } = JSON.parse(Buffer.from(header, 'base64url').toString()) as {
      kid: string;
    };
    const shared = `${encode({ alg: 'HS256', kid })}.${encode(claims)}`;
    const hmac = createHmac('sha256', kid).update(shared).digest('base64url');

    const forged = {
      'another key with the same ID': service.issuer.signToken(claims, {
        key: privateKey,
      }),
      'a key in the header': service.issuer.signToken(claims, {
        key: privateKey,
        header: { jwk: publicKey.export({ format: 'jwk' }), kid: undefined },
      }),
      'an unknown key ID': service.issuer.signToken(claims, {
        header: { kid: 'other' },
      }),
      'no signature': `${encode({ alg: 'none' })}.${encode(claims)}.`,
      'a shared secret': `${shared}.${hmac}`,
      'a changed payload': `${header}.${encode({ ...claims, sub: 'other' })}.${signature}`,
      'no JWT': 'abc',
    };
    for (const [name, token] of Object.entries(forged)) {
      expect([name, (await read(token)).status]).toEqual([name, 401]);
    }
  });

  it('must be a bearer token', async () => {
    const token = service.issuer.signToken(
      service.issuer.accessClaims('valid', true),
    );
    for (const authorization of [
      '',
      token,
      `Basic ${token}`,
      `Bearer ${token} x`,
    ]) {
      const response = await service.app.inject({
        url: '/v1/me',
        headers: { authorization },
      });
      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toContain('Bearer');
    }
  });

  it('separates accounts by subject', async () => {
    const first = await service.client('one').expect('GET', '/me');
    const second = await service.client('two').expect('GET', '/me');
    expect(first.id).not.toBe(second.id);
    expect((await service.client('one').expect('GET', '/me')).id).toBe(
      first.id,
    );
  });
});

describe('MFA claim', () => {
  it.each([
    [{ acr: 'mfa', amr: undefined }, true],
    [{ acr: 'pwd', amr: ['pwd'] }, false],
    [{ acr: undefined, amr: undefined }, false],
    [{ acr: ['mfa'], amr: 'mfa' }, false],
    // Only acr values are configured in this service.
    [{ acr: 'pwd', amr: ['mfa'] }, false],
  ])('%j gives %s', async (change, mfa) => {
    const claims = { ...service.issuer.accessClaims('mfa', false), ...change };
    const { body } = await read(service.issuer.signToken(claims));
    expect(body).toMatchObject({ mfa });
  });
});

describe('every route', () => {
  it('needs a token, except the documented ones', async () => {
    const registered = service.app
      .getHttpAdapter()
      .getInstance()
      .printRoutes({ commonPrefix: false })
      .match(/\b(GET|POST|PUT|PATCH|DELETE)\b/g);
    const id = '00000000-0000-4000-8000-000000000000';
    const routes = [
      ['GET', '/me'],
      ['PATCH', '/me'],
      ['GET', '/organizations'],
      ['POST', '/organizations'],
      ['POST', `/organizations/${id}/administrator-invitation`],
      ['POST', '/invitations/accept'],
      ['GET', '/memberships'],
      ['POST', '/memberships'],
      ['PATCH', `/memberships/${id}`],
      ['DELETE', `/memberships/${id}`],
      ['GET', '/access-grants'],
      ['POST', '/access-grants'],
      ['DELETE', `/access-grants/${id}`],
      ['GET', '/venues'],
      ['POST', '/venues'],
      ['GET', `/venues/${id}`],
      ['PATCH', `/venues/${id}`],
      ['GET', `/venues/${id}/screens`],
      ['POST', `/venues/${id}/screens`],
      ['GET', `/venues/${id}/groups`],
      ['POST', `/venues/${id}/groups`],
      ['GET', `/screens/${id}`],
      ['PATCH', `/screens/${id}`],
      ['PATCH', `/groups/${id}`],
      ['DELETE', `/groups/${id}`],
      ['GET', '/audit-events'],
      ['GET', '/assets'],
      ['POST', '/assets'],
      ['GET', `/assets/${id}`],
      ['GET', `/assets/${id}/content`],
      ['POST', `/assets/${id}/complete`],
      ['GET', '/notices'],
      ['POST', '/notices'],
      ['GET', `/notices/${id}`],
      ['PATCH', `/notices/${id}`],
      ['GET', '/campaigns'],
      ['POST', '/campaigns'],
      ['GET', `/campaigns/${id}`],
      ['PATCH', `/campaigns/${id}`],
      ['POST', `/campaigns/${id}/approve`],
      ['POST', `/campaigns/${id}/reject`],
      ['GET', '/publications'],
      ['POST', '/publications'],
      ['GET', `/publications/${id}`],
      ['POST', `/publications/${id}/withdraw`],
      ['POST', `/screens/${id}/pairings`],
      ['GET', `/screens/${id}/bindings`],
      ['POST', `/bindings/${id}/confirm`],
      ['POST', `/bindings/${id}/revoke`],
      ['GET', '/operator/devices'],
      ['GET', '/device/manifest'],
      ['GET', `/device/assets/${id}`],
      ['POST', '/device/heartbeat'],
      ['POST', '/device/events'],
    ] as const;
    // The health check and three routes for devices that have no token yet.
    const open = ['claim', 'challenges', 'tokens'];
    expect(registered).toHaveLength(routes.length + 1 + open.length);
    for (const [method, url] of routes) {
      const response = await service.app.inject({ method, url: `/v1${url}` });
      expect([method, url, response.statusCode]).toEqual([method, url, 401]);
    }
    for (const name of open) {
      const response = await service.app.inject({
        method: 'POST',
        url: `/v1/devices/${name}`,
      });
      expect([name, response.statusCode]).toEqual([name, 422]);
    }
    expect((await service.app.inject('/healthz')).json()).toEqual({
      status: 'ok',
    });
  });
});

describe('unavailable identity provider', () => {
  it('gives 503 instead of rejecting the token, then recovers', async () => {
    const other = await TestService.start();
    try {
      const { port } = new URL(other.issuerUrl);
      const { server } = other.issuer;
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
      const client = other.client('person');
      expect(await client.request('GET', '/me')).toMatchObject({
        status: 503,
        body: { code: 'identity_provider_unavailable' },
      });
      server.listen(Number(port), '127.0.0.1');
      await once(server, 'listening');
      expect((await client.request('GET', '/me')).status).toBe(200);
    } finally {
      await other.stop();
    }
  }, 60_000);
});
