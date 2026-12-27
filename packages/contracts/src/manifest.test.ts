import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  localeSchema,
  MANIFEST_MAX_BYTES,
  manifestHeaderSchema,
  manifestPayloadSchema,
  type ManifestItem,
  type ManifestPayload,
} from './index.ts';
import { problems } from './testing.ts';

const still = 'a'.repeat(64);
const clip = 'b'.repeat(64);
const logo = 'c'.repeat(64);
const start = '2027-04-02T12:00:00Z';
const end = '2027-04-02T16:00:00Z';

const revision = {
  revisionId: '5b0f3c52-8f0e-4f0b-9a0d-6a1c2f0f7e21',
  publishedAt: '2027-04-01T11:59:30Z',
  start,
  end,
};
const notice = {
  ...revision,
  id: 'f78787e1-b5cd-4a91-b64e-ecdd02081261',
  kind: 'notice',
  priority: 'normal',
  title: 'Water service',
  body: 'Maintenance is scheduled for noon.',
};
const image = {
  ...revision,
  id: '0c1b8f0e-6b0a-4a53-9d0e-3f1f5a1f8f11',
  kind: 'media',
  digest: still,
  position: 0,
  durationMs: 10_000,
};
const video = {
  ...image,
  id: 'a3c1d7b4-2e61-4c0e-8d53-7be0c6f1d902',
  digest: clip,
  position: 1,
  durationMs: 30_000,
};
const feed = {
  id: '5b0c6f1c-9a43-4b7e-8a57-0d9a4d1f2c22',
  kind: 'feed',
  feed: 'weather',
  source: 'synthetic-weather',
  attribution: 'Synthetic data',
  observedAt: start,
  fetchedAt: start,
  delayMinutes: 0,
  expiry: '2027-04-02T14:00:00Z',
  values: [
    {
      location: 'Example City',
      temperatureCelsius: 22.5,
      highCelsius: null,
      lowCelsius: null,
      condition: 'rain',
    },
  ],
};
const stillAsset = { digest: still, byteLength: 1024, mimeType: 'image/png' };
const clipAsset = { digest: clip, byteLength: 2048, mimeType: 'video/mp4' };
const logoAsset = { digest: logo, byteLength: 512, mimeType: 'image/jpeg' };
const opening = { day: 1, open: '00:00', close: '23:59' };
const payload = {
  schema: 1,
  bindingId: 'ba1f68be-516c-4b9f-9de5-e6e52cc646e2',
  generation: 42,
  issuedAt: '2027-04-01T12:00:00Z',
  validUntil: '2027-04-05T12:00:00Z',
  timeZone: 'America/Sao_Paulo',
  locale: 'pt-BR',
  template: 'portrait-v1',
  hours: 'always',
  branding: { name: 'Example Residence', logoDigest: logo },
  assets: [stillAsset, clipAsset, logoAsset],
  items: [notice, image, video, feed],
};
/** Without media or a logo, so single-item cases need no assets. */
const plain = {
  ...payload,
  branding: { name: 'Example Residence', logoDigest: null },
  assets: [],
  items: [],
};

const check = (value: unknown) => problems(manifestPayloadSchema, value);

it('limits the payload to 1 MiB', () => {
  expect(MANIFEST_MAX_BYTES).toBe(1_048_576);
});

