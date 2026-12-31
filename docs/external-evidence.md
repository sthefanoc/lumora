# External evidence register

This register lists every gate that software work cannot satisfy. All entries are **OPEN** and no evidence has been collected. An entry closes only with a dated record from the named supplier. Simulated results do not close it. Keep personal data, contracts and photographs outside the repository and link to their controlled location.

## What software can verify

| Case | Software coverage | Remaining evidence |
| --- | --- | --- |
| T01 | **Partial.** Boot order, clock trust and slate logic are simulated on Linux. | Ten valid and ten untrusted cold boots per language on the Pi, with 60 s startup measured (E-M1-02) |
| T02 | **Partial.** Schedule, priority and expiry run under an injected clock. | 72 h physical disconnection per language on the Pi (E-M1-03) |
| T03 | **Partial.** Process kill at each stage, corrupt digest, full disk and decoder failure are injected. | Physical power interruption on a lab spare, per language (E-M1-04) |
| T04 | **Full**, with synthetic tenants and a simulated device | None for the case |
| T05 | **Full**, including 16 language combinations with simulated players | None for the case. The M2 exit needs E-M2-01. |
| T06 | **Full**, with a controlled network fault proxy | None for the case. T09 measures the cabin. |
| T07 | **Partial.** Restore and failed update are rehearsed in containers. | Timed restore of the deployed environment (E-M2-03) and failed update on a Pi (E-M2-04) |
| T08 | **Full**, with simulated provider faults | None for the case. Each real provider needs E-M3-01. |
| T09 | **Partial.** 100 publications are timed on a simulated stable network. | The same measurement at the lobby, and 20 cabin trips (E-M3-05) |
| T10 | **None.** Software can only test the calculation. | 30 days of field observation (E-M3-06) |
| T11 | **Full**, with a synthetic contract | None for the case. The M4 exit needs E-M4-02. |
| T12 | **Full** with simulated players, valid for the recorded environment size | None for the case. The M5 exit needs E-M5-01. |
| Languages, M1 | **Partial.** All four languages run in simulation. | T01–T03 on the Pi in each language |
| Languages, M2 | **Full**, all 16 combinations | None |
| Accessibility | **Full** for measured styles, automated scans and keyboard checks | Reading distance at the site (E-M3-09) |

## M0 — Discovery and site readiness

| ID | Evidence | Supplier | Unblocks when | Blocks |
| --- | --- | --- | --- | --- |
| E-M0-01 | Two property manager and three advertiser interviews | Product lead and participants | Five dated records follow the [interview guide](field/interview-guide.md) | M0 |
| E-M0-02 | One lobby and one cabin selected and surveyed | Field lead, venue manager, elevator maintainer | The [site survey](field/site-survey.md) is complete for both | M0, M3; T09 |
| E-M0-03 | Equipment quotes and approved cost ceiling | Suppliers, owner | Dated quotes are entered in the [cost model](field/cost-model.md) and the owner approves a ceiling | M0; hardware purchase |
| E-M0-04 | Approved pilot brief | Owner and venue manager | The [pilot brief](field/pilot-brief.md) is signed | M0 |
| E-M0-05 | Rights-cleared sample assets | Asset owners; project owner for project-made assets | Each file in the [asset register](field/asset-register.md) has a source, licence and approval | M0 |
| E-M0-06 | Named maintenance contact | Venue manager and maintenance company | The contact confirms the role; details are held privately | M0 |
| E-M0-07 | Lab inventory defined | Owner or lab operator | The [lab inventory](field/lab-inventory.md) names each item, model and source, and states which are in hand | M0 |
| E-M0-08 | Default branch and protection confirmed | Repository administrator | The effective settings for `staging` and `production` are recorded | M0 promotion and every later one |

## M1 — Standalone player

| ID | Evidence | Supplier | Unblocks when | Blocks |
| --- | --- | --- | --- | --- |
| E-M1-00 | Lab equipment in hand | Owner or lab operator | Every inventory item is physically checked | M1; T01–T03, T07 |
| E-M1-01 | Candidate image runs on the baseline Pi, monitor and RTC | Lab operator | Hardware decoding, temperature, rotation and watchdog recovery are recorded for the exact build | M1 |
| E-M1-02 | T01 on the Pi in four languages | Lab operator | Every run passes and is recorded | M1; T01 |
| E-M1-03 | T02 on the Pi in four languages | Lab operator | Each language completes 72 h disconnected and the expiry checks | M1; T02 |
| E-M1-04 | T03 on a lab spare in four languages | Lab operator | Power is cut during download, rename and commit, and every restart is valid | M1; T03 |

### White page at a cold start

Open item of E-M1-02. Chromium can stay on a white page after a very slow first start, until the supervisor restarts it 30 seconds later. The page covers the slate in that time.

