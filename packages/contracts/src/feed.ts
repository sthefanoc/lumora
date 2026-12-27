import { z } from 'zod';
import { text, utcTimestamp } from './common.ts';

/** Feed items of a schema 1 manifest, as defined in decision 0012. */

const MINUTE_MS = 60_000;

const label = text(40);
const currency = z.string().regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 code');
/** Kept as text so that no precision is lost. */
const decimal = z
  .string()
  .regex(/^-?(0|[1-9]\d*)(\.\d+)?$/, 'Expected a decimal number');
const languageTag = z.string().refine((value) => {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
}, 'Expected a BCP 47 language tag');

const quote = { value: decimal, changePercent: decimal.nullable() };

function feedItem<Feed extends string, Value extends z.ZodType>(
  feed: Feed,
  limitMinutes: number,
  maxValues: number,
  value: Value,
) {
  return z
    .strictObject({
      id: z.uuid(),
      kind: z.literal('feed'),
      feed: z.literal(feed),
      /** Internal identifier. Never displayed. */
      source: z.string().regex(/\S/, 'Expected a source'),
      attribution: text(80),
      /** Time the provider states for the data. Displayed. */
      observedAt: utcTimestamp,
      /** Time the server received the data. For diagnosis only. */
      fetchedAt: utcTimestamp,
      /** Delay disclosed by the licence. Displayed above 0. */
      delayMinutes: z.int().nonnegative(),
      expiry: utcTimestamp,
      values: z.array(value).min(1).max(maxValues),
    })
    .superRefine((item, context) => {
      const { observedAt, delayMinutes, expiry } = item as {
        observedAt: string;
        delayMinutes: number;
        expiry: string;
      };
      const age = Date.parse(expiry) - Date.parse(observedAt);
      if (age <= 0) {
        context.addIssue({
          code: 'custom',
          path: ['expiry'],
          message: 'expiry must be after observedAt',
        });
      } else if (age > (delayMinutes + limitMinutes) * MINUTE_MS) {
        context.addIssue({
          code: 'custom',
          path: ['expiry'],
          message: `expiry exceeds observedAt plus delay plus ${limitMinutes} minutes`,
        });
      }
    });
}

export const feedItemSchema = z.discriminatedUnion('feed', [
  feedItem(
    'weather',
    120,
    1,
    z.strictObject({
      location: label,
      temperatureCelsius: z.number(),
      highCelsius: z.number().nullable(),
      lowCelsius: z.number().nullable(),
      condition: z.enum([
        'clear',
        'partly-cloudy',
        'cloudy',
        'fog',
        'rain',
        'thunderstorm',
        'snow',
      ]),
    }),
  ),
  feedItem(
    'headlines',
    120,
    5,
    z.strictObject({
      text: text(120),
      language: languageTag,
      publishedAt: utcTimestamp,
    }),
  ),
  feedItem(
    'fx',
    15,
    6,
    z.strictObject({ base: currency, quote: currency, ...quote }),
  ),
  feedItem(
    'equities',
    15,
    6,
    z.strictObject({
      symbol: label,
      name: label,
      exchange: label,
      currency,
      ...quote,
    }),
  ),
  feedItem(
    'indices',
    15,
    6,
    z.strictObject({ symbol: label, name: label, exchange: label, ...quote }),
  ),
]);

export type FeedItem = z.infer<typeof feedItemSchema>;
