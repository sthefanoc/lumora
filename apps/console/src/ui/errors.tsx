import type { FieldErrorCode } from '@lumora/contracts';
import type { ConsoleKey, Translator } from '@lumora/i18n';
import { useEffect, useRef } from 'react';
import { RequestError } from '../api/client.ts';
import { TransferError } from '../api/upload.ts';
import { useLanguage } from '../language.tsx';
import { SignInError } from '../session/oidc.ts';

/** Codes of the API, and those that only a form can find. */
export type FieldCode =
  | FieldErrorCode
  | 'time_skipped'
  | 'time_ambiguous'
  | 'choose_one'
  | 'file_type_not_allowed';

export interface FieldProblem {
  path: string;
  code: FieldCode;
}

/** The form itself found something wrong. Nothing was sent. */
export class FormError extends Error {
  readonly fieldErrors: readonly FieldProblem[];

  constructor(fieldErrors: readonly FieldProblem[]) {
    super('invalid_request');
    this.fieldErrors = fieldErrors;
  }
}

export const problemsOf = (error: unknown): readonly FieldProblem[] =>
  error instanceof RequestError || error instanceof FormError
    ? error.fieldErrors
    : [];

/** A sentence for any failure. Codes never appear on their own. */
export function describeError(
  error: unknown,
  t: Translator<ConsoleKey>,
): string {
  if (error instanceof RequestError) {
    if (error.code === 'rate_limited' && error.retryAfterSeconds !== null) {
      return t('error.rateLimitedFor', { count: error.retryAfterSeconds });
    }
    return t(`error.${error.code}`);
  }
  if (error instanceof FormError) return t('error.invalid_request');
  if (error instanceof TransferError) return t('error.transfer');
  if (error instanceof SignInError) {
    return t(error.message === 'popup' ? 'error.popup' : 'error.signIn');
  }
  return t('error.internal_error');
}

/**
 * Announced by screen readers when it appears. `labels` names the fields of a
 * form, so that every problem is listed, also one without a visible field.
 */
export function ErrorMessage({
  error,
  labels = {},
  texts = {},
  focus = false,
}: {
  error: unknown;
  labels?: Readonly<Record<string, string>>;
  /** Better texts for a code, where this view knows more. */
  texts?: Readonly<Record<string, string>>;
  /** Moves the focus here when the error appears. */
  focus?: boolean;
}) {
  const { t } = useLanguage();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error && focus) box.current?.focus();
  }, [error, focus]);
  if (!error) return null;

  const problems = problemsOf(error);
  const { requestId = null, code = '' } =
    error instanceof RequestError ? error : {};
  return (
    <div className="message error" role="alert" ref={box} tabIndex={-1}>
      <p>
        <strong>{t('error.label')}</strong>{' '}
        {texts[code] ?? describeError(error, t)}
      </p>
      {problems.length > 0 && (
        <ul>
          {problems.map(({ path, code }, index) => {
            const label = labels[path] ?? labels[path.split('.')[0] ?? ''];
            const text = t(`field.${code}`);
            return (
              <li key={index}>
                {label
                  ? t('error.field', { field: label, problem: text })
                  : text}
              </li>
            );
          })}
        </ul>
      )}
      {requestId && problems.length === 0 && (
        <p className="detail">{t('error.requestId', { id: requestId })}</p>
      )}
    </div>
  );
}
