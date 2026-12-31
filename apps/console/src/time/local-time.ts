/**
 * Conversion between instants and the local time of a zone (decision 0004).
 * A local time has the form of an `<input type="datetime-local">`:
 * `2027-04-01T09:30`.
 */

const HOUR_MS = 60 * 60 * 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Local time of an instant, to the minute. */
export function toLocal(instant: number, timeZone: string): string {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  );
  const { year = '', month, day, hour, minute } = parts;
  return `${year.padStart(4, '0')}-${month}-${day}T${hour}:${minute}`;
}

/**
 * Every instant with this local time, in order: none when the zone skips it,
 * two when it occurs twice. `null` when the text is not a date and time.
 */
export function toInstants(local: string, timeZone: string): number[] | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const asUtc = Date.parse(`${local}:00Z`);
  if (Number.isNaN(asUtc)) return null;
  // The offsets around this time. No zone changes twice within two days.
  const offsets = [-26, -13, 0, 13, 26].map((hours) => {
    const instant = asUtc + hours * HOUR_MS;
    return (
      Date.parse(`${toLocal(instant, timeZone)}:00Z`) -
      Math.floor(instant / 60_000) * 60_000
    );
  });
  return [...new Set(offsets.map((offset) => asUtc - offset))]
    .filter((instant) => toLocal(instant, timeZone) === local)
    .sort((a, b) => a - b);
}

/** Offset from UTC at an instant, such as `UTC−03:00`. */
export function offsetName(instant: number, timeZone: string): string {
  const name =
    new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
      .formatToParts(instant)
      .find(({ type }) => type === 'timeZoneName')?.value ?? 'GMT';
  const offset = name.slice('GMT'.length) || '+00:00';
  return `UTC${offset.replace('-', '−')}`;
}
