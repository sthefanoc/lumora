# Installation and operations

This is the provisioning plan. The [player operator guide](player-operations.md) covers the image of the player and the setup of a device, and the [development guide](development.md#development-services) the development services. Other setup scripts do not exist yet.

## Lab baseline

- Use a Raspberry Pi 4 with 4 GB RAM, rated 5.1 V / 3 A supply, 64 GB high-endurance storage, ventilated enclosure, battery-backed RTC, micro-HDMI cable and 21.5–24 inch portrait-rated Full HD monitor with automatic power recovery. Keep a spare imaged device.
- Pin a supported Raspberry Pi OS 64-bit desktop image, Chromium version and Node.js LTS in the build manifest. Verify OS checksums. Configure portrait rotation, automatic graphical login for an unprivileged kiosk user, disabled screen blanking, time synchronization and bounded logs.
- Start the agent with systemd before the kiosk. Wait for local readiness independently of internet access. Restart stalled rendering after 30 seconds without progress. After three failures in five minutes enter fallback and alert support. Enable hardware watchdog recovery for OS hangs.
- For development, provision PostgreSQL, S3-compatible storage and a test OIDC issuer in isolated containers. Apply migrations, seed two unrelated organizations and use synthetic feeds. Configure database URL, issuer, audience, bucket, endpoint and signing key references per environment. Never commit secret values or bake device identity into an image.
- Run API, worker, console and player against the same v1 fixtures. Validate the clock, pairing, offline boot and digest cache before imaging more units.

## Site survey and commissioning

Record venue ID, installer, screen serial, photographs of mounting points without people, power source, signal measurements by floor, outage duration, update deadline and support contacts.

| Option | Choose when | Verify |
| --- | --- | --- |
| Approved traveling cable data path | Compatible spare infrastructure exists | Maintainer confirms isolation and flex rating |
| Dedicated shaft bridge | No wired path and clear radio path | Authorized installer validates alignment through full travel |
| Cellular router | Independent service is required | Test basements, carrier coverage and data limits |
| Lobby Wi-Fi synchronization | Delayed updates are acceptable | Measure usable bytes per stop and maximum contact gap |

For example, 10 seconds at 4 Mbit/s yields at most 5 MB before overhead. A 20 MB clip needs at least four such contacts. Confirm resumable delivery under real conditions.

Obtain written building and elevator maintainer approval. Have qualified professionals assess applicable local rules, engineering responsibility, load, clearances, fire requirements, protected power and mounting. Only authorized maintainers may access the shaft, cabin roof or traveling cable. Keep controls, alarms, signage and emergency equipment unobstructed. Never connect to elevator control systems.

Use an isolated network with outbound HTTPS, trusted DNS and time service only. Block inbound management from venue networks. Pair the device, confirm its fingerprint and screen label, publish a test notice, disconnect networking and witness recovery. Record the accepted configuration and removal procedure.

## Production operations

Separate staging and production identities, databases, buckets and keys. CI should run formatting, type checks, unit tests, migrations and contract tests on every PR. Release signed immutable builds to a lab device, then one pilot device for 24 hours before expanding in batches. Stop on repeated crashes or playback regression. Restore the prior signed build and use backward-compatible database migrations.

| Signal | Response |
| --- | --- |
| Missing three one-minute heartbeats | Mark contact stale. For intermittent sites alert after the agreed maximum gap. Check router and last activation before dispatch. |
| Heartbeats continue but frame progress stops | Restart renderer, isolate failing media and publish a corrected generation. |
| Low storage or thermal throttling | Pause new downloads, inspect cache references and arrange ventilation or storage service. |
| Lost device | Revoke binding, invalidate access, record offline exposure window and pair replacement with fresh keys. Its unsent playback events are lost and reporting is marked incomplete. |
| Provider outage | Back off, hide expired widgets and retain local notices. |
| Cloud outage | Preserve cached playback. Restore database and object versions with compilation paused, advance generation counters, repeat revocations, withdrawals and deletions from the lost window and reconcile event queues before reopening writes. See [decision 0003](decisions/0003-generations-renewal-and-restore.md). |

Target 24-hour maximum data loss and four-hour service recovery for the pilot. Encrypt daily backups, enable object versioning and practice isolated restores quarterly. Record recovery times and discrepancies.

Before launch, document LGPD responsibilities, processing purposes, vendor agreements and deletion requests. Proposed retention is 30 days for diagnostics and backups, 90 days for raw playback and 12 months for audit history, subject to legal and contractual review. Redact tokens and notice text from logs. Disable screenshots by default. On offboarding revoke access, remove schedules, recover and wipe hardware, purge eligible records and document any mandatory retention.
