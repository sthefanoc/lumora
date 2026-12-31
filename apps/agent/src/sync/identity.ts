import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from 'node:crypto';
import {
  closeSync,
  existsSync,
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
 * outside the database, so that a revocation can remove it first.
 */
const identitySchema = z.strictObject({
  bindingId: z.uuid(),
  /** PKCS #8 in base64. */
  privateKey: z.string(),
  /**
   * - `claimed`: an administrator has not confirmed the fingerprint yet.
   * - `current`: the service gave out an access token.
   */
  state: z.enum(['claimed', 'current']),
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
 * Forgets a revoked binding. A device without an identity never plays, so this
 * comes before everything else. It is a removal and not a mark, because a full
 * disk refuses every mark.
 */
export function removeIdentity(directory: string): void {
  rmSync(pathOf(directory), { force: true });
  syncDirectory(directory);
}

/**
 * Removes schedule, media and queued events that no identity owns, for example
 * after a removal that was interrupted. Returns whether there were any.
 */
export function removeContent(directory: string): boolean {
  const names = CONTENT.filter((name) => existsSync(join(directory, name)));
  if (names.length === 0) return false;
  // One that cannot be removed must not keep the others.
  const errors: unknown[] = [];
  // It can hold the key, if the last write of the identity was interrupted.
  for (const name of ['identity.json.new', ...names]) {
    try {
      rmSync(join(directory, name), { recursive: true, force: true });
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw errors[0];
  syncDirectory(directory);
  return true;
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
  if (existing?.state === 'current') {
    throw new Rejection(
      'already-paired',
      'The binding of this device must be revoked first',
    );
  }
  // The agent may not have run since the revocation.
  if (!existing) removeContent(directory);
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
