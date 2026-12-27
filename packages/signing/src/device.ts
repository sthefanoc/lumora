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

// Curve constants of RFC 8032, section 5.1.
const P = 2n ** 255n - 19n;
const D =
  37095705934669439343138083508754565189542113879843219016388785533085940283555n;

/**
 * The y coordinates of the eight points of small order. With such a key, one
 * fixed signature is valid without a private key.
 */
const ORDER_8_Y =
  2707385501144840649318225287225658788936804267575313519463743609750303402022n;
const smallOrderY = new Set([0n, 1n, P - 1n, ORDER_8_Y, P - ORDER_8_Y]);

/** Whether the bytes are the only encoding of a point that can be a key. */
export function isDevicePublicKey(raw: Uint8Array): boolean {
  if (raw.length !== 32) return false;
  const bytes = Buffer.from(raw).reverse();
  // The first bit is the sign of x. It does not matter for these checks.
  bytes[0] = bytes[0]! & 0x7f;
  const y = BigInt(`0x${bytes.toString('hex')}`);
  if (y >= P || smallOrderY.has(y)) return false;
  // x² = (y² - 1) / (d y² + 1) must have a root (Euler's criterion).
  const square = (y * y) % P;
  return power((square - 1n) * (D * square + 1n), (P - 1n) / 2n) === 1n;
}

function power(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let factor = base % P;
  for (let rest = exponent; rest > 0n; rest >>= 1n) {
    if (rest & 1n) result = (result * factor) % P;
    factor = (factor * factor) % P;
  }
  return result;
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
