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

const HEADER_MAX_LENGTH = 1_024;
const PAYLOAD_MAX_LENGTH = Math.ceil((MANIFEST_MAX_BYTES * 4) / 3);
/** 64 bytes. */
const SIGNATURE_MAX_LENGTH = 86;
/** Largest envelope, all in base64url. */
export const ENVELOPE_MAX_LENGTH =
  HEADER_MAX_LENGTH + PAYLOAD_MAX_LENGTH + SIGNATURE_MAX_LENGTH + 2;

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
  // Anyone between the player and the service can send this. Decoding stops the
  // display states, so the size and the number of parts are limited before it.
  const parts = jws.split('.', 4);
  const [head = '', body = '', tail = ''] = parts;
  if (
    parts.length !== 3 ||
    head.length > HEADER_MAX_LENGTH ||
    body.length > PAYLOAD_MAX_LENGTH ||
    tail.length > SIGNATURE_MAX_LENGTH
  ) {
    throw new Rejection('malformed', 'Expected a compact JWS');
  }
  const [header, payload, signature] = [head, body, tail].map(decode);
  if (!header || !payload || !signature) {
    throw new Rejection('malformed', 'Expected canonical base64url');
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
