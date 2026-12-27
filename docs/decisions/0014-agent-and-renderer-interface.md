# 0014 Agent and renderer interface

**Gap.** The agent owns scheduling, and the renderer runs in Chromium. The specification does not define what passes between them.

**Decision.**

- The agent evaluates the schedule. The renderer displays the state it receives and never reads a manifest or decides eligibility.
- `packages/schedule` holds one pure function: manifest, instant and playback position in, display state out. The agent and the console preview both call it.
- `packages/contracts` holds the types and schemas for the display state and the loopback messages. Task M1-00 delivers them, so the agent and renderer can be built in parallel.

| Loopback route | Content |
| --- | --- |
| GET `/v1/state` | Server-sent events. Each one is a complete display state, sent on every change and at least once a second. |
| GET `/media/{digest}` | A verified file of the active set |
| POST `/v1/progress` | State sequence, play ID and played milliseconds, at least every five seconds and also while a still or slate is shown |
| POST `/v1/outcome` | Play ID, `completed`, `interrupted` or `failed`, and played milliseconds |

- A display state holds a sequence number, current instant, `until`, locale, time zone, template and mode. The mode is `slate`, `priority` or `normal`. A slate carries no venue content. The other modes carry branding, the visible notice, the current media with its play ID, and feeds.
- `until` is the instant at which the content must change. The renderer hides the content by itself if no new state arrives within 500 ms of that instant, and shows the bundled slate after three seconds without a state. It measures both on a monotonic timer from the state's current instant, not on Chromium's clock. A stopped agent therefore cannot keep expired content on screen.
- The agent journals outcomes by play ID, so a repeated message has no effect. Missing progress triggers the restart rule in [setup](../setup.md#lab-baseline).
- The agent accepts only its own loopback host and origin on every route. A same-origin GET without an `Origin` header is legitimate and accepted.
- The [player loopback contract](../player-loopback.md) gives the message details.
