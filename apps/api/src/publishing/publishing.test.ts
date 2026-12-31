import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ClaimedJob } from '@lumora/db';
import { DOWNLOAD_URL_SECONDS, mediaKey } from '@lumora/storage';
import { openTestStorage } from '@lumora/storage/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimScreen, playbackEvent } from '../devices/testing.ts';
import {
  acceptInvitation,
  TestService,
  unknownId,
  type Answer,
  type Client,
  type Tenant,
} from '../testing.ts';
import {
  Author,
  bodyOf,
  campaignBody,
  inHours,
  noticeBody,
  Workbench,
  type Content,
  type Player,
  type Publication,
} from './testing.ts';

let service: TestService;
let bench: Workbench;
let operator: Client;
let a: Tenant;
let b: Tenant;
let administrator: Author;
let editor: Author;
let stranger: Author;

beforeAll(async () => {
  service = await TestService.start();
  bench = await Workbench.start(service);
  await service.addOperator('operator');
  operator = service.client('operator');
  a = await service.createTenant(operator, 'a');
  b = await service.createTenant(operator, 'b');
  administrator = new Author(a.administrator, a.id);
  editor = new Author(a.editor, a.id);
  stranger = new Author(b.administrator, b.id);
}, 60_000);

afterAll(async () => {
  await bench.stop();
  await service.stop();
});

const failure = (status: number, code: string) => ({ status, body: { code } });
const invalid = (path: string, code: string) => ({
  status: 422,
  body: { code: 'invalid_request', fieldErrors: [{ path, code }] },
});
const notFound = failure(404, 'not_found');
const forbidden = failure(403, 'forbidden');

