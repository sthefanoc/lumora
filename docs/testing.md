# Acceptance test sheet

All cases are pending. For each run record build SHA, device image, fixture generation, network profile, timestamps, expected and observed behavior, redacted logs, tester and disposition. Use synthetic tenants A and B and an injected clock for boundary tests. Repeat hardware cases on the actual Pi.

| ID | Procedure | Pass condition |
| --- | --- | --- |
| T01 | Cold boot offline ten times with valid RTC, then remove valid time and repeat. | Local content appears within 60 seconds on every valid boot. Untrusted time shows only the neutral slate. |
| T02 | Start with a fresh 96-hour lease. Disconnect for 72 hours. Schedule overlapping priority notices and an expiring clip. Advance beyond lease expiry afterward. | Playback continues offline, priority resolves deterministically, expiry is enforced within one second and the expired lease yields the slate. |
| T03 | Interrupt staging during download, rename and commit on a lab spare. Inject a corrupt digest, full disk and decoder failure. | Each restart shows a complete verified set or fallback. No partial assets, reboot loop or silent failure. |
| T04 | Use A credentials to request B drafts, media, exports and device state. Repeat as an A editor for an A venue outside their assignment, and as an operator without a grant. Replay a pairing code and revoke an active binding. | No data crosses tenants or reaches an unassigned venue or operator. Reuse fails and all new requests with revoked credentials fail. |
| T05 | Publish to one of two screens, retry the same request, submit a stale edit, withdraw while offline and reconnect. | One revision, stale edit rejected, second screen unchanged, pending status visible until replacement activates. |
| T06 | Replay an older manifest, wrong binding and invalid signature. Interrupt a 20 MB transfer across short contacts. | Invalid updates rejected. Valid transfer resumes, verifies and activates once. |
| T07 | Restore backups in isolation and simulate a failed software update. | Recovery meets the four-hour and 24-hour objectives. Prior software reads current state. |
| T08 | Simulate feed timeout, malformed response, quota exhaustion and rights expiry. | Widgets disappear by deadline, attribution remains accurate and notices continue. |
| T09 | Measure 100 text publications on a stable connection and 20 full elevator trips including basement stops. | Connected p95 activation within 60 seconds. Record cabin contact gaps separately and meet the agreed site deadline. |
| T10 | Observe 30 days of scheduled service. Review local progress logs, on-site checks, thermal flags and support tickets. | At least 99.5% scheduled seconds have confirmed eligible renderer progress per screen. Count unknown time and unintended fallback as unavailable. No unresolved safety faults. |
| T11 | Complete ten plays, interrupt two additional plays, upload the batch twice and scan an expired QR link. | Exactly ten completed plays, two interruptions, no duplicate charges and no expired redirect. Verify statement totals against contract. |
| T12 | Simulate 1,000 players for one hour, a simultaneous reconnect and a staged rollback. | Steady-state manifest p95 below 500 ms, fewer than 1% server errors, backlog drains within ten minutes and rollback preserves tenant isolation. |

Renderer progress cannot prove a lit panel or human attention. Record physical observations separately. Block release on any cross-tenant access, unauthorized creative, unsafe installation or loss of expiry enforcement.

## Test inputs

These inputs make the cases repeatable. They do not change a pass condition. [Decision 0011](decisions/0011-acceptance-evidence-levels.md) defines which evidence each case needs.

| Case | Inputs |
| --- | --- |
| T02 | Reboot the player offline several times during the 72 hours. Record the offset between its clock and true time at the start and end. The maximum is 1 second at the start and 30 seconds after 72 hours. The [test kit](player-test-kit.md#t02-72-hours-e-m1-03) gives the reason. |
| T07 | Use the deployed pilot data or a seeded set of 2 organizations, 20 screens, 1 million playback events and 5 GiB of media, whichever is larger. Recovery time runs from the declared loss of database and storage until writes are open and a player activates a new generation. Data loss is the time between the last recovered commit and the declared loss. Include a player whose accepted generation is newer than the backup. |
| T09 | A stable connection has a round trip of at most 100 ms, packet loss of at most 1%, at least 10 Mbit/s down and no interruption during the run. Record the measurements. Time each publication from the 202 response to the player's activation commit, with both clocks synchronized. The site deadline is the value agreed in the pilot brief before the trips. Without it the case cannot pass. |
| T11 | Use a synthetic media contract at BRL 1.50 for each completed play, a 20% venue share and no tax. The expected statement is BRL 15.00 gross, BRL 3.00 venue share and zero for the two interruptions. |
| T12 | Run all services on at most 4 vCPU and 16 GB of memory, or on the deployed size, and record it. Use 10 organizations with 100 players each. Every player polls every 30 seconds, sends a heartbeat every 60 seconds and uploads 6 playback events per minute. Publish 10 text notices per minute. Measure latency at the client. Before the reconnect, keep all players offline with one hour of queued events, then connect them within five seconds. Backlog is pending jobs, unacknowledged events and players below their latest generation. Record any rate limit raised for the load generator's address. |

## Mandatory accessibility checks

Run the player checks for M1 and the console checks for M2, in all four languages.

- **Player** — Measure every text style in the portrait template. Body text is at least 40 px at native resolution and contrast is at least 4.5:1. Urgency and price direction have words, not only color.
- **Console** — Run an automated WCAG 2.2 AA scan on every page. Complete sign-in, venue setup, pairing, notice publishing, correction and withdrawal with the keyboard only. Focus stays visible, and every control and error has a correct name for a screen reader.

An automated scan cannot prove full conformance. Record the manual checks separately. Block release for any failure.

## Mandatory language checks

Run T01–T03 in Portuguese, English, Spanish and French for M1. For M2 repeat T05 with each console language paired with each venue language (16 combinations). Verify that preferences survive restart, the preview matches the offline screen and changing the console language leaves published content unchanged.

Check accents, plurals, dates, prices, long labels, validation errors and screen reader labels. Block release for missing translations, exposed message keys, clipped text or an unintended language switch.
