import type { Hours, OpeningInterval } from '@lumora/contracts';

/** Operating hours in venue-local weekday and time (decision 0004). */

const MINUTE_MS = 60_000;
const DAY = 24 * 60;
const WEEK = 7 * DAY;

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Local minutes since Monday 00:00. */
function minuteOfWeek(timeZone: string, instant: number): number {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const part = (type: string) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  return (
    WEEKDAYS.indexOf(part('weekday')) * DAY +
    Number(part('hour')) * 60 +
    Number(part('minute'))
  );
}

const minutes = (time: string) =>
  Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

/** Minutes until the interval ends, or 0 when `minute` is outside it. */
function remaining(interval: OpeningInterval, minute: number): number {
  const open = minutes(interval.open);
  // A close that is not later than open falls on the next day.
  const length = (minutes(interval.close) - open + DAY) % DAY || DAY;
  const start = (interval.day - 1) * DAY + open;
  const elapsed = (minute - start + WEEK) % WEEK;
  return Math.max(0, length - elapsed);
}

/** Minutes until the merged intervals end, or 0 when closed. */
function openMinutes(hours: OpeningInterval[], minute: number): number {
  let total = 0;
  while (total < WEEK) {
    const longest = Math.max(
      ...hours.map((interval) => remaining(interval, (minute + total) % WEEK)),
    );
    if (longest === 0) return total;
    total += longest;
  }
  return Infinity;
}

export function isOpen(
  hours: Hours,
  timeZone: string,
  instant: number,
): boolean {
  if (hours === 'always') return true;
  return openMinutes(hours, minuteOfWeek(timeZone, instant)) > 0;
}

/**
 * First instant after `instant` at which an open venue is closed, or `limit`
 * when that comes first. Both are UTC milliseconds.
 */
export function closesAt(
  hours: Hours,
  timeZone: string,
  instant: number,
  limit: number,
): number {
  if (hours === 'always') return limit;

  let current = instant;
  while (current < limit) {
    const local = minuteOfWeek(timeZone, current);
    const open = openMinutes(hours, local);
    if (open === 0) return current;

    const minuteStart = Math.floor(current / MINUTE_MS) * MINUTE_MS;
    const end = Math.min(minuteStart + open * MINUTE_MS, limit);
    /** Whether local time advanced evenly from `current` to `target`. */
    const isSteady = (target: number) =>
      (minuteOfWeek(timeZone, target) -
        local -
        Math.floor((target - minuteStart) / MINUTE_MS)) %
        WEEK ===
      0;
    if (isSteady(end)) return end;

    // The zone changes its offset on the way. Continue from that instant.
    let before = minuteStart;
    let after = Math.ceil(end / MINUTE_MS) * MINUTE_MS;
    while (after - before > MINUTE_MS) {
      const middle = Math.floor((before + after) / 2 / MINUTE_MS) * MINUTE_MS;
      if (isSteady(middle)) before = middle;
      else after = middle;
    }
    current = after;
  }
  return limit;
}
