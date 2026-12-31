import assert from 'node:assert/strict';
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  sign,
  verify,
} from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createPng } from '../../apps/worker/src/testing.ts';
import {
  deviceAuthenticationMessage,
  keyFingerprint,
  rawPublicKey,
} from '../../packages/signing/src/index.ts';
import {
  apiUrl,
  call,
  expectSuccess,
  keysDirectory,
  run,
  signIn,
  withApi,
  withWorker,
} from './environment.ts';

// Checks the seeded development stack from the outside. CI runs it after the
// tests.

interface Page {
  items: { id: string; name: string }[];
}
const names = ({ items }: Page) => items.map(({ name }) => name);

await withApi(async () => {
  const operator = await signIn('operator', true);
  const organizations = await expectSuccess<Page>(
    operator,
    'GET',
    '/organizations',
  );
  assert.deepEqual(names(organizations), ['Aurora', 'Horizonte']);
  const [aurora] = organizations.items;

  const editor = await signIn('aurora-editor', false);
  const administrator = await signIn('horizonte-administrator', true);
  const own = await expectSuccess<Page>(editor, 'GET', '/venues');
  assert.deepEqual(names(own), ['Aurora Residence']);
  const other = await expectSuccess<Page>(administrator, 'GET', '/venues');
  assert.deepEqual(names(other), ['Horizonte Residence', 'Horizonte Offices']);

  const venue = `/venues/${own.items[0]?.id}`;
  assert.equal((await call(administrator, 'GET', venue)).status, 404);
  assert.equal(
    (await call(administrator, 'GET', venue, undefined, aurora?.id)).status,
    404,
  );
  assert.equal(
    (await call(operator, 'GET', venue, undefined, aurora?.id)).status,
    404,
  );
  const withoutMfa = await signIn('horizonte-administrator', false);
  assert.equal((await call(withoutMfa, 'GET', '/venues')).status, 403);

  await withWorker(async () => {
    await verifyUpload(administrator);
    await verifyPublishing(administrator, `${other.items[1]?.id}`);
  });
});

interface Asset {
  id: string;
  state: string;
  width: number;
  height: number;
  publishable: boolean;
  upload: { url: string; method: string; headers: Record<string, string> };
}

/** Uploads a picture like the console does and waits for the worker. */
async function verifyUpload(administrator: string): Promise<void> {
  const picture = createPng(2400, 1200, 1200);
  const { id, upload } = await expectSuccess<Asset>(
    administrator,
    'POST',
    '/assets',
    {
      mimeType: 'image/png',
      sourceLength: picture.length,
      sourceDigest: createHash('sha256').update(picture).digest('hex'),
      rightsExpireAt: null,
    },
  );
  const { method, headers } = upload;
  const stored = await fetch(upload.url, { method, headers, body: picture });
  assert.equal(stored.status, 200);
  await expectSuccess(administrator, 'POST', `/assets/${id}/complete`);

  const read = () =>
    expectSuccess<Asset>(administrator, 'GET', `/assets/${id}`);
  let asset = await read();
  for (let tries = 0; asset.state === 'processing' && tries < 60; tries += 1) {
    await delay(500);
    asset = await read();
  }
  const { state, width, height, publishable } = asset;
  assert.deepEqual(
    { state, width, height, publishable },
    { state: 'ready', width: 1920, height: 960, publishable: true },
  );
}

/** Pairs a simulated device and publishes a notice that must reach it. */
async function verifyPublishing(
  administrator: string,
  venueId: string,
): Promise<void> {
  const post = <Body>(
    route: string,
    body: object,
    headers?: Record<string, string>,
    token = administrator,
  ) => expectSuccess<Body>(token, 'POST', route, body, undefined, headers);
  const screens = await expectSuccess<Page>(
    administrator,
    'GET',
    `/venues/${venueId}/screens`,
  );
  const screenId = `${screens.items[0]?.id}`;

  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const rawKey = rawPublicKey(publicKey);
  const { code } = await post<{ code: string }>(
    `/screens/${screenId}/pairings`,
    {},
  );
  const { bindingId } = await post<{ bindingId: string }>('/devices/claim', {
    code,
    publicKey: rawKey.toString('base64url'),
  });
  await post(`/bindings/${bindingId}/confirm`, {
    fingerprint: keyFingerprint(rawKey),
  });
  const challenge = await post<{ nonce: string; expiresAt: string }>(
    '/devices/challenges',
    { bindingId },
  );
  const message = deviceAuthenticationMessage({
    audience: 'lumora-api-development',
    bindingId,
    ...challenge,
  });
  const { accessToken } = await post<{ accessToken: string }>(
    '/devices/tokens',
    {
      bindingId,
      nonce: challenge.nonce,
      signature: sign(null, message, privateKey).toString('base64url'),
    },
  );

  const startsAt = new Date().toISOString();
  const endsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const { revision } = await post<{ revision: { id: string } }>('/notices', {
    venueId,
    title: 'Verification',
    body: 'This notice checks the development stack.',
    priority: 'normal',
    startsAt,
    endsAt,
  });
  const publication = await post<{ id: string }>(
    '/publications',
    { revisionId: revision.id, screenIds: [screenId], startsAt, endsAt },
    { 'If-Match': '"1"', 'Idempotency-Key': randomUUID() },
  );

  const key = JSON.parse(
    await readFile(path.join(keysDirectory, 'manifest.json'), 'utf8'),
  ) as { x: string };
  const publicManifestKey = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: key.x },
    format: 'jwk',
  });
  let arrived = false;
  for (let tries = 0; !arrived && tries < 60; tries += 1) {
    await delay(500);
    const response = await fetch(`${apiUrl}/v1/device/manifest`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const jws = await response.text();
    if (response.status !== 200) continue;
    const [header, payload = '', signature = ''] = jws.split('.');
    assert.ok(
      verify(
        null,
        Buffer.from(`${header}.${payload}`),
        publicManifestKey,
        Buffer.from(signature, 'base64url'),
      ),
    );
    const { items } = JSON.parse(
      Buffer.from(payload, 'base64url').toString(),
    ) as { items: { revisionId: string }[] };
    arrived = items.some(({ revisionId }) => revisionId === revision.id);
  }
  assert.ok(arrived, 'The notice did not reach the device');
  // Leaves the seeded screens as they were.
  await post(
    `/publications/${publication.id}/withdraw`,
    { reason: 'other' },
    { 'Idempotency-Key': randomUUID() },
  );
  await post(`/bindings/${bindingId}/revoke`, { reason: 'retired' });
}

// The bucket is private, and its credentials reach it.
const object = `http://localhost:59000/lumora-development/verify-${randomUUID()}`;
const signed = async (...args: string[]) => {
  const { stdout } = await run('curl', [
    ...['--silent', '--show-error', '--fail-with-body'],
    ...['--aws-sigv4', 'aws:amz:us-east-1:s3'],
    ...['--user', 'lumora-development:lumora-development'],
    ...args,
    object,
  ]);
  return stdout;
};
await signed('--request', 'PUT', '--data-binary', 'stored');
assert.equal((await fetch(object)).status, 403);
assert.equal(await signed(), 'stored');
await signed('--request', 'DELETE');

console.log('The development stack works');
