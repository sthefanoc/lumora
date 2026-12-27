import {
  createHash,
  createPublicKey,
  verify,
  type KeyObject,
} from 'node:crypto';
import {
  MANIFEST_MAX_BYTES,
  manifestHeaderSchema,
  manifestPayloadSchema,
  type ManifestPayload,
} from '@lumora/contracts';
import { Rejection } from './rejection.ts';

/** Verification keys pinned by the software release, by key ID. */
export type PinnedKeys = ReadonlyMap<string, KeyObject>;

export interface VerifiedManifest {
  /** The exact envelope, so the set can be verified again after a restart. */
  jws: string;
  payload: ManifestPayload;
  /** SHA-256 of the payload bytes, as in the ETag. */
  digest: string;
}

export function pinKeys(
  keys: readonly { kid: string; x: string }[],
): PinnedKeys {
  return new Map(
    keys.map(({ kid, x }) => [
      kid,
      createPublicKey({
        key: { kty: 'OKP', crv: 'Ed25519', x },
        format: 'jwk',
      }),
    ]),
  );
}

/**
 * Checks everything that does not depend on the clock or on earlier manifests:
 * envelope, signature, schema and binding (decision 0012).
 */
export function verifyManifest(
  jws: string,
  { keys, bindingId }: { keys: PinnedKeys; bindingId: string },
): VerifiedManifest {
  // Base64url adds a third, and the header and signature are short.
  if (jws.length > MANIFEST_MAX_BYTES * 1.5) {
    throw new Rejection('malformed', 'The envelope is too large');
  }
  const parts = jws.split('.');
  const [header, payload, signature] = parts.map(decode);
  if (parts.length !== 3 || !header || !payload || !signature) {
    throw new Rejection('malformed', 'Expected a compact JWS');
  }
  if (payload.length > MANIFEST_MAX_BYTES) {
    throw new Rejection('malformed', 'The payload exceeds 1 MiB');
  }

  const parsedHeader = manifestHeaderSchema.safeParse(parseJson(header));
  if (!parsedHeader.success) {
    throw new Rejection('malformed', 'The protected header is not allowed');
  }
  const key = keys.get(parsedHeader.data.kid);
  if (!key) throw new Rejection('unknown-key', 'The key is not pinned');
  const signed = Buffer.from(jws.slice(0, jws.lastIndexOf('.')));
  if (!verify(null, signed, key, signature)) {
    throw new Rejection('bad-signature', 'The signature does not match');
  }

  const parsed = manifestPayloadSchema.safeParse(parseJson(payload));
  if (!parsed.success) {
    const paths = parsed.error.issues.map((issue) => issue.path.join('.'));
    throw new Rejection('bad-schema', `Invalid fields: ${paths.join(', ')}`);
  }
  if (parsed.data.bindingId.toLowerCase() !== bindingId.toLowerCase()) {
    throw new Rejection('wrong-binding', 'The manifest is for another binding');
  }
  return {
    jws,
    payload: parsed.data,
    digest: createHash('sha256').update(payload).digest('hex'),
  };
}

/** Accepts only the canonical unpadded form, which has one spelling. */
function decode(part: string): Buffer | null {
  const bytes = Buffer.from(part, 'base64url');
  return bytes.toString('base64url') === part ? bytes : null;
}

function parseJson(bytes: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new Rejection('malformed', 'Expected UTF-8 JSON');
  }
}
