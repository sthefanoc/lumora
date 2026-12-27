# Player loopback contract

The agent and the renderer run on the same device and talk over loopback HTTP. The agent owns the schedule, the clock decision, storage and all outbound network access. The renderer draws the state it receives and reports what happened. The schemas are in `packages/contracts/src/loopback.ts`.

The renderer never evaluates eligibility, priority, rotation or operating hours. The agent and the console preview use the same schedule logic to produce a view, so both show the same result.

## Interface

| Request | Result |
| --- | --- |
| `GET /` | The renderer page and its bundled files |
| `GET /v1/state` | Server-sent events. Each message is a complete `ScreenState`. |
| `GET /v1/assets/{digest}` | A verified file of the active set, with its MIME type and range support. Any other digest returns 404. |
| `POST /v1/reports` | One `RendererReport` as JSON. Returns 204, or 400 if it is invalid. |

## State

```json
{
  "stateId": "d0a3c1f4-7b62-4e0f-9c1b-2f5e8a7d6c30",
  "view": {
    "kind": "loop",
    "template": "portrait-v1",
    "locale": "pt-BR",
    "showUntil": "2027-04-02T16:00:00Z",
    "timeZone": "America/Sao_Paulo",
    "branding": { "name": "Example Residence", "logoDigest": null },
    "media": {
      "playbackId": "8e4b2d17-6c3a-4f95-b0d8-1a7c9e5f3b26",
      "digest": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
      "mimeType": "image/jpeg",
      "durationMs": 10000
    },
    "notice": {
      "title": "Water service",
      "body": "Maintenance is scheduled for noon."
    },
    "feeds": []
  }
}
```

| View | Screen |
| --- | --- |
| `slate` | The bundled neutral slate. `reason` is `untrusted-time`, `no-valid-set`, `lease-expired` or `outside-hours`. It is for diagnosis and is not shown. |
| `priority` | One priority notice over the full layout |
| `loop` | The portrait template. Branding fills the media or notice region when it is `null`. The notice region expands when `feeds` is empty. |

- The agent sends the current state when the renderer connects, a new one at every change, and repeats the current one at least every 5 seconds. A repeat keeps its `stateId` and changes nothing on screen.
- `showUntil` is the earliest end among the lease, the operating interval and the items on screen. The agent sends the next state at that instant. If none arrives within 500 ms, the renderer shows its slate. Content therefore still expires within one second when the agent has stopped.
- The renderer also shows its slate before the first state, after 15 seconds without one, and when a state is invalid.
- `slate` carries a locale even without a valid set. The agent then uses the last known one, or `pt-BR`.

## Playback

1. The agent selects a media item and creates a `playbackId`. It is new for every play, even when one item repeats, and becomes the playback event ID.
2. The renderer reports `playback-started` when the first frame is visible. The agent records the start with its own clock.
3. The renderer reports `playback-ended`. `completed` means the full `durationMs` was shown. `interrupted` means a new state replaced the media first. `failed` means the file did not load or decode.
4. After `completed` or `failed` the agent sends a state with the next item. The renderer keeps the last picture until then and does not repeat the item.

`playedMs` is the time shown, limited to `durationMs`. The renderer stops at `durationMs` even if the decoder runs longer. A failed file never shows a browser error.

```json
{
  "type": "playback-ended",
  "playbackId": "8e4b2d17-6c3a-4f95-b0d8-1a7c9e5f3b26",
  "outcome": "interrupted",
  "playedMs": 4000
}
```

- The agent adds the binding and revision to the journal entry. It ignores a report for an unknown or already ended `playbackId` and still returns 204, so a retry is safe.
- The renderer retries a report after a connection error, in order, and drops it after a 400.
- Only the newest state connection counts. When one opens, the agent closes the previous connection, records any open playback as interrupted at its last reported `playedMs`, and sends a state with a new `playbackId`.

## Progress

The renderer sends `progress` at least every 5 seconds, including on a slate. The supervisor treats rendering as stalled when no changed `frames` value arrives for 30 seconds. If `frames` changes while `playedMs` does not, the media is stalled, not the renderer. Progress describes renderer activity only. It does not show that a panel is lit or that anyone is watching.

## Security

- The agent listens on a loopback address only. It rejects a request whose `Host` is not its own address and port, and a report whose `Origin` is not its own origin or whose content type is not `application/json`. It sends no CORS headers.
- The page uses this policy, and the kiosk blocks navigation to any other origin:

  ```text
  default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self';
  media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none';
  form-action 'none'; frame-ancestors 'none'
  ```

- The contract has no field for tokens, keys, signatures, the binding or the generation. Unknown fields are rejected, and a test lists every permitted field. The agent must build a state from the fields it needs and never forward the manifest or its own configuration.
- All text is untrusted and is rendered as plain text.
