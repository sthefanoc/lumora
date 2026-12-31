# Architecture and contracts v1

## System boundary

```mermaid
flowchart LR
  Console[React console] --> API[NestJS API]
  API --> DB[(PostgreSQL)]
  Worker[Background worker] --> DB
  Worker --> Object[Private S3 storage]
  Worker --> Providers[Licensed feeds]
  Agent[Pi agent] -->|HTTPS polling| API
  Agent -->|Signed downloads| Object
  Agent --> Local[(SQLite and media cache)]
  Kiosk[Chromium renderer] -->|Loopback| Agent
```

Start with a TypeScript workspace. Place the console, API, worker, player agent and renderer under apps and share versioned contracts and preview components under packages. Use Prisma migrations, PostgreSQL jobs with leases and a transactional outbox. A modular monolith keeps publishing and authorization in one transaction. Introduce a broker only if measured queue delay or load justifies it.

Run the renderer on a loopback-only origin with a restrictive content security policy. Serve verified files by digest. Restrict host and origin, disable navigation and expose no management credentials to JavaScript. The agent owns scheduling, local persistence and all outbound network calls. [Decision 0014](decisions/0014-agent-and-renderer-interface.md) defines the interface between them.

## Persistence

Use UUIDs and UTC timestamps. Include organization_id in every tenant key and foreign key. Enforce row-level policies with transaction-scoped membership and a non-owner runtime role. Never trust a client-supplied organization without validating membership. Limit editors to assigned venues in the same policies. [Decision 0007](decisions/0007-human-sessions-and-tenant-access.md) defines the database contexts and the few restricted functions outside them.

| Records | Essential fields and invariants |
| --- | --- |
| Organization, membership, venue | Name, user subject, role, allowed venues, time zone, locale, hours |
| Screen, device | Venue, placement, orientation, device public key, status, last contact, active generation. One current binding per screen and device. |
| Access grant | Organization, operator, granting administrator, expiry and recorded use |
| Asset | Source digest, tenant-scoped normalized digest, bytes, MIME, dimensions, duration, rights expiry, processing state. Only ready assets may be published. |
| Notice, campaign, creative | Immutable revisions, author, approval, priority, validity, destination and media references |
| Publication, target | Revision, selected screen IDs, actor, timestamp and idempotency key |
| Manifest | Per-screen increasing generation, binding ID, schema, payload, signature, creation time and activation receipt |
| Playback, heartbeat, audit | Unique device/event ID, media revision, timing, outcome, diagnostics and attributable administrative actions |

Stage uploads in quarantine. Inspect actual type, size, dimensions and duration in an isolated worker. Limit source files to 100 MiB. Normalize to JPEG/PNG or silent H.264 MP4, yuv420p, up to 1080p30. Reject malformed inputs, unsupported codecs and expired rights. [Decision 0013](decisions/0013-upload-processing-and-digests.md) sets the processing limits and names both digests. Clean orphaned uploads after 24 hours. [Background worker](worker.md) describes the implementation. Retain published objects through the authorized offline window.

## HTTP interface

Prefix routes with /v1. Use HTTPS, JSON, RFC 3339 UTC timestamps, cursor pagination and bearer access tokens. Authenticate people through OIDC with MFA for administrators. Devices generate individual key pairs and exchange signed server challenges for short-lived tokens scoped to their current binding. Deny revoked bindings on every call. Rate-limit claims and authentication attempts. [Decision 0008](decisions/0008-device-pairing-tokens-and-revocation.md) fixes the message format, lifetimes and limits.

Requests by people name their organization in the X-Organization-Id header. Lists use GET on the collection path with cursor pagination. Later milestones add routes without breaking v1 clients.

