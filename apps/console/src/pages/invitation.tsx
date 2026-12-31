import { useState } from 'react';
import { Plain } from '../shell.tsx';
import { useLanguage } from '../language.tsx';
import { useAccount } from '../organization.tsx';
import { useRouter } from '../router.tsx';
import { ErrorMessage } from '../ui/errors.tsx';
import { useAction } from '../ui/hooks.ts';
import { Button, Heading, Warning } from '../ui/ui.tsx';

/** The fragment never reaches a server, so no log holds the token. */
export function InvitationPage() {
  const { t } = useLanguage();
  const { api, session, reload } = useAccount();
  const { navigate } = useRouter();
  const { busy, error, run } = useAction();
  const [token] = useState(() =>
    new URLSearchParams(location.hash.slice(1)).get('token'),
  );
  return (
    <Plain>
      <Heading>{t('invitation.title')}</Heading>
      {token === null ? (
        <Warning>{t('invitation.incomplete')}</Warning>
      ) : (
        <>
          <p>{t('invitation.explanation')}</p>
          <ErrorMessage
            error={error}
            // Unknown, used and expired tokens get the same answer.
            texts={{ not_found: t('invitation.invalid') }}
          />
          <div className="actions">
            <Button
              kind="primary"
              busy={busy}
              onClick={() =>
                void run(async () => {
                  const { organizationId } = await api.post<{
                    organizationId: string;
                  }>('/invitations/accept', { body: { token } });
                  await reload();
                  navigate(`/organizations/${organizationId}`, {
                    replace: true,
                  });
                })
              }
            >
              {t('invitation.accept')}
            </Button>
            <Button onClick={() => void session.signOut()}>
              {t('invitation.otherPerson')}
            </Button>
          </div>
        </>
      )}
      <p>
        <a href="/">{t('common.home')}</a>
      </p>
    </Plain>
  );
}
