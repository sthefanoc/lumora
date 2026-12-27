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

- `sequence` starts at a random number below 2^52 in each agent run, so a report about an earlier run cannot match a new state. It increases with every change. The repeat sent each second keeps the number and updates `now`. The renderer accepts any number on a new connection.
- `until` is the earliest end among the lease, the operating interval and everything in the state. Notice rotation, the next media item and an item that is about to start do not affect it. The agent announces those with a new state.
- A slate without a valid set uses the last known locale and time zone, or `pt-BR` and `UTC`.
- `source` and `fetchedAt` of a feed are never displayed.

### Time in the renderer

The renderer never reads its own wall clock. On each state it notes a monotonic time, such as `performance.now()`.

- When `until` minus `now` has passed on that timer since the state arrived, it waits 500 ms for a new state and keeps the current picture meanwhile. If none arrives, it shows the bundled slate. The agent sends the new state at `until`, so the slate appears only when the agent has failed, and content still ends within one second.
- It shows the bundled slate before the first state, after three seconds without a state, and when a state is invalid.
- It derives the displayed venue clock from `now` and the same timer. The clock follows a new state only when they differ by more than 500 ms, so small delivery delays do not move it back and forth.
- Its own slate uses the last known locale. Before the first valid state it shows the text in all four languages.
- It opens a new connection one second after the stream ends, fails or stays silent for three seconds.
- When a valid state cannot be rendered because of a software fault, it treats that `sequence` as if it had no state.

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

The agent decides what plays and when a play is over. The renderer plays the media in the state and reports what happened.

### Renderer

- A new `playId` starts a play. A state with the same `playId` continues it without a restart, whatever else changed, such as the notice.
- It sends the first progress report as soon as the media is visible.
- It reports one outcome for each play, then never resumes or repeats that `playId`:
  - `completed`: `playedMs` reached `durationMs`, or the decoder reached the end of the clip. `playedMs` equals `durationMs`.
  - `interrupted`: a new state no longer has the `playId`, or the renderer switched to its own slate.
  - `failed`: the file did not load or decode, or it stalled. A file stalls when it shows nothing for three seconds, or when the position of a clip does not advance for three seconds. Time in which the page itself drew no frames does not count.
- While the state still names a finished play, it keeps the last picture after `completed` and shows branding otherwise.
- While the next file loads, the picture of a completed play stays for at most 500 ms. After that, or after any other end, the region is empty until the file is visible.
- `playedMs` is the time shown, limited to `durationMs`. For a clip it follows the decoder position.
- It retries a report after a connection error, not after 400.

### Agent

- It creates a new `playId` for every play, even when one item repeats. This is also the playback event ID.
- It keeps the `playId` in new states while the play is open. As in [decision 0005](decisions/0005-rotation-priority-and-fallback.md), it removes an open play only when its item was removed or expired, a priority notice is eligible, or the screen changes to a slate. The end of a notice or feed never interrupts the media.
- A play that the agent removed waits up to 5 seconds for its outcome, which is recorded as reported. Without one the agent records `interrupted` with the last reported `playedMs`. The next state does not wait for this.
- Any outcome for the `playId` in the current state ends the play, including `interrupted`. The agent then sends a state with the next eligible item. An outcome for an unknown `playId`, or one already recorded, changes nothing and returns 204.
- If no outcome arrives within `durationMs` plus 5 seconds of the first state with the `playId`, the agent ends the play itself with the last reported `playedMs`, or 0, and sends the next item. This covers a stalled page and a lost outcome. It records `failed`, or `interrupted` if no progress report of any kind arrived in the last 10 seconds, because the renderer is then at fault and not the file.
- The actual start is the time the first report for the play arrived, progress or outcome, less its `playedMs`. Without any report it is the time the agent first sent the `playId`.
- Only the newest state connection counts. When one opens, the agent closes the previous one, records an open play as interrupted at its last reported `playedMs`, and starts the next item with a new `playId`. It starts no play without a connection.
- It leaves media that failed out of the sequence for one minute.
- It rejects a `completed` outcome with 400 when `playedMs` is not `durationMs` or is more than 500 ms longer than the time since it sent the play. It records that play as `interrupted` and continues with the next item.

## Progress

- The renderer sends progress from an animation frame callback, so a page that stops rendering also stops reporting.
- Without media, `playId` is `null` and `playedMs` is 0. The same applies while a file loads and after the outcome of a play. While the renderer shows its own slate, `sequence` is `null`, so that time never counts as confirmed content.
- The agent counts a report as confirmed content only when its `sequence` belongs to a state with content, not to an agent slate.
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

- The agent also rejects a request whose `Sec-Fetch-Site` is present and not `same-origin` or `none`. This stops a cross-origin GET without `Origin` from replacing the renderer's connection.
- The contract has no field for tokens, keys, signatures, the binding or the generation. Unknown fields are rejected, and a test lists every permitted field. The agent builds a state from the fields it needs and never forwards the manifest or its configuration.
- All text is untrusted and is rendered as plain text.
