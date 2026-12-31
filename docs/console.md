# Management console

`apps/console` is the web page where people manage venues, screens, media and publications. It is a React application without a server of its own for data: it calls the [API](api.md) with the token of the signed-in person. The API makes every access decision. The console only hides what a role cannot use.

## Pages

| Page | Who | Content |
| --- | --- | --- |
| Venues | Everyone in the organization. Editors see their assigned venues. | Notices, publications and screens of each venue |
| Venue settings | Administrator | Names, time zone, language of the screens, operating hours and logo |
| Screens | Administrator. Editors read. | Placement, groups, pairing, replacement and revocation |
| Notices | Administrator and editor | Drafts, preview, publishing, correction |
| Publications | Administrator and editor | Status by screen, warnings about disconnected screens, withdrawal |
| Campaigns | Administrator. Editors read what is published in their venues. | Media, period, approval or rejection, publishing |
| Media | Administrator | Upload, processing state, usage rights |
| Members | Administrator | Invitations, roles, assigned venues, support access |
| History | Administrator | Audit entries with filters, and a CSV download |
| Platform operations | Operator | Organizations, first invitations and device health, without tenant content |

An operator with an open access grant reads the pages of that organization and sees no action.

## Publishing

1. A draft has a preview. It composes the schedule of one screen from what is published and the draft, evaluates it with `@lumora/schedule` and draws it with `@lumora/display`, like the player. It uses the venue's language and a chosen local time of the venue. Clips stand still, and live data is not included.
2. The review lists the exact screens, those that are disconnected, other content in the same period and screens that a correction removes. A changed group needs a new confirmation.
3. The confirmation sends the same request with the same idempotency key until an answer arrives, so nothing is published twice.
4. The status page reads the state again every few seconds. "Active" appears only after the device reported it.

Local times use the zone of the venue, and those of campaigns, media and people the zone of the browser. The zone is always shown. A time that happens twice when a clock goes back needs a choice between the two offsets. One that a clock skips is refused.

## Languages

The console language belongs to the person and is stored in their user record. The first use follows the browser, or Portuguese when it asks for none of the four languages. The language of a venue is a separate setting, and authored text is never translated. All texts are in `packages/i18n/src/console`. A test fails when a language lacks a text, when a code of the API has none, or when a text is no longer used.

## Sign-in

[Decision 0007](decisions/0007-human-sessions-and-tenant-access.md) sets the rules.

- The page uses the authorization code flow with PKCE. All tokens stay in memory. `sessionStorage` holds the state and verifier of a sign-in that is in progress, and a mark that the tab was signed in. `localStorage` holds only the language.
- A reload loses the tokens and signs in again through the session of the identity provider, without a question if that session is still open.
- An access token is renewed with a refresh token if the provider issues one. Otherwise, or when that fails, a dialog asks the person to sign in again in a new window. The page stays open and keeps everything typed. A different person in that window gets a new page instead.
- An administrator or operator without MFA is sent to a sign-in with MFA. This also happens right after an invitation.

## Configuration

`pnpm --filter @lumora/console build` writes the page to `apps/console/dist`. `node apps/console/server/main.ts` serves it. Invalid configuration stops the start and names the variables, never their values.

| Variable | Content |
| --- | --- |
| `LUMORA_ENV` | `development`, `staging` or `production` |
| `HOST`, `PORT` | Address of the server. The default port is 8080. Development listens on 127.0.0.1 only. |
| `OIDC_ISSUER` | The same issuer as in the API |
| `OIDC_CLIENT_ID` | A public client without a secret. Its redirect URI is `/callback` on the origin of the console. |
| `OIDC_SCOPE` | `openid` by default. Add `offline_access` only if the provider needs it for refresh tokens. It should rotate them. |
| `OIDC_MFA_ACR_VALUES` | `acr_values` that make the provider ask for MFA. When empty, the console asks for a new login instead. |
| `OIDC_ORIGINS` | Further origins of the provider, if its token endpoint is on another one |
| `STORAGE_ENDPOINT` | Origin of the object storage. Uploads and previews use it directly. |
| `API_PROXY_URL` | Development only |

The page must reach the API under `/v1` on its own origin, so the reverse proxy sends `/v1` to the API and everything else to this server. There is no CORS rule in the API. The bucket needs [one for uploads](worker.md#configuration). `CONSOLE_URL` of the API is the origin of the console.

Every answer has a content security policy that allows only the console's own scripts, styles and fonts, and connections to the API, the identity provider and the storage. It allows no inline script or style, no frame and no form target. An unknown address under `/v1` never answers with the page.

The styles isolate the preview from the console. Put console rules in `@layer console` and leave the template to `@lumora/display`.

## Tests

`pnpm --filter @lumora/e2e test:browser` runs Chromium against the built API, worker and console, with real PostgreSQL and storage and the test issuer. Each run creates its own database. It covers:

- the first publishing journey from an empty platform, T04 and T05 through the console, and T05 for all 16 combinations of console and venue language,
- the preview against the built player renderer: the same document and, apart from the rounding of rescaled pictures, the same pixels,
- the journey with the keyboard alone, with visible focus at each stop,
- WCAG 2.2 AA rules of axe on every page and dialog in four languages, and no sideways scrolling at 320 CSS pixels,
- sessions, the security policy, uploads, local times and language preferences.

The devices are **simulated**. `tests/e2e/src/device.ts` pairs, verifies manifests and reports like a player, but has no storage, clock check or lease. The tests of the agent cover those. Automated rules find only part of the accessibility problems, so a release also needs the manual checks in [the test plan](testing.md).

Set `E2E_PICTURES` to a directory to keep a picture of every page, and `E2E_LOGS` to see the output of the servers.
