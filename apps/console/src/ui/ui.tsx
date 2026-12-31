import {
  useEffect,
  useRef,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { useLanguage } from '../language.tsx';
import { Link } from '../router.tsx';
import { ErrorMessage } from './errors.tsx';
import type { Loaded } from './hooks.ts';

/** Heading of a view. It takes the focus, so that a screen reader starts here. */
export function Heading({ children }: { children: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${children} · Lumora`;
  }, [children]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  return (
    <h1 ref={heading} tabIndex={-1}>
      {children}
    </h1>
  );
}

export function Button({
  busy = false,
  kind = 'secondary',
  children,
  disabled,
  ...rest
}: {
  busy?: boolean;
  kind?: 'primary' | 'secondary' | 'danger';
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const { t } = useLanguage();
  return (
    <button
      type="button"
      {...rest}
      className={`button ${kind}`}
      disabled={disabled}
      // Stays focusable. The action itself ignores a second click.
      aria-disabled={busy || undefined}
    >
      {children}
      {busy && <span className="busy"> {t('common.working')}</span>}
    </button>
  );
}

export const ButtonLink = ({
  kind = 'secondary',
  ...rest
}: { kind?: 'primary' | 'secondary' } & Parameters<typeof Link>[0]) => (
  <Link {...rest} className={`button ${kind}`} />
);

/** Announced when it appears. */
export const Success = ({ children }: { children: ReactNode }) => (
  <div className="message success" role="status">
    {children}
  </div>
);

export const Warning = ({ children }: { children: ReactNode }) => (
  <div className="message warning">{children}</div>
);

export const Info = ({ children }: { children: ReactNode }) => (
  <div className="message info">{children}</div>
);

/** A word with a shape, so that color never carries the meaning alone. */
export function Badge({
  tone,
  children,
}: {
  tone: 'good' | 'waiting' | 'bad' | 'neutral';
  children: string;
}) {
  const shape = { good: '●', waiting: '◆', bad: '▲', neutral: '○' }[tone];
  return (
    <span className={`badge ${tone}`}>
      <span aria-hidden="true">{shape} </span>
      {children}
    </span>
  );
}

/** Pairs of a name and a value. Leaves out empty values. */
export function Facts({
  items,
}: {
  items: readonly (readonly [string, ReactNode])[];
}) {
  return (
    <dl className="facts">
      {items
        .filter(([, value]) => value !== null && value !== undefined)
        .map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** Shows the data, or that it is loading or could not be loaded. */
export function Show<T>({
  loaded,
  children,
}: {
  loaded: Loaded<T> & { reload: () => Promise<void> };
  children: (data: T) => ReactNode;
}) {
  const { t } = useLanguage();
  if (loaded.state === 'loading') {
    return (
      <p role="status" className="loading">
        {t('common.loading')}
      </p>
    );
  }
  if (loaded.state === 'failed') {
    return (
      <>
        <ErrorMessage error={loaded.error} />
        <Button onClick={() => void loaded.reload()}>
          {t('common.retry')}
        </Button>
      </>
    );
  }
  return children(loaded.data);
}

/** The browser keeps the focus inside and returns it afterwards. */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  /** Null when the dialog must be answered. */
  onClose: (() => void) | null;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const before = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (before instanceof HTMLElement && before.isConnected) before.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
      // A browser can close it by itself when Escape is pressed again.
      onClose={({ currentTarget }) => {
        if (!currentTarget.isConnected) return;
        if (onClose) onClose();
        else currentTarget.showModal();
      }}
    >
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}

export function ConfirmDialog({
  title,
  action,
  kind = 'danger',
  busy,
  error,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  /** Text of the button, which says what happens. */
  action: string;
  kind?: 'primary' | 'danger';
  busy: boolean;
  error: unknown;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const { t } = useLanguage();
  return (
    <Dialog title={title} onClose={onClose}>
      <ErrorMessage error={error} focus />
      {children}
      <div className="actions">
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button kind={kind} busy={busy} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </Dialog>
  );
}