const count = async (sql: string, values: unknown[] = []) => {
  const { rows } = await bench.admin.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM ${sql}`,
    values,
  );
  return rows[0]!.count;
};

/** A read-only grant for the operator, as the organization would give it. */
async function grantOperator(tenant: Tenant): Promise<Author> {
  const { operator: self } = await operator.expect('GET', '/me');
  await tenant.administrator.expect('POST', '/access-grants', {
    body: {
      operatorId: (self as { id: string }).id,
      expiresAt: inHours(1),
    },
    organization: tenant.id,
  });
  return new Author(operator, tenant.id);
}

describe('notices', () => {
  it('keep every revision and refuse stale edits', async () => {
    const created = await editor.request(
      'POST',
      '/notices',
      noticeBody(a.venues[0]),
    );
    expect(created).toMatchObject({
      status: 201,
      headers: { etag: '"1"' },
      body: { version: 1, revision: { number: 1, title: 'Water supply' } },
    });
    const first = bodyOf<Content>(created);
    const route = `/notices/${first.id}`;
    expect(await editor.request('PATCH', route, { title: 'x' })).toMatchObject(
      failure(428, 'if_match_required'),
    );
    const edited = await editor.request(
      'PATCH',
      route,
      { title: 'Water' },
      { 'if-match': '"1"' },
    );
    expect(edited).toMatchObject({
      status: 200,
      headers: { etag: '"2"' },
      body: { version: 2, revision: { number: 2, title: 'Water' } },
    });
    expect(bodyOf<Content>(edited).revision.id).not.toBe(first.revision.id);
    expect(
      await administrator.request(
        'PATCH',
        route,
        { title: 'Late' },
        { 'if-match': '"1"' },
      ),
    ).toMatchObject(failure(412, 'version_mismatch'));
    const { rows } = await bench.admin.query(
      'SELECT number, title FROM notice_revisions WHERE notice_id = $1 ORDER BY 1',
      [first.id],
    );
    expect(rows).toEqual([
      { number: 1, title: 'Water supply' },
      { number: 2, title: 'Water' },
    ]);
  });

  it('accept one of several simultaneous edits', async () => {
    const { id } = await editor.createNotice(a.venues[0]);
    const answers = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        editor.request(
          'PATCH',
          `/notices/${id}`,
          { title: `Edit ${index}` },
          { 'if-match': '"1"' },
        ),
      ),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([
      200, 412, 412, 412, 412,
    ]);
    expect(await count('notice_revisions WHERE notice_id = $1', [id])).toBe(2);
  });

  it.each<[string, object, string, string]>([
    ['no end', { endsAt: undefined }, 'endsAt', 'required'],
    [
      'a local time that can be ambiguous',
      { startsAt: '2027-02-20T23:30:00' },
      'startsAt',
      'invalid_value',
    ],
    [
      'an end before the start',
      { startsAt: inHours(2), endsAt: inHours(1) },
      'endsAt',
      'end_not_after_start',
    ],
    ['markup', { body: 'Hello <b>all</b>' }, 'body', 'markup_not_allowed'],
    [
      'a direction override',
      { title: 'abc\u202Edef' },
      'title',
      'control_character_not_allowed',
    ],
    [
      'a control character',
      { body: 'a\u0007b' },
      'body',
      'control_character_not_allowed',
    ],
    ['a long title', { title: 'x'.repeat(61) }, 'title', 'too_long'],
    ['a long body', { body: 'x '.repeat(121) }, 'body', 'too_long'],
    ['a blank title', { title: '  ' }, 'title', 'too_short'],
    [
      'text that does not fit',
      { title: 'W'.repeat(60), body: 'W'.repeat(240) },
      'body',
      'text_overflow',
    ],
    [
      'an unknown priority',
      { priority: 'urgent' },
      'priority',
      'invalid_value',
    ],
    ['an approver', { approvedBy: unknownId }, 'approvedBy', 'unknown_field'],
  ])('are refused with %s', async (_, change, field, code) => {
    // JSON drops the undefined field.
    const body = noticeBody(a.venues[0], change);
    expect(await editor.request('POST', '/notices', body)).toMatchObject(
      invalid(field, code),
    );
  });

  it('are checked as a whole after an edit', async () => {
    const { id } = await editor.createNotice(a.venues[0], {
      title: 'W'.repeat(60),
    });
    for (const [change, field, code] of [
      [{ body: 'W'.repeat(240) }, 'body', 'text_overflow'],
      [{ endsAt: inHours(-2) }, 'endsAt', 'end_not_after_start'],
    ] as const) {
      expect(
        await editor.request('PATCH', `/notices/${id}`, change, {
          'if-match': '"1"',
        }),
      ).toMatchObject(invalid(field, code));
    }
    expect(await editor.expect('GET', `/notices/${id}`)).toMatchObject({
      version: 1,
    });
  });

  it('belong to the venues of an editor', async () => {
    const other = await administrator.createNotice(a.venues[1]);
    const own = await editor.createNotice(a.venues[0]);
    expect(await editor.request('GET', `/notices/${other.id}`)).toMatchObject(
      notFound,
    );
    expect(
      await editor.request('POST', '/notices', noticeBody(a.venues[1])),
    ).toMatchObject(invalid('venueId', 'reference_not_found'));
    const { items } = await editor.expect<{ items: { venueId: string }[] }>(
      'GET',
      '/notices?limit=100',
    );
    expect(new Set(items.map(({ venueId }) => venueId))).toEqual(
      new Set([a.venues[0]]),
    );
    for (const [method, body] of [
      ['GET', undefined],
      ['PATCH', { title: 'x' }],
    ] as const) {
      expect(
        await stranger.request(method, `/notices/${own.id}`, body, {
          'if-match': '"1"',
        }),
      ).toMatchObject(notFound);
    }
  });
});

describe('campaigns', () => {
  it('are decided by the authenticated administrator, once', async () => {
    const asset = await bench.addAsset(a.id);
    const campaign = await administrator.createCampaign(asset.id);
    expect(campaign.revision.approval.status).toBe('pending');
    expect(
      await administrator.request('POST', `/campaigns/${campaign.id}/approve`, {
        revisionId: campaign.revision.id,
        approvedBy: unknownId,
      }),
    ).toMatchObject(invalid('approvedBy', 'unknown_field'));
    const approved = await administrator.decide(campaign);
    const me = await a.administrator.expect('GET', '/me');
    expect(approved).toMatchObject({
      status: 200,
      body: {
        revision: { approval: { status: 'approved', decidedBy: me.id } },
      },
    });
    // The same decision again changes nothing, another one is refused.
    expect((await administrator.decide(campaign)).body).toEqual(approved.body);
    expect(await administrator.decide(campaign, 'reject')).toMatchObject(
      failure(409, 'already_decided'),
    );
    const { rows } = await bench.admin.query(
      `SELECT action, details -> 'ownRevision' AS own FROM audit_events
       WHERE target_id = $1 AND action LIKE 'campaign.%ed' AND action <> 'campaign.created'`,
      [campaign.id],
    );
    expect(rows).toEqual([{ action: 'campaign.approved', own: true }]);
  });

  it('need a new approval for every revision', async () => {
    const asset = await bench.addAsset(a.id);
    const campaign = await administrator.createApproved(asset.id);
    const edited = await administrator.expect<Content>(
      'PATCH',
      `/campaigns/${campaign.id}`,
      { position: 3 },
      { 'if-match': '"1"' },
    );
    expect(edited.revision).toMatchObject({
      number: 2,
      approval: { status: 'pending', decidedBy: null },
    });
    expect(
      await administrator.tryPublish(edited, [a.screens[0]]),
    ).toMatchObject(failure(409, 'approval_required'));
    // The approved one is no longer the latest.
    expect(
      await administrator.tryPublish(campaign, [a.screens[0]]),
    ).toMatchObject(failure(412, 'version_mismatch'));
    await administrator.decide(edited, 'reject');
    expect(
      await administrator.tryPublish(edited, [a.screens[0]]),
    ).toMatchObject(failure(409, 'approval_required'));
  });

  it('use ready media of the organization with current rights', async () => {
    const foreign = await bench.addAsset(b.id);
    const processing = await bench.addAsset(a.id, { state: 'processing' });
    const ended = await bench.addAsset(a.id);
    const campaign = await administrator.createCampaign(ended.id);
    await bench.endRights(ended.id);
    for (const [id, code] of [
      [foreign.id, 'reference_not_found'],
      [unknownId, 'reference_not_found'],
      [processing.id, 'asset_not_publishable'],
      [ended.id, 'asset_not_publishable'],
    ] as const) {
      expect(
        await administrator.request('POST', '/campaigns', campaignBody(id)),
      ).toMatchObject(invalid('assetId', code));
    }
    expect(await administrator.decide(campaign)).toMatchObject(
      failure(409, 'asset_not_publishable'),
    );
  });

  it('are managed by administrators and read where they are shown', async () => {
    const asset = await bench.addAsset(a.id);
    const campaign = await administrator.createApproved(asset.id);
    const route = `/campaigns/${campaign.id}`;
    expect(
      await editor.request('POST', '/campaigns', campaignBody(asset.id)),
    ).toMatchObject(forbidden);
    expect(await editor.request('GET', route)).toMatchObject(notFound);
    expect(await editor.tryPublish(campaign, [a.screens[0]])).toMatchObject(
      invalid('revisionId', 'reference_not_found'),
    );
    // In a venue that the editor does not have.
    await administrator.publish(campaign, [a.screens[1]]);
    expect(await editor.request('GET', route)).toMatchObject(notFound);
    expect(await editor.request('GET', `/assets/${asset.id}`)).toMatchObject(
      notFound,
    );

    const shown = await administrator.publish(campaign, [a.screens[0]]);
    expect(await editor.request('GET', route)).toMatchObject({ status: 200 });
    expect(
      await editor.request('GET', `/assets/${asset.id}/content`),
    ).toMatchObject({ status: 200 });
    for (const answer of [
      editor.request('PATCH', route, { name: 'x' }, { 'if-match': '"1"' }),
      editor.decide(campaign),
      editor.tryPublish(campaign, [a.screens[0]]),
      editor.tryWithdraw(shown.id),
    ]) {
      expect(await answer).toMatchObject(forbidden);
    }
    for (const target of [
      route,
      `/assets/${asset.id}`,
      `/assets/${asset.id}/content`,
      `/publications/${shown.id}`,
    ]) {
      expect(await stranger.request('GET', target)).toMatchObject(notFound);
    }
  });

  it('are published within the approved interval and usage rights', async () => {
    const rightsExpireAt = inHours(24);
    const asset = await bench.addAsset(a.id, { rightsExpireAt });
    const campaign = await administrator.createApproved(asset.id);
    const publish = (change: object) =>
      administrator.tryPublish(campaign, [a.screens[0]], { ...change });
    expect(await publish({ startsAt: inHours(-2) })).toMatchObject(
      invalid('startsAt', 'outside_approved_interval'),
    );
    expect(await publish({ endsAt: inHours(49) })).toMatchObject(
      invalid('endsAt', 'outside_approved_interval'),
    );
    expect(await publish({ startsAt: inHours(25) })).toMatchObject(
      failure(409, 'asset_not_publishable'),
    );
    expect(await publish({})).toMatchObject({
      status: 202,
      body: { effectiveEndsAt: rightsExpireAt },
    });
    await bench.endRights(asset.id);
    expect(await publish({})).toMatchObject(
      failure(409, 'asset_not_publishable'),
    );
  });
});

describe('publications', () => {
  it('commit with their targets and compile jobs, or not at all', async () => {
    const screenId = await bench.createScreen(a);
    const notice = await editor.createNotice(a.venues[0]);
    const jobs = () => count('jobs WHERE subject_id = $1', [screenId]);
    const { id, targets } = await editor.publish(notice, [screenId]);
    expect(targets).toMatchObject([
      { screenId, status: 'pending', error: 'no_device' },
    ]);
    expect(await jobs()).toBe(1);
    expect(
      await count('publication_targets WHERE publication_id = $1', [id]),
    ).toBe(1);

    // The job cannot be stored, so nothing of the publication is.
    const other = await bench.createScreen(a);
    const second = await editor.createNotice(a.venues[0]);
    const key = randomUUID();
    await bench.admin.query(
      `ALTER TABLE jobs ADD CONSTRAINT broken CHECK (subject_id <> '${other}')`,
    );
    try {
      expect(
        await editor.tryPublish(second, [screenId, other], { key }),
      ).toMatchObject(failure(500, 'internal_error'));
    } finally {
      await bench.admin.query('ALTER TABLE jobs DROP CONSTRAINT broken');
    }
    expect(await count('publications WHERE notice_id = $1', [second.id])).toBe(
      0,
    );
    // The failure is not remembered, so the same request can be repeated.
    await editor.publish(second, [screenId, other], { key });
  });

  it('refuse a stale version, an invalid interval and unknown screens', async () => {
    const notice = await editor.createNotice(a.venues[0]);
    const publish = (
      change: Record<string, unknown>,
      screenIds = [a.screens[0]],
    ) => editor.tryPublish(notice, screenIds, change);
    expect(await publish({ version: 2 })).toMatchObject(
      failure(412, 'version_mismatch'),
    );
    expect(await publish({ startsAt: inHours(50) })).toMatchObject(
      invalid('endsAt', 'end_not_after_start'),
    );
    expect(
      await publish({ startsAt: inHours(-3), endsAt: inHours(-2) }),
    ).toMatchObject(invalid('endsAt', 'must_be_future'));
    expect(await publish({ endsAt: undefined })).toMatchObject(
      invalid('endsAt', 'required'),
    );
    expect(await publish({ endsAt: '2099-01-01T10:00:00' })).toMatchObject(
      invalid('endsAt', 'invalid_value'),
    );
    expect(await publish({}, [])).toMatchObject(
      invalid('screenIds', 'too_short'),
    );
    for (const screen of [a.screens[1], b.screens[0], unknownId]) {
      expect(await publish({}, [a.screens[0], screen])).toMatchObject(
        invalid('screenIds', 'reference_not_found'),
      );
    }
    expect(
      await administrator.tryPublish(notice, [...a.screens]),
    ).toMatchObject(invalid('screenIds', 'different_venue'));
    const request = {
      revisionId: notice.revision.id,
      screenIds: [a.screens[0]],
      startsAt: inHours(0),
      endsAt: inHours(1),
    };
    expect(
      await editor.request('POST', '/publications', request, {
        'idempotency-key': randomUUID(),
      }),
    ).toMatchObject(failure(428, 'if_match_required'));
    expect(
      await editor.request('POST', '/publications', request, {
        'if-match': '"1"',
      }),
    ).toMatchObject(invalid('Idempotency-Key', 'required'));
    await editor.expect(
      'PATCH',
      `/notices/${notice.id}`,
      { title: 'New' },
      { 'if-match': '"1"' },
    );
    // An old revision with the current version.
    expect(await publish({ version: 2 })).toMatchObject(
      failure(412, 'version_mismatch'),
    );
  });

  it('freeze the targets and detect a changed group', async () => {
    const screens = [await bench.createScreen(a), await bench.createScreen(a)];
    const group = await administrator.expect<{ id: string; version: number }>(
      'POST',
      `/venues/${a.venues[0]}/groups`,
      { name: 'Towers', screenIds: screens },
    );
    const notice = await editor.createNotice(a.venues[0]);
    const { id, version } = group;
    const publish = (screenIds: string[], used = version) =>
      editor.tryPublish(notice, screenIds, { group: { id, version: used } });
    const changed = failure(412, 'target_group_changed');
    // A list without a member is not the one of the group.
    expect(await publish([screens[0]!])).toMatchObject(changed);
    const published = await publish(screens);
    expect(published.status).toBe(202);

    const added = await bench.createScreen(a);
    await administrator.expect(
      'PATCH',
      `/groups/${id}`,
      { screenIds: [...screens, added] },
      { 'if-match': `"${version}"` },
    );
    expect(await publish(screens)).toMatchObject(changed);
    expect(await publish(screens, version + 1)).toMatchObject(changed);
    const { targets } = await editor.read(published.body.id);
    expect(targets.map(({ screenId }) => screenId).sort()).toEqual(
      [...screens].sort(),
    );
    expect((await publish([...screens, added], version + 1)).status).toBe(202);
    await administrator.expect('DELETE', `/groups/${id}`, undefined, {
      'if-match': `"${version + 1}"`,
    });
    expect(await publish([...screens, added], version + 1)).toMatchObject(
      changed,
    );
  });

  it('replace the earlier one on every screen', async () => {
    const [first, second] = [
      await bench.createScreen(a),
      await bench.createScreen(a),
    ];
    const notice = await editor.createNotice(a.venues[0]);
    const old = await editor.publish(notice, [first, second]);
    const next = await editor.publish(notice, [second]);
    expect(await editor.read(old.id)).toMatchObject({
      endReason: 'replaced',
    });
    const { items } = await editor.expect<{ items: Publication[] }>(
      'GET',
      `/publications?noticeId=${notice.id}`,
    );
    expect(items.map(({ id }) => id)).toEqual([next.id, old.id]);
    expect(await editor.tryWithdraw(old.id)).toMatchObject(
      failure(409, 'publication_ended'),
    );
  });

  it('stay below the limit of a manifest', async () => {
    const screenId = await bench.createScreen(a);
    const notice = await editor.createNotice(a.venues[0]);
    const { rows } = await bench.admin.query<{ id: string }>(
      'SELECT id FROM users LIMIT 1',
    );
    await bench.admin.query(
      `WITH n AS (
         INSERT INTO notices (organization_id, venue_id)
         SELECT $1, $2 FROM generate_series(1, 500) RETURNING id
       ), r AS (
         INSERT INTO notice_revisions (organization_id, venue_id, notice_id,
           number, title, body, priority, starts_at, ends_at, author_id)
         SELECT $1, $2, id, 1, 'x', 'x', 'normal', now(), now() + interval '1 day', $3
         FROM n RETURNING id, notice_id
       ) SELECT * FROM r`,
      [a.id, a.venues[0], rows[0]!.id],
    );
    await bench.admin.query(
      `INSERT INTO publications (organization_id, venue_id, notice_id,
         notice_revision_id, screen_ids, starts_at, ends_at, published_by)
       SELECT organization_id, venue_id, notice_id, id, ARRAY[$1]::uuid[],
         now(), now() + interval '1 day', author_id
       FROM notice_revisions WHERE title = 'x' AND body = 'x'`,
      [screenId],
    );
    expect(await editor.tryPublish(notice, [screenId])).toMatchObject(
      failure(409, 'schedule_full'),
    );
    const player = await bench.addPlayer(a, screenId);
    await bench.compile();
    expect((await player.manifest()).items).toHaveLength(500);
  });

  it('are read, but not changed, by an operator with a grant', async () => {
    const notice = await editor.createNotice(a.venues[0]);
    const { id } = await editor.publish(notice, [a.screens[0]]);
    expect(
      await new Author(operator, a.id).request('GET', `/publications/${id}`),
    ).toMatchObject(notFound);
    const guest = await grantOperator(a);
    expect(await guest.request('GET', `/publications/${id}`)).toMatchObject({
      status: 200,
    });
    for (const answer of [
      guest.request('POST', '/notices', noticeBody(a.venues[0])),
      guest.request(
        'PATCH',
        `/notices/${notice.id}`,
        { title: 'x' },
        { 'if-match': '"1"' },
      ),
      guest.tryPublish(notice, [a.screens[0]]),
      guest.tryWithdraw(id),
    ]) {
      expect(await answer).toMatchObject(forbidden);
    }
  });

  it('are audited without their text', async () => {
    const title = `Secret ${randomUUID().slice(0, 8)}`;
    const notice = await editor.createNotice(a.venues[0], { title });
    const { id } = await editor.publish(notice, [a.screens[0]]);
    await editor.tryWithdraw(id, 'outdated');
    const { rows } = await bench.admin.query<{ action: string }>(
      `SELECT action, actor_user_id, details::text FROM audit_events
       WHERE target_id = ANY ($1) ORDER BY occurred_at, id`,
      [[notice.id, id]],
    );
    expect(rows.map(({ action }) => action).sort()).toEqual([
      'notice.created',
      'publication.created',
      'publication.withdrawn',
    ]);
    expect(JSON.stringify(rows)).not.toContain(title);
    expect(service.logs.join('')).not.toContain(title);
  });
});

describe('an idempotency key', () => {
  it('returns the first result and refuses another request', async () => {
    const notice = await editor.createNotice(a.venues[0]);
    const key = randomUUID();
    const body = { key, startsAt: inHours(0), endsAt: inHours(9) };
    const first = await editor.publish(notice, [a.screens[0]], body);
    const again = await editor.publish(notice, [a.screens[0]], body);
    expect(again.id).toBe(first.id);
    for (const change of [{ endsAt: inHours(8) }, { version: 2 }]) {
      expect(
        await editor.tryPublish(notice, [a.screens[0]], { ...body, ...change }),
      ).toMatchObject(failure(409, 'idempotency_key_reused'));
    }
    expect(await editor.tryWithdraw(first.id, 'other', key)).toMatchObject(
      failure(409, 'idempotency_key_reused'),
    );
    // Keys belong to one person.
    expect(
      (await administrator.publish(notice, [a.screens[0]], body)).id,
    ).not.toBe(first.id);
    expect(await count('publications WHERE notice_id = $1', [notice.id])).toBe(
      2,
    );
  });

  it('works for simultaneous requests', async () => {
    const notice = await editor.createNotice(a.venues[0]);
    const body = {
      key: randomUUID(),
      startsAt: inHours(0),
      endsAt: inHours(9),
    };
    const answers = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        editor.tryPublish(notice, [a.screens[0]], {
          ...body,
          ...(index === 5 && { endsAt: inHours(8) }),
        }),
      ),
    );
    const ids = new Set(
      answers.filter(({ status }) => status === 202).map(({ body }) => body.id),
    );
    expect(ids.size).toBe(1);
    expect(
      answers.every(({ status }) => status === 202 || status === 409),
    ).toBe(true);
    expect(await count('publications WHERE notice_id = $1', [notice.id])).toBe(
      1,
    );

    const [id] = ids;
    const key = randomUUID();
    const withdrawals = await Promise.all(
      Array.from({ length: 4 }, () => editor.tryWithdraw(id!, 'other', key)),
    );
    expect(withdrawals.map(({ status }) => status)).toEqual([
      202, 202, 202, 202,
    ]);
    expect(
      await count(
        `audit_events WHERE target_id = $1 AND action = 'publication.withdrawn'`,
        [id],
      ),
    ).toBe(1);
  });

  it('ends after 24 hours', async () => {
    const notice = await editor.createNotice(a.venues[0]);
    const body = {
      key: randomUUID(),
      startsAt: inHours(0),
      endsAt: inHours(9),
    };
    const first = await editor.publish(notice, [a.screens[0]], body);
    const move = (interval: string) =>
      bench.admin.query(
        `UPDATE idempotency_keys SET created_at = created_at - $2::interval,
           expires_at = expires_at - $2::interval WHERE key = $1`,
        [body.key, interval],
      );
    await move('23 hours 55 minutes');
    expect((await editor.publish(notice, [a.screens[0]], body)).id).toBe(
      first.id,
    );
    await move('10 minutes');
    expect((await editor.publish(notice, [a.screens[0]], body)).id).not.toBe(
      first.id,
    );
  });

  it.each(['', 'a b', 'x'.repeat(256)])('is refused as %j', async (key) => {
    const notice = await editor.createNotice(a.venues[0]);
    expect(
      await editor.tryPublish(notice, [a.screens[0]], { key }),
    ).toMatchObject(invalid('Idempotency-Key', 'invalid_value'));
  });
});

describe('delivery', () => {
  it('follows what the player confirms', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    await bench.compile();
    const { generation: empty } = await player.activate();
    const notice = await editor.createNotice(a.venues[0]);
    const { id } = await editor.publish(notice, [screenId]);
    const status = () => editor.target(id, screenId);
    expect(await status()).toMatchObject({ status: 'pending', error: null });
    await bench.compile();
    // Compiling and delivering alone prove nothing.
    const { generation, items } = await player.manifest();
    expect(generation).toBe(empty + 1);
    expect(items).toMatchObject([
      { kind: 'notice', id: notice.id, revisionId: notice.revision.id },
    ]);
    expect(await status()).toMatchObject({ status: 'pending' });

    const active = { generation: empty, activatedAt: null };
    await player.report({ active, errors: ['insufficient-storage'] });
    expect(await status()).toMatchObject({
      status: 'failed',
      error: 'insufficient-storage',
    });
    await player.report({ active, stagedGeneration: generation });
    expect(await status()).toMatchObject({ status: 'downloaded' });
    await player.activate();
    expect(await status()).toMatchObject({
      status: 'active',
      removalStatus: null,
      lastContactAt: expect.any(String) as string,
      activatedAt: expect.any(String) as string,
    });

    expect((await editor.tryWithdraw(id)).status).toBe(202);
    expect(await status()).toMatchObject({
      status: 'active',
      removalStatus: 'pending',
    });
    await bench.compile();
    // The screen is offline, so nothing changes until it reports again.
    expect(await status()).toMatchObject({ removalStatus: 'pending' });
    const current = { generation, activatedAt: null };
    await player.report({
      active: current,
      stagedGeneration: generation + 1,
    });
    expect(await status()).toMatchObject({ removalStatus: 'downloaded' });
    expect((await player.activate()).items).toEqual([]);
    expect(await status()).toMatchObject({
      status: 'expired',
      removalStatus: 'active',
    });
  });

  it('ignores generations that the device never received', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    const notice = await editor.createNotice(a.venues[0]);
    const { id } = await editor.publish(notice, [screenId]);
    await bench.compile();
    await player.report({ active: { generation: 900, activatedAt: null } });
    expect(await editor.target(id, screenId)).toMatchObject({
      status: 'pending',
    });
  });

  it('ends with the lease of an unreachable screen', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    const notice = await editor.createNotice(a.venues[0], {
      endsAt: inHours(500),
    });
    const { id } = await editor.publish(notice, [screenId]);
    await bench.compile();
    await player.activate();
    await bench.admin.query(
      `UPDATE manifests SET issued_at = issued_at - interval '97 hours',
         valid_until = valid_until - interval '97 hours' WHERE screen_id = $1`,
      [screenId],
    );
    expect(await editor.target(id, screenId)).toMatchObject({
      status: 'expired',
      error: 'lease_expired',
    });
    await editor.tryWithdraw(id);
    expect(await editor.target(id, screenId)).toMatchObject({
      removalStatus: 'expired',
    });
  });

  it('starts again for a replaced device and stops for a revoked one', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    const notice = await editor.createNotice(a.venues[0]);
    const { id } = await editor.publish(notice, [screenId]);
    await bench.compile();
    await player.activate();
    const next = await bench.addPlayer(a, screenId);
    expect(await editor.target(id, screenId)).toMatchObject({
      status: 'pending',
      error: null,
      lastContactAt: null,
    });
    expect(
      await player.client.request('GET', '/device/manifest'),
    ).toMatchObject(failure(401, 'binding_revoked'));
    // The confirmation queued a manifest for the new device.
    await bench.compile();
    const { generation, bindingId } = await next.activate();
    expect(generation).toBe(2);
    expect(bindingId).toBe(next.device.bindingId);
    expect(await editor.target(id, screenId)).toMatchObject({
      status: 'active',
    });

    await administrator.expect('POST', `/bindings/${bindingId}/revoke`, {
      reason: 'lost',
    });
    expect(await editor.target(id, screenId)).toMatchObject({
      status: 'pending',
      error: 'no_device',
    });
    await editor.tryWithdraw(id);
    await bench.compile();
    expect(await count('jobs WHERE subject_id = $1', [screenId])).toBe(0);
    // The lost device can still show it until its lease ends.
    expect(await editor.target(id, screenId)).toMatchObject({
      removalStatus: 'pending',
      error: 'no_device',
      leaseEndsAt: expect.any(String) as string,
    });
    const last = await bench.addPlayer(a, screenId);
    await bench.compile();
    expect((await last.activate()).items).toEqual([]);
    expect(await editor.target(id, screenId)).toMatchObject({
      removalStatus: 'active',
    });
  });

  it('checks the rights of the exact asset in the device manifest including drift', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    const asset = await bench.addAsset(a.id, { rightsExpireAt: inHours(1) });
    const campaign = await administrator.createApproved(asset.id);
    await administrator.publish(campaign, [screenId], {
      startsAt: inHours(-1),
      endsAt: inHours(10),
    });
    await bench.compile();
    const { bindingId, generation } = await player.activate();
    // Move the snapshot's rights boundary into the recent past without sleeping.
    const boundary = Date.now();
    await bench.admin.query(
      `UPDATE manifest_assets SET rights_expire_at = $1
       WHERE binding_id = $2 AND generation = $3 AND asset_id = $4`,
      [new Date(boundary - 120_000), bindingId, generation, asset.id],
    );
    const events = [-1, 0, 1].map((offset) =>
      playbackEvent(bindingId, {
        revisionId: campaign.revision.id,
        startedAt: new Date(boundary + offset).toISOString(),
      }),
    );
    const { body } = await player.client.request('POST', '/device/events', {
      body: { events },
    });
    expect(body).toMatchObject({
      acknowledged: events.map(({ id }) => id),
      errors: [],
    });
    const { rows } = await bench.admin.query<{ scheduled: boolean }>(
      'SELECT scheduled FROM playback_events WHERE binding_id = $1 ORDER BY started_at',
      [bindingId],
    );
    expect(rows.map(({ scheduled }) => scheduled)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('marks plays that the schedule of the device does not explain', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    const asset = await bench.addAsset(a.id);
    const campaign = await administrator.createApproved(asset.id);
    await administrator.publish(campaign, [screenId], {
      startsAt: inHours(-1),
      endsAt: inHours(10),
    });
    await bench.compile();
    const { bindingId } = player.device;
    const revisionId = campaign.revision.id;
    const other = await administrator.createApproved(asset.id);
    const events = [
      playbackEvent(bindingId, { revisionId }),
      playbackEvent(bindingId),
      playbackEvent(bindingId, { revisionId: other.revision.id }),
      playbackEvent(bindingId, { revisionId, startedAt: inHours(20) }),
    ];
    const { body } = await player.client.request('POST', '/device/events', {
      body: { events },
    });
    // All are acknowledged, so that the player can delete them.
    expect(body).toMatchObject({
      acknowledged: events.map(({ id }) => id),
      errors: [],
    });
    const { rows } = await bench.admin.query<{ id: string }>(
      'SELECT id FROM playback_events WHERE binding_id = $1 AND scheduled',
      [bindingId],
    );
    expect(rows).toEqual([{ id: events[0]!.id }]);
  });

  const scheduled = async (bindingId: string) => {
    const { rows } = await bench.admin.query<{ revision_id: string }>(
      `SELECT revision_id FROM playback_events
       WHERE binding_id = $1 AND scheduled`,
      [bindingId],
    );
    return rows.map(({ revision_id }) => revision_id);
  };

  it('does not explain a play by the manifest of the earlier device', async () => {
    const screenId = await bench.createScreen(a);
    const first = await bench.addPlayer(a, screenId);
    const notice = await editor.createNotice(a.venues[0]);
    const { id } = await editor.publish(notice, [screenId]);
    await bench.compile();
    const events = (player: Player) => ({
      events: [
        playbackEvent(player.device.bindingId, {
          revisionId: notice.revision.id,
        }),
      ],
    });
    await first.client.expect('POST', '/device/events', {
      body: events(first),
    });
    expect(await scheduled(first.device.bindingId)).toEqual([
      notice.revision.id,
    ]);

    expect((await editor.tryWithdraw(id)).status).toBe(202);
    const second = await bench.addPlayer(a, screenId);
    await bench.compile();
    expect((await second.manifest()).items).toEqual([]);
    await second.client.expect('POST', '/device/events', {
      body: events(second),
    });
    expect(await scheduled(second.device.bindingId)).toEqual([]);
  });

  it('does not explain a play of an asset that the manifest lacks', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    // The same file, so only the asset tells them apart.
    const listed = await bench.addAsset(a.id);
    const missing = await bench.addAsset(a.id, { digest: listed.digest });
    const campaigns = [];
    for (const asset of [listed, missing]) {
      const campaign = await administrator.createApproved(asset.id);
      await administrator.publish(campaign, [screenId]);
      campaigns.push(campaign.revision.id);
    }
    await bench.compile();
    const { bindingId } = player.device;
    const { rowCount } = await bench.admin.query(
      'DELETE FROM manifest_assets WHERE binding_id = $1 AND asset_id = $2',
      [bindingId, missing.id],
    );
    expect(rowCount).toBe(1);
    await player.client.expect('POST', '/device/events', {
      body: {
        events: campaigns.map((revisionId) =>
          playbackEvent(bindingId, { revisionId }),
        ),
      },
    });
    expect(await scheduled(bindingId)).toEqual([campaigns[0]]);
  });
});

describe('media downloads', () => {
  const download = (player: Player, digest: string) =>
    player.client.request('GET', `/device/assets/${digest}`);

  it('give the exact file to devices with it in their manifest', async () => {
    const storage = await openTestStorage();
    const content = `file ${randomUUID()}`;
    const digest = createHash('sha256').update(content).digest('hex');
    const asset = await bench.addAsset(a.id, { digest });
    const key = mediaKey(a.id, asset.id, digest);
    const directory = await mkdtemp(path.join(tmpdir(), 'lumora-download-'));
    try {
      const file = path.join(directory, 'file');
      await writeFile(file, content);
      await storage.upload(
        key,
        file,
        { digest, byteLength: content.length, mimeType: 'image/png' },
        AbortSignal.timeout(10_000),
      );
      const [first, second] = [
        await bench.createScreen(a),
        await bench.createScreen(a),
      ];
      const player = await bench.addPlayer(a, first);
      const sibling = await bench.addPlayer(a, second);
      const foreign = await bench.addPlayer(b, await bench.createScreen(b));
      const campaign = await administrator.createApproved(asset.id);
      const { id } = await administrator.publish(campaign, [first]);
      await bench.compile();

      const answer = await download(player, digest);
      expect(answer.status).toBe(200);
      const { url, expiresAt } = bodyOf<{ url: string; expiresAt: string }>(
        answer,
      );
      expect(await (await fetch(url)).text()).toBe(content);
      const lifetime = Date.parse(expiresAt) - Date.now();
      expect(lifetime).toBeGreaterThan(0);
      expect(lifetime).toBeLessThanOrEqual(DOWNLOAD_URL_SECONDS * 1000);
      expect(service.logs.join('')).not.toContain('X-Amz-Signature');

      for (const refused of [
        download(sibling, digest),
        download(foreign, digest),
        download(player, 'f'.repeat(64)),
        download(player, '%00'),
        download(player, digest.toUpperCase()),
      ]) {
        expect(await refused).toMatchObject(notFound);
      }
      // People do not use the route of devices.
      expect(
        (await administrator.request('GET', `/device/assets/${digest}`)).status,
      ).toBe(401);

      const expiry = (interval: string) =>
        bench.admin.query(
          `UPDATE manifests SET issued_at = issued_at + $2::interval,
             valid_until = valid_until + $2::interval WHERE screen_id = $1`,
          [first, interval],
        );
      await expiry('-97 hours');
      expect(await download(player, digest)).toMatchObject(notFound);
      await expiry('97 hours');
      expect((await download(player, digest)).status).toBe(200);

      await administrator.tryWithdraw(id);
      await bench.compile();
      expect(await download(player, digest)).toMatchObject(notFound);
    } finally {
      await storage.delete(key);
      await rm(directory, { recursive: true });
    }
  });

  it('end with the usage rights and the binding', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    const soon = new Date(Date.now() + 60_000);
    const asset = await bench.addAsset(a.id, {
      rightsExpireAt: soon.toISOString(),
    });
    await administrator.publish(await administrator.createApproved(asset.id), [
      screenId,
    ]);
    await bench.compile();
    expect((await player.manifest()).items).toMatchObject([
      { end: soon.toISOString() },
    ]);
    const { expiresAt } = bodyOf<{ expiresAt: string }>(
      await download(player, asset.digest),
    );
    expect(Date.parse(expiresAt)).toBeLessThanOrEqual(soon.getTime());
    await bench.admin.query(
      `UPDATE manifest_assets SET rights_expire_at = now() WHERE asset_id = $1`,
      [asset.id],
    );
    expect(await download(player, asset.digest)).toMatchObject(notFound);
    await administrator.expect(
      'POST',
      `/bindings/${player.device.bindingId}/revoke`,
      { reason: 'lost' },
    );
    expect(await download(player, asset.digest)).toMatchObject(
      failure(401, 'binding_revoked'),
    );
  });
});

describe('a venue logo', () => {
  const patch = async (logoDigest: string | null, name = 'Towers') => {
    const { version } = await administrator.expect<{ version: number }>(
      'GET',
      `/venues/${a.venues[1]}`,
    );
    return administrator.request(
      'PATCH',
      `/venues/${a.venues[1]}`,
      { branding: { name, logoDigest } },
      { 'if-match': `"${version}"` },
    );
  };
  const field = 'branding.logoDigest';

  it('is a publishable picture of the organization', async () => {
    const foreign = await bench.addAsset(b.id);
    const clip = await bench.addAsset(a.id, { mimeType: 'video/mp4' });
    const ended = await bench.addAsset(a.id);
    await bench.endRights(ended.id);
    for (const [digest, code] of [
      [foreign.digest, 'reference_not_found'],
      [clip.digest, 'asset_type_not_allowed'],
      [ended.digest, 'asset_not_publishable'],
      ['x', 'invalid_value'],
    ] as const) {
      expect(await patch(digest)).toMatchObject(invalid(field, code));
    }
  });

  it('reaches the screens and stays in storage while it is used', async () => {
    const player = await bench.addPlayer(a, a.screens[1]);
    await bench.compile();
    expect((await player.manifest()).branding.logoDigest).toBeNull();
    const logo = await bench.addAsset(a.id);
    expect(await patch(logo.digest)).toMatchObject({
      status: 200,
      body: { branding: { logoDigest: logo.digest } },
    });
    // Editors of other venues do not see it.
    expect(await editor.request('GET', `/assets/${logo.id}`)).toMatchObject(
      notFound,
    );
    await bench.compile();
    const { branding, assets } = await player.manifest();
    expect(branding).toEqual({ name: 'Towers', logoDigest: logo.digest });
    expect(assets.map(({ digest }) => digest)).toContain(logo.digest);
    expect(
      (await player.client.request('GET', `/device/assets/${logo.digest}`))
        .status,
    ).toBe(200);
    await expect(
      bench.admin.query('DELETE FROM assets WHERE id = $1', [logo.id]),
    ).rejects.toThrow('foreign key');

    // Its rights end during the lease, so the next manifest leaves it out.
    await bench.endRights(logo.id, new Date(Date.now() + 95 * 3_600_000));
    expect((await patch(logo.digest, 'Renamed')).status).toBe(200);
    await bench.compile();
    const later = await player.manifest();
    expect(later.branding).toEqual({ name: 'Renamed', logoDigest: null });
    expect(later.assets.map(({ digest }) => digest)).not.toContain(logo.digest);
    // The name can change although the rights have ended.
    await bench.endRights(logo.id);
    expect((await patch(logo.digest, 'Again')).status).toBe(200);
    expect((await patch(null)).status).toBe(200);
  });
});

describe('a right that ends during a request', () => {
  // The write waits for a lock while an administrator removes the right. The
  // row policy then refuses it, which is a 403 and not a fault (issue 40).
  type Send = (
    author: Author,
    tenant: Tenant,
    notice: Content,
  ) => Promise<unknown>;
  it.each<[string, string, Send]>([
    [
      'creating a venue',
      'venues',
      (author) =>
        author.request('POST', '/venues', {
          name: 'x',
          timeZone: 'UTC',
          locale: 'en',
          hours: 'always',
          branding: { name: 'x', logoDigest: null },
        }),
    ],
    [
      'creating a screen',
      'screens',
      (author, { venues }) =>
        author.request('POST', `/venues/${venues[1]}/screens`, {
          placement: 'x',
          orientation: 'portrait',
        }),
    ],
    [
      'creating a notice',
      'notices',
      (author, { venues }) =>
        author.request('POST', '/notices', noticeBody(venues[1])),
    ],
    [
      'publishing a notice',
      'publications',
      (author, { screens }, notice) => author.tryPublish(notice, [screens[1]]),
    ],
  ])('is refused as forbidden for %s', async (_, table, send) => {
    const tenant = await service.createTenant(operator, randomUUID());
    const second = service.client(randomUUID());
    const { id: membershipId, invitationLink } =
      await tenant.administrator.expect('POST', '/memberships', {
        body: { name: 'Third', role: 'administrator', venueIds: [] },
        organization: tenant.id,
      });
    await acceptInvitation(second, invitationLink);

    const blocker = new pg.Client({
      connectionString: service.database.adminUrl,
    });
    await blocker.connect();
    try {
      const notice = await new Author(
        tenant.administrator,
        tenant.id,
      ).createNotice(tenant.venues[1]);
      await blocker.query('BEGIN');
      await blocker.query(`LOCK TABLE ${table} IN SHARE MODE`);
      const answer = send(new Author(second, tenant.id), tenant, notice);
      for (let tries = 0; ; tries += 1) {
        const { rowCount } = await bench.admin.query(
          `SELECT 1 FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
           WHERE NOT l.granted AND c.relname = $1
             AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
          [table],
        );
        if (rowCount) break;
        if (tries === 100) throw new Error('The request does not wait');
        await delay(20);
      }
      await blocker.query(
        `UPDATE memberships SET role = 'editor' WHERE id = $1`,
        [membershipId],
      );
      await blocker.query('COMMIT');
      expect(await answer).toMatchObject(forbidden);
    } finally {
      await blocker.end();
    }
  });
});

