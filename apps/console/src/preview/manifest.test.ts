import { manifestPayloadSchema } from '@lumora/contracts';
import { describe, expect, it } from 'vitest';
import type { Asset, Publication, Venue } from '../api/types.ts';
import { composeManifest, type Draft } from './manifest.ts';

// The same rules as `apps/worker/src/compiler/schedule.ts`. The end-to-end
// tests also compare the result with what a device received.

const now = Date.parse('2027-03-01T12:00:00Z');
const hour = 3_600_000;
const day = 24 * hour;
const at = (offset: number) => new Date(now + offset).toISOString();
const id = (digit: number) => `${digit}0000000-0000-4000-8000-000000000000`;

const asset = (digit: number, change: Partial<Asset> = {}): Asset => ({
  id: id(digit),
  state: 'ready',
  failureCode: null,
  source: { mimeType: 'image/png', byteLength: 20 },
  rightsExpireAt: null,
  digest: String(digit).repeat(64),
  byteLength: 10,
  mimeType: 'image/png',
  width: 1080,
  height: 864,
  durationMs: 10_000,
  publishable: true,
  createdAt: at(0),
  ...change,
});
const venue = (logoDigest: string | null): Venue => ({
  id: id(9),
  name: 'Venue',
  timeZone: 'America/Sao_Paulo',
  locale: 'pt-BR',
  hours: 'always',
  branding: { name: 'Venue', logoDigest },
  version: 1,
});
const media = (assetId: string): Draft => ({
  ...{ kind: 'media', id: id(8), assetId, position: 1 },
  ...{ startsAt: at(-hour), endsAt: at(10 * day) },
});
const compose = (assets: Asset[], draft: Draft, logo: string | null = null) =>
  composeManifest(
    { venue: venue(logo), publications: [], assets },
    draft,
    now,
    now,
  );

describe('composeManifest', () => {
  it('is a valid manifest with published and edited content', () => {
    const publication = {
      ...{ id: id(1), venueId: id(9), screenIds: [id(2)] },
      ...{ startsAt: at(-day), endsAt: at(day), effectiveEndsAt: at(day) },
      publishedAt: at(-day),
      campaign: null,
      notice: {
        id: id(3),
        revision: {
          ...{ id: id(4), title: 'Title', body: 'Text', priority: 'normal' },
        },
      },
    } as unknown as Publication;
    const manifest = composeManifest(
      { venue: venue(null), publications: [publication], assets: [asset(1)] },
      media(id(1)),
      now,
      now,
    );
    expect(manifestPayloadSchema.parse(manifest)).toEqual(manifest);
    expect(manifest.items).toMatchObject([
      { kind: 'notice', title: 'Title', start: at(-day), end: at(day) },
      { kind: 'media', digest: '1'.repeat(64), durationMs: 10_000 },
    ]);
  });

  it('ends media with its usage rights', () => {
    const limited = asset(1, { rightsExpireAt: at(day) });
    expect(compose([limited], media(id(1))).items).toMatchObject([
      { end: at(day) },
    ]);
  });

  it.each([
    ['ended rights', { rightsExpireAt: at(0) }],
    ['no result yet', { state: 'processing', digest: null }],
    ['a failure', { state: 'failed', digest: null }],
  ] as const)('leaves out media with %s', (_, change) => {
    expect(compose([asset(1, change)], media(id(1)))).toMatchObject({
      items: [],
      assets: [],
    });
  });

  it('shows a logo only when its rights cover the whole lease', () => {
    const logo = '2'.repeat(64);
    const show = (rightsExpireAt: string | null) =>
      compose([asset(1), asset(2, { rightsExpireAt })], media(id(1)), logo)
        .branding.logoDigest;
    expect(show(null)).toBe(logo);
    expect(show(at(4 * day + 1))).toBe(logo);
    expect(show(at(4 * day))).toBeNull();
  });
});
