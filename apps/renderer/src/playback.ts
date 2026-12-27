import type {
  CurrentMedia,
  DisplayState,
  OutcomeReport,
} from '@lumora/contracts';
import { Play } from './play.ts';

/** Longest time the last picture bridges the loading of the next file. */
const HOLD_MS = 500;
/** Finished plays to remember. The agent never reuses an ID. */
const REMEMBERED = 100;

/** `branding` when there is nothing to show, `blank` while a file loads. */
export type Picture = HTMLElement | 'blank' | 'branding';

/**
 * Follows the media in the display state and reports one outcome for each
 * play (docs/player-loopback.md).
 */
export class Playback {
  readonly #report: (outcome: OutcomeReport) => void;
  #play: Play | null = null;
  #held: { play: Play; until: number } | null = null;
  readonly #finished = new Set<string>();

  constructor(report: (outcome: OutcomeReport) => void) {
    this.#report = report;
  }

  /** @param state The state on screen, or null for the renderer's slate. */
  follow(state: DisplayState | null, at: number): void {
    const media = state?.mode === 'normal' ? state.media : null;
    if (this.#play && this.#play.media.playId !== media?.playId) {
      this.#leave(this.#play, media, at);
      this.#play = null;
    }
    if (media === null) this.#drop();
    if (media && !this.#play && !this.#finished.has(media.playId)) {
      this.#play = new Play(media);
    }
  }

  /** Call on every animation frame. */
  frame(at: number): void {
    const play = this.#play;
    if (play?.isOpen) play.frame(at);
    // A file can also fail between two frames.
    if (play && (play.phase === 'completed' || play.phase === 'failed')) {
      this.#finish(play, play.phase);
    }
    if (this.#held && (play?.phase !== 'loading' || at >= this.#held.until)) {
      this.#drop();
    }
  }

  get picture(): Picture {
    switch (this.#play?.phase) {
      case 'visible':
      case 'completed':
        return this.#play.element;
      case 'loading':
        return this.#held?.play.element ?? 'blank';
      default:
        return 'branding';
    }
  }

  /** Null until the media is visible and after its outcome. */
  get progress(): { playId: string; playedMs: number } | null {
    const play = this.#play;
    return play?.phase === 'visible'
      ? { playId: play.media.playId, playedMs: play.playedMs }
      : null;
  }

  #leave(play: Play, next: CurrentMedia | null, at: number): void {
    if (play.phase === 'completed' && next) {
      this.#drop();
      this.#held = { play, until: at + HOLD_MS };
    } else {
      this.#finish(play, 'interrupted');
      play.release();
    }
  }

  #finish(play: Play, outcome: OutcomeReport['outcome']): void {
    const { playId } = play.media;
    if (this.#finished.has(playId)) return;
    this.#finished.add(playId);
    if (this.#finished.size > REMEMBERED) {
      const [oldest] = this.#finished;
      this.#finished.delete(oldest!);
    }
    this.#report({ playId, outcome, playedMs: play.playedMs });
  }

  #drop(): void {
    this.#held?.play.release();
    this.#held = null;
  }
}
