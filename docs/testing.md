# Acceptance test sheet

All cases are pending. For each run record build SHA, device image, fixture generation, network profile, timestamps, expected and observed behavior, redacted logs, tester and disposition. Use synthetic tenants A and B and an injected clock for boundary tests. Repeat hardware cases on the actual Pi.

| ID | Procedure | Pass condition |
| --- | --- | --- |
| T01 | Cold boot offline ten times with valid RTC, then remove valid time and repeat. | Local content appears within 60 seconds on every valid boot. Untrusted time shows only the neutral slate. |
| T02 | Start with a fresh 96-hour lease. Disconnect for 72 hours. Schedule overlapping priority notices and an expiring clip. Advance beyond lease expiry afterward. | Playback continues offline, priority resolves deterministically, expiry is enforced within one second and the expired lease yields the slate. |
| T03 | Interrupt staging during download, rename and commit on a lab spare. Inject a corrupt digest, full disk and decoder failure. | Each restart shows a complete verified set or fallback. No partial assets, reboot loop or silent failure. |
| T04 | Use A credentials to request B drafts, media, exports and device state. Replay a pairing code and revoke an active binding. | No data crosses tenants. Reuse fails and all new requests with revoked credentials fail. |
| T05 | Publish to one of two screens, retry the same request, submit a stale edit, withdraw while offline and reconnect. | One revision, stale edit rejected, second screen unchanged, pending status visible until replacement activates. |
| T06 | Replay an older manifest, wrong binding and invalid signature. Interrupt a 20 MB transfer across short contacts. | Invalid updates rejected. Valid transfer resumes, verifies and activates once. |
| T07 | Restore backups in isolation and simulate a failed software update. | Recovery meets the four-hour and 24-hour objectives. Prior software reads current state. |
| T08 | Simulate feed timeout, malformed response, quota exhaustion and rights expiry. | Widgets disappear by deadline, attribution remains accurate and notices continue. |
| T09 | Measure 100 text publications on a stable connection and 20 full elevator trips including basement stops. | Connected p95 activation within 60 seconds. Record cabin contact gaps separately and meet the agreed site deadline. |
| T10 | Observe 30 days of scheduled service. Review local progress logs, on-site checks, thermal flags and support tickets. | At least 99.5% scheduled seconds have confirmed eligible renderer progress per screen. Count unknown time and unintended fallback as unavailable. No unresolved safety faults. |
| T11 | Complete ten plays, interrupt two additional plays, upload the batch twice and scan an expired QR link. | Exactly ten completed plays, two interruptions, no duplicate charges and no expired redirect. Verify statement totals against contract. |
| T12 | Simulate 1,000 players for one hour, a simultaneous reconnect and a staged rollback. | Steady-state manifest p95 below 500 ms, fewer than 1% server errors, backlog drains within ten minutes and rollback preserves tenant isolation. |

Renderer progress cannot prove a lit panel or human attention. Record physical observations separately. Block release on any cross-tenant access, unauthorized creative, unsafe installation or loss of expiry enforcement.

## Mandatory language checks

Run T01–T03 in Portuguese, English, Spanish and French for M1. For M2 repeat T05 with each console language paired with each venue language (16 combinations). Verify that preferences survive restart, the preview matches the offline screen and changing the console language leaves published content unchanged.

Check accents, plurals, dates, prices, long labels, validation errors and screen reader labels. Block release for missing translations, exposed message keys, clipped text or an unintended language switch.
