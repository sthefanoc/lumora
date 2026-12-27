# Requirements matrix

This matrix turns the specification into testable statements. The source documents and the [decisions](decisions/README.md) explain each one. The [plan](plan.md) assigns every requirement to a task. The [external evidence register](external-evidence.md) lists what software work cannot prove.

**Source** — `A` [architecture](architecture.md), `D` [design](design.md), `R` [roadmap](roadmap.md), `S` [setup](setup.md), `T` [test sheet](testing.md), `O` [orchestrator](../.agents/orchestrator.md), `ADR` [decisions](decisions/README.md). The text after the letter names the section.

**Acceptance** — `T01`–`T12` are test sheet cases. `L1` runs T01–T03 in four languages. `L2` runs T05 in 16 console and venue combinations. `A11Y` is the mandatory accessibility check. `CI` is an automated test in the task that adds the behavior. `Exit` is a roadmap exit condition.

**Evidence** — `S` software, `H` target hardware, `F` field, `X` external decision, contract or supplier. All listed kinds are required. All rows are pending.

Rows marked **(not)** contain a negative requirement.

## Discovery

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-DISC-01 | R M0 | Two property managers and three local advertisers are interviewed | Exit | M0 | X |
| R-DISC-02 | R M0 | One lobby and one cabin are selected and surveyed, with equipment quotes | Exit | M0 | F X |
| R-DISC-03 | R M0 exit | The pilot brief, cost ceiling and maintenance contact are approved and recorded | Exit | M0 | X |
| R-DISC-04 | R M0 exit | Sample assets have recorded rights | Exit | M0 | X |
| R-DISC-05 | R M0 | The fixture playlist, API schema, CI check and lab inventory are defined | CI, Exit | M0 | S X |
| R-DISC-06 | R M0 | Branch defaults and protection are confirmed before promotion | Exit | M0 | X |

## Player and display

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-PLAY-01 | D Portrait | 1080 × 1920 canvas split 10/45/25/12/8% with a 5% inset inside each region; contain scaling on a neutral background | CI, L1 | M1 | S H |
| R-PLAY-02 | D Portrait | The notice region expands when feeds are absent | CI | M1 | S |
| R-PLAY-03 | D Portrait | Body text is at least 40 px, contrast at least 4.5:1 and urgency not shown by color alone | A11Y, site check | M1 | S F |
| R-PLAY-04 | D Portrait | **(not)** No audio, flashing or external page embeds | CI | M1 | S |
| R-PLAY-05 | D Scheduling | Regular notices rotate every 10 s in publication order; branding shows when there are none | CI, T02 | M1 | S |
| R-PLAY-06 | D Scheduling, ADR 0012 | Media plays by position then ID, exactly 10 s per still, at most 30 s per clip | CI, T02 | M1 | S H |
| R-PLAY-07 | D Scheduling | A failed decode is skipped and reported; **(not)** no browser error is ever visible | T03 | M1 | S H |
| R-PLAY-08 | D Scheduling | An eligible priority notice replaces the full layout within 1 s, then the loop resumes | T02 | M1 | S H |
| R-PLAY-09 | D Scheduling | Overlapping priority notices resolve by newest publication, then ascending ID | T02 | M1 | S H |
| R-PLAY-10 | D Scheduling | Intervals are UTC `[start, end)`; expired items disappear within 1 s, also during playback | T02 | M1 | S H |
| R-PLAY-11 | D Scheduling, ADR 0004 | Outside operating hours only the neutral slate appears, including for weekly and overnight hours | CI | M1 | S |
| R-PLAY-12 | D Scheduling | An interrupted clip records its played time and the next eligible clip follows | CI, T11 | M1 | S |
| R-PLAY-13 | A System | The renderer is served from loopback with a restrictive CSP, checked host and origin and no navigation; **(not)** no management credential reaches JavaScript | CI | M1 | S |
| R-PLAY-14 | R M1 | Hardware decoding of 1080p30 H.264 and thermal behavior are measured | Exit | M1 | H |

