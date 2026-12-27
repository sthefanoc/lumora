import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createPng } from '../../apps/worker/src/testing.ts';
import {
  call,
  expectSuccess,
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

  await withWorker(() => verifyUpload(administrator));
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