describe('a fault of the database rights', () => {
  const logged = (requestId: string) =>
    service.logs
      .map(
        (line) =>
          JSON.parse(line) as {
            requestId?: string;
            msg?: string;
            error?: Record<string, unknown>;
          },
      )
      .filter((entry) => entry.requestId === requestId);
  const createNotice = () =>
    administrator.request('POST', '/notices', noticeBody(a.venues[0]));

  it('is logged when a policy refuses a valid write', async () => {
    await bench.admin.query(
      `CREATE POLICY broken ON notices AS RESTRICTIVE FOR INSERT
       TO lumora_api WITH CHECK (false)`,
    );
    try {
      const answer = await createNotice();
      expect(answer).toMatchObject(forbidden);
      const entries = logged(answer.body.requestId);
      const entry = entries.find(({ msg }) => msg === 'write_refused');
      expect(entry).toMatchObject({ level: 40, error: { database: '42501' } });
      // Messages of the database can contain values.
      expect(JSON.stringify(entry)).not.toContain('row-level security');
    } finally {
      await bench.admin.query('DROP POLICY broken ON notices');
    }
    // An ordinary refusal is not a fault.
    const refused = await editor.request('POST', '/campaigns', {});
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(logged(refused.body.requestId).map(({ msg }) => msg)).not.toContain(
      'write_refused',
    );
  });

  it('is an internal error when the role lacks a privilege', async () => {
    await bench.admin.query(
      'REVOKE EXECUTE ON FUNCTION app.access() FROM lumora_api',
    );
    try {
      expect(await createNotice()).toMatchObject(
        failure(500, 'internal_error'),
      );
    } finally {
      await bench.admin.query(
        'GRANT EXECUTE ON FUNCTION app.access() TO lumora_api',
      );
    }
    expect((await createNotice()).status).toBe(201);
  });
});

