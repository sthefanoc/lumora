# API and database

This page covers the running API: configuration, errors, access rules and the database. The [device API](device-api.md) and [uploads](worker.md) have their own pages. The [architecture](architecture.md#http-interface) lists the routes and [decision 0007](decisions/0007-human-sessions-and-tenant-access.md) defines the access model. [Development](development.md#development-services) explains how to start it locally.

## Configuration

The API reads environment variables at start and refuses an invalid configuration. The message names the variable, never its value.

| Variable | Value |
| --- | --- |
| `LUMORA_ENV` | `development`, `staging` or `production`. There is no default. |
| `DATABASE_URL` | PostgreSQL URL of a login role that is a member of `lumora_api` |
| `OIDC_ISSUER` | Exact issuer of the identity provider. The API finds the signing keys through its discovery document. |
| `OIDC_AUDIENCE` | Audience of access tokens for this API. It must differ from the console's client ID, so that an ID token is not accepted. |
| `OIDC_MFA_ACR_VALUES`, `OIDC_MFA_AMR_VALUES` | Comma-separated values of the `acr` or `amr` claim that prove MFA. At least one is required. |
| `CONSOLE_URL` | Base URL for invitation links |
| `STORAGE_ENDPOINT` | Base URL of the S3-compatible storage. Browsers must reach it, because upload URLs point to it. |
| `STORAGE_BUCKET` | Name of the private bucket |
| `STORAGE_REGION` | Region for signatures, `us-east-1` by default |
| `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | Credentials for the bucket |
| `PENDING_UPLOAD_LIMIT` | Uploads of one organization that may wait at the same time, 20 by default. See [upload](worker.md#upload). |
| `HOST`, `PORT` | Listening address, `0.0.0.0` and `8080` by default |
| `TRUSTED_PROXIES` | Comma-separated addresses or CIDR networks of the proxies in front of the API. Empty by default. |
| `RATE_LIMIT_CLAIMS` | Pairing claims per minute and source address, 10 by default |
| `RATE_LIMIT_DEVICE_AUTHENTICATION` | Challenges and token requests per minute and source address, 600 by default |
| `RATE_LIMIT_DEVICE_TOKENS` | Tokens issued per minute and binding, 10 by default |
| `RATE_LIMIT_EVENT_BATCHES` | Uploads of playback events per minute and binding, 120 by default |
| `RATE_LIMIT_HEARTBEATS` | Heartbeats per minute and binding, 10 by default |
| `RATE_LIMIT_FAILED_SIGN_INS` | Failed sign-ins of people per minute and source address, 30 by default |

- The test issuer signs in anyone, so only `development` can use it. Staging and production need HTTPS and a public host name for the issuer, console and storage. Development accepts loopback addresses only, including its own.
- The API refuses to start as a superuser, as the owner of the tables or as another role that could bypass row policies.
- The API speaks HTTP. Terminate HTTPS in front of it.
- `pnpm --filter @lumora/api build` writes one file, `apps/api/dist/main.js`, which needs only Node.js.
- GET `/healthz` answers 200 while the database is reachable. Only this route and the three routes for [devices without a token](device-api.md#authentication) are open.

## Rate limits

An exceeded limit answers 429 with `rate_limited` and the seconds to wait in `Retry-After`. [Decision 0008](decisions/0008-device-pairing-tokens-and-revocation.md) sets the defaults.

- **Behind a proxy, set `TRUSTED_PROXIES`.** Otherwise every client shares the address of the proxy, and one client can use up the limits of all. The API believes `X-Forwarded-For` only from these addresses.
- Only the limit for tokens of a binding is in the database. The others count in the memory of each API process, and a restart resets them. Run [one API process or a shared limiter](device-api.md#rate-limits).
- An IPv6 network of size /64 counts as one address.
- A valid token of a person always works, also from an address that has failed too often.

## Access

- An administrator needs MFA for every request to the organization, also for reading. An operator needs it for everything except their own profile.
- An editor reads assigned venues with their screens and groups. Only administrators change venues, screens and groups.
- An editor writes, publishes and withdraws notices of assigned venues. Only administrators do so with campaigns and approve them. An editor sees a campaign and its media once it is published in an assigned venue.
- An operator with a grant reads content but cannot write it.
- Memberships, grants and the audit history are visible to administrators and to operators with a grant.
- A resource that the caller cannot see answers 404, also when the ID exists or is malformed. A forbidden action on a visible resource answers 403.
- A change to a role, assignment or grant applies to the next database statement.
- The last active administrator cannot be removed or become an editor. A trigger in the database enforces this.
- Removing or demoting an administrator also withdraws the open invitations they created and ends the grants they gave. `invitedBy` names the inviter's membership while an invitation is open.
- POST `/v1/organizations/{id}/administrator-invitation` lets an operator replace the first administrator's invitation. It works only after that invitation has expired and while the organization has no member.

## Requests and errors

- PATCH and DELETE of a venue, screen, group, notice or campaign need the `ETag` of the last answer in `If-Match`.
- Lists take `limit`, from 1 to 100, and `cursor`. `nextCursor` is `null` on the last page.
- GET `/v1/audit-events` filters by `action`, `actorId`, `targetId`, `from` (inclusive) and `to` (exclusive), newest first. `format=csv` returns the same page as CSV, with the next cursor in `X-Next-Cursor`.
- A `logoDigest` is the `digest` of a ready JPEG or PNG asset of the organization with current usage rights, or `null`. A screen must be `portrait` until the landscape template exists.

An error has a stable `code`, `fieldErrors` with a `path` and `code` each, and the `requestId` that the log also uses. Clients translate the codes.

| Status | Codes |
| --- | --- |
| 400 | `malformed_request` |
| 401 | `invalid_token`, `binding_revoked` |
| 403 | `forbidden`, `mfa_required`, `binding_pending` |
| 404 | `not_found`, `manifest_not_available` |
| 409 | `already_decided`, `already_member`, `approval_required`, `asset_not_publishable`, `binding_not_pending`, `idempotency_key_reused`, `invitation_not_expired`, `last_administrator`, `organization_has_member`, `public_key_in_use`, `publication_ended`, `schedule_full`, `upload_incomplete`, `upload_limit_reached` |
| 412 | `target_group_changed`, `version_mismatch` |
| 413, 415 | `payload_too_large`, `unsupported_media_type` |
| 422 | `invalid_request`, `organization_required` |
| 428 | `if_match_required` |
| 429 | `rate_limited` |
| 500 | `internal_error` |
| 503 | `identity_provider_unavailable`, `service_busy`, `storage_unavailable` |

The field codes are `required`, `invalid_value`, `too_short`, `too_long`, `unknown_field`, `duplicate_value`, `control_character_not_allowed`, `markup_not_allowed`, `text_overflow`, `must_be_future`, `end_not_after_start`, `outside_approved_interval`, `exceeds_24_hours`, `exceeds_100_mib`, `administrator_has_all_venues`, `orientation_not_available`, `reference_not_found`, `asset_not_publishable`, `asset_type_not_allowed`, `different_venue`, `fingerprint_mismatch` and `binding_mismatch`. Both lists are defined in `apps/api/src/errors.ts`.

If a right ends during a request, the database refuses the write and the answer is 403 `forbidden`. The log has a warning `write_refused` with the database code. This is rare, so repeated warnings point to a faulty row policy. A missing privilege of the runtime role is a fault and stays a 500. PostgreSQL tells the two apart only by its message, so keep `lc_messages` in English.

`service_busy` means that a write waited too long. Nothing was stored, and the same request can be repeated after `Retry-After`. In one API process a person has two places for writes, two for reads and one for revocations of devices. An organization has three places for writes and three for revocations. A request takes a place of the organization only after its access is confirmed. The rest wait without a database connection.

## Publishing

[Decision 0006](decisions/0006-publishing-approval-and-targeting.md) sets the rules and [decision 0015](decisions/0015-publishing-and-compilation.md) explains how publications reach a screen.

1. POST `/v1/notices` with `venueId`, `title`, `body`, `priority`, `startsAt` and `endsAt` saves a draft. Its `revision.id` names the exact content and its `ETag` the version. PATCH adds a revision. Neither changes a screen.
2. POST `/v1/campaigns` does the same with `name`, `assetId`, `position`, `startsAt` and `endsAt`. An administrator then sends the `revisionId` to `/approve` or `/reject`. The decision is final for that revision.
3. POST `/v1/publications` publishes the latest revision:

   ```json
   {
     "revisionId": "<revision ID>",
     "screenIds": ["<screen ID>"],
     "group": { "id": "<group ID>", "version": 3 },
     "startsAt": "2027-04-01T12:00:00Z",
     "endsAt": "2027-04-02T12:00:00Z"
   }
   ```

   It needs the `ETag` of the notice or campaign in `If-Match` and an `Idempotency-Key` of up to 255 visible ASCII characters. `group` is optional. With it, `screenIds` must contain every member. All screens must be in one venue, for a notice in its own.
4. GET `/v1/publications/{id}` shows the content, the frozen list and one entry in `targets` for each screen. The list of publications has no targets and filters by `venueId`, `noticeId` and `campaignId`, newest first.
5. POST `/v1/publications/{id}/withdraw` with a `reason` of `incorrect`, `outdated`, `cancelled` or `other` ends it. It also needs an `Idempotency-Key`.

Repeat a request with the same key when no answer arrives. The same request returns the same publication for 24 hours. Another request with that key answers 409 `idempotency_key_reused`. `effectiveEndsAt` is earlier than `endsAt` when the usage rights end first.

| Field of a target | Meaning |
| --- | --- |
| `status` | `pending`, `downloaded`, `active`, `expired` or `failed` |
| `removalStatus` | `null` while the publication is current. Afterwards the status of the generation that removes it. The screen can still show the content until this is `active` or `expired`. |
| `error` | `null` or a stable code: `no_device`, `lease_expired` or a code that the player reported |
| `lastContactAt` | Last heartbeat of the current device. Show it beside every status. |
| `activatedAt` | When the player activated the generation that it reported last |
| `leaseEndsAt` | Latest time at which an unreachable screen can show the content |

`active` proves that the player activated the content, not that anyone saw it.

## Logs and audit history

- The log is JSON on standard output. A request entry holds the method, route pattern, status, duration and request ID. Tokens, headers, addresses, queries, bodies and messages of errors never enter it.
- Every audited action of the API is stored and, after the commit, logged with the same identifiers. Actions in an organization are in `audit_events`. The lists of organizations and devices and changes to operators are in `platform_audit_events`. The operator command prints its entry, so add that line to the log.
- A denied operator request for an organization stores nothing. The log names it with the operator, organization and grant IDs, the route and the error code in `denied`. A request that fails validation before the access check has only its request entry.
- The [restore procedure](decisions/0003-generations-renewal-and-restore.md) uses the logged copy, so keep it outside the database.
- Audit details hold identifiers, roles and names of changed fields, never authored text or names of people.

## Database roles

| Role | Use |
| --- | --- |
| Schema owner | Runs migrations and the operator command. Not a superuser. Needs `CREATEROLE` for the migrations that create a group role: `20261227120000_tenancy` and `20261228120000_assets_and_jobs`. Give it before an upgrade that contains one of them, and take it back afterwards. |
| `lumora_api` | Group role with the rights of the API. It cannot sign in. Create a login role for each environment and add it: `CREATE ROLE api_login LOGIN PASSWORD '…' IN ROLE lumora_api`. |
| `lumora_worker` | Group role with the rights of the [worker](worker.md#queue). It also needs its own login role, which must not be a member of `lumora_api`. |
| `lumora_functions` | Owns the restricted functions and cannot sign in. Never add a member other than the schema owner. |

- Row policies are forced, so they also apply to the schema owner. Use the same owner for every migration, because its few policies name it.
- `pg_dump` stops when row policies would hide rows. A logical backup therefore needs a separate role with `BYPASSRLS` that no application uses, or a physical backup.
- `createDatabase` sets limits for statements, locks and idle transactions on every connection, and PostgreSQL enforces them. `TIMEOUTS` in `packages/db/src/client.ts` has the values. A connection pooler in between must pass these settings on.
- Every login role needs the default isolation level `READ COMMITTED`. Under a stricter one the database refuses to remove or demote an administrator, because two of them could remove each other.
- The runtime role states who the caller is, and the database derives the access from that. Row policies therefore limit a faulty query or a forged organization ID, but not an attacker who controls the API process.

Run these commands as the schema owner, with its URL in `MIGRATION_DATABASE_URL`:

```sh
pnpm --filter @lumora/db migrate
pnpm --filter @lumora/db operators add <issuer> <subject>
pnpm --filter @lumora/db operators remove <issuer> <subject>
pnpm --filter @lumora/db operators list
pnpm --filter @lumora/db advance-generations <screen ID>
pnpm --filter @lumora/db advance-generations --all
```

Removing an operator also ends their open grants. Restoring one ends grants that were created in between.

`advance-generations` adds 1,000,000 to the counter of one screen or of all screens, as [decision 0003](decisions/0003-generations-renewal-and-restore.md) requires after a restore. Pause compilation first. Add the printed line to the log.

## Migrations

- Each area has a file in `packages/db/prisma/schema`. Policies, grants, value checks and functions exist only in the SQL of a migration.
- To add a migration, change the schema, start the services and create the SQL without applying it. Then add the policies and grants by hand.

```sh
export MIGRATION_DATABASE_URL=postgresql://lumora_owner:lumora-development@127.0.0.1:55432/lumora
cd packages/db
mkdir prisma/migrations/<timestamp>_<name>
pnpm exec prisma migrate diff --from-config-datasource --to-schema prisma/schema --script > prisma/migrations/<timestamp>_<name>/migration.sql
```

- Never edit a merged migration.
- The prior release keeps running during a deployment and after a rollback. Add the new form first and remove the old form in a later release. A test reports statements that drop, rename or tighten something, add a constraint, unique index or trigger, revoke a right, or drop or change a policy. Put a `-- contract: <reason>` comment directly before such a statement to accept it. Objects of the same migration are exempt.
- The test does not read SQL that a `DO` block builds from text, and it does not notice a narrower `GRANT` or function. Review those by hand.
- Add each new table to `packages/db/src/tables.ts` as `venue`, `organization`, `internal` or `global`, with a reason for `global`. The runtime roles have no right on an `internal` table. Only restricted functions use it. The tests fail for a table in any schema that is missing there, for a policy of the runtime role that does not start with the standard organization and access terms, and for a tenant table without rows in the isolation tests. A policy that differs needs a named exception with a reason.
- Tests also check that the migrations produce the Prisma schema, that every table has forced row policies, that every tenant key and foreign key includes the organization, and that only the documented functions run with the rights of their owner.
