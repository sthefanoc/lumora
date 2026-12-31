# Device API

This page defines how a player connects, reads its manifest and reports. [Decision 0008](decisions/0008-device-pairing-tokens-and-revocation.md) explains the security rules, [decision 0012](decisions/0012-manifest-format-and-signing-keys.md) the manifest. General errors and limits are in [API and database](api.md#requests-and-errors). All routes start with `/v1`.

## Pairing

1. An administrator sends POST `/screens/{id}/pairings` and receives `code` and `expiresAt`. The code is shown once and lasts 10 minutes. A new code cancels the earlier one.
2. The device creates a new Ed25519 key pair and sends POST `/devices/claim`:

   ```json
   { "code": "7K3QX-9MDTA", "publicKey": "<32 bytes, base64url without padding>" }
   ```

   The key must be a point of the curve in its canonical form and not of small order, as every normally created key is. Any other answers 422.

   Lowercase, spaces and hyphens in the code are accepted, and `I`, `L` and `O` count as `1`, `1` and `0`. The answer is 201 with `bindingId` and `expiresAt`, one hour later. A code that is unknown, used or expired answers 404.
3. The device shows the fingerprint of its own key: the first 16 bytes of the SHA-256 digest of the raw public key, as eight groups of four hexadecimal characters.
4. The administrator compares it with GET `/screens/{id}/bindings` and sends the fingerprint read from the device to POST `/bindings/{id}/confirm`. A different fingerprint answers 422 with `fingerprint_mismatch`. The confirmation revokes the previous binding of the screen and every other pending one.

Each entry of the list has a `status` of `pending`, `expired`, `current` or `revoked`. `queuedEvents` and `lastContactAt` come from the latest heartbeat. Warn before a confirmation that replaces a device with queued events or an old contact, because those events are lost.

POST `/bindings/{id}/revoke` takes a `reason` of `lost`, `compromised`, `retired` or `other`. Administrators use it for their organization, platform operators for any binding without a grant. It is safe to repeat.

## Authentication

1. POST `/devices/challenges` with `bindingId` answers with `nonce` and `expiresAt`, 60 seconds later.
2. The device signs the five lines from decision 0008. It takes the audience from its own configuration and the expiry exactly as received.
3. POST `/devices/tokens` with `bindingId`, `nonce` and `signature` answers with `accessToken` and `expiresAt`, 15 minutes later. A nonce works once, also when the signature is wrong.

| Answer | Meaning for the player |
| --- | --- |
| 401 `invalid_token` | Get a new challenge and token. Keep the cached content. |
| 403 `binding_pending` | Wait for the confirmation. |
| 401 `binding_revoked` | Remove schedule, media and queued events, then show the slate. |
| 429 `rate_limited` | Wait for the seconds in `Retry-After`. |

Send the access token as `Authorization: Bearer <token>` to the routes below. They accept no token of a person, and a device token opens no other route.

## Manifest

GET `/device/manifest` answers 200 with the newest signed manifest of the binding, as a compact JWS with the type `application/jose`. The `ETag` is the SHA-256 digest of the payload bytes. Send it in `If-None-Match` to receive 304 while nothing has changed. Before the first manifest the answer is 404 with `manifest_not_available`.

Verify the signature, binding and generation before use. The `ETag` proves nothing.

## Media

GET `/device/assets/{digest}` answers with a `url` and its `expiresAt`, at most five minutes later. Download the file from that URL without the access token. It accepts Range requests, so an interrupted download can continue with a new URL. Compare the length and digest with the manifest.

The answer is 404 unless the latest manifest of the binding contains the digest and its lease and the usage rights last. On a 404, read the manifest again.

## Heartbeat

POST `/device/heartbeat` every 60 seconds. Every field is required, and unknown fields are refused. The answer has an `id` as receipt and `serverTime`.

```json
{
  "sentAt": "2027-01-01T12:00:00Z",
  "clock": { "trusted": true, "source": "synchronized" },
  "softwareVersion": "1.0.0",
  "supportedSchemas": [1],
  "active": { "generation": 12, "activatedAt": "2027-01-01T11:58:00Z" },
  "stagedGeneration": null,
  "highestAcceptedGeneration": 12,
  "renderer": { "lastProgressAt": "2027-01-01T11:59:59Z" },
  "disk": { "totalBytes": 64000000000, "freeBytes": 41000000000 },
  "temperatureCelsius": 48.5,
  "events": { "queued": 0, "lost": null, "gaps": [] },
  "errors": []
}
```

| Field | Rule |
| --- | --- |
| `clock.source` | `synchronized`, `rtc` or `none` |
| `softwareVersion` | Version of the release. It shows which manifest keys the player has pinned. |
| `active` | `null` without an active set. `activatedAt` can be `null` when unknown. The first reported time stays. |
| `highestAcceptedGeneration` | 0 before the first accepted manifest |
| `renderer.lastProgressAt` | `null` until the first frame after a start |
| `temperatureCelsius` | `null` without a sensor |
| `events.lost` | `null`, or `count`, `from` and `to` of all events dropped since the pairing. It marks reporting incomplete for that time. |
| `events.gaps` | Up to 100 times without a trustworthy record, in which an unknown number of plays may be missing. Each has `from`, or `null` when the start is unknown, `to` and `reason`: `write-failed`, `stopped`, `no-saved-time` or `null`. [Player agent](player-agent.md#playback-events) explains them. Send each one until a heartbeat succeeds, then remove it. |
| `errors` | Up to 50 codes of lowercase letters, digits, `.`, `_` and `-`. Never messages, because they could hold content. |

The API stores `events.lost` as one reporting gap for the binding and each entry of `events.gaps` as its own, because the time between two of them is complete. The reason is kept in the heartbeat only. It is information and never makes a gap less incomplete.

The API never relies on a device time that cannot be true. A gap starts at the confirmation when `from` is `null`, lies before it or in the future, and ends at the heartbeat when `to` lies outside that time. An activation counts as no earlier than the manifest and no later than the heartbeat. The heartbeat itself keeps the reported values, which are untrusted.

The API logs a warning with `alert.code` in two cases:

- `generation_behind`: the player accepted a higher generation than the server has issued, as after a restore. Run [`advance-generations`](api.md#database-roles) for that screen. The API never adopts the number.
- `clock_difference`: the clocks differ by more than 60 seconds.

## Playback events

POST `/device/events` with 1 to 100 events:

```json
{
  "events": [
    {
      "id": "<play ID, a UUID>",
      "bindingId": "<own binding>",
      "revisionId": "<revision ID from the manifest>",
      "startedAt": "2027-01-01T12:00:00Z",
      "playedMs": 10000,
      "outcome": "completed"
    }
  ]
}
```

- `outcome` is `completed`, `interrupted` or `failed`. `playedMs` is at most 30,000.
- The answer is 200 with `acknowledged`, a list of IDs, and `errors`, a list with the `index`, `id` and `fieldErrors` of each refused event.
- Remove acknowledged events from the queue. Repeat the batch when no answer arrives. An event is stored once, and its first version stays.
- Send the oldest events first. After a revocation, reporting is incomplete from the latest acknowledged start, so an older event that still waits would go unnoticed.
- A start more than two minutes before the confirmation or after the server time cannot be true. The event is stored and acknowledged, with the nearest possible time as `started_at` and the reported one in `reported_started_at`. Reports must not charge such a play. It never shortens a reporting gap.
- An event in `errors` can never succeed. Remove it from the queue and count it in `events.lost`.
- The API compares each play with the manifests of the binding and stores the result in `scheduled`. An unknown revision or a time outside its interval is acknowledged as well. Reports must charge only plays where `scheduled` is true.

## Rate limits

An exceeded limit answers 429 with the seconds to wait in `Retry-After`. Refused requests do not count.

| Request | Default for 60 seconds |
| --- | --- |
| Claims | 10 for a source address |
| Challenges and token requests | 600 for a source address |
| Tokens issued | 10 for a binding |
| Heartbeats | 10 for a binding |
| Event uploads | 120 for a binding |

A device that plays an item every ten seconds queues about 60,500 events in seven days. It uploads them in 605 batches, which takes about five minutes. A full queue of 604,800 events takes about 51 minutes.

**Run one API process, or put a shared limiter in front of several.** Every limit except the one for tokens issued counts in the memory of its process. With several processes each one allows the full number, and a restart starts again at zero.

Limits for a source address need the real address of the client:

- Without a proxy, leave `TRUSTED_PROXIES` empty. The API then ignores `X-Forwarded-For`.
- Behind a proxy, list the address or network of every proxy in `TRUSTED_PROXIES`, and nothing else. Without it, all clients share one limit. With a network that includes clients, they can choose their address.
- Each proxy must append the address that connected to it to `X-Forwarded-For`, or replace the header with it. The API uses the last address that is not a trusted proxy.
- The proxy must send the address without a port. With a port, every connection would count as a new client.

## Device health for operators

GET `/operator/devices` lists the current devices of all organizations, or of one with `organizationId`. It needs a platform operator with MFA and is audited. It returns IDs, times, generations, counts and diagnostics, but no names or content. `generationBehind` shows the first alert above.