describe('a compiler that hangs', () => {
  /** A real worker process that locks the job of the screen and freezes. */
  async function stall(organizationId: string, screenId: string) {
    const { rows } = await bench.admin.query<
      Pick<ClaimedJob, 'id' | 'leaseToken'>
    >(
      `UPDATE jobs SET lease_token = gen_random_uuid(),
         leased_until = now() + interval '2 minutes'
       WHERE kind = 'screen.compile' AND subject_id = $1
       RETURNING id, lease_token AS "leaseToken"`,
      [screenId],
    );
    const worker = spawn(
      process.execPath,
      [
        path.join(import.meta.dirname, 'stalled-worker.ts'),
        service.database.workerUrl,
        JSON.stringify({ organizationId, ...rows[0] }),
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    );
    await once(worker.stdout, 'data');
    return {
      /** The process keeps its lock until PostgreSQL ends the session. */
      isLocked: async () => {
        const { rowCount } = await bench.admin.query(
          'SELECT FROM jobs WHERE subject_id = $1 FOR UPDATE SKIP LOCKED',
          [screenId],
        );
        return rowCount === 0;
      },
      /** What the queue does once the lease has ended. */
      end: async () => {
        worker.kill('SIGKILL');
        await bench.admin.query(
          `UPDATE jobs SET leased_until = now()
           WHERE subject_id = $1 AND lease_token IS NOT NULL`,
          [screenId],
        );
      },
    };
  }

  const refused = async (player: Player) => {
    expect(
      await player.client.request('GET', '/device/manifest'),
    ).toMatchObject(failure(401, 'binding_revoked'));
  };

  it.each(['administrator', 'operator'])(
    'does not delay a revocation by an %s',
    async (person) => {
      const screenId = await bench.createScreen(a);
      const player = await bench.addPlayer(a, screenId);
      await bench.compile();
      const worker = await stall(a.id, screenId);
      try {
        const { bindingId } = player.device;
        const route = `/bindings/${bindingId}/revoke`;
        const body = { reason: 'lost' };
        const { status } =
          person === 'operator'
            ? await operator.request('POST', route, { body })
            : await administrator.request('POST', route, body);
        expect(status).toBe(200);
        await refused(player);
        expect(await worker.isLocked()).toBe(true);
      } finally {
        await worker.end();
      }
      // The next run finds no device and ends the job.
      await bench.admin.query(
        'UPDATE jobs SET run_at = now() WHERE subject_id = $1',
        [screenId],
      );
      await bench.compile();
      expect(await count('jobs WHERE subject_id = $1', [screenId])).toBe(0);
    },
  );

  it('does not undo the replacement of a device', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    await bench.compile();
    const worker = await stall(a.id, screenId);
    try {
      // Waits until PostgreSQL ends the session of the worker.
      const next = await bench.addPlayer(a, screenId);
      await refused(player);
      expect(await worker.isLocked()).toBe(false);
      await worker.end();
      await bench.compile();
      expect((await next.manifest()).bindingId).toBe(next.device.bindingId);
    } finally {
      await worker.end();
    }
  });

  it('leaves connections to other organizations and to a revocation', async () => {
    const screenId = await bench.createScreen(a);
    const player = await bench.addPlayer(a, screenId);
    await bench.compile();
    const notices = [];
    // More than the ten connections of the API.
    for (let index = 0; index < 14; index += 1) {
      notices.push(await administrator.createNotice(a.venues[0]));
    }
    const worker = await stall(a.id, screenId);
    try {
      const publications = notices.map((notice) =>
        administrator.tryPublish(notice, [screenId]),
      );
      let answered = false;
      void Promise.race(publications).then(() => (answered = true));
      await delay(200);
      const venue = `/venues/${b.venues[0]}`;
      expect((await stranger.request('GET', venue)).status).toBe(200);
      expect(
        (await stranger.request('POST', '/notices', noticeBody(b.venues[0])))
          .status,
      ).toBe(201);
      const { status } = await administrator.request(
        'POST',
        `/bindings/${player.device.bindingId}/revoke`,
        { reason: 'lost' },
      );
      expect(status).toBe(200);
      // All of this happened while the publications were waiting.
      expect(answered).toBe(false);
      const answers = await Promise.all(publications);
      expect(answers.map((answer) => answer.status)).toEqual(
        notices.map(() => 202),
      );
    } finally {
      await worker.end();
    }
  });

  it('gives 503 and stores nothing when a lock lasts longer', async () => {
    const screenId = await bench.createScreen(a);
    await bench.addPlayer(a, screenId);
    const notice = await administrator.createNotice(a.venues[0]);
    const blocker = new pg.Client({
      connectionString: service.database.adminUrl,
    });
    await blocker.connect();
    const options = { key: randomUUID() };
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT FROM jobs WHERE subject_id = $1 FOR UPDATE', [
        screenId,
      ]);
      const answer = await administrator.tryPublish(
        notice,
        [screenId],
        options,
      );
      expect(answer).toMatchObject(failure(503, 'service_busy'));
      expect(answer.headers['retry-after']).toBe('1');
    } finally {
      await blocker.end();
    }
    const stored = 'publications WHERE notice_id = $1';
    expect(await count(stored, [notice.id])).toBe(0);
    await administrator.publish(notice, [screenId], options);
    expect(await count(stored, [notice.id])).toBe(1);
  }, 10_000);
});

