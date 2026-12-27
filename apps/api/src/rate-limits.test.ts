import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addressKey, RateLimiter } from './rate-limits.ts';
import { Client, TestService } from './testing.ts';

describe('RateLimiter', () => {
  it('allows the limit in any 60 seconds and says how long to wait', () => {
    let now = 0;
    const limiter = new RateLimiter(2, { now: () => now });
    expect(limiter.consume('a')).toBe(0);
    now = 30_000;
    expect(limiter.consume('a')).toBe(0);
    now = 40_500;
    // Refused requests do not extend the wait.
    expect(limiter.consume('a')).toBe(20);
    expect(limiter.consume('a')).toBe(20);
    expect(limiter.consume('b')).toBe(0);
    now = 60_000;
    expect(limiter.consume('a')).toBe(0);
    expect(limiter.consume('a')).toBe(30);
  });

  it('forgets the least recently used keys when there are too many', () => {
    const limiter = new RateLimiter(1, { maxKeys: 2, now: () => 0 });
    limiter.consume('a');
    limiter.consume('b');
    expect(limiter.consume('a')).toBeGreaterThan(0);
    limiter.consume('c');
    expect(limiter.consume('a')).toBeGreaterThan(0);
    expect(limiter.consume('b')).toBe(0);
  });
});

describe('addressKey', () => {
  it.each([
    ['192.0.2.7', '192.0.2.7'],
    ['::ffff:192.0.2.7', '192.0.2.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:DB8:1:2::9', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
  ])('counts %s as %s', (address, key) => {
    expect(addressKey(address)).toBe(key);
  });
});

describe('limits for a source address', () => {
  let service: TestService;
  const defaults = {
    RATE_LIMIT_FAILED_SIGN_INS: undefined,
    TRUSTED_PROXIES: '10.9.0.0/16',
  };

  beforeAll(async () => {
    service = await TestService.start(defaults);
  }, 60_000);
  afterAll(() => service.stop());

  const read = (client: Client, address: string, forwarded?: string) =>
    client.request('GET', '/me', {
      address,
      ...(forwarded !== undefined && {
        headers: { 'x-forwarded-for': forwarded },
      }),
    });

  it('stop failed sign-ins after 30 a minute, but not valid tokens', async () => {
    const stranger = new Client(service.app, 'not-a-token');
    for (let attempt = 0; attempt < 30; attempt += 1) {
      expect((await read(stranger, '192.0.2.1')).status).toBe(401);
    }
    const refused = await read(stranger, '192.0.2.1');
    expect(refused).toMatchObject({
      status: 429,
      body: { code: 'rate_limited' },
    });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    // People behind the same address keep working.
    const person = service.client('someone');
    expect((await read(person, '192.0.2.1')).status).toBe(200);
    expect((await read(stranger, '192.0.2.2')).status).toBe(401);
  });

  it('believe X-Forwarded-For only from a trusted proxy', async () => {
    const stranger = new Client(service.app, 'not-a-token');
    // Without a trusted proxy the header does not give a new allowance.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await read(stranger, '192.0.2.3', `198.51.100.${attempt}`);
    }
    expect((await read(stranger, '192.0.2.3', '198.51.100.99')).status).toBe(
      429,
    );
    // Behind the proxy, each client has its own.
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await read(stranger, '10.9.0.1', '203.0.113.1');
    }
    // A client cannot escape by sending the header itself.
    for (const [forwarded, status] of [
      ['203.0.113.1', 429],
      ['198.51.100.1, 203.0.113.1', 429],
      ['203.0.113.2', 401],
    ] as const) {
      expect([
        forwarded,
        (await read(stranger, '10.9.0.1', forwarded)).status,
      ]).toEqual([forwarded, status]);
    }
  });

  it('stop challenges and tokens together after 600 a minute', async () => {
    const stranger = new Client(service.app, 'none');
    const post = (name: string) =>
      stranger.request('POST', `/devices/${name}`, {
        body: {},
        address: '192.0.2.4',
      });
    for (let attempt = 0; attempt < 300; attempt += 1) {
      expect((await post('challenges')).status).toBe(422);
      expect((await post('tokens')).status).toBe(422);
    }
    expect((await post('challenges')).status).toBe(429);
    expect((await post('tokens')).status).toBe(429);
    // Claims have their own limit.
    expect((await post('claim')).status).toBe(422);
  });
});
