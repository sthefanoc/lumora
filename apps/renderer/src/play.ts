import { loopbackPaths, type CurrentMedia } from '@lumora/contracts';

/**
 * A file that shows nothing for this long, or a clip whose position does not
 * advance for this long, has failed.
 */
export const STALL_MS = 3_000;
/** A longer frame means that the page was stalled, not the media. */
const MAX_FRAME_MS = 250;

/** One play of one media file. */
export class Play {
  readonly media: CurrentMedia;
  readonly element: HTMLImageElement | HTMLVideoElement;
  phase: 'loading' | 'visible' | 'completed' | 'failed' = 'loading';
  playedMs = 0;

  #visibleAt: number | null = null;
  #lastFrameAt: number | null = null;
  #idleMs = 0;

  constructor(media: CurrentMedia) {
    this.media = media;
    const source = loopbackPaths.media(media.digest);
    if (media.mimeType === 'video/mp4') {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.disableRemotePlayback = true;
      video.preload = 'auto';
      video.onerror = () => this.#fail();
      video.onloadeddata = () => {
        if (this.phase !== 'loading') return;
        this.phase = 'visible';
        video.play().catch(() => this.#fail());
      };
      video.src = source;
      this.element = video;
    } else {
      const image = new Image();
      image.alt = '';
      image.src = source;
      image.decode().then(
        () => {
          if (this.phase === 'loading') this.phase = 'visible';
        },
        () => this.#fail(),
      );
      this.element = image;
    }
  }

  get isOpen(): boolean {
    return this.phase === 'loading' || this.phase === 'visible';
  }

  /** Call on every animation frame while the play is open. */
  frame(at: number): void {
    const elapsed = Math.min(at - (this.#lastFrameAt ?? at), MAX_FRAME_MS);
    this.#lastFrameAt = at;

    if (this.phase === 'visible') {
      const { element, media } = this;
      this.#visibleAt ??= at;
      const isClip = element instanceof HTMLVideoElement;
      const position = Math.floor(
        isClip ? element.currentTime * 1000 : at - this.#visibleAt,
      );
      if (position >= media.durationMs || (isClip && element.ended)) {
        this.playedMs = media.durationMs;
        this.phase = 'completed';
        // Hold the last picture, also when the file is longer than stated.
        if (isClip) element.pause();
        return;
      }
      if (position > this.playedMs) {
        this.playedMs = position;
        this.#idleMs = 0;
        return;
      }
    }
    this.#idleMs += elapsed;
    if (this.#idleMs >= STALL_MS) this.#fail();
  }

  /** Frees the decoder. */
  release(): void {
    if (this.isOpen) this.phase = 'failed';
    if (this.element instanceof HTMLVideoElement) {
      this.element.pause();
      this.element.removeAttribute('src');
      this.element.load();
    }
  }

  #fail(): void {
    if (this.isOpen) this.phase = 'failed';
  }
}
