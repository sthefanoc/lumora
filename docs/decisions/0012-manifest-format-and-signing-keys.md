# 0012 Manifest format and signing keys

**Gaps.** The specification does not fix the signature algorithm or header, has no issue time and does not cover a compromised key. Its example lacks fields that the display rules need, and feed items carry no values.

This record defines schema 1. The shorter example in the [architecture](../architecture.md#example-decoded-manifest-payload) stays until the schema in `packages/contracts` adopts the changes below. Both change in one pull request.

## Envelope

- A manifest is a compact JWS. The protected header holds exactly `alg`, `kid` and `typ`, with `alg` equal to `EdDSA` (Ed25519) and `typ` equal to `lumora-manifest+jws`.
- The player rejects any other algorithm, type or header member, including `jwk`, `jku`, `x5c`, `x5u`, `crit` and `b64`. The key comes only from its pinned set, selected by `kid`.
- The payload is UTF-8 JSON, at most 1 MiB. The signature covers the transmitted bytes, so no JSON canonicalization is needed. The `ETag` is the quoted lowercase hexadecimal SHA-256 digest of the payload bytes.

## Provisional contract choices

| Choice | Result |
| --- | --- |
| `priority` is `normal` or `priority` | Confirmed |
| Digests are lowercase hexadecimal SHA-256 | Confirmed |
| Assets use `digest`, `byteLength` and `mimeType` | Confirmed, with JPEG, PNG and MP4 as the only types |
| Media items carry `id`, `start` and `end` | Confirmed |
| Unknown fields are rejected | Confirmed, with schema negotiation below |
| `hours` accepts only `"always"` | Changed. It also accepts the weekly format in [decision 0004](0004-clock-trust-and-time-zones.md). |
| Feed items carry no values | Changed. See [feed items](#feed-items). |

## Payload

All fields are required. `null` is allowed only where stated.

| Field | Rule |
| --- | --- |
| `schema` | `1` |
| `bindingId` | Matches the player's binding |
| `generation` | Positive integer, at most 2^53 − 1 |
| `issuedAt`, `validUntil` | UTC with `Z`. `validUntil` is later than `issuedAt` by at most 96 hours. The player rejects an `issuedAt` more than five minutes ahead of its trusted clock. |
| `timeZone`, `locale` | IANA zone, and one of `pt-BR`, `en`, `es`, `fr` |
| `template` | `portrait-v1` |
| `hours` | `"always"` or weekly intervals |
| `branding` | Venue `name` of 1 to 60 characters, and `logoDigest` or `null` |
| `assets` | One entry for each digest used by `branding` or `items`, without duplicates |
| `items` | At most 500, with unique `id` |

- Notice and media items carry `id`, `revisionId`, `publishedAt`, `start` and `end`. `id` is stable across revisions and breaks ties. Playback events and activation receipts use `revisionId`. `publishedAt` sets the notice order.
- A notice adds `priority`, `title` and `body`. Media adds `digest`, `position` and `durationMs`.

### Media duration

- For a JPEG or PNG asset, `durationMs` is exactly 10,000. For an MP4 asset it is the measured duration of the normalized clip, from 1 to 30,000.
- The asset pipeline measures the clip and rejects one longer than 30 seconds. Clients cannot set a duration. The compiler copies the value.
- The manifest schema enforces the rule for each media item by looking up its asset's `mimeType`. The player also moves on at `durationMs` if a decoder runs longer.

### Markup in notices

- Text contains markup when it matches `<[A-Za-z/!?]`, which covers tags, closing tags, comments and declarations. `5 < 10` and `<3` are accepted. Entities, Markdown and URLs are not markup and appear literally.
- A title is one line. A body may contain line feeds. Other control characters are rejected in both.
- The API rejects a violation with 422 and `markup_not_allowed` or `control_character_not_allowed` when a draft is saved. Console and API share this check through the draft schema in `packages/contracts`.
- The manifest schema does not repeat it. A stricter player rule would discard a whole signed schedule because of one item. The player always renders text as plain text, which is the security control.

### Text overflow

- `packages/display` provides one pure function that breaks lines with the bundled font's widths and reports whether a notice fits its normal, unexpanded region. The renderer uses the same font and line breaks.
- The console calls it while the editor types. The API calls it when a draft is saved and is authoritative. It rejects overflow with 422 and `text_overflow`.

### Complete example

```json
{
  "schema": 1,
  "bindingId": "ba1f68be-516c-4b9f-9de5-e6e52cc646e2",
  "generation": 42,
  "issuedAt": "2027-04-01T12:00:00Z",
  "validUntil": "2027-04-05T12:00:00Z",
  "timeZone": "America/Sao_Paulo",
  "locale": "pt-BR",
  "template": "portrait-v1",
  "hours": [
    { "day": 5, "open": "06:00", "close": "23:00" },
    { "day": 6, "open": "08:00", "close": "02:00" }
  ],
  "branding": { "name": "Example Residence", "logoDigest": null },
  "assets": [
    {
      "digest": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "byteLength": 482113,
      "mimeType": "image/jpeg"
    }
  ],
  "items": [
    {
      "id": "f78787e1-b5cd-4a91-b64e-ecdd02081261",
      "revisionId": "5b0f3c52-8f0e-4f0b-9a0d-6a1c2f0f7e21",
      "kind": "notice",
      "publishedAt": "2027-04-01T11:59:30Z",
      "start": "2027-04-02T12:00:00Z",
      "end": "2027-04-02T16:00:00Z",
      "priority": "normal",
      "title": "Water service",
      "body": "Maintenance is scheduled for noon."
    },
    {
      "id": "a3c1d7b4-2e61-4c0e-8d53-7be0c6f1d902",
      "revisionId": "c94e8a1f-70d2-4b7b-b1c6-1f5a9e3d2468",
      "kind": "media",
      "publishedAt": "2027-03-30T09:00:00Z",
      "start": "2027-04-01T00:00:00Z",
      "end": "2027-05-01T00:00:00Z",
      "digest": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "position": 0,
      "durationMs": 10000
    },
    {
      "id": "5b0c6f1c-9a43-4b7e-8a57-0d9a4d1f2c22",
      "kind": "feed",
      "feed": "equities",
      "source": "synthetic-quotes",
      "attribution": "Synthetic data, not a market source",
      "observedAt": "2027-04-01T11:43:00Z",
      "fetchedAt": "2027-04-01T11:59:00Z",
      "delayMinutes": 15,
      "expiry": "2027-04-01T12:13:00Z",
      "values": [
        {
          "symbol": "EXMP3",
          "name": "Example Company",
          "exchange": "Example Exchange",
          "currency": "BRL",
          "value": "12.34",
          "changePercent": "-0.50"
        }
      ]
    }
  ]
}
```

## Feed items

Every feed item has a stable `id`, `feed`, `source` (an internal identifier), `attribution` (display text of 1 to 80 characters), `observedAt`, `fetchedAt`, `delayMinutes`, `expiry` and a non-empty `values` array. A feed appears while `now < expiry`.

- `observedAt` is the time the provider states for the data: the market time of the oldest quote, the weather observation time or the provider's last update of the headline list. The player displays it. A source that states no such time cannot be enabled.
- `fetchedAt` is when the server received the data. It is kept for diagnosis. It is never displayed as the observation time and never extends `expiry`.
- `delayMinutes` is the delay that the licence discloses, 0 when there is none. The player displays a delay above 0. Values with different delays go into separate items.
- Source age, as used by the [display rules](../design.md#data-widgets-and-interaction), starts when the provider released the data: `observedAt` plus `delayMinutes`. Therefore `expiry` is at most `observedAt` plus `delayMinutes` plus the limit below. A feed that stops updating still disappears on time, even when requests succeed.

| `feed` | Limit | Maximum values | Fields of each value |
| --- | --- | --- | --- |
| `weather` | 2 h | 1 | `location`, `temperatureCelsius`, `highCelsius` and `lowCelsius` (numbers, the last two may be `null`), `condition` |
| `headlines` | 2 h | 5 | `text` of 1 to 120 characters, `language` (BCP 47), `publishedAt` |
| `fx` | 15 min | 6 | `base` and `quote` (ISO 4217), `value`, `changePercent` |
| `equities` | 15 min | 6 | `symbol`, `name`, `exchange`, `currency` (ISO 4217), `value`, `changePercent` |
| `indices` | 15 min | 6 | `symbol`, `name`, `exchange`, `value`, `changePercent` |

- `condition` is `clear`, `partly-cloudy`, `cloudy`, `fog`, `rain`, `thunderstorm` or `snow`. The player translates it.
- `value` and `changePercent` are decimal strings, so no precision is lost. `changePercent` may be `null`. The player derives the translated direction word from its sign.
- `delayMinutes` is a non-negative integer. A value of 0 is never described as live data.
- `location`, `symbol`, `name` and `exchange` are display text of 1 to 40 characters.

## Compatibility

- Strict rejection prevents a player from activating a schedule it only partly understands. After the M1 candidate is recorded, any change to the payload shape needs a new schema number. M4 uses schema 2 for paid media and QR links. M5 uses schema 3 for landscape.
- The heartbeat reports the schemas supported by both the current and the retained prior agent build. The server signs the highest of these and assumes `1` before the first heartbeat. Prior software can therefore always read the current schedule after a rollback.
- The server supports every schema that a current binding reports. An unknown schema is rejected and the active set stays.

## Keys

- The manifest key and the software release key are different. Private keys stay in managed secret storage.
- For a planned rotation, a software release adds the new public key. Signing switches after every active player reports that release. A later release removes the old key, but not before the last lease signed with it has ended, at least 96 hours after the switch.
- Each release pins an active key and a standby key whose private half is stored separately. After a compromise, sign with the standby key and ship a release that removes the compromised one.
- When a release removes a key, stored sets signed by it are no longer valid. The player shows the slate until it receives a new manifest. Offline players stay exposed until they update. The incident record states this window.