## Local agent and recovery

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-AGENT-01 | T T01 | A cold offline boot with a valid clock shows local content within 60 s, ten times out of ten | T01, L1 | M1 | S H |
| R-AGENT-02 | A Sync 5 | Untrusted time, an expired lease or no valid set shows only the bundled neutral slate | T01, T02 | M1 | S H |
| R-AGENT-03 | A Sync 5 | Playback continues for 72 h offline on a fresh 96 h lease | T02, L1 | M1 | S H |
| R-AGENT-04 | A Sync 3, ADR 0012 | Signature, header, binding, schema, validity and increasing generation are checked before staging | CI, T06 | M1 | S |
| R-AGENT-05 | A Sync 3–4 | Digest and length are verified; files are flushed, renamed and activated in one SQLite transaction; **(not)** a partial set never activates | T03 | M1 | S H |
| R-AGENT-06 | A Sync 4 | The previous verified set is kept for crash recovery and the highest accepted generation never decreases | T03, T06 | M1 | S H |
| R-AGENT-07 | A Sync 6 | Playback events are durable, with event ID, binding, revision, start, played time and outcome | CI, T11 | M1 | S |
| R-AGENT-08 | A Sync 6 | Seven days of pending events are kept; lost events are counted and reporting is marked incomplete | CI | M1 | S |
| R-AGENT-09 | A Sync 7 | 20% of the disk stays free; unreferenced media goes first; if staging cannot fit, the active set stays and the failure is reported | T03 | M1 | S H |
| R-AGENT-10 | S Lab | The agent starts before the kiosk and readiness does not depend on internet access | T01 | M1 | S H |
| R-AGENT-11 | S Lab | Rendering restarts after 30 s without progress; three failures in 5 min enter fallback and record an alert; **(not)** no reboot loop | T03 | M1 | S H |
| R-AGENT-12 | S Lab | A hardware watchdog recovers an OS hang | Exit | M1 | H |
| R-AGENT-13 | S Lab, R M1 | The Pi image build is reproducible from pinned, checksummed OS, Chromium and Node versions; **(not)** no identity or secret is in the image | CI, Exit | M1 | S H |
| R-AGENT-14 | R M1 | A local importer loads a signed fixture without a cloud service | T01 | M1 | S |
| R-AGENT-15 | S Lab | Portrait rotation, unprivileged automatic login, no blanking, time synchronization and bounded logs are configured | T01, Exit | M1 | S H |
| R-AGENT-16 | A Sync 5, ADR 0004 | Clock trust follows the defined RTC, floor and synchronization rule, including 72 h of offline drift with reboots and a saved system time without an RTC | T01, T02, CI | M1 | S H |

## Languages and accessibility

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-LANG-01 | A Manifest | Player text in pt-BR, en, es and fr is bundled for offline use, including slates | L1 | M1 | S H |
| R-LANG-02 | A Manifest, T Language | CI fails on missing keys or inconsistent placeholders; **(not)** no message key is visible | CI | M1 | S |
| R-LANG-03 | D Languages | Dates, times, numbers, currency and plurals use the selected locale; venue zone and original currency are kept | CI, L2 | M1 | S |
| R-LANG-04 | D Languages | Console language is stored per user, first follows the browser and defaults to pt-BR; it survives restart | L2 | M2 | S |
| R-LANG-05 | D Languages | Display language is set per venue and takes effect at the next synchronization | L2 | M2 | S |
| R-LANG-06 | D Languages | **(not)** Changing the interface language never translates or alters authored content | L2 | M2 | S |
| R-LANG-07 | D Languages | Preview uses the venue language and matches the offline player | L2 | M2 | S |
| R-LANG-08 | A Manifest | The client translates stable API error codes, validation errors and accessible labels | L2 | M2 | S |
| R-LANG-09 | D Portrait | The console meets WCAG 2.2 AA for keyboard use, labels and focus | A11Y | M2 | S |
| R-LANG-10 | T Language | Accents, plurals, prices and long labels render without clipping in every language | L1, L2 | M1, M2 | S H |

