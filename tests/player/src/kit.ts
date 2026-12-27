import { readFileSync } from 'node:fs';
import {
  badClip,
  bulk,
  clip,
  clipFile,
  coldBoot,
  expiry,
  longDisconnection,
  manyQuotes,
  mediaItem,
  replacement,
  schedule,
  still,
  type Schedule,
  type ScheduleOptions,
} from './schedules.ts';

export const CASES = [
  't01',
  't02',
  't03',
  'expiry',
  'decode',
  'quotes',
] as const;
export type Case = (typeof CASES)[number];

export interface KitOptions extends Omit<ScheduleOptions, 'generation'> {
  /** Generation of the first schedule. Later ones follow. */
  generation: number;
  /** End of the notice in the expiry case, after the start. */
  endMs: number;
  /** Clip for the decoding case and its length. */
  clip: { path: string; durationMs: number } | null;
}

const MEGABYTE = 1_000_000;
/** Interrupted imports with a chosen stage, and ones cut at any moment. */
const STAGED = 12;
const RAPID = 100;

/** Schedules by directory name, in the order in which to import them. */
export function kitSchedules(
  name: Case,
  options: KitOptions,
): Map<string, Schedule> {
  let { generation } = options;
  const next = (): ScheduleOptions => ({
    locale: options.locale,
    startMs: options.startMs,
    generation: generation++,
  });
  const number = (index: number) => String(index + 1).padStart(3, '0');
  const result = new Map<string, Schedule>();
  switch (name) {
    case 't01':
      result.set('schedule', coldBoot(next()));
      break;
    case 't02':
      result.set('schedule', longDisconnection(next()));
      break;
    case 't03':
      result.set('base', coldBoot(next()));
      for (let index = 0; index < STAGED; index += 1) {
        result.set(
          `staged-${number(index)}`,
          replacement(next(), [clip, bulk(index, 5 * MEGABYTE)]),
        );
      }
      // Text only, so most of each import is the commit.
      for (let index = 0; index < RAPID; index += 1) {
        result.set(`rapid-${number(index)}`, replacement(next(), []));
      }
      result.set('corrupt', replacement(next(), [bulk(200, MEGABYTE)]));
      result.set('full-disk', replacement(next(), [bulk(201, MEGABYTE)]));
      result.set('undecodable', replacement(next(), [badClip, still]));
      break;
    case 'expiry':
      result.set('schedule', expiry(next(), options.endMs));
      break;
    case 'quotes':
      result.set('schedule', manyQuotes(next()));
      break;
    case 'decode': {
      if (!options.clip)
        throw new Error('This case needs --clip and --seconds');
      const { path, durationMs } = options.clip;
      const media = clipFile(readFileSync(path));
      const values = next();
      const item = mediaItem(values, media, 0);
      if (item.kind !== 'media') throw new Error('Expected media');
      result.set(
        'schedule',
        schedule(values, [{ ...item, durationMs }], [media]),
      );
    }
  }
  return result;
}
