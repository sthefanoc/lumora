# Development

## Set up

Use the Node.js version in `.node-version` and the pnpm version in the `packageManager` field of `package.json`. Corepack, bundled with Node.js 22, selects and verifies that pnpm version.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` is the same command the `check` job runs on every pull request and push to `staging` and `production`. It stops at the first failing step.

| Command | Validates |
| --- | --- |
| `pnpm format:check` | Prettier formatting of code and configuration. Run `pnpm format` to fix. |
| `pnpm lint` | ESLint with type-aware rules. Warnings fail. |
| `pnpm typecheck` | Strict TypeScript for the root tooling and every workspace package. |
| `pnpm test` | Vitest unit tests, including the manifest example in [the architecture](architecture.md#example-decoded-manifest-payload). |
| `pnpm docs:check` | Relative links, heading anchors and `json` code blocks in every Markdown file. External URLs are not fetched. |

## Workspace

Applications go in `apps/` and shared code in `packages/`, as described in [the architecture](architecture.md#system-boundary). Create one only when it has real content. Each needs:

- a `package.json` with a `typecheck` script,
- a `tsconfig.json` that extends `tsconfig.base.json`,
- tests named `*.test.ts` under `src/`.

`@lumora/contracts` holds the versioned schemas shared by the API, worker, agent and renderer. TypeScript types are inferred from the schemas, so the two cannot diverge. It exports TypeScript source and has no build step.

Pin dependencies to exact versions and commit the lockfile. TypeScript stays on 6.0 until typescript-eslint supports a newer release. Pin GitHub Actions by commit SHA with the version in a comment.

## Known broken links

`AGENTS.md` preserves another project's instructions verbatim, including links to files that do not exist here. `tools/check-docs.ts` lists those exact links as exceptions. An entry that is no longer needed fails the check, so remove it when its target is added.
