import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from 'node:crypto';
import {
  MANIFEST_MAX_BYTES,
  manifestHeaderSchema,
  manifestPayloadSchema,
  type ManifestHeader,
  type ManifestPayload,
} from '@lumora/contracts';

// Manifest signing as defined in decision 0012. The key used for a manifest is
// the caller's choice, so a rotation or a compromise only changes that choice.

/** A signing key. A key service can implement it without giving the key away. */
export interface ManifestKey {
  readonly kid: string;
  /** Returns the 64-byte Ed25519 signature. */
  sign: (data: Uint8Array) => Promise<Uint8Array>;
}

/** What a software release pins to verify manifests. Not a secret. */
export interface ManifestVerificationKey {
  kid: string;
  /** Raw public key in base64url. */
  x: string;
}

/**
 * Uses a private key in PEM form (PKCS #8) from the managed secret storage.
 * Neither the result nor an error contains the key.
 */
export function localManifestKey(
  kid: string,
  pem: string,
): ManifestKey & { verificationKey: ManifestVerificationKey } {
  let privateKey;
  try {
    privateKey = createPrivateKey(pem);
  } catch {
    throw new Error(`Manifest key ${kid} is not a private key in PEM form`);
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error(`Manifest key ${kid} is not an Ed25519 key`);
  }
  const { x = '' } = createPublicKey(privateKey).export({ format: 'jwk' });
  return {
    kid,
    sign: (data) => Promise.resolve(sign(null, data, privateKey)),
    verificationKey: { kid, x },
  };
}

export interface SignedManifest {
  bindingId: string;
  generation: number;
  schema: number;
  /** The compact envelope that the player receives. */
  jws: string;
  /** SHA-256 of the payload bytes, as in the ETag. */
  digest: Buffer;
  issuedAt: Date;
  validUntil: Date;
}

/** Signs a payload that players accept. Any other one is refused. */
export async function signManifest(
  payload: ManifestPayload,
  key: ManifestKey,
): Promise<SignedManifest> {
  const valid = manifestPayloadSchema.parse(payload);
  const bytes = Buffer.from(JSON.stringify(valid));
  if (bytes.length > MANIFEST_MAX_BYTES) {
    throw new Error('The manifest payload exceeds 1 MiB');
  }
  const header: ManifestHeader = manifestHeaderSchema.parse({
    alg: 'EdDSA',
    kid: key.kid,
    typ: 'lumora-manifest+jws',
  });
  const input = [Buffer.from(JSON.stringify(header)), bytes]
    .map((part) => part.toString('base64url'))
    .join('.');
  const signature = await key.sign(Buffer.from(input));
  if (signature.length !== 64) throw new Error('Unexpected signature length');
  return {
    bindingId: valid.bindingId,
    generation: valid.generation,
    schema: valid.schema,
    jws: `${input}.${Buffer.from(signature).toString('base64url')}`,
    digest: createHash('sha256').update(bytes).digest(),
    issuedAt: new Date(valid.issuedAt),
    validUntil: new Date(valid.validUntil),
  };
}
