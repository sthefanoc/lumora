import { z } from 'zod';
import { bodyText, titleText } from './common.ts';

/**
 * Text rules for a notice draft, shared by the console and API (decision 0012).
 * The two codes below are stable and are the messages of the reported issues.
 *
 * The manifest schema does not repeat these rules, because one item would then
 * invalidate a whole signed schedule. Always render notice text as plain text.
 */
export const MARKUP_NOT_ALLOWED = 'markup_not_allowed';
export const CONTROL_CHARACTER_NOT_ALLOWED = 'control_character_not_allowed';

const hasNoMarkup = (value: string) => !/<[A-Za-z/!?]/.test(value);

export const noticeDraftTextSchema = z.strictObject({
  title: titleText
    .refine(hasNoMarkup, MARKUP_NOT_ALLOWED)
    .refine((value) => !/\p{Cc}/u.test(value), CONTROL_CHARACTER_NOT_ALLOWED),
  /** Line feeds are allowed. */
  body: bodyText
    .refine(hasNoMarkup, MARKUP_NOT_ALLOWED)
    .refine(
      (value) => !/(?!\n)\p{Cc}/u.test(value),
      CONTROL_CHARACTER_NOT_ALLOWED,
    ),
});

export type NoticeDraftText = z.infer<typeof noticeDraftTextSchema>;
