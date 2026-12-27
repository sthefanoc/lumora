# Development

## Set up

Use the Node.js version in `.node-version` and the pnpm version in the `packageManager` field of `package.json`. Corepack, bundled with Node.js 22, selects and verifies that pnpm version.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm dev:up
pnpm check
```

`pnpm dev:up` needs Docker with Compose. The tests need PostgreSQL 16, by default the one it starts. To use another server, set `LUMORA_TEST_DATABASE_URL` to the URL of a superuser. Each test file creates its own database and roles and removes them. Without a server the tests fail instead of being skipped.

`pnpm check` is the same command the `check` job runs on every pull request and push to `staging` and `production`. It stops at the first failing step.

| Command | Validates |
| --- | --- |
| `pnpm generate` | Creates the Prisma client from the schema. Run it after a change to the schema and before a single test. |
| `pnpm workspace:check` | Every directory in `apps/` and `packages/` has a `typecheck` script, and no test file has a name that Vitest would skip. |
| `pnpm format:check` | Prettier formatting of code and configuration. Run `pnpm format` to fix. |
| `pnpm lint` | ESLint with type-aware rules. Warnings fail. |
| `pnpm typecheck` | Strict TypeScript for the root tooling and every workspace package. |
| `pnpm test` | Vitest tests against real PostgreSQL, including the manifest example in [the architecture](architecture.md#example-decoded-manifest-payload). |
| `pnpm docs:check` | Relative links, heading anchors, reference links and `json` code blocks in every Markdown file. External URLs are not fetched. An undefined shortcut reference, a single bracketed label, is not detected because it is also ordinary text. |

## Development services

`pnpm dev:up` starts the services in containers, applies the migrations and seeds the unrelated organizations Aurora and Horizonte through the API. It is safe to repeat. All ports are open on loopback only, and the credentials in `deploy/dev` work nowhere else.

| Service | Address |
| --- | --- |
| PostgreSQL | `127.0.0.1:55432`, database `lumora` |
| S3-compatible storage | `http://localhost:59000`, private bucket `lumora-development` |
| Test OIDC issuer | `http://localhost:59080`, client `lumora-console-development` |
| API, after `pnpm dev:api` | `http://127.0.0.1:58080` |

- The issuer's sign-in page offers `operator`, and an `-administrator` and `-editor` for `aurora` and `horizonte`. It asks for no password. Tick the box to report MFA, which administrators and the operator need. `newcomer` has no membership, for testing invitations.
- Each organization has two venues with two screens each. The editor is assigned to the first venue.
- `pnpm dev:verify` signs in to the running stack and checks isolation and storage. CI runs it after `pnpm check`.
- `pnpm dev:down` stops the services and keeps their data. `pnpm dev:reset` also deletes it.

[API and database](api.md) describes the configuration, errors and migrations.

## Workspace

Applications go in `apps/` and shared code in `packages/`, as described in [the architecture](architecture.md#system-boundary). Create one only when it has real content. Each needs:

- a `package.json` with a `typecheck` script,
- a `tsconfig.json` that extends `tsconfig.base.json`,
- tests named `*.test.ts` or `*.test.tsx`, beside the code they cover. Vitest also collects `*.spec.*` and tests in other directories.

`@lumora/contracts` holds the versioned schemas shared by the API, worker, agent and renderer. TypeScript types are inferred from the schemas, so the two cannot diverge. It exports TypeScript source and has no build step. It also defines the [player loopback contract](player-loopback.md) and holds [signed manifest fixtures](../packages/contracts/fixtures/README.md).

`@lumora/signing` signs manifests and checks device signatures. The private manifest key comes from the caller, so no key is in the repository. The tests create their own.

Pin dependencies to exact versions and commit the lockfile. TypeScript stays on 6.0 until typescript-eslint supports a newer release. Pin GitHub Actions by commit SHA with the version in a comment.

## Known broken links

`AGENTS.md` preserves another project's instructions verbatim, including links to files that do not exist here. `tools/check-docs.ts` lists those exact links as exceptions. An entry that is no longer needed fails the check, so remove it when its target is added.
