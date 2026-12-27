# API and database

This page covers the running API: configuration, errors, access rules and the database. The [architecture](architecture.md#http-interface) lists the routes and [decision 0007](decisions/0007-human-sessions-and-tenant-access.md) defines the access model. [Development](development.md#development-services) explains how to start it locally.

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
| `HOST`, `PORT` | Listening address, `0.0.0.0` and `8080` by default |

- The test issuer signs in anyone, so only `development` can use it. Staging and production need HTTPS and a public host name for the issuer and console. Development accepts loopback addresses only, including its own.
- The API refuses to start as a superuser, as the owner of the tables or as another role that could bypass row policies.
- The API speaks HTTP. Terminate HTTPS in front of it.
- `pnpm --filter @lumora/api build` writes one file, `apps/api/dist/main.js`, which needs only Node.js.
- GET `/healthz` answers 200 while the database is reachable. It is the only route without a token.

## Access

- An administrator needs MFA for every request to the organization, also for reading. An operator needs it for everything except their own profile.
- An editor reads assigned venues with their screens and groups. Only administrators change venues, screens and groups.
- Memberships, grants and the audit history are visible to administrators and to operators with a grant.
- A resource that the caller cannot see answers 404, also when the ID exists or is malformed. A forbidden action on a visible resource answers 403.
- A change to a role, assignment or grant applies to the next database statement.
- The last active administrator cannot be removed or become an editor. A trigger in the database enforces this.
- Removing or demoting an administrator also withdraws the open invitations they created and ends the grants they gave. `invitedBy` names the inviter's membership while an invitation is open.
- POST `/v1/organizations/{id}/administrator-invitation` lets an operator replace the first administrator's invitation. It works only after that invitation has expired and while the organization has no member.

## Requests and errors

- PATCH and DELETE of a venue, screen or group need the `ETag` of the last answer in `If-Match`.
- Lists take `limit`, from 1 to 100, and `cursor`. `nextCursor` is `null` on the last page.
- GET `/v1/audit-events` filters by `action`, `actorId`, `targetId`, `from` (inclusive) and `to` (exclusive), newest first. `format=csv` returns the same page as CSV, with the next cursor in `X-Next-Cursor`.
- A `logoDigest` must be `null` until the asset pipeline exists. A screen must be `portrait` until the landscape template exists.

An error has a stable `code`, `fieldErrors` with a `path` and `code` each, and the `requestId` that the log also uses. Clients translate the codes.

| Status | Codes |
| --- | --- |
| 400 | `malformed_request` |
| 401 | `invalid_token` |
| 403 | `forbidden`, `mfa_required` |
| 404 | `not_found` |
| 409 | `already_member`, `invitation_not_expired`, `last_administrator`, `organization_has_member` |
| 412 | `version_mismatch` |
| 413, 415 | `payload_too_large`, `unsupported_media_type` |
| 422 | `invalid_request`, `organization_required` |
| 428 | `if_match_required` |
| 500 | `internal_error` |
| 503 | `identity_provider_unavailable` |

The field codes are `required`, `invalid_value`, `too_short`, `too_long`, `unknown_field`, `duplicate_value`, `control_character_not_allowed`, `must_be_future`, `exceeds_24_hours`, `administrator_has_all_venues`, `orientation_not_available` and `reference_not_found`. Both lists are defined in `apps/api/src/errors.ts`.

## Logs and audit history

- The log is JSON on standard output. A request entry holds the method, route pattern, status, duration and request ID. Tokens, headers, addresses, queries, bodies and messages of errors never enter it.
- Every audited action of the API is stored and, after the commit, logged with the same identifiers. Actions in an organization are in `audit_events`. The list of organizations and changes to operators are in `platform_audit_events`. The operator command prints its entry, so add that line to the log.
- A denied operator request for an organization stores nothing. The log names it with the operator, organization and grant IDs, the route and the error code in `denied`. A request that fails validation before the access check has only its request entry.
- The [restore procedure](decisions/0003-generations-renewal-and-restore.md) uses the logged copy, so keep it outside the database.
- Audit details hold identifiers, roles and names of changed fields, never authored text or names of people.

## Database roles

| Role | Use |
| --- | --- |
| Schema owner | Runs migrations and the operator command. Needs `CREATEROLE` for the first migration. Not a superuser. |
| `lumora_api` | Group role with the rights of the API. It cannot sign in. Create a login role for each environment and add it: `CREATE ROLE api_login LOGIN PASSWORD '…' IN ROLE lumora_api`. |
| `lumora_functions` | Owns the restricted functions and cannot sign in. Never add a member other than the schema owner. |

- Row policies are forced, so they also apply to the schema owner. Use the same owner for every migration, because its few policies name it.
- `pg_dump` stops when row policies would hide rows. A logical backup therefore needs a separate role with `BYPASSRLS` that no application uses, or a physical backup.
- The runtime role states who the caller is, and the database derives the access from that. Row policies therefore limit a faulty query or a forged organization ID, but not an attacker who controls the API process.

Run these commands as the schema owner, with its URL in `MIGRATION_DATABASE_URL`:

```sh
pnpm --filter @lumora/db migrate
pnpm --filter @lumora/db operators add <issuer> <subject>
pnpm --filter @lumora/db operators remove <issuer> <subject>
pnpm --filter @lumora/db operators list
```

Removing an operator also ends their open grants.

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
- Add each new table to `packages/db/src/tables.ts` as `venue`, `organization` or `global`, with a reason for `global`. The tests fail for a table in any schema that is missing there, for a policy of the runtime role that does not start with the standard organization and access terms, and for a tenant table without rows in the isolation tests. A policy that differs needs a named exception with a reason.
- Tests also check that the migrations produce the Prisma schema, that every table has forced row policies, that every tenant key and foreign key includes the organization, and that only the documented functions run with the rights of their owner.
