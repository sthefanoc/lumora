import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs';
import { join } from 'node:path';
import { claimAnswerSchema } from '@lumora/contracts';
import { keyFingerprint, rawPublicKey } from '@lumora/signing';
import { z } from 'zod';
import { hasCode } from '../disk.ts';
import { Rejection } from '../rejection.ts';
import { StorageError } from '../storage-error.ts';
import { send, type Fetch, type Service } from './client.ts';

/**
 * The key pair of this device and the binding that the service gave it. It is
 * outside the database, so a wipe can remove everything else first.
 */
const identitySchema = z.strictObject({
  bindingId: z.uuid(),
  /** PKCS #8 in base64. */
  privateKey: z.string(),
  /**
   * - `claimed`: an administrator has not confirmed the fingerprint yet.
   * - `current`: the service gave out an access token.
   * - `revoked`: the content must go before the device can be paired again.
   */
  state: z.enum(['claimed', 'current', 'revoked']),
});

export type Identity = z.infer<typeof identitySchema>;

const pathOf = (directory: string) => join(directory, 'identity.json');

/** Null when the device is not paired. */
export function readIdentity(directory: string): Identity | null {
  let text: string;
  try {
    text = readFileSync(pathOf(directory), 'utf8');
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null;
    throw error;
  }
  try {
    return identitySchema.parse(JSON.parse(text));
  } catch {
    // The original error could repeat the key.
    throw new StorageError('storage-damaged', 'The identity cannot be read');
  }
}

export function writeIdentity(directory: string, identity: Identity): void {
  const path = pathOf(directory);
  const file = openSync(`${path}.new`, 'w', 0o600);
  try {
    writeSync(file, JSON.stringify(identity));
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(`${path}.new`, path);
  syncDirectory(directory);
}

/** Everything that the agent creates in its data directory. */
const CONTENT = [
  'agent.db',
  'agent.db-journal',
  'agent.db-wal',
  'agent.db-shm',
  'downloads',
  'import.lock',
  'import.lock-journal',
  'journal-current',
  'media',
  'provisioned',
  'staging',
];

/**
 * Removes schedule, media, queued events and at last the identity. The mark
 * comes first, so a wipe that was interrupted continues at the next start.
 */
export function wipe(directory: string, identity: Identity): void {
  if (identity.state !== 'revoked') {
    writeIdentity(directory, { ...identity, state: 'revoked' });
  }
  for (const name of CONTENT) {
    rmSync(join(directory, name), { recursive: true, force: true });
  }
  syncDirectory(directory);
  rmSync(pathOf(directory));
  syncDirectory(directory);
}

function syncDirectory(directory: string): void {
  const file = openSync(directory, 'r');
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

/** For the comparison in the console. */
export const fingerprintOf = ({ privateKey }: Identity): string =>
  keyFingerprint(rawPublicKey(createPublicKey(privateKeyOf(privateKey))));

export const privateKeyOf = (pkcs8: string): KeyObject =>
  createPrivateKey({
    key: Buffer.from(pkcs8, 'base64'),
    format: 'der',
    type: 'pkcs8',
  });

export interface Pairing {
  bindingId: string;
  fingerprint: string;
  /** End of the time to confirm it. */
  expiresAt: string;
}

/**
 * Creates a new key and claims the code with it. A device that is in use must
 * be revoked first, so that its queued events are not lost by mistake.
 */
export async function pair(
  directory: string,
  service: Service,
  code: string,
  fetch?: Fetch,
): Promise<Pairing> {
  mkdirSync(directory, { recursive: true });
  const existing = readIdentity(directory);
  if (existing && existing.state !== 'claimed') {
    throw new Rejection(
      'already-paired',
      'The binding of this device must be revoked first',
    );
  }
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const raw = rawPublicKey(publicKey);
  const answer = await send(service, 'POST', '/devices/claim', {
    body: { code, publicKey: raw.toString('base64url') },
    ...(fetch && { fetch }),
  });
  const { bindingId, expiresAt } = answer.json(claimAnswerSchema);
  writeIdentity(directory, {
    bindingId,
    privateKey: privateKey
      .export({ format: 'der', type: 'pkcs8' })
      .toString('base64'),
    state: 'claimed',
  });
  return { bindingId, fingerprint: keyFingerprint(raw), expiresAt };
}
