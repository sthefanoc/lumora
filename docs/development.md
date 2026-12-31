# Development

## Set up

Use the Node.js version in `.node-version` and the pnpm version in the `packageManager` field of `package.json`. Corepack, bundled with Node.js 22, selects and verifies that pnpm version.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev:up
pnpm check
```

`pnpm dev:up` needs Docker with Compose. The tests need PostgreSQL 16, by default the one it starts. To use another server, set `LUMORA_TEST_DATABASE_URL` to the URL of a superuser. Each test file creates its own database and roles and removes them. Without a server the tests fail instead of being skipped. Tests of uploads also need S3-compatible storage, by default the one that `pnpm dev:up` starts. Set `LUMORA_TEST_STORAGE_ENDPOINT` to use another one with the same bucket, keys and [CORS rule](worker.md#configuration).

The worker and its tests need ffmpeg and bubblewrap on Linux with an x86-64 processor. Install them as described in [host requirements](worker.md#host-requirements), including the AppArmor profile on Ubuntu. The tests never run without the sandbox.

The browser tests need the Chromium build of the pinned Playwright version. Install it once:

```sh
pnpm --filter @lumora/renderer exec playwright install --with-deps --only-shell chromium
```

`pnpm check` is the same command the `check` job runs on every pull request and push to `staging` and `production`. It stops at the first failing step.

| Command | Validates |
| --- | --- |
| `pnpm generate` | Creates the Prisma client from the schema. Run it after a change to the schema and before a single test. |
| `pnpm workspace:check` | Every directory in `apps/`, `packages/` and `tests/` has a `typecheck` script, and no test file has a name that every test command would skip. |
| `pnpm format:check` | Prettier formatting of code and configuration. Run `pnpm format` to fix. |
| `pnpm lint` | ESLint with type-aware rules. Warnings fail. |
| `pnpm typecheck` | Strict TypeScript for the root tooling and every workspace package. |
| `pnpm test` | Vitest tests against real PostgreSQL, including the manifest example in [the architecture](architecture.md#example-decoded-manifest-payload). |
| `pnpm test:browser` | Playwright tests in headless Chromium: the built renderer, and the console with the real API and worker. |
| `pnpm docs:check` | Relative links, heading anchors, reference links and `json` code blocks in every Markdown file. External URLs are not fetched. An undefined shortcut reference, a single bracketed label, is not detected because it is also ordinary text. |

## Development services

`pnpm dev:up` starts the services in containers, applies the migrations and seeds the unrelated organizations Aurora and Horizonte through the API. It is safe to repeat. All ports are open on loopback only, and the credentials in `deploy/dev` work nowhere else.

| Service | Address |
| --- | --- |
| PostgreSQL | `127.0.0.1:55432`, database `lumora` |
| S3-compatible storage | `http://localhost:59000`, private bucket `lumora-development` |
| Test OIDC issuer | `http://localhost:59080`, client `lumora-console-development` |
| API, after `pnpm dev:api` | `http://127.0.0.1:58080` |
| Console, after `pnpm dev:console` | `http://localhost:5173` |
| Worker, after `pnpm dev:worker` | No address. It processes uploads and compiles schedules. |

- The issuer's sign-in page offers `operator`, and an `-administrator` and `-editor` for `aurora` and `horizonte`. It asks for no password. Tick the box to report MFA, which administrators and the operator need. `newcomer` has no membership, for testing invitations.
- Each organization has two venues with two screens each. The editor is assigned to the first venue.
- `pnpm dev:verify` signs in to the running stack and checks isolation, storage, one upload that a worker processes and one notice that reaches a simulated device. CI runs it after `pnpm check`.
- `pnpm dev:up` also creates a manifest key in `deploy/dev/keys`, which Git ignores. `manifest.json` has the public part for a player.
- `pnpm dev:down` stops the services and keeps their data. `pnpm dev:reset` also deletes it.

[API and database](api.md) describes the configuration, errors and migrations.

## Workspace

Applications go in `apps/` and shared code in `packages/`, as described in [the architecture](architecture.md#system-boundary). Create one only when it has real content. Each needs:

- a `package.json` with a `typecheck` script,
- a `tsconfig.json` that extends `tsconfig.base.json`,
- tests named `*.test.ts` or `*.test.tsx`, beside the code they cover. Vitest also collects `*.spec.*` and tests in other directories.

Browser tests are named `*.browser.spec.ts`. Vitest excludes them, and the package needs a `test:browser` script that runs them.

`@lumora/contracts` holds the versioned schemas shared by the API, worker, agent and renderer. TypeScript types are inferred from the schemas, so the two cannot diverge. It exports TypeScript source and has no build step. It also defines the [player loopback contract](player-loopback.md) and holds [signed manifest fixtures](../packages/contracts/fixtures/README.md).

| Package | Content |
| --- | --- |
| `@lumora/schedule` | The pure function that turns a manifest, an instant and a playback position into a display state. The agent, the server and the preview call it. |
| `@lumora/i18n` | Translations by area, and formatting of dates, numbers and currencies. A test rejects missing keys, plural forms and differing placeholders. |
| `@lumora/display` | The `portrait-v1` template as a React component. `@lumora/display/text` has the text overflow check without React, for the API. |
| `@lumora/renderer` | The page that the agent serves on the device. `pnpm --filter @lumora/renderer build` writes it to `apps/renderer/dist`. |
| `@lumora/signing` | Manifest signing and the check of device signatures. The private manifest key comes from the caller, so no key is in the repository. |
| `@lumora/storage` | Access to the private bucket, and upload and download URLs for one exact file. |
| `@lumora/worker` | Processes uploads and compiles schedules. Its [guide](worker.md) covers host requirements, isolation and the queue. |
| `@lumora/console` | The management console. Its [guide](console.md) covers sign-in, configuration and tests. |
| `@lumora/agent` | The offline player. Its [guide](player-agent.md) covers commands, configuration and storage. |
| `@lumora/device` | The programs around the agent on the Raspberry Pi, such as the supervisor, and the image build. The [operator guide](player-operations.md) covers both. |
| `@lumora/e2e` | End-to-end tests of the console with simulated devices |
| `@lumora/player-tests` | Simulated T01–T03 and the files for the runs on hardware. See the [test kit](player-test-kit.md). |

The last three are in `device/`, `tests/e2e` and `tests/player`. `pnpm simulate:player` runs the simulation, which takes minutes and is not part of `pnpm check`.

The browser tests of the renderer use a small fake agent and synthetic media. Neither is part of a build.

### Font

The template bundles Noto Sans 400 and 700 for Latin scripts from `@fontsource/noto-sans`, under the SIL Open Font License 1.1. The build puts the licence next to the renderer. Line breaks are calculated from the widths in `packages/display/src/font-widths.ts`. After a font update, run `pnpm --filter @lumora/display measure-font`. A test fails when the two differ.

Pin dependencies to exact versions and commit the lockfile. TypeScript stays on 6.0 until typescript-eslint supports a newer release. Pin GitHub Actions by commit SHA with the version in a comment.

## Known broken links

`AGENTS.md` preserves another project's instructions verbatim, including links to files that do not exist here. `tools/check-docs.ts` lists those exact links as exceptions. An entry that is no longer needed fails the check, so remove it when its target is added.