describe('a flood of requests by one person', () => {
  it.each(['an outsider', 'a member'])(
    'by %s does not hold up another member or organization',
    async (kind) => {
      const tenant = await service.createTenant(operator, randomUUID());
      const victim = new Author(tenant.administrator, tenant.id);
      const flooder = new Author(
        kind === 'a member' ? tenant.editor : service.client(randomUUID()),
        tenant.id,
      );
      const screenId = await bench.createScreen(tenant);
      const rounds = 5;
      const bindings: string[] = [];
      for (let round = 0; round < rounds; round += 1) {
        // Each new device replaces the last one, so revoke pending ones.
        const { bindingId } = await claimScreen(service, tenant, screenId);
        bindings.push(bindingId);
      }

      let open = 0;
      const statuses = new Set<number>();
      const send = async (route: string, body: object) => {
        open += 1;
        const { status } = await flooder.request('POST', route, body);
        open -= 1;
        statuses.add(status);
      };
      const flood = Array.from({ length: 2000 }, () => [
        send(`/bindings/${randomUUID()}/revoke`, { reason: 'lost' }),
        send('/notices', noticeBody(tenant.venues[0])),
      ]).flat();
      expect(open).toBe(4000);
      // Checking 4,000 tokens keeps the process busy at first. Go on once a
      // timer is on time again and the requests wait for their turn.
      for (let late = Infinity; late > 50;) {
        const started = Date.now();
        await delay(20);
        late = Date.now() - started - 20;
      }

      const timed = async (request: Promise<Answer>) => {
        const started = Date.now();
        const { status } = await request;
        return { status, prompt: Date.now() - started < 1500 };
      };
      for (const bindingId of bindings) {
        const results = await Promise.all([
          timed(
            victim.request('POST', `/bindings/${bindingId}/revoke`, {
              reason: 'lost',
            }),
          ),
          timed(
            victim.request('POST', '/notices', noticeBody(tenant.venues[0])),
          ),
          timed(stranger.request('POST', '/notices', noticeBody(b.venues[0]))),
          timed(stranger.request('GET', `/venues/${b.venues[0]}`)),
        ]);
        expect(results).toEqual(
          [200, 201, 201, 200].map((status) => ({ status, prompt: true })),
        );
      }
      expect(open).toBeGreaterThan(1000);
      await Promise.all(flood);
      expect(statuses).toEqual(
        new Set(kind === 'a member' ? [201, 404, 503] : [404, 503]),
      );
    },
    60_000,
  );

  it('is refused before it can wait for a place of the organization', async () => {
    const tenant = await service.createTenant(operator, randomUUID());
    const outsider = new Author(service.client(randomUUID()), tenant.id);
    const send = (person: Author) =>
      person.request('POST', '/notices', noticeBody(tenant.venues[0]));
    const blocker = new pg.Client({
      connectionString: service.database.adminUrl,
    });
    await blocker.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('LOCK TABLE notices IN SHARE MODE');
      // Two members use all three places, and one request waits.
      const members = [
        tenant.administrator,
        tenant.administrator,
        tenant.editor,
        tenant.editor,
      ].map((client) => send(new Author(client, tenant.id)));
      const waiting = async () => {
        const { rowCount } = await bench.admin.query(
          `SELECT FROM pg_locks WHERE NOT granted
             AND relation = 'notices'::regclass`,
        );
        return rowCount;
      };
      while ((await waiting()) !== 3) await delay(20);
      await delay(200);
      expect(await waiting()).toBe(3);
      const answer = await Promise.race([send(outsider), delay(1000)]);
      expect(answer).toMatchObject(notFound);
      await blocker.query('COMMIT');
      const statuses = (await Promise.all(members)).map(({ status }) => status);
      expect(statuses).toEqual([201, 201, 201, 201]);
    } finally {
      await blocker.end();
    }
  });
});

