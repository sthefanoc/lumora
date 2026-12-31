import { useEffect, useState } from 'react';
import { Api } from './api/client.ts';
import type { Me } from './api/types.ts';
import { useLanguage } from './language.tsx';
import {
  AccountContext,
  accessesOf,
  OrganizationContext,
  useAccount,
  type Account,
} from './organization.tsx';
import { InvitationPage } from './pages/invitation.tsx';
import { OperatorPage } from './pages/operator.tsx';
import { OrganizationView } from './pages/routes.tsx';
import { Link, useRouter } from './router.tsx';
import { Session } from './session/session.ts';
import { NotFound, Plain, Shell } from './shell.tsx';
import { ErrorMessage } from './ui/errors.tsx';
import { useAction, useLoaded } from './ui/hooks.ts';
import { Button, Dialog, Heading, Show } from './ui/ui.tsx';

type Stage =
  | { name: 'starting' }
  | { name: 'signed-out'; session: Session }
  | { name: 'signed-in'; session: Session }
  | { name: 'renewed' }
  | { name: 'failed'; error: unknown };

/** Effects run twice in development, but an answer can be used only once. */
let started: Promise<{ stage: Stage; returnTo?: string }> | undefined;

async function start(): Promise<{ stage: Stage; returnTo?: string }> {
  try {
    const answer = new URLSearchParams(location.search);
    const isCallback = location.pathname === '/callback';
    if (isCallback && Session.isRenewalWindow(answer)) {
      Session.handOver(answer);
      window.close();
      return { stage: { name: 'renewed' } };
    }
    const session = await Session.load();
    if (isCallback) {
      const returnTo = await session.complete(answer);
      return { stage: { name: 'signed-in', session }, returnTo };
    }
    if (session.wasSignedIn) {
      await session.signIn(currentAddress());
      return { stage: { name: 'starting' } };
    }
    return { stage: { name: 'signed-out', session } };
  } catch (error) {
    return { stage: { name: 'failed', error } };
  }
}

const currentAddress = () =>
  location.pathname + location.search + location.hash;

export function App() {
  const { t } = useLanguage();
  const { navigate } = useRouter();
  const [stage, setStage] = useState<Stage>({ name: 'starting' });
  const { busy, error, run } = useAction();

  useEffect(() => {
    let isCurrent = true;
    started ??= start();
    void started.then(({ stage: next, returnTo }) => {
      if (!isCurrent) return;
      // Also removes the code from the address.
      if (returnTo !== undefined) navigate(returnTo, { replace: true });
      setStage(next);
    });
    return () => {
      isCurrent = false;
    };
    // Runs once: `navigate` changes with every address.
  }, []);

  switch (stage.name) {
    case 'starting':
      return (
        <Plain>
          <p role="status">{t('common.loading')}</p>
        </Plain>
      );
    case 'renewed':
      return (
        <Plain>
          <Heading>{t('signIn.renewed')}</Heading>
          <p>{t('signIn.closeWindow')}</p>
          <p>
            <a href="/">{t('common.home')}</a>
          </p>
        </Plain>
      );
    case 'failed':
      return (
        <Plain>
          <Heading>{t('signIn.failed')}</Heading>
          <ErrorMessage error={stage.error} />
          <p>
            <a className="button primary" href="/">
              {t('common.retry')}
            </a>
          </p>
        </Plain>
      );
    case 'signed-out': {
      const invited = location.pathname === '/invitations';
      return (
        <Plain>
          <Heading>{t(invited ? 'invitation.title' : 'signIn.title')}</Heading>
          <p>{t(invited ? 'invitation.signIn' : 'signIn.explanation')}</p>
          <ErrorMessage error={error} />
          <Button
            kind="primary"
            busy={busy}
            onClick={() =>
              void run(() => stage.session.signIn(currentAddress()))
            }
          >
            {t('signIn.action')}
          </Button>
        </Plain>
      );
    }
    case 'signed-in':
      return <SignedIn session={stage.session} />;
  }
}

function SignedIn({ session }: { session: Session }) {
  const [api] = useState(() => new Api(session));
  const { change } = useLanguage();
  const loaded = useLoaded('me', () => api.get<Me>('/me'));
  const [language, setLanguage] = useState<string>();

  // The language of the person wins over the one of the browser.
  const saved = loaded.data?.consoleLanguage;
  useEffect(() => {
    if (!saved) return;
    change(saved);
    setLanguage(saved);
  }, [saved, change]);

  if (loaded.state !== 'ready') {
    return <Plain>{<Show loaded={loaded}>{() => null}</Show>}</Plain>;
  }
  // Avoids one frame in the wrong language.
  if (language === undefined) return null;
  const account = { session, api, me: loaded.data, reload: loaded.reload };
  return (
    <AccountContext value={account}>
      <SignInAgain account={account} />
      <Views account={account} />
    </AccountContext>
  );
}

