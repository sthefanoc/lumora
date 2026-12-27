import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  localeSchema,
  manifestPayloadSchema,
  type ManifestPayload,
} from '@lumora/contracts';
import { compactVerify, importJWK } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  deviceAuthenticationMessage,
  isDevicePublicKey,
  keyFingerprint,
  localManifestKey,
  rawPublicKey,
  signManifest,
  verifyDeviceSignature,
  type ManifestVerificationKey,
} from './index.ts';

const fixture = (name: string) =>
  readFileSync(
    new URL(import.meta.resolve(`@lumora/contracts/fixtures/${name}`)),
    'utf8',
  );
const payload = (locale = 'en'): ManifestPayload =>
  manifestPayloadSchema.parse(JSON.parse(fixture(`${locale}.json`)));

const createKey = (kid: string) => {
  const { privateKey } = generateKeyPairSync('ed25519');
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  return { pem, key: localManifestKey(kid, pem) };
};

/** Verifies like a player with these pinned keys, with another library. */
const verifyWith =
  (...pinned: ManifestVerificationKey[]) =>
  (jws: string) =>
    compactVerify(jws, async ({ kid }) => {
      const key = pinned.find((entry) => entry.kid === kid);
      if (!key) throw new Error('not pinned');
      return importJWK({ kty: 'OKP', crv: 'Ed25519', x: key.x }, 'EdDSA');
    });

describe('signManifest', () => {
  it.each(localeSchema.options)(
    'signs the %s fixture for the player',
    async (locale) => {
      const { key } = createKey('a');
      const signed = await signManifest(payload(locale), key);
      const result = await verifyWith(key.verificationKey)(signed.jws);
      expect(result.protectedHeader).toEqual({
        alg: 'EdDSA',
        kid: 'a',
        typ: 'lumora-manifest+jws',
      });
      const text = Buffer.from(result.payload).toString();
      expect(JSON.parse(text)).toEqual(payload(locale));
      expect(signed.digest).toEqual(createHash('sha256').update(text).digest());
      expect(signed).toMatchObject({
        bindingId: payload(locale).bindingId,
        generation: payload(locale).generation,
        schema: 1,
        validUntil: new Date(payload(locale).validUntil),
      });
    },
  );

  it('refuses a payload that players refuse', async () => {
    const { key } = createKey('a');
    for (const change of [{ generation: 0 }, { extra: true }]) {
      await expect(
        signManifest({ ...payload(), ...change }, key),
      ).rejects.toThrow();
    }
  });

  it('supports a rotation and a compromise with a standby key', async () => {
    const a = createKey('a').key;
    const b = createKey('b').key;
    const [byA, byB] = await Promise.all([
      signManifest(payload(), a),
      signManifest(payload(), b),
    ]);
    const overlap = verifyWith(a.verificationKey, b.verificationKey);
    await overlap(byA.jws);
    await overlap(byB.jws);
    // Players that miss the overlapping release would refuse the new key.
    await expect(verifyWith(a.verificationKey)(byB.jws)).rejects.toThrow(
      'not pinned',
    );
    // The recovery release pins the standby key only.
    await expect(verifyWith(b.verificationKey)(byA.jws)).rejects.toThrow(
      'not pinned',
    );
    const forged = await signManifest(payload(), { ...a, kid: 'b' });
    await expect(overlap(forged.jws)).rejects.toThrow('verification failed');
  });

  it('never shows the private key', () => {
    const { key, pem } = createKey('a');
    expect(JSON.stringify(key)).toBe(
      JSON.stringify({ kid: 'a', verificationKey: key.verificationKey }),
    );
    const body = pem.split('\n')[1]!;
    const { privateKey: other } = generateKeyPairSync('x25519');
    for (const bad of [
      pem.replace('MC4', 'MC5'),
      body,
      other.export({ format: 'pem', type: 'pkcs8' }).toString(),
    ]) {
      let message = '';
      try {
        localManifestKey('a', bad);
      } catch (error) {
        message = String(error);
      }
      expect(message).toMatch(/^Error: Manifest key a is not /);
      expect(message).not.toContain(body);
    }
  });
});

describe('device signatures', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = rawPublicKey(publicKey);
  const challenge = {
    audience: 'lumora-api',
    bindingId: '018f4f2e-0000-7000-8000-000000000001',
    nonce: 'A'.repeat(43),
    expiresAt: '2027-01-01T00:01:00.000Z',
  };

  it('cover the documented message', () => {
    // Written out, because players implement the same bytes.
    const message = `lumora-device-auth-v1\nlumora-api\n${challenge.bindingId}\n${challenge.nonce}\n2027-01-01T00:01:00.000Z`;
    expect(deviceAuthenticationMessage(challenge).toString()).toBe(message);
    const signature = sign(null, Buffer.from(message), privateKey);
    expect(verifyDeviceSignature(raw, challenge, signature)).toBe(true);
    for (const change of [
      { audience: 'other' },
      { nonce: 'B'.repeat(43) },
      { bindingId: challenge.bindingId.replace('1', '2') },
      { expiresAt: '2027-01-01T00:02:00.000Z' },
    ]) {
      expect(
        verifyDeviceSignature(raw, { ...challenge, ...change }, signature),
      ).toBe(false);
    }
    expect(verifyDeviceSignature(raw, challenge, signature.subarray(1))).toBe(
      false,
    );
  });

  it('cannot move text between fields', () => {
    expect(() =>
      deviceAuthenticationMessage({ ...challenge, audience: 'a\nb' }),
    ).toThrow('line feed');
  });

  it('need a key that only its holder can use', () => {
    for (let index = 0; index < 50; index += 1) {
      const { publicKey: valid } = generateKeyPairSync('ed25519');
      expect(isDevicePublicKey(rawPublicKey(valid))).toBe(true);
    }
    const p = 2n ** 255n - 19n;
    const encode = (y: bigint) =>
      Buffer.from(y.toString(16).padStart(64, '0'), 'hex').reverse();
    const order8 = Buffer.from(
      '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
      'hex',
    );
    const minusOrder8 = Buffer.from(
      'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
      'hex',
    );
    const weak = [
      ...[0n, 1n, p - 1n].map(encode),
      order8,
      minusOrder8,
      // The same points and others, not in their only valid form.
      ...[p, p + 1n, p + 3n, 2n ** 255n - 1n].map(encode),
      // No point has this y.
      encode(2n),
    ];
    for (const key of weak) {
      const negative = Buffer.from(key);
      negative[31]! |= 0x80;
      for (const variant of [key, negative]) {
        expect([variant.toString('hex'), isDevicePublicKey(variant)]).toEqual([
          variant.toString('hex'),
          false,
        ]);
      }
    }
    expect(isDevicePublicKey(raw.subarray(1))).toBe(false);

    // Why it matters: this signature was made without any private key.
    const identity = encode(1n);
    const forged = Buffer.concat([identity, Buffer.alloc(32)]);
    expect(verifyDeviceSignature(identity, challenge, forged)).toBe(true);
  });

  it('show a stable fingerprint of the raw key', () => {
    expect(raw).toHaveLength(32);
    expect(keyFingerprint(Buffer.alloc(32))).toBe(
      createHash('sha256')
        .update(Buffer.alloc(32))
        .digest('hex')
        .slice(0, 32)
        .replace(/(.{4})(?=.)/g, '$1 '),
    );
    expect(() => rawPublicKey(generateKeyPairSync('x25519').publicKey)).toThrow(
      'Ed25519',
    );
  });
});
