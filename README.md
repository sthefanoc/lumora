# Lumora

Lumora is a proposed digital signage platform for venues with intermittent connectivity. A property manager publishes a maintenance notice once. Each assigned screen downloads it when connected, displays it alongside approved media and removes it on schedule even inside a disconnected elevator.

**Status** — Specification only. No application, deployment or hardware qualification is included. Numbers below and in linked documents are proposed acceptance targets, not measured results.

## Reading guide

1. [Product and display behavior](docs/design.md) defines who can publish what and what viewers see.
2. [Architecture and contracts](docs/architecture.md) defines storage, APIs, synchronization and security.
3. [Delivery roadmap](docs/roadmap.md) breaks the work into independently verifiable milestones.
4. [Installation and operations](docs/setup.md) covers the lab, field deployment and recovery.
5. [Acceptance tests](docs/testing.md) lists the evidence needed for release.
6. [Development](docs/development.md) covers local setup and the checks run in CI.
7. [API and database](docs/api.md) covers configuration, errors, access rules and migrations. [Device API](docs/device-api.md) covers pairing, delivery and reports. [Background worker](docs/worker.md) covers uploads and the media sandbox. [Management console](docs/console.md) covers its pages, sign-in and configuration.

Start with one lobby and one elevator at a Brazilian condominium. Use the same venue and screen model for gyms, clinics, retailers and offices. Validate managed subscriptions, equipment rental and local advertising separately before funding self-service sales.

Follow [repository instructions](AGENTS.md). Keep source, examples and documentation in English. Localize the deployed interface and display content for each venue.
