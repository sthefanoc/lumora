# Product and display behavior

## Access boundaries

| Actor | Allowed scope |
| --- | --- |
| Platform operator | Provision organizations, manage device health and revoke credentials. Require a time-limited audited grant for tenant content access. |
| Organization administrator | Invite members, grant temporary operator access, assign venues, pair screens, approve campaigns and configure branding within one organization. |
| Venue editor | Draft, preview, schedule and withdraw local notices on assigned screens. Notices need no approval. No campaign approval or membership changes. |
| Advertiser (later) | Submit creatives and view aggregate results for owned campaigns only. |
| Viewer | Read without login and optionally scan a QR code. |

A venue is a physical location. A screen is a logical placement that survives hardware replacement. Groups such as “all elevators” are venue-scoped. Show the resolved target list before publication and freeze it for that revision. Require confirmation when a group changes before submission.

## First publishing journey

1. An administrator creates a venue with an IANA time zone, locale, operating hours and fallback branding. Pair one device to a screen.
2. An editor selects the venue and screens, enters a title (60 characters), body (240 characters), priority, start and exclusive end. Require an end for all notices. Reject invalid intervals, ambiguous local times without an offset, markup and text that overflows the preview.
3. Preview the exact screen renderer at a selected local time. Show the final audience, conflicts and offline devices. Save drafts without affecting playback.
4. Publish a revision. Track pending, downloaded, active, expired and failed per screen. A successful server response means queued. Only the player can confirm activation.
5. Editing creates a new revision. Withdrawal issues a replacement schedule immediately. Show last contact and warn that disconnected screens may keep showing the previous revision until expiry or synchronization.

## Portrait template

Use a 1080 × 1920 canvas with a 5% safe inset inside each region. Allocate 10% to venue, clock and weather, 45% to silent media, 25% to notices, 12% to headlines and 8% to quotes. Use contain scaling and a neutral background. Expand the notice region when feeds are absent: it takes the height of the headlines and quotes regions, each when it is empty. Content that does not fit its region continues on another page after 10 seconds, so venue name and weather take turns beside the clock. Preview landscape separately before enabling it.

Screenshots of the template with synthetic data, from left to right normal content, a priority notice, the slate and text at its limits: [Portuguese](images/portrait-pt-BR.png), [English](images/portrait-en.png), [Spanish](images/portrait-es.png) and [French](images/portrait-fr.png).

Use at least 40 px body text at native resolution, 4.5:1 contrast, static headlines and explicit direction words for price movements. Never encode urgency by color alone. Test legibility from the farthest standing position. Disable audio, flashing and external page embeds. Target WCAG 2.2 AA for keyboard navigation, labels and focus in the console.

## Scheduling rules

- Evaluate UTC intervals as [start, end). Outside operating hours show a neutral slate, even when a priority notice is eligible. Discard expired items immediately, including during playback.
- A priority notice replaces the full layout within one second of local eligibility. Resolve overlap by newest publication, then ascending ID. Restore the normal loop after expiry. This channel cannot guarantee emergency delivery or replace mandated safety systems.
- Rotate regular notices every 10 seconds in publication order. Use venue branding when empty. Rotate approved media by configured position then ID, 10 seconds per still and up to 30 seconds per clip. Skip failed decodes. Never show a browser error.
- For paid inventory, reserve at least half the media time for venue content in each scheduled hour. Count actual clip duration. Reject bookings above capacity. Fill gaps with house media. Report interruptions separately and never charge for them.
- Example — a clip starts at 09:00:00 and a priority notice becomes eligible at 09:00:04 until 09:01:00. Record four seconds interrupted, show the notice, then select the next eligible clip.

## Data widgets and interaction

| Feed | Refresh goal | Hide after source age |
| --- | --- | --- |
| Weather by venue city | 30 min | 2 h |
| Licensed headlines | 15 min | 2 h |
| FX, equities and indices | 5 min | 15 min |

Display attribution, observation time, currency, exchange and applicable delay. Suppress stale or unlicensed entries. Use a shorter provider limit where required. Never imply live market data. A price always shares its page with its attribution, observation time, exchange and delay. The player hides a price when these do not fit beside it. Review public redistribution, caching, geographic limits and deletion rights before enabling each source. Keep provider keys on the server.

Render an optional high-contrast QR code with a short human-readable URL. Use a reviewed HTTPS destination bound to an opaque campaign ID. Disable expired links, reject arbitrary redirects and aggregate scans without device fingerprinting. Test scanning from inside the cabin. Do not collect resident profiles, camera footage, microphone input or biometric data.

## Languages

The MVP must support Portuguese, English, Spanish and French throughout the console, player and previews, including validation, accessibility labels and offline states.

- Save the console language per user. On first use match the browser language, defaulting to Brazilian Portuguese for the pilot.
- Set the display language per venue independently of the editor's preference. Preview in the venue language. Apply changes on the next successful synchronization.
- Format dates, times, numbers, currencies and plurals using the selected locale. Preserve the venue time zone and original currency.
- Preserve authored notices, advertising and third-party text in their supplied language. Interface changes never automatically translate published content.