## Tenancy, identity and security

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-SEC-01 | A Persistence | Every tenant key and foreign key includes the organization; row policies use validated membership and a non-owner role | T04 | M2 | S |
| R-SEC-02 | T T04 | **(not)** No tenant can read another's drafts, media, exports or device state through API, storage or jobs; the result is 404 | T04 | M2 | S |
| R-SEC-03 | D Access | Administrator and editor permissions match the access table; **(not)** an editor cannot approve campaigns or change membership | CI, T04 | M2 | S |
| R-SEC-04 | A HTTP, ADR 0007 | People sign in with OIDC; administrator and operator actions require MFA | CI, deployed check | M2 | S X |
| R-SEC-05 | D Access | Operator access to tenant content needs a time-limited, audited grant | T04 | M2 | S |
| R-SEC-06 | A HTTP | A pairing code is random, single-use and valid for 10 min; replay and simultaneous claims fail | T04 | M2 | S |
| R-SEC-07 | A HTTP | A device creates its own key; an administrator confirms its fingerprint before it receives a token | T04 | M2 | S |
| R-SEC-08 | A HTTP, ADR 0008 | A one-use signed challenge gives a 15 min token scoped to the current binding | T04 | M2 | S |
| R-SEC-09 | A HTTP | Every call from a revoked binding is denied | T04 | M2 | S |
| R-SEC-10 | A HTTP, ADR 0008 | Claims and authentication attempts have the defined limits; 429 carries `Retry-After` and clients honor it | CI | M2 | S |
| R-SEC-11 | A Manifest, ADR 0012 | Manifests are signed with one algorithm and a pinned key; planned rotation and key compromise are rehearsed | T06, CI | M2 | S |
| R-SEC-12 | A Manifest, S Lab | Signing and provider keys stay in managed secret storage; **(not)** no secret enters the repository, logs or image | CI, deployed check | M2 | S X |
| R-SEC-13 | S Production | Logs omit tokens and notice text; screenshots are off by default | CI | M2 | S |
| R-SEC-14 | A Persistence, ADR 0003 | Administrative actions are attributable in an append-only audit history and in the application log | CI | M2 | S |
| R-SEC-15 | D Data | **(not)** No resident profile, camera, microphone, biometric or device fingerprint data is collected | Review | M2 | S |
| R-SEC-16 | A Sync 5, S Production | Offline exposure after withdrawal or revocation is shown and documented | T05, CI | M2 | S |
| R-SEC-17 | A Persistence | A screen has at most one current binding and survives device replacement | CI, T04 | M2 | S |
| R-SEC-18 | D Access, ADR 0007 | **(not)** An editor cannot reach an unassigned venue of the same organization, also when only row policies protect it | T04 | M2 | S |
| R-SEC-19 | ADR 0007 | Work before or across tenants uses only the listed restricted functions; **(not)** no role bypasses row policies | CI, T04 | M2 | S |

## Venues, media and publishing

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-PUB-01 | D Journey 1 | An administrator creates venues with IANA zone, locale, hours and branding, and screens with placement and orientation | T05 | M2 | S |
| R-PUB-02 | D Journey 2 | A notice has a title up to 60 and a body up to 240 characters, a priority and a required end | CI, T05 | M2 | S |
| R-PUB-03 | D Journey 2, ADR 0012 | **(not)** Invalid intervals, times without an offset, markup and overflowing text are rejected | CI, L2 | M2 | S |
| R-PUB-04 | D Journey 3 | Preview uses the player's renderer at a chosen local time and shows audience, conflicts and offline screens; saving a draft does not change playback | L2 | M2 | S |
| R-PUB-05 | D Access | Venue-scoped groups resolve to a visible target list that is frozen per publication; a changed group needs confirmation | CI | M2 | S |
| R-PUB-06 | A HTTP | Publishing and withdrawal are idempotent per actor and key for 24 h; reuse with other content returns 409 | T05 | M2 | S |
| R-PUB-07 | A HTTP | A stale edit returns 412 and an invalid schedule returns 422 | T05 | M2 | S |
| R-PUB-08 | A Sync 1 | Publication and outbox entry commit together; compilation is serialized per screen from current publishable revisions | T05 | M2 | S |
| R-PUB-09 | A Sync 1, ADR 0002 | Leases last 96 h and renew at 84 h remaining; an item ends no later than its rights | CI | M2 | S |
| R-PUB-10 | D Journey 4 | Status per screen is pending, downloaded, active, expired or failed; only the player confirms activation | T05 | M2 | S |
| R-PUB-11 | D Journey 5 | Withdrawal stays pending until the replacement activates; the console warns about disconnected screens | T05 | M2 | S |
| R-PUB-12 | T T05 | **(not)** Screens that were not targeted do not change | T05 | M2 | S |
| R-PUB-13 | A Persistence, ADR 0006 | Revisions are immutable; campaigns need approval of the exact revision by the signed-in administrator; **(not)** no unapproved creative reaches a manifest | CI, T05 | M2 | S |
| R-PUB-14 | R M2 exit | A venue editor publishes, corrects and withdraws a notice alone on one of two devices | Exit | M2 | S H X |
| R-MEDIA-01 | A Persistence, ADR 0013 | Uploads enter quarantine and are inspected without network access and within resource limits; limit 100 MiB, enforced at upload | CI | M2 | S |
| R-MEDIA-02 | A Persistence | Media becomes JPEG, PNG or silent H.264 yuv420p up to 1080p30; malformed, unsupported or expired sources are rejected | CI | M2 | S |
| R-MEDIA-03 | A Persistence | Orphaned uploads are deleted after 24 h; published objects stay for the offline window | CI | M2 | S |
| R-MEDIA-04 | A HTTP | Downloads need membership in an authorized manifest and use short-lived URLs from private storage | T04 | M2 | S |
| R-MEDIA-05 | A Persistence | **(not)** Only ready assets with current rights can be published | CI | M2 | S |

