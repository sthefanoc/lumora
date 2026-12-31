import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Locale } from '@lumora/contracts';
import { INFO_VARIABLE } from './setup.ts';
import { CLIENT_ID, CONSOLE_URL, type StackInfo } from './stack.ts';

// Prepares data through the API, for tests that are about something else.

export const stackInfo = (): StackInfo =>
  JSON.parse(process.env[INFO_VARIABLE] ?? '') as StackInfo;

export class Client {
  readonly #token: string | null;
  readonly #organizationId: string | null;

  constructor(token: string | null, organizationId: string | null = null) {
    this.#token = token;
    this.#organizationId = organizationId;
  }

  in = (organizationId: string) => new Client(this.#token, organizationId);

  async fetch(
    method: string,
    route: string,
    body?: object,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const response = await fetch(`${stackInfo().apiUrl}/v1${route}`, {
      method,
      headers: {
        ...(this.#token && { Authorization: `Bearer ${this.#token}` }),
        ...(this.#organizationId && {
          'X-Organization-Id': this.#organizationId,
        }),
        ...(body && { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`${method} ${route}: ${response.status} ${text}`);
    }
    return response;
  }

  async json<Body>(...request: Parameters<Client['fetch']>): Promise<Body> {
    return (await (await this.fetch(...request)).json()) as Body;
  }
}

/** Signs in through the authorization code flow, without a browser. */
export async function signIn(subject: string, mfa: boolean): Promise<Client> {
  const { issuer } = stackInfo();
  const verifier = randomBytes(32).toString('base64url');
  const redirectUri = `${CONSOLE_URL}/callback`;
  const authorize = new URL('/authorize', issuer);
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  }).toString();
  const answer = await fetch(authorize, {
    method: 'POST',
    redirect: 'manual',
    body: new URLSearchParams({ subject, ...(mfa && { mfa: 'on' }) }),
  });
  const callback = new URL(answer.headers.get('location') ?? '');
  const response = await fetch(new URL('/token', issuer), {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: CLIENT_ID,
      redirect_uri: redirectUri,
      code: callback.searchParams.get('code') ?? '',
      code_verifier: verifier,
    }),
  });
  const { access_token: token } = (await response.json()) as {
    access_token: string;
  };
  return new Client(token);
}

interface Created {
  id: string;
}

export interface Tenant {
  id: string;
  administrator: Client;
  editor: Client;
}

export const venueBody = (name: string, change: object = {}) => ({
  name,
  timeZone: 'America/Sao_Paulo',
  locale: 'pt-BR' as Locale,
  hours: 'always',
  branding: { name, logoDigest: null },
  ...change,
});

/** An organization with `<name>-administrator` and `<name>-editor`. */
export async function createTenant(name: string): Promise<Tenant> {
  const operator = await signIn('operator', true);
  const { id, administratorInvitation } = await operator.json<
    Created & { administratorInvitation: { link: string } }
  >('POST', '/organizations', {
    name: `Organization ${name}`,
    administratorName: 'Ana Administrator',
  });
  const administrator = (await signIn(`${name}-administrator`, true)).in(id);
  await accept(administrator, administratorInvitation.link);
  const { invitationLink } = await administrator.json<{
    invitationLink: string;
  }>('POST', '/memberships', { name: 'Edu Editor', role: 'editor' });
  const editor = (await signIn(`${name}-editor`, false)).in(id);
  await accept(editor, invitationLink);
  // The API saw no browser, so it has chosen Portuguese for them.
  for (const person of [operator, administrator, editor]) {
    await person.fetch('PATCH', '/me', { consoleLanguage: 'en' });
  }
  return { id, administrator, editor };
}

const accept = (person: Client, link: string) =>
  person.fetch('POST', '/invitations/accept', {
    token: new URLSearchParams(new URL(link).hash.slice(1)).get('token'),
  });

/** A venue with screens, which the editor can use. */
export async function createVenue(
  { administrator }: Tenant,
  body: ReturnType<typeof venueBody>,
  placements: readonly string[] = [],
): Promise<{ id: string; screenIds: string[] }> {
  const { id } = await administrator.json<Created>('POST', '/venues', body);
  const screenIds: string[] = [];
  for (const placement of placements) {
    const screen = await administrator.json<Created>(
      'POST',
      `/venues/${id}/screens`,
      { placement, orientation: 'portrait' },
    );
    screenIds.push(screen.id);
  }
  const { items } = await administrator.json<{
    items: { id: string; role: string; venueIds: string[] }[];
  }>('GET', '/memberships');
  const editor = items.find(({ role }) => role === 'editor');
  await administrator.fetch('PATCH', `/memberships/${editor?.id}`, {
    venueIds: [...(editor?.venueIds ?? []), id],
  });
  return { id, screenIds };
}

export const inHours = (hours: number) =>
  new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

export async function publishNotice(
  person: Client,
  venueId: string,
  screenIds: string[],
  change: object = {},
): Promise<{ id: string; noticeId: string }> {
  const interval = { startsAt: inHours(-1), endsAt: inHours(24) };
  const { id: noticeId, revision } = await person.json<
    Created & { revision: Created }
  >('POST', '/notices', {
    venueId,
    title: 'Water off',
    body: 'Tomorrow from 9 to 12.',
    priority: 'normal',
    ...interval,
    ...change,
  });
  const { id } = await person.json<Created>(
    'POST',
    '/publications',
    { revisionId: revision.id, screenIds, ...interval },
    { 'If-Match': '"1"', 'Idempotency-Key': randomUUID() },
  );
  return { id, noticeId };
}
