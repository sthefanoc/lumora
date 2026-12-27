import { readFileSync } from 'node:fs';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  manifestPayloadSchema,
  type ManifestItem,
  type ManifestPayload,
} from './index.ts';

const digest = 'a'.repeat(64);
const start = '2027-04-02T12:00:00Z';
const end = '2027-04-02T16:00:00Z';

const notice = {
  id: 'f78787e1-b5cd-4a91-b64e-ecdd02081261',
  kind: 'notice',
  priority: 'normal',
  title: 'Water service',
  body: 'Maintenance is scheduled for noon.',
  start,
  end,
};
const media = {
  id: '0c1b8f0e-6b0a-4a53-9d0e-3f1f5a1f8f11',
  kind: 'media',
  digest,
  position: 0,
  durationMs: 10_000,
  start,
  end,
};
const feed = {
  id: '5b0c6f1c-9a43-4b7e-8a57-0d9a4d1f2c22',
  kind: 'feed',
  source: 'synthetic-weather',
  observedAt: start,
  expiry: end,
};
const asset = { digest, byteLength: 1024, mimeType: 'image/png' };
const payload = {
  schema: 1,
  bindingId: 'ba1f68be-516c-4b9f-9de5-e6e52cc646e2',
  generation: 42,
  timeZone: 'America/Sao_Paulo',
  locale: 'pt-BR',
  template: 'portrait-v1',
  hours: 'always',
  validUntil: '2027-04-05T12:00:00Z',
  assets: [asset],
  items: [notice, media, feed],
};

/** Distinct paths of the reported problems, or an empty list when the payload is valid. */
function problems(value: unknown): string[] {
  const result = manifestPayloadSchema.safeParse(value);
  if (result.success) return [];
  return [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
}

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
    expect(problems(JSON.parse(example ?? ''))).toEqual([]);
  });

  it('accepts notice, media and feed items', () => {
    expect(problems(payload)).toEqual([]);
  });

  it('infers discriminated types', () => {
    expectTypeOf<ManifestPayload['schema']>().toEqualTypeOf<1>();
    expectTypeOf<ManifestItem['kind']>().toEqualTypeOf<
      'notice' | 'media' | 'feed'
    >();
  });

  it.each([
    ['another schema version', { schema: 2 }, 'schema'],
    ['a malformed binding ID', { bindingId: 'screen-1' }, 'bindingId'],
    ['generation zero', { generation: 0 }, 'generation'],
    ['a fractional generation', { generation: 1.5 }, 'generation'],
    ['an unknown time zone', { timeZone: 'America/Atlantis' }, 'timeZone'],
    ['a raw offset as time zone', { timeZone: '-03:00' }, 'timeZone'],
    ['an unsupported locale', { locale: 'de' }, 'locale'],
    [
      'a timestamp that is not UTC',
      { validUntil: '2027-04-05T12:00:00-03:00' },
      'validUntil',
    ],
    [
      'an impossible date',
      { validUntil: '2027-02-30T12:00:00Z' },
      'validUntil',
    ],
    ['an unknown field', { extra: true }, ''],
    ['a duplicate asset', { assets: [asset, asset] }, 'assets.1.digest'],
    ['a duplicate item ID', { items: [notice, notice] }, 'items.1.id'],
    ['media without its asset', { assets: [] }, 'items.1.digest'],
  ])('rejects %s', (_name, change, path) => {
    expect(problems({ ...payload, ...change })).toEqual([path]);
  });

  it.each([
    ['an empty interval', { ...notice, end: start }, 'items.0.end'],
    ['a missing end', { ...notice, end: undefined }, 'items.0.end'],
    [
      'an unknown priority',
      { ...notice, priority: 'urgent' },
      'items.0.priority',
    ],
    ['a blank title', { ...notice, title: ' ' }, 'items.0.title'],
    [
      'a 61 character title',
      { ...notice, title: 'a'.repeat(61) },
      'items.0.title',
    ],
    [
      'a 241 character body',
      { ...notice, body: 'a'.repeat(241) },
      'items.0.body',
    ],
    [
      'a clip over 30 seconds',
      { ...media, durationMs: 30_001 },
      'items.0.durationMs',
    ],
    [
      'an uppercase digest',
      { ...media, digest: digest.toUpperCase() },
      'items.0.digest',
    ],
    [
      'a feed expiring before observation',
      { ...feed, expiry: '2027-04-02T11:00:00Z' },
      'items.0.expiry',
    ],
    ['an unknown item kind', { ...notice, kind: 'webpage' }, 'items.0.kind'],
  ])('rejects %s', (_name, item, path) => {
    expect(problems({ ...payload, items: [item] })).toEqual([path]);
  });

  it('counts characters rather than UTF-16 code units', () => {
    expect(
      problems({ ...payload, items: [{ ...notice, title: '💧'.repeat(60) }] }),
    ).toEqual([]);
  });
});
