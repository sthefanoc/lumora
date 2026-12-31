import { createHash, randomBytes, randomInt } from 'node:crypto';

/** Pairing codes, nonces and tokens are random, so a plain hash is enough. */
export const hashSecret = (secret: string) =>
  createHash('sha256').update(secret).digest();

/** 32 random bytes in base64url. Only the hash is stored. */
export function createSecret() {
  const secret = randomBytes(32).toString('base64url');
  return { secret, hash: hashSecret(secret) };
}

/** Crockford base32, without the letters I, L, O and U. */
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 10;

export const createPairingCode = () =>
  Array.from({ length: CODE_LENGTH }, () => alphabet[randomInt(32)]).join('');

/** Accepts lowercase, separators and letters that look like digits. */
export const normalizePairingCode = (code: string) =>
  code
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