- **Seen** — In three cold starts of the image under emulation, not on a Raspberry Pi. In each, Chromium logged that its network service had been terminated.
- **Reproduction** — In the PR #37 review the network service of Chromium was ended during its first start on Linux. Chromium never requested the page and was restarted after 30.6 seconds. The second start worked. What ends the service during a slow start is not proven.
- **Evidence needed** — The time of each T01 start on the Raspberry Pi and the number of `no-progress` lines. The [result sheet](player-test-kit.md#result-sheet) has both fields. One such line fails T01.
- **Decision to make** — Whether a page that never contacted the agent gets a shorter limit than 30 seconds, and which. It needs the measured times: with a limit that is too short, a slow player would end in the fallback.

## M2 — Managed MVP

| ID | Evidence | Supplier | Unblocks when | Blocks |
| --- | --- | --- | --- | --- |
| E-M2-01 | A venue editor publishes, corrects and withdraws a notice alone on one of two Pi devices | Venue editor, lab operator | An observer records the session without helping | M2 |
| E-M2-02 | Hosting accounts, domain, TLS, managed secrets, object storage and an OIDC issuer with MFA; approved spending | Owner | Separate staging and production environments exist and the deployed checks pass | M2 deployment; E-M2-01, E-M2-03, M3 |
| E-M2-03 | Restore of the deployed environment | Operator with E-M2-02 | A timed isolated restore shows at most 24 h loss and 4 h recovery | M2; T07. Afterwards repeat every quarter. |
| E-M2-04 | Failed software update on a Pi | Lab operator | The prior signed build returns and reads current state | M2; T07 |
| E-M2-05 | LGPD responsibilities, purposes, retention, vendor agreements and deletion process | Owner and qualified counsel | A written review is approved | Launch at a venue, M3 |

## M3 — Connected content and field pilot

| ID | Evidence | Supplier | Unblocks when | Blocks |
| --- | --- | --- | --- | --- |
| E-M3-01 | Separate licences for weather, headlines, FX, and equities and indices, covering public display, caching, geography, attribution and deletion | Data providers, owner | Terms and credentials are recorded and the real feed is checked. A source without a licence stays off. | Each source; M3 connected content |
| E-M3-02 | Lobby installation approval and commissioning | Venue, qualified installer | The survey, approvals, network isolation check, witnessed offline recovery, accepted configuration and removal procedure are recorded | M3; T09, T10 |
| E-M3-03 | Seven stable lobby days | Field lead | Seven consecutive days are recorded without an unresolved fault | Cabin installation |
| E-M3-04 | Cabin installation approval | Building, elevator maintainer, qualified professionals | Written approval covers data path, power, load, fire rules and mounting | Cabin; T09, T10 |
| E-M3-05 | T09 field measurements and the agreed site deadline | Field lead, venue | 100 lobby publications and 20 full trips meet the pass conditions | M3; T09 |
| E-M3-06 | Thirty days of scheduled service and on-site checks | Field lead, venue | Each screen reaches 99.5% with no unresolved safety fault | M3; T10 |
| E-M3-07 | Supervised advertiser trial | Advertiser, venue | Creative and venue approval are recorded, with weekly support, complaint, data and cost figures | M3 |
| E-M3-08 | Venue sign-off, support plan and paid rollout decision | Venue, owner | All three are dated and signed | M3 |
| E-M3-09 | Reading distance check at the installed screens | Field lead | Text is legible from the farthest standing position | M3 |
| E-M3-10 | Contact gap decision | Field lead, venue, owner | Measured gaps are compared with required delivery times, and the parties keep the service, change connectivity or limit it to scheduled content | M3 |

## M4 — Commercial operations

| ID | Evidence | Supplier | Unblocks when | Blocks |
| --- | --- | --- | --- | --- |
| E-M4-01 | Signed contracts, tax treatment, revenue share and settlement method | Owner, venue, advertisers, accountant | Terms are approved and entered as contracts | First real charge; E-M4-02 |
| E-M4-02 | One full real billing cycle | Owner, accountant | Collections, refunds and statements reconcile with no unexplained difference | M4 |
| E-M4-03 | Monthly contribution and payback per venue | Owner | Real costs are entered; pricing is reviewed if contribution is not positive | M4 |
| E-M4-04 | QR scan inside the cabin | Field lead | The displayed code opens the reviewed destination from normal standing positions | QR use in the cabin |

## M5 — Multi-venue expansion

| ID | Evidence | Supplier | Unblocks when | Blocks |
| --- | --- | --- | --- | --- |
| E-M5-01 | Second-vertical pilot, such as a gym | Owner, new venue | The agreed pilot completes with the unmodified player | M5 |
| E-M5-02 | Staged update and rollback on physical devices | Lab operator, field lead | Lab, 24 h pilot and batch steps are recorded | M5 fleet rollout |
| E-M5-03 | Landscape template on a physical display | Lab operator | Layout and legibility are recorded | Landscape use at a venue |
| E-M5-04 | Demand, inventory accuracy and privacy review for geographic buying, payment automation or programmatic sales | Owner, counsel | The owner approves a new scope | Those features only; not M5 |

## Order of work

Request E-M0-03, E-M1-00 and E-M2-02 first. Hardware unblocks T01–T03 and T07, and hosting unblocks the M2 exit. Building approvals and data licences depend on third parties, so start E-M3-01 and E-M3-04 early. The field sequence takes at least 37 days if the cabin starts right after seven stable lobby days and then completes 30 days.
