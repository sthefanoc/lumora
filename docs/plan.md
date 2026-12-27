# Implementation plan

Seventeen tasks deliver M1–M5. Each fits one engineer and one pull request, and ends with something a reviewer can run. The [requirements matrix](requirements.md) defines the IDs. M0 software work (workspace, CI, contracts and these documents) is tracked in issues #4 and #5.

## Working rules

- At most two writers work at a time. Each owns the paths in its row. A change outside them needs agreement from the other writer.
- `packages/contracts` changes only in the task that needs the change, together with its tests and documentation. Align it with [decision 0012](decisions/0012-manifest-format-and-signing-keys.md) before M1-01 and M1-02 start.
- Each task adds its own Prisma migrations and translation keys. The second of two parallel tasks to merge regenerates its migration on the new base.
- Every task includes tests, documentation and all four languages for the text it adds. R-OPS-11 and R-OPS-12 apply to every task.
- Software may continue while an external gate is open. Record the immutable candidate of a milestone before merging a later milestone's task. A later task may be developed earlier, but its merge waits.

## Tasks

| ID | Outcome | Requirements | Depends on | Owns | Risk |
| --- | --- | --- | --- | --- | --- |
| M1-01 | **Schedule engine and portrait renderer.** A pure schedule function and shared React template show notices, media, priority, hours, branding and slates in four languages at any injected time. | R-PLAY-01–06, 08–11; R-LANG-01–03, 10 | Contracts | `apps/renderer`, `packages/schedule`, `packages/display`, `packages/i18n` | Medium: preview and player must agree |
| M1-02 | **Offline player agent.** The agent imports a signed fixture, verifies and activates it atomically, judges clock trust, journals playback and serves the loopback interface. Faults are injected at each write. | R-PLAY-13; R-AGENT-02, 04–09, 14, 16 | Contracts | `apps/agent` | High: power loss and rollback |
| M1-03 | **Pi image, supervisor and M1 test kit.** Agent and renderer run as a supervised kiosk. The image builds reproducibly. A Linux run simulates T01–T03 in four languages, and an operator guide covers the Pi runs. | R-PLAY-07, 12, 14; R-AGENT-01, 03, 10–13, 15 | M1-01, M1-02 | `device/`, `tests/player`, player guide | High: hardware is unverified |
| M2-01 | **Tenancy and identity.** OIDC sign-in, memberships, venues, screens, groups, operator grants and audit work over the API with row policies for organization and venue. A local stack seeds two organizations. | R-SEC-01–05, 13–15, 18; R-PUB-01; R-OPS-06, 08 | Contracts | `apps/api` core, `packages/db`, `deploy/dev` | High: isolation |
| M2-02 | **Device identity and delivery API.** Pairing, confirmation, challenges, tokens, revocation, signed manifest delivery, heartbeat and event ingestion. | R-SEC-06–12, 17; R-SYNC-02, 05–07 | M2-01 | `apps/api/src/devices`, `packages/signing` | High: device security |
| M2-03 | **Asset pipeline.** Constrained upload, quarantine, isolated normalization, authorized download and cleanup. This task creates the worker and its leased job queue. | R-MEDIA-01–05 | M2-01 | `apps/worker`, `apps/api/src/assets` | High: untrusted media |
| M2-04 | **Publishing.** Notices, campaigns, approval, publications, outbox, compiler, lease renewal, withdrawal and per-screen status, complete over the API. | R-PUB-02, 03, 05–09, 11–13 | M2-02, M2-03 | `apps/api/src/publishing`, `apps/worker/src/compiler` | High: concurrency |
| M2-05 | **Connected player.** The agent pairs, polls, resumes downloads, sends heartbeats and events, and handles revocation. T06 runs through a fault proxy. | R-SYNC-01, 03, 04; R-PUB-10; R-SEC-16 | M1-02, M2-02, M2-03 | `apps/agent/src/sync`, `tests/sync` | High: partial downloads |
| M2-06 | **Management console.** An administrator sets up venues and pairs screens. An editor drafts, previews, publishes, corrects and withdraws. T04, T05 and the 16 language combinations run end to end. | R-LANG-04–09; R-PUB-04, 14 | M1-01, M2-04, M2-05 | `apps/console`, `tests/e2e` | Medium: broad surface |
| M2-07 | **Operations.** Alerts, retention, offboarding, backup, restore, deployment configuration, signed device releases and automatic return to the prior build. T07 is rehearsed. | R-OPS-01–05, 07, 09 | M1-03, M2-04, M2-05 | `deploy/`, `device/update`, `apps/worker/src/operations`, runbooks | High: recovery |
| M3-01 | **Connected content.** Server adapters and widgets for weather, headlines, FX, equities and indices, with a licence register that keeps unlicensed sources off. T08 runs with simulated faults. | R-FEED-01–06 | M2-06 | `apps/worker/src/feeds`, feed parts of `packages/display` and console | Medium: licences |
| M3-02 | **Pilot measurement.** Progress journal upload, availability and contact gap reports, a T09 latency tool, weekly support records and a field guide. | R-PILOT-01–07 | M2-07 | `apps/api/src/reports`, `tools/pilot`, field guide | Medium: evidence must not overstate |
| M4-01 | **Advertisers and paid inventory.** Advertiser access, category rules, reservations with capacity limits, campaign review and paid playback. | R-COM-01–04 | M3-01, M3-02 | `apps/api/src/advertising`, paid parts of `packages/schedule` and console | High: concurrency and access |
| M4-02 | **QR and reconciliation.** Redirects, scan totals, three contract types, statements, settlement, refunds, exports and contribution report. T11 passes. | R-COM-05–12 | M4-01 | `apps/api/src/billing`, `apps/api/src/redirects`, statement pages | High: money |
| M5-01 | **Regions, export and landscape.** Regional administrators, organization export, landscape template and its preview. | R-FLEET-01–03 | M4-02 | `apps/api/src/organizations`, landscape parts of `packages/display` and console | Medium: isolation |
| M5-02 | **Staged fleet releases.** Lab, pilot and batch rollout with automatic stop and rollback, and a fleet view. | R-FLEET-04 | M2-06, M2-07 | `apps/api/src/releases`, `device/update`, fleet pages | High: remote updates |
| M5-03 | **Scale and final documentation.** 1,000 simulated players run T12 with reconnect and rollback. Measured bottlenecks are fixed. A fresh setup follows the documentation. | R-FLEET-05–08; R-OPS-10 | M5-01, M5-02 | `tests/load`, performance fixes by agreement, operator index | Medium: environment size |

R-DISC-01–06 and all `H`, `F` and `X` evidence close through the [external evidence register](external-evidence.md). A task that lists such a requirement delivers only its software and test procedure.

## Order

| Wave | Writer 1 | Writer 2 | Milestone point |
| --- | --- | --- | --- |
| 1 | M1-01 | M1-02 | |
| 2 | M1-03 | M2-01 | Record the M1 candidate after M1-03, then merge M2-01 |
| 3 | M2-02 | M2-03 | |
| 4 | M2-04 | M2-05 | First full path: publish, activate, go offline, restart, expire, reconnect |
| 5 | M2-06 | M2-07 | Record the M2 candidate |
| 6 | M3-01 | M3-02 | Record the M3 candidate |
| 7 | M4-01 | M5-02 | Hold the M5-02 merge |
| 8 | M4-02 | M5-02, if unfinished | Record the M4 candidate, then merge M5-02 |
| 9 | M5-01 | | |
| 10 | M5-03 | | Record the M5 candidate, then start the final audit |

M2-05 begins with signed fixtures and tests against compiled manifests after M2-04 merges. Its pull request merges second. The critical path is M1-01, M2-01, M2-02, M2-04, M2-06, M3-01, M4-01, M4-02, M5-01 and M5-03.