## Synchronization and operations

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-SYNC-01 | A Sync 2 | Players poll every 30 s with jitter, back off to 5 min and poll at once when the network returns | CI, T09 | M2 | S |
| R-SYNC-02 | A Sync 2 | Only changed content is fetched; an unchanged manifest returns 304 | CI | M2 | S |
| R-SYNC-03 | A Sync 3 | Downloads resume with Range on a stable object version and restart if it changed | T06 | M2 | S |
| R-SYNC-04 | T T06 | **(not)** An older manifest, wrong binding or invalid signature is rejected | T06 | M2 | S |
| R-SYNC-05 | A HTTP | Events upload in batches of up to 100 with per-item results, retry until acknowledged and deduplicate at ingestion | T11, CI | M2 | S |
| R-SYNC-06 | A HTTP | Heartbeats report generations, renderer progress, clock, disk, temperature, queued events and errors every 60 s | CI | M2 | S H |
| R-SYNC-07 | ADR 0008 | Events lost with a revoked device mark reporting incomplete and are never charged | CI | M2 | S |
| R-OPS-01 | S Production | Contact is stale after three missed heartbeats; intermittent sites alert after their agreed gap | CI | M2 | S |
| R-OPS-02 | S Production | Stalled rendering, low storage, thermal throttling and repeated failure raise alerts with a response guide | CI | M2 | S |
| R-OPS-03 | S Production, T T07 | Encrypted daily backups and object versions restore in isolation with at most 24 h loss and 4 h recovery; players accept the next generation and reporting for the lost window is marked incomplete | T07 | M2 | S X |
| R-OPS-04 | S Production, T T07 | A failed update returns to the prior signed build, which reads current state | T07 | M2 | S H |
| R-OPS-05 | S Production | Software releases are signed, immutable and separate from content | T07 | M2 | S |
| R-OPS-06 | S Production | Database migrations are backward compatible and tested in CI | CI, T07 | M2 | S |
| R-OPS-07 | S Production | Retention and offboarding revoke access, remove schedules, purge eligible records and report what is kept | CI | M2 | S X |
| R-OPS-08 | S Lab | A documented development stack starts PostgreSQL, object storage and a test OIDC issuer with two seeded organizations | CI | M2 | S |
| R-OPS-09 | S Production | Staging and production use separate identities, databases, buckets and keys | Deployed check | M2 | S X |
| R-OPS-10 | O Definition of done | A new operator can install, configure, update, monitor, restore and troubleshoot from the documentation | Audit | M5 | S |
| R-OPS-11 | O Cross-cutting | **(not)** No demo credentials, dummy success, hidden skipped test or unlabeled simulator in production paths | Review | All | S |
| R-OPS-12 | S Production | CI runs formatting, types, unit, migration and contract tests on every pull request | CI | M0, M2 | S |
| R-OPS-13 | S Production | An isolated restore is practiced every quarter with recovery time and discrepancies recorded | Procedure rehearsed in CI, dated record | M2 | S X |

