import {
  createHash,
  createPublicKey,
  verify,
  type KeyObject,
} from 'node:crypto';

// Device identity as defined in decision 0008. The API and the player share it.

export interface DeviceChallenge {
  /** Audience of the API. The device takes it from its own configuration. */
  audience: string;
  bindingId: string;
  nonce: string;
  /** Exactly as received. */
  expiresAt: string;
}

/** The bytes that a device signs with Ed25519 to get an access token. */
export function deviceAuthenticationMessage({
  audience,
  bindingId,
  nonce,
  expiresAt,
}: DeviceChallenge): Buffer {
  const lines = [
    'lumora-device-auth-v1',
    audience,
    bindingId,
    nonce,
    expiresAt,
  ];
  if (lines.some((line) => line.includes('\n'))) {
    throw new Error('A field contains a line feed');
  }
  return Buffer.from(lines.join('\n'));
}

export function verifyDeviceSignature(
  publicKey: Uint8Array,
  challenge: DeviceChallenge,
  signature: Uint8Array,
): boolean {
  return (
    signature.length === 64 &&
    verify(
      null,
      deviceAuthenticationMessage(challenge),
      importPublicKey(publicKey),
      signature,
    )
  );
}

/** The raw 32-byte form of an Ed25519 public key. */
export function rawPublicKey(key: KeyObject): Buffer {
  const { crv, x } = key.export({ format: 'jwk' });
  if (crv !== 'Ed25519' || x === undefined) {
    throw new Error('Expected an Ed25519 key');
  }
  return Buffer.from(x, 'base64url');
}

const importPublicKey = (raw: Uint8Array) =>
  createPublicKey({
    key: {
      kty: 'OKP',
      crv: 'Ed25519',
      x: Buffer.from(raw).toString('base64url'),
    },
    format: 'jwk',
  });

/**
 * Shown by the device and the console for comparison: the first 16 bytes of
 * the key's SHA-256 digest, as eight groups of four hexadecimal characters.
 */
export function keyFingerprint(publicKey: Uint8Array): string {
  const digest = createHash('sha256').update(publicKey).digest('hex');
  return digest.slice(0, 32).match(/.{4}/g)!.join(' ');
}