function Views({ account }: { account: Account }) {
  const { path, navigate } = useRouter();
  const accesses = accessesOf(account);
  const { me } = account;
  const [, first = '', id] = path.split('/');
  const isHome = path === '/';
  const [only, another] = accesses;
  const home =
    me.operator && accesses.length === 0
      ? '/operator'
      : only && !another && !me.operator
        ? only.path('')
        : null;
  useEffect(() => {
    if (isHome && home) navigate(home, { replace: true });
  }, [isHome, home, navigate]);

  if (path === '/invitations') return <InvitationPage />;

  const needsMfa = (role: string) => role !== 'editor' && !me.mfa;
  if (first === 'operator' && me.operator) {
    return (
      <Shell organization={null}>
        {needsMfa('operator') ? <MfaRequired /> : <OperatorPage />}
      </Shell>
    );
  }
  const organization =
    first === 'organizations'
      ? accesses.find((access) => access.id === id)
      : undefined;
  if (organization) {
    return (
      <OrganizationContext value={organization}>
        <Shell organization={organization}>
          {needsMfa(organization.role) ? <MfaRequired /> : <OrganizationView />}
        </Shell>
      </OrganizationContext>
    );
  }
  if (isHome && home) return null;
  return (
    <Shell organization={null}>
      {isHome ? <Home account={account} /> : <NotFound />}
    </Shell>
  );
}

function Home({ account }: { account: Account }) {
  const { t } = useLanguage();
  const accesses = accessesOf(account);
  if (accesses.length === 0 && !account.me.operator) {
    return (
      <>
        <Heading>{t('home.noAccess')}</Heading>
        <p>{t('home.noAccessHelp')}</p>
      </>
    );
  }
  return (
    <>
      <Heading>{t('home.choose')}</Heading>
      <ul className="cards">
        {accesses.map(({ id, name, role, path }) => (
          <li className="card" key={id}>
            <h2>
              <Link to={path('')}>{name}</Link>
            </h2>
            <p>{t(`role.${role}`)}</p>
          </li>
        ))}
        {account.me.operator && (
          <li className="card">
            <h2>
              <Link to="/operator">{t('operator.title')}</Link>
            </h2>
          </li>
        )}
      </ul>
    </>
  );
}

/** Also shown right after an administrator accepted an invitation. */
function MfaRequired() {
  const { t } = useLanguage();
  const { session } = useAccount();
  const { busy, error, run } = useAction();
  return (
    <>
      <Heading>{t('mfa.title')}</Heading>
      <p>{t('mfa.explanation')}</p>
      <ErrorMessage error={error} />
      <Button
        kind="primary"
        busy={busy}
        onClick={() =>
          void run(() => session.signIn(currentAddress(), { mfa: true }))
        }
      >
        {t('mfa.action')}
      </Button>
    </>
  );
}

/** Asks for a new sign-in above the page, which keeps everything typed. */
function SignInAgain({ account }: { account: Account }) {
  const { t } = useLanguage();
  const { session, me } = account;
  const [expired, setExpired] = useState(false);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    session.onExpired = setExpired;
    return () => {
      session.onExpired = () => undefined;
    };
  }, [session]);

  /** Another person must not send or see the work of this one. */
  const isSamePerson = async (accessToken: string) => {
    const response = await fetch('/v1/me', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return response.ok && ((await response.json()) as Me).id === me.id;
  };

  if (!expired) return null;
  return (
    <Dialog title={t('signIn.expired')} onClose={null}>
      <p>{t('signIn.expiredHelp')}</p>
      <ErrorMessage error={error} />
      <div className="actions">
        <Button
          kind="primary"
          // A closed window gives no signal, so the button always works.
          onClick={() => {
            setError(null);
            session
              .signInAgain({ mfa: me.mfa, isSamePerson })
              .catch((failure: unknown) => setError(failure));
          }}
        >
          {t('signIn.again')}
        </Button>
        <Button onClick={() => void session.signOut()}>
          {t('session.signOut')}
        </Button>
      </div>
    </Dialog>
  );
}
