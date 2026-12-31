import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  type ReactNode,
} from 'react';
import { useLanguage } from '../language.tsx';
import { offsetName, toInstants, toLocal } from '../time/local-time.ts';
import { ErrorMessage, problemsOf, type FieldProblem } from './errors.tsx';

const ErrorContext = createContext<readonly FieldProblem[]>([]);

/** Texts of the problems with one field, or with a part of it. */
function useProblems(name: string): string[] {
  const { t } = useLanguage();
  const texts = useContext(ErrorContext)
    .filter(({ path }) => path === name || path.startsWith(`${name}.`))
    .map(({ code }) => t(`field.${code}`));
  return [...new Set(texts)];
}

/**
 * Shows the error above the fields and beside each one, and moves the focus to
 * the first field with a problem.
 */
export function Form({
  error,
  labels,
  onSubmit,
  children,
}: {
  error: unknown;
  labels: Readonly<Record<string, string>>;
  onSubmit: () => void;
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const problems = problemsOf(error);
  useEffect(() => {
    if (!error) return;
    const field = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"], [data-invalid="true"] input',
    );
    (
      field ?? form.current?.querySelector<HTMLElement>('.message.error')
    )?.focus();
  }, [error]);
  return (
    <form
      ref={form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <ErrorMessage error={error} labels={labels} />
      <ErrorContext value={problems}>{children}</ErrorContext>
    </form>
  );
}

interface FieldProps {
  /** Path of the field in an answer of the API. */
  name: string;
  label: string;
  hint?: ReactNode;
}

function Problems({ id, texts }: { id: string; texts: string[] }) {
  if (texts.length === 0) return null;
  return (
    <p className="field-error" id={id}>
      {texts.join(' ')}
    </p>
  );
}

function useField(name: string, hint: ReactNode) {
  const id = useId();
  const problems = useProblems(name);
  const describedBy = [
    ...(hint ? [`${id}-hint`] : []),
    ...(problems.length > 0 ? [`${id}-error`] : []),
  ].join(' ');
  return {
    id,
    problems,
    control: {
      id,
      name,
      'aria-invalid': problems.length > 0,
      ...(describedBy && { 'aria-describedby': describedBy }),
    },
  };
}

export function TextField({
  name,
  label,
  hint,
  value,
  onChange,
  lines = 1,
  limit,
  type = 'text',
  required = true,
}: FieldProps & {
  value: string;
  onChange: (value: string) => void;
  lines?: number;
  /** Largest number of characters. Longer text is refused, never cut. */
  limit?: number;
  type?: 'text' | 'number' | 'time';
  required?: boolean;
}) {
  const { t, number } = useLanguage();
  const length = [...value.normalize('NFC').trim()].length;
  const count =
    limit === undefined
      ? null
      : t('form.characters', { used: number(length), limit: number(limit) });
  const help = [hint, count].filter(Boolean);
  const { id, problems, control } = useField(name, help.length > 0);
  const shared = {
    ...control,
    value,
    required,
    onChange: ({ target }: { target: { value: string } }) =>
      onChange(target.value),
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {lines > 1 ? (
        <textarea {...shared} rows={lines} />
      ) : (
        <input {...shared} type={type} autoComplete="off" />
      )}
      {help.length > 0 && (
        <p className="hint" id={`${id}-hint`}>
          {hint} {count}
        </p>
      )}
      <Problems id={`${id}-error`} texts={problems} />
    </div>
  );
}

export interface Option<Value extends string> {
  value: Value;
  label: string;
}

export function SelectField<Value extends string>({
  name,
  label,
  hint,
  value,
  options,
  onChange,
}: FieldProps & {
  value: Value;
  options: readonly Option<Value>[];
  onChange: (value: Value) => void;
}) {
  const { id, problems, control } = useField(name, hint);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        {...control}
        value={value}
        onChange={({ target }) => onChange(target.value as Value)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      <Problems id={`${id}-error`} texts={problems} />
    </div>
  );
}

export interface Choice<Value extends string> extends Option<Value> {
  detail?: ReactNode;
  lang?: string;
}

/** Radio buttons, or checkboxes with `multiple`. */
export function ChoiceField<Value extends string>({
  name,
  label,
  hint,
  choices,
  selected,
  onChange,
  multiple = false,
}: FieldProps & {
  choices: readonly Choice<Value>[];
  selected: readonly Value[];
  onChange: (selected: Value[]) => void;
  multiple?: boolean;
}) {
  const { id, problems, control } = useField(name, hint);
  const describedBy = control['aria-describedby'];
  return (
    <fieldset
      className="field"
      data-invalid={problems.length > 0}
      aria-describedby={describedBy}
    >
      <legend>{label}</legend>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {choices.map(({ value, label: text, detail, lang }, index) => (
        <div className="choice" key={value}>
          <input
            id={`${id}-${index}`}
            type={multiple ? 'checkbox' : 'radio'}
            name={multiple ? undefined : id}
            checked={selected.includes(value)}
            aria-describedby={
              [detail ? `${id}-${index}-detail` : '', describedBy ?? '']
                .filter(Boolean)
                .join(' ') || undefined
            }
            onChange={({ target }) => {
              if (!multiple) onChange([value]);
              else if (target.checked) onChange([...selected, value]);
              else onChange(selected.filter((other) => other !== value));
            }}
          />
          <label htmlFor={`${id}-${index}`} lang={lang}>
            {text}
          </label>
          {detail && (
            <div className="detail" id={`${id}-${index}-detail`}>
              {detail}
            </div>
          )}
        </div>
      ))}
      <Problems id={`${id}-error`} texts={problems} />
    </fieldset>
  );
}

/** A local time as typed. `choice` tells two equal local times apart. */
export interface LocalTime {
  text: string;
  choice: number | null;
}

export const emptyTime: LocalTime = { text: '', choice: null };

export function toLocalTime(instant: string | number, zone: string): LocalTime {
  const at = Math.floor(new Date(instant).getTime() / 60_000) * 60_000;
  const text = toLocal(at, zone);
  const instants = toInstants(text, zone) ?? [];
  return { text, choice: instants.length > 1 ? instants.indexOf(at) : null };
}

/** The instant in the format of the API, or the reason why there is none. */
export function readTime(
  { text, choice }: LocalTime,
  zone: string,
):
  | { instant: string; problem: null }
  | { instant: null; problem: 'required' | 'time_skipped' | 'time_ambiguous' } {
  const instants = toInstants(text, zone);
  if (instants === null) return { instant: null, problem: 'required' };
  if (instants.length === 0) return { instant: null, problem: 'time_skipped' };
  const chosen = instants.length === 1 ? instants[0] : instants[choice ?? -1];
  if (chosen === undefined) return { instant: null, problem: 'time_ambiguous' };
  return { instant: new Date(chosen).toISOString(), problem: null };
}

/**
 * A date and time in a zone, usually the one of the venue. It repeats the
 * result in words, and asks which one is meant when a clock change repeats it.
 */
export function DateTimeField({
  name,
  label,
  hint,
  zone,
  value,
  onChange,
  required = true,
}: FieldProps & {
  zone: string;
  required?: boolean;
  value: LocalTime;
  onChange: (value: LocalTime) => void;
}) {
  const { t, dateTime } = useLanguage();
  const { id, problems, control } = useField(name, true);
  const instants = toInstants(value.text, zone) ?? [];
  const { instant } = readTime(value, zone);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        {...control}
        type="datetime-local"
        value={value.text}
        max="9999-12-31T23:59"
        required={required}
        onChange={({ target }) =>
          onChange({ text: target.value, choice: null })
        }
      />
      <p className="hint" id={`${id}-hint`}>
        {hint} {t('time.zone', { zone })}{' '}
        {instant !== null && <strong>{dateTime(instant, zone)}</strong>}
      </p>
      {instants.length > 1 && (
        <fieldset className="repeated-time">
          <legend>{t('time.repeated')}</legend>
          {instants.map((option, index) => (
            <div className="choice" key={option}>
              <input
                id={`${id}-choice-${index}`}
                type="radio"
                name={`${id}-choice`}
                checked={value.choice === index}
                onChange={() => onChange({ ...value, choice: index })}
              />
              <label htmlFor={`${id}-choice-${index}`}>
                {t(index === 0 ? 'time.first' : 'time.second', {
                  offset: offsetName(option, zone),
                })}
              </label>
            </div>
          ))}
        </fieldset>
      )}
      <Problems id={`${id}-error`} texts={problems} />
    </div>
  );
}
