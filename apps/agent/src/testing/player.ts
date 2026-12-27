import type {
  DisplayState,
  ManifestPayload,
  NormalState,
  OutcomeReport,
} from '@lumora/contracts';
import { displayStateSchema } from '@lumora/contracts';
import { evaluateSchedule } from '@lumora/schedule';
import { activateManifest, type Content } from '../activate.ts';
import { Journal } from '../journal.ts';
import type { MediaSource } from '../media-cache.ts';
import { Player, type Connection } from '../player.ts';
import { manifestWith, SimulatedClock, START } from './support.ts';

type Media = NonNullable<NormalState['media']>;

/** A player and renderer in simulated time. */
export class SimulatedPlayer {
  readonly clock = new SimulatedClock(START);
  readonly content: Content;
  readonly logged: string[] = [];
  journal: Journal;
  player: Player;
  connection: Connection | null = null;
  states: DisplayState[] = [];
  /** What the renderer does with a new play. The default completes it. */
  render: (media: Media) => {
    afterMs: number;
    outcome: OutcomeReport['outcome'];
  } | null = ({ durationMs }) => ({
    afterMs: durationMs,
    outcome: 'completed',
  });

  #wakeAtMs = Infinity;
  #shown: string | null = null;
  #report: { atMs: number; report: OutcomeReport } | null = null;

  constructor(content: Content) {
    this.content = content;
    [this.journal, this.player] = this.#create();
  }

  static async start(
    content: Content,
    manifest?: Partial<ManifestPayload>,
    source: MediaSource = () => Promise.resolve(null),
  ): Promise<SimulatedPlayer> {
    if (manifest) {
      const jws = manifestWith({ generation: 1, ...manifest });
      await activateManifest(content, jws, source, START);
    }
    const simulation = new SimulatedPlayer(content);
    await simulation.player.load();
    simulation.player.step();
    simulation.connect();
    return simulation;
  }

  get state(): DisplayState {
    const state = this.states.at(-1);
    if (!state) throw new Error('No state was sent');
    return state;
  }

  get media(): Media | null {
    return this.state.mode === 'normal' ? this.state.media : null;
  }

  connect(): Connection {
    this.#shown = null;
    this.connection = {
      send: (state) => {
        // A repeat differs only in `now`. Parsing each one takes too long.
        const isRepeat = this.states.at(-1)?.sequence === state.sequence;
        this.states.push(isRepeat ? state : displayStateSchema.parse(state));
        this.#play();
      },
      close: () => {},
    };
    this.player.connect(this.connection);
    return this.connection;
  }

  /** The device loses power and starts again from its hardware clock. */
  async reboot(downMs?: number): Promise<void> {
    this.clock.reboot(downMs);
    await this.restart();
  }

  async restart(): Promise<void> {
    this.#report = null;
    [this.journal, this.player] = this.#create();
    await this.player.load();
    this.player.step();
    this.connect();
  }

  /** Lets pending file checks and set loads finish. */
  async settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  /** Runs every step and report that is due in the period. */
  run(ms: number): void {
    const end = this.clock.monotonicMs() + ms;
    for (;;) {
      const now = this.clock.monotonicMs();
      const next = Math.min(this.#wakeAtMs, this.#report?.atMs ?? Infinity);
      if (next > end) {
        this.clock.advance(end - now);
        return;
      }
      this.clock.advance(Math.max(0, next - now));
      if (this.#report && this.#report.atMs <= next) {
        const { report } = this.#report;
        this.#report = null;
        this.player.outcome(report);
      } else {
        this.#wakeAtMs = Infinity;
        this.player.step();
      }
    }
  }

  #play(): void {
    const { media } = this;
    if ((media?.playId ?? null) === this.#shown) return;
    this.#shown = media?.playId ?? null;
    this.#report = null;
    const result = media && this.render(media);
    if (!media || !result) return;
    this.player.progress({
      sequence: this.state.sequence,
      playId: media.playId,
      playedMs: 0,
    });
    const { playId, durationMs } = media;
    const { afterMs, outcome } = result;
    this.#report = {
      atMs: this.clock.monotonicMs() + afterMs,
      report: { playId, outcome, playedMs: Math.min(afterMs, durationMs) },
    };
  }

  #create(): [Journal, Player] {
    const journal = new Journal(this.content.store);
    const player = new Player({
      content: this.content,
      journal,
      clock: this.clock,
      buildTimeMs: START - 1_000,
      schedule: evaluateSchedule,
      wake: (delayMs) => {
        this.#wakeAtMs = this.clock.monotonicMs() + delayMs;
      },
      log: (event) => this.logged.push(event),
    });
    return [journal, player];
  }
}