describe('simultaneous changes', () => {
  it('neither block each other nor lose a compilation', async () => {
    const tenant = await service.createTenant(operator, randomUUID());
    const author = new Author(tenant.administrator, tenant.id);
    const screens = await Promise.all(
      Array.from({ length: 3 }, () => bench.createScreen(tenant)),
    );
    const players = await Promise.all(
      screens.map((screen) => bench.addPlayer(tenant, screen)),
    );
    const notices = await Promise.all(
      Array.from({ length: 6 }, () => author.createNotice(tenant.venues[0])),
    );
    let running = true;
    // Two workers compile all the time.
    const workers = [0, 1].map(async () => {
      while (running) {
        await bench.drain();
        await delay(5);
      }
    });
    const rename = async (name: string) => {
      const { version } = await author.expect<{ version: number }>(
        'GET',
        `/venues/${tenant.venues[0]}`,
      );
      await author.expect(
        'PATCH',
        `/venues/${tenant.venues[0]}`,
        { branding: { name, logoDigest: null } },
        { 'if-match': `"${version}"` },
      );
    };
    const renames = (async () => {
      for (let index = 0; index < 6; index += 1) await rename(`v${index}`);
    })();
    await Promise.all([
      renames,
      ...notices.map(async (notice, index) => {
        // Different orders of the same screens.
        const order = index % 2 ? screens : [...screens].reverse();
        const { id } = await author.publish(notice, order);
        if (index < 3) {
          const { status } = await author.tryWithdraw(id);
          expect(status).toBe(202);
        } else {
          await author.publish(notice, order.slice(0, 2));
        }
      }),
    ]);
    running = false;
    await Promise.all(workers);
    await bench.compile();
    for (const [index, player] of players.entries()) {
      const { items, branding } = await player.manifest();
      expect(branding.name).toBe('v5');
      const expected = notices.filter((_, notice) => {
        if (notice < 3) return false;
        const order = notice % 2 ? screens : [...screens].reverse();
        return order.slice(0, 2).includes(screens[index]!);
      });
      expect(items.map(({ id }) => id).sort()).toEqual(
        expected.map(({ id }) => id).sort(),
      );
    }
    const errors = bench.workerLogs.filter(([level]) => level === 'error');
    expect(errors).toEqual([]);
  }, 30_000);
});

