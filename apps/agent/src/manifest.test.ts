import { describe, expect, it, vi } from 'vitest';
import { localeSchema, MANIFEST_MAX_BYTES } from '@lumora/contracts';
import { ENVELOPE_MAX_LENGTH, pinKeys, verifyManifest } from './manifest.ts';
import {
  BINDING,
  fixtureJws,
  fixtureKey,
  fixturePayload,
  signManifest,
  testKey,
} from './testing/support.ts';

const header = { alg: 'EdDSA', kid: 'test', typ: 'lumora-manifest+jws' };
const keys = pinKeys([testKey, fixtureKey]);
const verify = (jws: string, bindingId = BINDING) =>
  verifyManifest(jws, { keys, bindingId });

describe('verifyManifest', () => {
  it.each(localeSchema.options)('accepts the signed %s fixture', (locale) => {
    const manifest = verify(fixtureJws(locale));
    expect(manifest.payload).toEqual(fixturePayload(locale));
    expect(manifest.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each<[string, object]>([
    ['another algorithm', { ...header, alg: 'HS256' }],
    ['no algorithm', { ...header, alg: 'none' }],
    ['another type', { ...header, typ: 'JWT' }],
    ['a missing key ID', { alg: header.alg, typ: header.typ }],
    ...['jwk', 'jku', 'x5c', 'x5u', 'crit', 'b64'].map(
      (name): [string, object] => [
        `the member ${name}`,
        { ...header, [name]: testKey },
      ],
    ),
  ])('rejects a header with %s', (_, changed) => {
    const jws = signManifest(fixturePayload(), changed);
    expect(() => verify(jws)).toThrow(
      expect.objectContaining({ code: 'malformed' }),
    );
  });

  const [head, payload, signature] = signManifest(fixturePayload()).split('.');
  it.each([
    ['an empty file', ''],
    ['two parts', `${head}.${payload}`],
    ['four parts', `${head}.${payload}.${signature}.`],
    ['padding', `${head}.${payload}.${signature}==`],
    ['a line feed', `${head}.${payload}.${signature}\n`],
    ['a header that is not JSON', `AAAA.${payload}.${signature}`],
    ['invalid UTF-8', signManifest(Buffer.from([0x22, 0xff, 0x22]))],
    ['a payload over 1 MiB', signManifest('x'.repeat(MANIFEST_MAX_BYTES))],
    ['a huge envelope', 'A'.repeat(2 * MANIFEST_MAX_BYTES)],
  ])('rejects %s as malformed', (_, jws) => {
    expect(() => verify(jws)).toThrow(
      expect.objectContaining({ code: 'malformed' }),
    );
  });

  // Decoding 1.5 MB in small parts stopped the display states for 0.5 s.
  it.each([
    ['only dots', '.'.repeat(ENVELOPE_MAX_LENGTH)],
    ['many short parts', 'AAAA.'.repeat(ENVELOPE_MAX_LENGTH / 5)],
    ['a long header', `${'A'.repeat(MANIFEST_MAX_BYTES)}.${payload}.AAAA`],
    ['a long signature', `${head}.${payload}.${'A'.repeat(88)}`],
    ['no parts', 'A'.repeat(ENVELOPE_MAX_LENGTH)],
    ['more than the limit', 'A'.repeat(ENVELOPE_MAX_LENGTH + 1)],
  ])('refuses %s without decoding it', (_, jws) => {
    const decode = vi.spyOn(Buffer, 'from');
    let error: unknown;
    try {
      verify(jws);
    } catch (caught) {
      error = caught;
    }
    const calls = decode.mock.calls.length;
    decode.mockRestore();
    expect(error).toMatchObject({ code: 'malformed' });
    expect(calls).toBe(0);
  });

  it('accepts a payload of exactly the largest size', () => {
    const size = Buffer.byteLength(JSON.stringify(fixturePayload()));
    // JSON may end in white space.
    const text = JSON.stringify(fixturePayload()).padEnd(
      MANIFEST_MAX_BYTES - size + JSON.stringify(fixturePayload()).length,
    );
    expect(Buffer.byteLength(text)).toBe(MANIFEST_MAX_BYTES);
    expect(verify(signManifest(Buffer.from(text))).payload).toEqual(
      fixturePayload(),
    );
  });

  it('rejects a key that is not pinned', () => {
    const jws = signManifest(fixturePayload(), { ...header, kid: 'other' });
    expect(() => verify(jws)).toThrow(
      expect.objectContaining({ code: 'unknown-key' }),
    );
  });

  it.each([
    [
      'a changed payload',
      [head, signManifest({}).split('.')[1], signature].join('.'),
    ],
    [
      'a signature of another key',
      signManifest(fixturePayload(), { ...header, kid: fixtureKey.kid }),
    ],
    ['a short signature', `${head}.${payload}.AAAA`],
  ])('rejects %s', (_, jws) => {
    expect(() => verify(jws)).toThrow(
      expect.objectContaining({ code: 'bad-signature' }),
    );
  });

  it.each([
    ['an unknown schema', { schema: 2 }],
    ['an unknown field', { extra: true }],
    ['a lease over 96 hours', { validUntil: '2027-04-05T12:00:01Z' }],
  ])('rejects %s', (_, change) => {
    const jws = signManifest({ ...fixturePayload(), ...change });
    expect(() => verify(jws)).toThrow(
      expect.objectContaining({ code: 'bad-schema' }),
    );
  });

  it('rejects another binding', () => {
    const other = '00000000-0000-4000-8000-000000000001';
    expect(() => verify(fixtureJws('en'), other)).toThrow(
      expect.objectContaining({ code: 'wrong-binding' }),
    );
  });
});
