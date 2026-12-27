# Delivery roadmap

Each milestone depends on the previous exit decision. Estimates assume one full-time engineer with access to operations and venue staff. Procurement, licensing and installer lead times are additional. Record evidence from the [test sheet](testing.md) against the exact build. The owner decides whether to proceed. The [plan](plan.md) splits this work into tasks, the [requirements matrix](requirements.md) traces it to tests and the [external evidence register](external-evidence.md) lists gates that software cannot close.

## M0 — Discovery and site readiness (one week)

- Product lead interviews two property managers and three local advertisers. Record notice frequency, approval needs, willingness to pay and prohibited categories.
- Field lead selects one lobby and one cabin, obtains equipment quotes and records connectivity, power, mounting and maintenance constraints.
- Engineering defines the fixture playlist, API schema, CI check and lab inventory. Confirm branch defaults and protection before promotion.

Exit with an approved pilot brief, site survey, cost ceiling, rights-cleared sample assets and a named maintenance contact. Defer cabin work if approval is outstanding.

## M1 — Standalone player (one to two weeks)

- Build a reproducible Pi image, kiosk supervisor, local fixture importer and neutral fallback.
- Implement portrait playback, schedule boundaries, trusted time, event journal and atomic cache changes.
- Measure hardware decoding, thermal behavior and recovery after loss of power.

Exit after T01–T03 pass on the target hardware. A laptop demo alone cannot qualify the player.

## M2 — Managed MVP (three to five weeks)

- Deliver organizations, memberships, venues, screens, one-time pairing and credential revocation.
- Add uploads, notice editor, shared preview, approvals, publication jobs, signed manifests and status dashboard.
- Build tenant isolation tests, health alerts, audit history and backup restoration. Use house media for the first deployment.

Exit after T04–T07 pass. A venue editor must independently publish, correct and withdraw a notice on one of two devices.

## M3 — Connected content and field pilot (30–60 days)

- Enable individually licensed weather, headlines, FX and stock feeds. Launch the lobby first. Observe seven stable days before authorized cabin installation.
- Compare contact gaps with required notice delivery times. Switch connectivity or limit the service to scheduled content if delays exceed requirements.
- Run a supervised advertiser trial with explicit venue approval. Track support time, complaints, data usage and replacement costs weekly.

Exit after T08–T10 pass and at least 30 days of field evidence are available. Obtain venue sign-off, a support plan and a documented decision on paid rollout.

## M4 — Commercial operations (three to six weeks)

- Add advertiser accounts, category restrictions, inventory reservations, campaign approval, QR redirects, exports and reconciliation.
- Model subscription, rental and media contracts separately. Store money in minor units with currency. Require a unique settlement reference and reconcile refunds before revenue sharing.
- Produce an invoice-ready statement with eligible plays, interruptions, outages and missing evidence. Start with manual settlement.

Exit after T11 passes and a full billing cycle reconciles. Compute monthly contribution per venue as collected revenue less taxes, commissions, host share, connectivity, energy, support, licensing and hosting. Divide installed cost by positive contribution for simple payback in months. Revisit pricing if contribution is nonpositive.

## M5 — Multi-venue expansion (estimate after pilot)

- Add landscape templates, delegated regional administration, fleet updates, tenant exports and a second vertical such as gyms.
- Benchmark 1,000 simulated screens. At 30-second polling and 60-second heartbeats expect roughly 50 requests per second before media, events and retries.
- Gate geographic buying, payment automation and programmatic integrations on inventory accuracy, privacy review and demonstrated demand.

Exit after T12 and a second-vertical pilot without a fork of the player. Keep clinical records, elevator controls and safety-critical alerts outside the platform.
