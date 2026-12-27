import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { call, expectSuccess, run, signIn, withApi } from './environment.ts';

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
});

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
