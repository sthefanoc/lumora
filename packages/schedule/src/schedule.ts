import type {
  DisplayState,
  FeedItem,
  ManifestItem,
  ManifestPayload,
  MediaItem,
  NormalState,
  NoticeItem,
  PriorityState,
  SlateState,
} from '@lumora/contracts';
import { closesAt, isOpen } from './hours.ts';

/**
 * Decides what a screen shows at an instant (decisions 0002, 0004 and 0005).
 * Everything here is pure: the caller supplies time and identifiers, so the
 * agent, the console preview and the server reach the same result.
 */

const NOTICE_ROTATION_MS = 10_000;

/** Place in the media sequence of the item that played last. */
export interface MediaCursor {
  position: number;
  id: string;
}

/** A play without an outcome yet. */
export interface OpenPlay {
  playId: string;
  item: MediaItem;
}

export interface PlaybackPosition {
  /** Keeps its place on screen while its item stays eligible. */
  open: OpenPlay | null;
  /**
   * The item that played last, also when its play was interrupted or failed.
   * The next eligible item in the sequence follows it. `null` starts from the
   * first item, as a preview does.
   */
  after: MediaCursor | null;
  /** Unused UUID. It becomes the `playId` if this evaluation starts a play. */
  nextPlayId: string;
}

/** A display state without `sequence`, which only its sender can number. */
export type ScheduledState =
  | Omit<NormalState, 'sequence'>
  | Omit<PriorityState, 'sequence'>
  | Omit<SlateState, 'sequence'>;

export interface ScheduleResult {
  state: ScheduledState;
  /**
   * The play in `state`. It is the open play unchanged, or a new one with
   * `nextPlayId`. When an open play is missing here, it was interrupted.
   */
  play: OpenPlay | null;
}

/** The neutral slate. The agent also uses it without a manifest. */
export function createSlate(
  reason: SlateState['reason'],
  instant: number,
  venue: Pick<DisplayState, 'locale' | 'timeZone'>,
): Omit<SlateState, 'sequence'> {
  return {
    mode: 'slate',
    now: new Date(instant).toISOString(),
    until: null,
    locale: venue.locale,
    timeZone: venue.timeZone,
    template: 'portrait-v1',
    reason,
  };
}

/**
 * @param manifest A verified manifest. Whether it may be used at all, and
 * whether the clock is trusted, is for the caller to decide.
 * @param instant UTC milliseconds of the schedule clock.
 */
export function evaluateSchedule(
  manifest: ManifestPayload,
  instant: number,
  playback: PlaybackPosition,
): ScheduleResult {
  const { hours, timeZone, branding } = manifest;
  const slate = (reason: SlateState['reason']): ScheduleResult => ({
    state: createSlate(reason, instant, manifest),
    play: null,
  });

  const leaseEnd = Date.parse(manifest.validUntil);
  if (instant >= leaseEnd) return slate('lease-expired');
  if (!isOpen(hours, timeZone, instant)) return slate('outside-hours');

  const eligible = manifest.items.filter((item) => isEligible(item, instant));
  const closing = closesAt(hours, timeZone, instant, leaseEnd);
  const content = (visible: ManifestItem[]) => ({
    now: new Date(instant).toISOString(),
    until: new Date(Math.min(closing, ...visible.map(endOf))).toISOString(),
    locale: manifest.locale,
    timeZone,
    template: manifest.template,
    branding,
  });

  const notices = eligible.filter((item) => item.kind === 'notice');
  const urgent = notices
    .filter((notice) => notice.priority === 'priority')
    .sort((a, b) => publishedAt(b) - publishedAt(a) || compareIds(a, b))[0];
  if (urgent) {
    return {
      state: {
        mode: 'priority',
        ...content([urgent]),
        notice: textOf(urgent),
        media: null,
        feeds: [],
      },
      play: null,
    };
  }

  // Only regular notices are left.
  const regular = notices.sort(
    (a, b) => publishedAt(a) - publishedAt(b) || compareIds(a, b),
  );
  const notice =
    regular[Math.floor(instant / NOTICE_ROTATION_MS) % regular.length] ?? null;
  const play = selectPlay(eligible, playback);
  const feeds = eligible.filter((item) => item.kind === 'feed');

  return {
    state: {
      mode: 'normal',
      ...content([
        ...(notice ? [notice] : []),
        ...(play ? [play.item] : []),
        ...feeds,
      ]),
      notice: notice && textOf(notice),
      media: play && currentMedia(play, manifest),
      feeds,
    },
    play,
  };
}

function selectPlay(
  eligible: ManifestItem[],
  { open, after, nextPlayId }: PlaybackPosition,
): OpenPlay | null {
  const media = eligible
    .filter((item) => item.kind === 'media')
    .sort(compareMedia);

  if (open) {
    // A renewal keeps the revision. A different one replaced this item.
    const item = media.find(
      ({ id, revisionId, digest }) =>
        id === open.item.id &&
        revisionId === open.item.revisionId &&
        digest === open.item.digest,
    );
    if (item) return { playId: open.playId, item };
  }

  const cursor = open?.item ?? after;
  const item =
    (cursor && media.find((next) => compareMedia(next, cursor) > 0)) ??
    media[0];
  return item ? { playId: nextPlayId, item } : null;
}

function currentMedia({ playId, item }: OpenPlay, manifest: ManifestPayload) {
  const asset = manifest.assets.find(({ digest }) => digest === item.digest);
  if (!asset) throw new Error(`Asset ${item.digest} is not in the manifest`);
  return {
    playId,
    digest: item.digest,
    mimeType: asset.mimeType,
    durationMs: item.durationMs,
  };
}

/** Intervals are [start, end). A feed has no start. */
function isEligible(item: ManifestItem, instant: number): boolean {
  const hasStarted = item.kind === 'feed' || Date.parse(item.start) <= instant;
  return hasStarted && instant < endOf(item);
}

const endOf = (item: ManifestItem | FeedItem) =>
  Date.parse(item.kind === 'feed' ? item.expiry : item.end);
const publishedAt = (notice: NoticeItem) => Date.parse(notice.publishedAt);
const textOf = ({ title, body }: NoticeItem) => ({ title, body });

const compareIds = (a: { id: string }, b: { id: string }) => {
  const [left, right] = [a.id.toLowerCase(), b.id.toLowerCase()];
  return left < right ? -1 : left > right ? 1 : 0;
};
const compareMedia = (a: MediaCursor, b: MediaCursor) =>
  a.position - b.position || compareIds(a, b);
