import type { ReactNode } from 'react';
import type { Me } from './api/types.ts';
import { LANGUAGES, useLanguage } from './language.tsx';
import {
  accessesOf,
  useAccount,
  type OrganizationAccess,
} from './organization.tsx';
import { Link, useRouter } from './router.tsx';
import { ErrorMessage } from './ui/errors.tsx';
import { useAction } from './ui/hooks.ts';
import { Button, Heading, Info } from './ui/ui.tsx';

/** Header and navigation around every view. */
export function Shell({
  organization,
  children,
}: {
  organization: OrganizationAccess | null;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const account = useAccount();
  const { path } = useRouter();
  const action = useAction();
  const several =
    accessesOf(account).length + (account.me.operator ? 1 : 0) > 1;

  const views: [string, string][] = organization
    ? [
        [organization.path(''), t('nav.venues')],
        [organization.path('/campaigns'), t('nav.campaigns')],
        ...(organization.role === 'editor'
          ? []
          : ([
              [organization.path('/media'), t('nav.media')],
              [organization.path('/members'), t('nav.members')],
              [organization.path('/history'), t('nav.history')],
            ] satisfies [string, string][])),
      ]
    : [];
  /** The first view also holds everything below a venue. */
  const isCurrent = (view: string, index: number) =>
    index === 0
      ? !views.slice(1).some(([other]) => path.startsWith(other))
      : path.startsWith(view);

  return (
    <>
      <a className="skip-link" href="#main">
        {t('nav.skip')}
      </a>
      <header className="top">
        <div className="identity">
          <Link className="brand" to="/">
            Lumora
          </Link>
          {organization && <span>{organization.name}</span>}
          {several && organization && <Link to="/">{t('nav.switch')}</Link>}
        </div>
        <div className="session">
          <LanguageSelect onError={action.setError} />
          <Button onClick={() => void account.session.signOut()}>
            {t('session.signOut')}
          </Button>
        </div>
        {views.length > 0 && (
          <nav aria-label={t('nav.label')}>
            <ul>
              {views.map(([view, name], index) => (
                <li key={view}>
                  <Link
                    to={view}
                    aria-current={isCurrent(view, index) ? 'page' : undefined}
                  >
                    {name}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>
      <main id="main" tabIndex={-1}>
        <ErrorMessage error={action.error} />
        {organization?.role === 'operator' && (
          <Info>{t('operator.readOnly')}</Info>
        )}
        {/* A new address is a new view, with its own state and focus. */}
        <div key={path}>{children}</div>
      </main>
    </>
  );
}

/** Saves the language for this person, on every device. */
function LanguageSelect({ onError }: { onError: (error: unknown) => void }) {
  const { t, locale, change } = useLanguage();
  const { api } = useAccount();
  return (
    <label className="language">
      <span>{t('session.language')}</span>
      <select
        value={locale}
        onChange={({ target }) => {
          const next = target.value as typeof locale;
          onError(null);
          change(next);
          api
            .patch<Me>('/me', { body: { consoleLanguage: next } })
            .catch(onError);
        }}
      >
        {LANGUAGES.map(({ locale: value, name }) => (
          <option key={value} value={value} lang={value}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A page without navigation. */
export function Plain({ children }: { children: ReactNode }) {
  return (
    <div className="plain">
      <header>
        <span className="brand">Lumora</span>
      </header>
      <main>{children}</main>
    </div>
  );
}

export function NotFound() {
  const { t } = useLanguage();
  return (
    <>
      <Heading>{t('notFound.title')}</Heading>
      <p>{t('notFound.explanation')}</p>
      <p>
        <Link to="/">{t('common.home')}</Link>
      </p>
    </>
  );
}
