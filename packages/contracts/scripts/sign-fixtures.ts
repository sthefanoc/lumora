import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  localeSchema,
  manifestPayloadSchema,
  type ManifestHeader,
} from '../src/index.ts';

// The private key exists only in this process, so it cannot leak from the
// repository. Every run replaces the public key and all signed fixtures.
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const header: ManifestHeader = {
  alg: 'EdDSA',
  kid: 'fixture',
  typ: 'lumora-manifest+jws',
};
const fixture = (name: string) =>
  new URL(`../fixtures/${name}`, import.meta.url);
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

for (const locale of localeSchema.options) {
  const payload = manifestPayloadSchema.parse(
    JSON.parse(readFileSync(fixture(`${locale}.json`), 'utf8')),
  );
  const input = `${encode(header)}.${encode(payload)}`;
  const signature = sign(null, Buffer.from(input), privateKey);
  writeFileSync(
    fixture(`${locale}.jws`),
    `${input}.${signature.toString('base64url')}`,
  );
}

const jwk = { ...publicKey.export({ format: 'jwk' }), kid: header.kid };
writeFileSync(fixture('public-key.json'), `${JSON.stringify(jwk, null, 2)}\n`);
