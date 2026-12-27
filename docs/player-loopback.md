# Player loopback contract

[Decision 0014](decisions/0014-agent-and-renderer-interface.md) defines the interface between the player agent and the renderer. This page adds the details both sides need to implement it. The schemas are in `packages/contracts/src/loopback.ts`. Valid and invalid messages are in `packages/contracts/fixtures/loopback`.

## Routes

| Route | Result |
| --- | --- |
| GET `/v1/state` | Server-sent events. The data of each one is a complete display state as JSON. |
| GET `/media/{digest}` | A verified file of the active set, with its MIME type and range support. Any other digest returns 404. |
| POST `/v1/progress` | 204, or 400 if the report is invalid |
| POST `/v1/outcome` | 204, or 400 if the report is invalid |

## Display state

```json
{
  "mode": "normal",
  "sequence": 2,
  "now": "2027-04-01T12:00:10Z",
  "until": "2027-04-02T16:00:00Z",
  "locale": "en",
  "timeZone": "America/Sao_Paulo",
  "template": "portrait-v1",
  "branding": { "name": "Example Residence", "logoDigest": null },
  "notice": {
    "title": "Water service",
    "body": "Maintenance is scheduled for noon."
  },
  "media": {
    "playId": "8e4b2d17-6c3a-4f95-b0d8-1a7c9e5f3b26",
    "digest": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "mimeType": "image/jpeg",
    "durationMs": 10000
  },
  "feeds": []
}
```

| Mode | Screen |
| --- | --- |
| `slate` | The bundled neutral slate. `until` is `null`. `reason` is `untrusted-time`, `no-valid-set`, `lease-expired` or `outside-hours`, for diagnosis only. |
| `priority` | One notice over the full layout. `media` is `null` and `feeds` is empty. |
| `normal` | The portrait template. Branding fills the notice or media region when it is `null`. The notice region expands when `feeds` is empty. |

- `sequence` increases with every change. The repeat sent each second keeps the number and updates `now`. The renderer accepts any number on a new connection, because the count can restart with the agent.
- `until` is the earliest end among the lease, the operating interval and everything in the state. Notice rotation, the next media item and an item that is about to start do not affect it. The agent announces those with a new state.
- A slate without a valid set uses the last known locale and time zone, or `pt-BR` and `UTC`.
- `source` and `fetchedAt` of a feed are never displayed.

### Time in the renderer

The renderer never reads its own wall clock. On each state it notes a monotonic time, such as `performance.now()`.

- It hides the content when `until` minus `now` has passed on the monotonic timer since the state arrived, unless a newer state arrived first. It then shows the bundled slate.
- It shows the bundled slate before the first state, after three seconds without a state, and when a state is invalid.
- It derives the displayed venue clock from `now` and the same timer.

## Media reports

```json
{
  "sequence": 2,
  "playId": "8e4b2d17-6c3a-4f95-b0d8-1a7c9e5f3b26",
  "playedMs": 5000
}
```

```json
{
  "playId": "8e4b2d17-6c3a-4f95-b0d8-1a7c9e5f3b26",
  "outcome": "interrupted",
  "playedMs": 7000
}
```

1. The agent creates a `playId` for every play, even when one item repeats. It is also the playback event ID.
2. The renderer sends the first progress report as soon as the media is visible. The agent records the actual start as the time of the first report for the play, less its `playedMs`.
3. The renderer sends one outcome. `completed` means the full `durationMs` was shown. `interrupted` means a new state, `until` or a missing state ended it first. `failed` means the file did not load or decode.
4. After `completed` or `failed` the agent sends a state with the next item. The renderer keeps the last picture until then, or branding after a failure. It does not repeat the item.

- `playedMs` is the time shown, limited to `durationMs`. For a clip it follows the decoder position. The renderer stops at `durationMs` even if the decoder runs longer.
- The agent ignores an outcome for an unknown or finished `playId` and still returns 204. The renderer can therefore retry after a connection error. It does not retry after 400.
- Only the newest state connection counts. When one opens, the agent closes the previous one, records an open play as interrupted at its last reported `playedMs`, and sends a state with a new `playId`.

## Progress

- The renderer sends progress from an animation frame callback, so a page that stops rendering also stops reporting.
- Without media, `playId` is `null` and `playedMs` is 0. While the renderer shows its own slate, `sequence` is `null`, so that time never counts as confirmed content.
- If reports continue but `playedMs` stands still, the media is stalled, not the renderer.
- Progress describes renderer activity only. It does not show that a panel is lit or that anyone is watching.

## Security

- The agent listens on a loopback address only and rejects a request whose `Host` is not its own address and port.
- If `Origin` is present, it must be the agent's own origin on every route. Browsers omit it on same-origin GET requests, so a GET without it is accepted. A POST must have it and use the content type `application/json`. The agent sends no CORS headers.
- The page uses this policy, and the kiosk blocks navigation to any other origin:

  ```text
  default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self';
  media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none';
  form-action 'none'; frame-ancestors 'none'
  ```

- The contract has no field for tokens, keys, signatures, the binding or the generation. Unknown fields are rejected, and a test lists every permitted field. The agent builds a state from the fields it needs and never forwards the manifest or its configuration.
- All text is untrusted and is rendered as plain text.