describe('manifestPayloadSchema', () => {
  it('accepts the example in docs/architecture.md', () => {
    const doc = readFileSync(
      new URL('../../../docs/architecture.md', import.meta.url),
      'utf8',
    );
    const example =
      /^## Example decoded manifest payload\s+```json\n(.*?)^```/ms.exec(
        doc,
      )?.[1];
    expect(example).toBeDefined();
    expect(check(JSON.parse(example ?? ''))).toEqual([]);
  });

  it('infers discriminated types', () => {
    expectTypeOf<ManifestPayload['schema']>().toEqualTypeOf<1>();
    expectTypeOf<ManifestItem['kind']>().toEqualTypeOf<
      'notice' | 'media' | 'feed'
    >();
  });

  it.each([
    ['every kind of item', payload],
    ['no items', plain],
    ['the lowest generation', { ...plain, generation: 1 }],
    [
      'a one byte JPEG still',
      {
        ...plain,
        assets: [{ ...stillAsset, byteLength: 1, mimeType: 'image/jpeg' }],
        items: [image],
      },
    ],
    ['the highest generation', { ...plain, generation: 2 ** 53 - 1 }],
    ['weekly hours', { ...plain, hours: [opening, { ...opening, day: 7 }] }],
    [
      'overnight and 24 hour intervals',
      {
        ...plain,
        hours: [
          { day: 6, open: '08:00', close: '02:00' },
          { day: 7, open: '08:00', close: '08:00' },
        ],
      },
    ],
    [
      '500 items',
      {
        ...plain,
        items: Array.from({ length: 500 }, () => ({
          ...notice,
          id: crypto.randomUUID(),
        })),
      },
    ],
    [
      'text at its limits',
      {
        ...plain,
        branding: { name: 'a'.repeat(60), logoDigest: null },
        items: [{ ...notice, title: '💧'.repeat(60), body: 'a'.repeat(240) }],
      },
    ],
    [
      'decomposed accents at the limit',
      { ...plain, items: [{ ...notice, title: 'e\u0301'.repeat(60) }] },
    ],
    [
      'markup, which only drafts reject',
      { ...plain, items: [{ ...notice, title: '<b>Water</b>' }] },
    ],
    [
      'a one millisecond clip',
      {
        ...plain,
        assets: [clipAsset],
        items: [{ ...video, durationMs: 1 }],
      },
    ],
  ])('accepts %s', (_name, value) => {
    expect(check(value)).toEqual([]);
  });

  it.each(Object.keys(payload))('requires %s', (field) => {
    expect(
      check(
        Object.fromEntries(
          Object.entries(plain).filter(([key]) => key !== field),
        ),
      ),
    ).toEqual([field]);
  });

  it.each([
    ['another schema version', { schema: 2 }, 'schema'],
    ['a malformed binding ID', { bindingId: 'screen-1' }, 'bindingId'],
    ['generation zero', { generation: 0 }, 'generation'],
    ['a fractional generation', { generation: 1.5 }, 'generation'],
    ['generation 2^53', { generation: 2 ** 53 }, 'generation'],
    ['an empty lease', { validUntil: payload.issuedAt }, 'validUntil'],
    [
      'a lease over 96 hours',
      { validUntil: '2027-04-05T12:00:00.001Z' },
      'validUntil',
    ],
    ['an offset', { issuedAt: '2027-04-01T09:00:00-03:00' }, 'issuedAt'],
    [
      'an impossible date',
      { validUntil: '2027-02-30T12:00:00Z' },
      'validUntil',
    ],
    ['an unknown time zone', { timeZone: 'America/Atlantis' }, 'timeZone'],
    ['a raw offset as time zone', { timeZone: '-03:00' }, 'timeZone'],
    ['an unsupported locale', { locale: 'de' }, 'locale'],
    ['another template', { template: 'landscape-v1' }, 'template'],
    ['empty hours', { hours: [] }, 'hours'],
    ['weekday 0', { hours: [{ ...opening, day: 0 }] }, 'hours.0.day'],
    ['weekday 8', { hours: [{ ...opening, day: 8 }] }, 'hours.0.day'],
    ['24:00', { hours: [{ ...opening, close: '24:00' }] }, 'hours.0.close'],
    [
      'a one digit hour',
      { hours: [{ ...opening, open: '8:00' }] },
      'hours.0.open',
    ],
    [
      'a blank venue name',
      { branding: { name: ' ', logoDigest: null } },
      'branding.name',
    ],
    [
      'a 61 character venue name',
      { branding: { name: 'a'.repeat(61), logoDigest: null } },
      'branding.name',
    ],
    [
      'a missing logo field',
      { branding: { name: 'A' } },
      'branding.logoDigest',
    ],
    [
      'a logo without its asset',
      { branding: { name: 'A', logoDigest: logo } },
      'branding.logoDigest',
    ],
    ['an unused asset', { assets: [stillAsset] }, 'assets.0'],
    ['an unknown field', { extra: true }, ''],
    ['minute 60', { hours: [{ ...opening, open: '08:60' }] }, 'hours.0.open'],
    [
      'an item ID repeated in upper case',
      { items: [notice, { ...notice, id: notice.id.toUpperCase() }] },
      'items.1.id',
    ],
    ['a duplicate item ID', { items: [notice, notice] }, 'items.1.id'],
    ['media without its asset', { items: [image] }, 'items.0.digest'],
    [
      '501 items',
      {
        items: Array.from({ length: 501 }, () => ({
          ...notice,
          id: crypto.randomUUID(),
        })),
      },
      'items',
    ],
  ])('rejects %s', (_name, change, path) => {
    expect(check({ ...plain, ...change })).toEqual([path]);
  });

  it.each([
    ['image/jpeg', []],
    ['image/png', []],
    ['video/mp4', ['branding.logoDigest']],
  ])('checks a logo of type %s', (mimeType, expected) => {
    expect(
      check({
        ...plain,
        branding: payload.branding,
        assets: [{ ...logoAsset, mimeType }],
      }),
    ).toEqual(expected);
  });

  it('rejects a duplicate asset', () => {
    expect(
      check({ ...payload, assets: [...payload.assets, stillAsset] }),
    ).toEqual(['assets.3.digest']);
  });

  it.each([
    ['an unsupported type', { mimeType: 'image/gif' }, 'mimeType'],
    ['an empty file', { byteLength: 0 }, 'byteLength'],
    ['an uppercase digest', { digest: still.toUpperCase() }, 'digest'],
  ])('rejects an asset with %s', (_name, change, field) => {
    expect(
      check({ ...plain, assets: [{ ...stillAsset, ...change }] }),
    ).toContain(`assets.0.${field}`);
  });

  it.each([
    ['an empty interval', { ...notice, end: start }, 'end'],
    ['a missing end', { ...notice, end: undefined }, 'end'],
    ['no revision ID', { ...notice, revisionId: undefined }, 'revisionId'],
    [
      'no publication time',
      { ...notice, publishedAt: undefined },
      'publishedAt',
    ],
    ['an unknown priority', { ...notice, priority: 'urgent' }, 'priority'],
    ['a blank title', { ...notice, title: ' ' }, 'title'],
    ['a 61 character title', { ...notice, title: 'a'.repeat(61) }, 'title'],
    ['a 241 character body', { ...notice, body: 'a'.repeat(241) }, 'body'],
    ['an unknown kind', { ...notice, kind: 'webpage' }, 'kind'],
  ])('rejects an item with %s', (_name, item, field) => {
    expect(check({ ...plain, items: [item] })).toEqual([`items.0.${field}`]);
  });

  it.each([
    ['an empty interval', { ...image, end: start }, 'end'],
    ['a negative position', { ...image, position: -1 }, 'position'],
    ['a still under 10 seconds', { ...image, durationMs: 9_999 }, 'durationMs'],
    ['a still over 10 seconds', { ...image, durationMs: 10_001 }, 'durationMs'],
    ['a clip of 0 ms', { ...video, durationMs: 0 }, 'durationMs'],
    ['a clip over 30 seconds', { ...video, durationMs: 30_001 }, 'durationMs'],
  ])('rejects media with %s', (_name, item, field) => {
    const asset = item.digest === still ? stillAsset : clipAsset;
    expect(check({ ...plain, assets: [asset], items: [item] })).toEqual([
      `items.0.${field}`,
    ]);
  });
});