describe('the whole path', () => {
  it('publishes to one of two screens, confirms, withdraws and expires', async () => {
    const [screen, sibling] = [
      await bench.createScreen(a),
      await bench.createScreen(a),
    ];
    const player = await bench.addPlayer(a, screen);
    const neighbour = await bench.addPlayer(a, sibling);
    const foreign = await bench.addPlayer(b, b.screens[0]);
    const own = await stranger.createNotice(b.venues[0], { title: 'Other' });
    const kept = await stranger.publish(own, [b.screens[0]]);
    await bench.compile();
    await neighbour.activate();
    const before = {
      neighbour: await neighbour.manifest(),
      foreign: await foreign.activate(),
    };

    // Publish to one screen. Only that one gets a new generation.
    const notice = await editor.createNotice(a.venues[0]);
    const { id } = await editor.publish(notice, [screen]);
    expect(await bench.compile()).toBe(1);
    const shown = await player.activate();
    expect(shown.items).toMatchObject([{ revisionId: notice.revision.id }]);
    expect(await editor.target(id, screen)).toMatchObject({ status: 'active' });

    // Withdraw while the screen is offline, then let it catch up.
    await editor.tryWithdraw(id);
    expect(await bench.compile()).toBe(1);
    expect(await editor.target(id, screen)).toMatchObject({
      removalStatus: 'pending',
    });
    const emptied = await player.activate();
    expect(emptied.items).toEqual([]);
    expect(emptied.generation).toBe(shown.generation + 1);
    expect(await editor.target(id, screen)).toMatchObject({
      removalStatus: 'active',
    });

    // Publish again with an end that comes by itself.
    const short = await editor.publish(notice, [screen], {
      endsAt: new Date(Date.now() + 1500).toISOString(),
    });
    await bench.compile();
    await player.activate();
    expect(await editor.target(short.id, screen)).toMatchObject({
      status: 'active',
    });
    await delay(1600);
    expect(await editor.target(short.id, screen)).toMatchObject({
      status: 'expired',
    });

    // Nobody else noticed.
    expect(await neighbour.manifest()).toEqual(before.neighbour);
    expect(await foreign.manifest()).toEqual(before.foreign);
    expect(await stranger.target(kept.id, b.screens[0])).toMatchObject({
      status: 'active',
    });
    for (const route of [`/publications/${id}`, `/notices/${notice.id}`]) {
      expect(await stranger.request('GET', route)).toMatchObject(notFound);
    }
    expect(await stranger.tryWithdraw(short.id)).toMatchObject(notFound);
  });
});