## Connected content and pilot

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-FEED-01 | D Data | Weather, headlines and market data refresh within 30, 15 and 5 min and hide after 2 h, 2 h and 15 min source age, or sooner if the provider requires | T08 | M3 | S |
| R-FEED-02 | D Data, ADR 0012 | Attribution, provider observation time, currency, exchange and delay are shown; **(not)** fetch time never replaces observation time and data is never described as live | T08 | M3 | S |
| R-FEED-03 | T T08 | Timeout, malformed data, quota exhaustion and rights expiry hide the widget on time while notices continue | T08 | M3 | S |
| R-FEED-04 | D Data | **(not)** A source without a recorded licence cannot be enabled | CI, T08 | M3 | S X |
| R-FEED-05 | A Sync 2 | A feed change does not download video again or restart playback | CI | M3 | S |
| R-FEED-06 | D Portrait | Headlines do not move and price direction is written in words | CI, A11Y | M3 | S |
| R-PILOT-01 | T T09 | On a stable connection, p95 activation of 100 text publications is at most 60 s | T09 | M3 | S F |
| R-PILOT-02 | T T09 | Twenty cabin trips including basements meet the agreed site deadline, with gaps recorded | T09 | M3 | F |
| R-PILOT-03 | T T10 | At least 99.5% of scheduled seconds over 30 days have confirmed progress on each screen | T10 | M3 | S F |
| R-PILOT-04 | R M3 | The lobby runs for seven stable days before an authorized cabin installation | Exit | M3 | F X |
| R-PILOT-05 | R M3 | An advertiser trial has venue approval; support time, complaints, data use and replacement cost are recorded weekly | Exit | M3 | F X |
| R-PILOT-06 | R M3 exit | Venue sign-off, a support plan and a paid rollout decision are recorded | Exit | M3 | X |
| R-PILOT-07 | S Survey | **(not)** Installation is approved, never connects to elevator controls and is open only to authorized maintainers | Exit | M3 | F X |
| R-PILOT-08 | S Survey | **(not)** The venue network allows only outbound HTTPS, trusted DNS and time service, and blocks inbound management | Site check | M3 | S F |
| R-PILOT-09 | S Survey | Commissioning pairs the device, confirms fingerprint and label, publishes a test notice and witnesses recovery after disconnection; the accepted configuration and removal procedure are recorded | Exit | M3 | S F |
| R-PILOT-10 | R M3 | Contact gaps are compared with required delivery times; if they are too long, connectivity is changed or the service is limited to scheduled content | T09, Exit | M3 | S F X |

## Commercial operations

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-COM-01 | D Access | Advertisers submit creatives and see aggregate results for their own campaigns only | CI, T04 repeat | M4 | S |
| R-COM-02 | R M4 | Venue category restrictions are enforced before approval and publication | CI | M4 | S |
| R-COM-03 | D Scheduling, ADR 0009 | At least half of the media time in each scheduled hour stays with the venue; bookings above capacity are rejected, also under concurrency | CI | M4 | S |
| R-COM-04 | D Scheduling | House media fills gaps; interruptions are reported separately and **(not)** never charged | T11 | M4 | S |
| R-COM-05 | D Data | A QR code with a short readable URL opens a reviewed HTTPS destination through an opaque campaign ID; **(not)** expired links and arbitrary redirects fail | T11 | M4 | S |
| R-COM-06 | D Data | Scans are counted in aggregate without fingerprinting; codes scan from inside the cabin | CI, site check | M4 | S F |
| R-COM-07 | R M4 | Subscription, rental and media contracts are separate; money is minor units with currency | CI, T11 | M4 | S |
| R-COM-08 | R M4 | Settlement references are unique and refunds reconcile before revenue sharing | CI | M4 | S |
| R-COM-09 | R M4 | Statements list eligible plays, interruptions, outages and missing evidence, and match the contract | T11 | M4 | S |
| R-COM-10 | T T11 | **(not)** A batch uploaded twice creates no duplicate play or charge | T11 | M4 | S |
| R-COM-11 | R M4 exit | One full real billing cycle reconciles and contribution per venue is computed | Exit | M4 | S X |
| R-COM-12 | O M4 | **(not)** Reports do not equate renderer activity, a lit panel, scans or human attention | Review | M4 | S |

## Expansion

| ID | Source | Requirement | Acceptance | M | Evidence |
| --- | --- | --- | --- | --- | --- |
| R-FLEET-01 | R M5, D Portrait | A landscape template has its own preview and must be enabled per screen | CI | M5 | S H |
| R-FLEET-02 | R M5 | A regional administrator manages only assigned venues | CI, T04 repeat | M5 | S |
| R-FLEET-03 | R M5 | An organization can export its own data and nothing else | T04 repeat | M5 | S |
| R-FLEET-04 | S Production | Releases go to a lab device, one pilot device for 24 h, then batches; they stop on repeated crashes or playback regression | T12 | M5 | S H |
| R-FLEET-05 | T T12 | 1,000 simulated players run for one hour with manifest p95 below 500 ms and under 1% server errors | T12 | M5 | S |
| R-FLEET-06 | T T12 | The backlog drains within 10 min of a simultaneous reconnect; rollback keeps tenant isolation | T12 | M5 | S |
| R-FLEET-07 | R M5 exit | A second-vertical pilot uses the same player | Exit | M5 | F X |
| R-FLEET-08 | R M5 | **(not)** Geographic buying, payment automation and programmatic sales stay out until their gates pass; clinical records, elevator controls and safety alerts stay out permanently | Review | M5 | X |