| Method and path | Request → result |
| --- | --- |
| GET, PATCH /me | Memberships and console language → updated user |
| GET, POST /organizations | Operator only. Name and administrator's name → 201 organization and first administrator invitation |
| POST /organizations/{id}/administrator-invitation | Operator only, while nobody has joined → replaces the expired first invitation |
| GET /operator/devices | Operator only. Device health by organization and screen ID, without tenant content |
| GET, POST /memberships | Name, role and venues → 201 membership and single-use invitation link |
| PATCH, DELETE /memberships/{id} | Name, role or venues, or removal → effective on the next request |
| POST /invitations/accept | Invitation token → membership of the signed-in user |
| GET, POST /access-grants | Operator and expiry up to 24 hours → 201 read-only grant |
| DELETE /access-grants/{id} | Ends the grant |
| GET, POST /venues | Name, zone, locale, hours and branding → 201 venue |
| GET, PATCH /venues/{id} | Changed fields and If-Match → updated venue |
| GET, POST /venues/{id}/screens | Placement and orientation → 201 screen |
| GET, PATCH /screens/{id} | Changed fields and If-Match → updated screen with last contact |
| GET, POST /venues/{id}/groups | Name and screens → 201 group and version |
| PATCH, DELETE /groups/{id} | Changed fields and If-Match → new version, or removal |
| POST /screens/{id}/pairings | Administrator request → single-use random code, 10-minute lifetime |
| POST /devices/claim | Code and public key → binding ID, pending admin fingerprint confirmation |
| GET /screens/{id}/bindings | Current, pending and revoked bindings with fingerprints |
| POST /bindings/{id}/confirm | Fingerprint → current binding, previous one revoked |
| POST /bindings/{id}/revoke | Administrator or operator. Reason → revoked binding |
| POST /devices/challenges, POST /devices/tokens | Binding ID → one-use nonce, then signed nonce → 15-minute token |
| POST /assets | Type, source length, source digest and rights expiry or null → asset ID and constrained upload URL |
| POST /assets/{id}/complete | Confirms the stored upload → 202 and the state. Starts inspection once. |
| GET /assets, GET /assets/{id} | Processing state, normalized digest or failure code |
| GET /assets/{id}/content | Publishable asset → short-lived download URL for preview and approval |
| GET, POST /notices, GET, POST /campaigns | Draft fields → revision ID and ETag |
| GET, PATCH /notices/{id}, GET, PATCH /campaigns/{id} | Draft fields and If-Match → new revision ID and ETag |
| POST /campaigns/{id}/approve, POST /campaigns/{id}/reject | Revision → decision attributed to the authenticated administrator |
| GET, POST /publications | Revision, targets, interval, If-Match and Idempotency-Key → 202 publication ID |
| GET /publications/{id} | Per-screen delivery status and last error |
| POST /publications/{id}/withdraw | Reason and Idempotency-Key → 202 replacement job |
| GET /audit-events | Filtered history as JSON or CSV export |
| GET /device/manifest | If-None-Match → 304 or 200 signed schedule with ETag |
| GET /device/assets/{digest} | Authorized manifest membership → fresh short-lived download URL |
| POST /device/heartbeat | Active, staged and highest accepted generation, supported schemas, renderer progress, clock, disk, temperature, queued events and errors → server time and receipt |
| POST /device/events | Up to 100 playback events → acknowledged IDs and per-item errors |