it.each(['image/jpeg', 'image/png'])('fixes a %s still at 10 s', (mimeType) => {
  const assets = [{ ...stillAsset, mimeType }];
  const durations = [9_999, 10_000, 10_001].map((durationMs) =>
    check({ ...plain, assets, items: [{ ...image, durationMs }] }),
  );
  expect(durations).toEqual([
    ['items.0.durationMs'],
    [],
    ['items.0.durationMs'],
  ]);
});

describe('manifestHeaderSchema', () => {
  const header = { alg: 'EdDSA', kid: 'a', typ: 'lumora-manifest+jws' };

  it('accepts exactly alg, kid and typ', () => {
    expect(problems(manifestHeaderSchema, header)).toEqual([]);
  });

  it.each<[object, string]>([
    [{ ...header, alg: 'none' }, 'alg'],
    [{ ...header, typ: 'JWT' }, 'typ'],
    [{ ...header, kid: '' }, 'kid'],
    [{ ...header, jwk: {} }, ''],
    [{ ...header, jku: 'x' }, ''],
    [{ ...header, x5c: [] }, ''],
    [{ ...header, x5u: 'x' }, ''],
    [{ ...header, crit: [] }, ''],
    [{ ...header, b64: false }, ''],
  ])('rejects %j', (value, path) => {
    expect(problems(manifestHeaderSchema, value)).toEqual([path]);
  });
});

describe('signed fixtures', () => {
  const read = (name: string) =>
    readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
  const jwk = JSON.parse(read('public-key.json').toString()) as {
    kid: string;
    kty: string;
  };

  it.each(localeSchema.options)('%s verifies and validates', (locale) => {
    const [header = '', body = '', signature = '', ...rest] = read(
      `${locale}.jws`,
    )
      .toString()
      .split('.');
    expect(rest).toEqual([]);
    expect(
      verify(
        null,
        Buffer.from(`${header}.${body}`),
        createPublicKey({ key: jwk, format: 'jwk' }),
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true);

    const decode = (part: string): unknown =>
      JSON.parse(Buffer.from(part, 'base64url').toString());
    expect(manifestHeaderSchema.parse(decode(header)).kid).toBe(jwk.kid);
    expect(decode(body)).toEqual(JSON.parse(read(`${locale}.json`).toString()));
    expect(Buffer.from(body, 'base64url').length).toBeLessThan(
      MANIFEST_MAX_BYTES,
    );

    const manifest = manifestPayloadSchema.parse(decode(body));
    expect(manifest.locale).toBe(locale);
    const files = ['still.png', 'logo.png'].map(read);
    expect(manifest.assets).toEqual(
      files.map((bytes) => ({
        digest: createHash('sha256').update(bytes).digest('hex'),
        byteLength: bytes.length,
        mimeType: 'image/png',
      })),
    );
  });
});