Require Idempotency-Key for publishing and withdrawal. Persist the result per actor and key for 24 hours. Return 409 for different payloads reusing a key, 412 for stale edits, 428 without a required If-Match, 422 for invalid schedules, 401 for invalid identity, 403 for a forbidden action on a visible resource and 404 for inaccessible tenant resources. Return code, field errors and requestId without sensitive details. [API and database](api.md#requests-and-errors) lists the codes. Honor Retry-After on 429.

## Example decoded manifest payload

```json
{
  "schema": 1,
  "bindingId": "ba1f68be-516c-4b9f-9de5-e6e52cc646e2",
  "generation": 42,
  "issuedAt": "2027-04-01T12:00:00Z",
  "validUntil": "2027-04-05T12:00:00Z",
  "timeZone": "America/Sao_Paulo",
  "locale": "pt-BR",
  "template": "portrait-v1",
  "hours": [
    { "day": 5, "open": "06:00", "close": "23:00" },
    { "day": 6, "open": "08:00", "close": "02:00" }
  ],
  "branding": { "name": "Example Residence", "logoDigest": null },
  "assets": [
    {
      "digest": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "byteLength": 482113,
      "mimeType": "image/jpeg"
    }
  ],
  "items": [
    {
      "id": "f78787e1-b5cd-4a91-b64e-ecdd02081261",
      "revisionId": "5b0f3c52-8f0e-4f0b-9a0d-6a1c2f0f7e21",
      "kind": "notice",
      "publishedAt": "2027-04-01T11:59:30Z",
      "start": "2027-04-02T12:00:00Z",
      "end": "2027-04-02T16:00:00Z",
      "priority": "normal",
      "title": "Water service",
      "body": "Maintenance is scheduled for noon."
    },
    {
      "id": "a3c1d7b4-2e61-4c0e-8d53-7be0c6f1d902",
      "revisionId": "c94e8a1f-70d2-4b7b-b1c6-1f5a9e3d2468",
      "kind": "media",
      "publishedAt": "2027-03-30T09:00:00Z",
      "start": "2027-04-01T00:00:00Z",
      "end": "2027-05-01T00:00:00Z",
      "digest": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "position": 0,
      "durationMs": 10000
    },
    {
      "id": "5b0c6f1c-9a43-4b7e-8a57-0d9a4d1f2c22",
      "kind": "feed",
      "feed": "equities",
      "source": "synthetic-quotes",
      "attribution": "Synthetic data, not a market source",
      "observedAt": "2027-04-01T11:43:00Z",
      "fetchedAt": "2027-04-01T11:59:00Z",
      "delayMinutes": 15,
      "expiry": "2027-04-01T12:13:00Z",
      "values": [
        {
          "symbol": "EXMP3",
          "name": "Example Company",
          "exchange": "Example Exchange",
          "currency": "BRL",
          "value": "12.34",
          "changePercent": "-0.50"
        }
      ]
    }
  ]
}
```

[Decision 0012](decisions/0012-manifest-format-and-signing-keys.md) defines every field, the limits and the values of each feed. `packages/contracts` holds the schema.

Include the venue locale in each signed manifest. Support BCP 47 language tags for Portuguese (pt-BR), English (en), Spanish (es) and French (fr). Bundle all four translation catalogs locally for offline playback. Share message keys between preview and player. Translate stable API error codes in the client. Check catalog completeness and placeholder consistency in CI.

Media items add digest, position and durationMs. Asset entries carry SHA-256 digest, byte length and MIME type. Feed items carry source, attribution, observedAt, fetchedAt, delayMinutes, expiry and values. Use a compact JWS envelope signed with Ed25519, a pinned verification key and key ID. Decision 0012 also covers the header, rotation and key compromise. Keep signing keys in managed secret storage. Ship overlapping trusted keys before rotating.

## Synchronization and failure handling

1. Commit a publication and outbox entry together. Serialize compilation per screen, recompute from current publishable revisions and increment generation. A notice is publishable without approval. A campaign needs approval of its exact revision. Renew the 96-hour manifest lease when 84 hours or less remain. Renewal creates a new generation and ETag. Bound each item's end by its rights expiry. [Decision 0015](decisions/0015-publishing-and-compilation.md) describes the outbox and compiler.
2. Poll every 30 seconds with jitter. Retry transient failures with exponential backoff up to five minutes and poll immediately on network restoration. Fetch only changed content. Cache hits avoid video traffic when quotes change.
3. Verify signature, binding, schema, validity and increasing generation before staging. Resume partial downloads with Range and a stable object version. Restart if the version changes. Verify length and digest. Never activate a partial set.
4. Flush files to durable storage, rename into the digest cache and commit the active pointer in a SQLite transaction. Keep the previous verified set for crash recovery. Preserve the highest accepted generation. Correct bad content by publishing a higher generation.
5. Use a battery-backed RTC and synchronized UTC. [Decision 0004](decisions/0004-clock-trust-and-time-zones.md) defines trusted time. If time is untrusted after reboot, the lease expires or no valid set exists, show a bundled neutral slate until recovery. Expire items locally even without connectivity. A disconnected player cannot receive revocation instantly.
6. Queue events durably with event ID, binding, revision, actual start, played milliseconds and completed/interrupted/failed outcome. Retry until acknowledged. Deduplicate at ingestion. Keep seven days of pending events, count losses and flag incomplete reporting. Playback records describe renderer activity only.
7. Reserve 20% free disk. Evict unreferenced media first. If staging cannot fit, keep the active set and report insufficient storage. Separate software releases from content updates.
