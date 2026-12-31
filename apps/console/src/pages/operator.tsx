import { useState } from 'react';
import type { DeviceHealth, Organization } from '../api/types.ts';
import { useContactText } from '../data.ts';
import { useLanguage } from '../language.tsx';
import { useAccount } from '../organization.tsx';
import { Form, TextField } from '../ui/form.tsx';
import { ErrorMessage } from '../ui/errors.tsx';
import { useAction, useLoaded, useNow } from '../ui/hooks.ts';
import {
  Badge,
  Button,
  Dialog,
  Facts,
  Heading,
  Show,
  Success,
} from '../ui/ui.tsx';
import { InvitationLink } from './members.tsx';
import { RevokeDialog } from './screens.tsx';

/** For platform operators. The API returns no content of a tenant here. */
export function OperatorPage() {
  const { t, dateTime } = useLanguage();
  const { api, me } = useAccount();
  const contactText = useContactText();
  const now = useNow();
  const reissue = useAction();
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<DeviceHealth | null>(null);
  const [isRevoked, setIsRevoked] = useState(false);
  const [invitation, setInvitation] = useState<{
    name: string;
    link: string;
  }>();
  const loaded = useLoaded('operator', () =>
    Promise.all([
      api.all<Organization>('/organizations'),
      api.all<DeviceHealth>('/operator/devices'),
    ]),
  );
  return (
    <>
      <div className="title-row">
        <Heading>{t('operator.title')}</Heading>
        <Button kind="primary" onClick={() => setCreating(true)}>
          {t('operator.newOrganization')}
        </Button>
      </div>
      <Facts
        items={[[t('operator.ownId'), <code key="id">{me.operator?.id}</code>]]}
      />
      <p>{t('operator.ownIdHelp')}</p>
      {invitation && <InvitationLink {...invitation} />}
      <ErrorMessage error={reissue.error} />
      {isRevoked && <Success>{t('pairing.revoked')}</Success>}
      <Show loaded={loaded}>
        {([organizations, devices]) => (
          <>
            <h2>{t('operator.organizations')}</h2>
            {organizations.length === 0 && <p>{t('operator.none')}</p>}
            <ul className="cards">
              {organizations.map(({ id, name, createdAt }) => (
                <li className="card" key={id}>
                  <h3>{name}</h3>
                  <Facts
                    items={[
                      ['ID', <code key="id">{id}</code>],
                      [t('operator.createdAt'), dateTime(createdAt)],
                    ]}
                  />
                  <Button
                    busy={reissue.busy}
                    aria-label={t('operator.reissueNamed', { name })}
                    onClick={() =>
                      void reissue.run(async () => {
                        const { link } = await api.post<{ link: string }>(
                          `/organizations/${id}/administrator-invitation`,
                        );
                        setInvitation({ name, link });
                      })
                    }
                  >
                    {t('operator.reissue')}
                  </Button>
                </li>
              ))}
            </ul>
            <h2>{t('operator.devices')}</h2>
            {devices.length === 0 && <p>{t('operator.noDevices')}</p>}
            <ul className="cards">
              {devices.map((device) => (
                <li className="card" key={device.bindingId}>
                  <h3>
                    <code>{device.screenId}</code>
                  </h3>
                  <p>{contactText(device.lastContactAt, now)}</p>
                  {device.generationBehind && (
                    <p>
                      <Badge tone="bad">{t('operator.generationBehind')}</Badge>
                    </p>
                  )}
                  <Facts
                    items={[
                      [
                        t('operator.organization'),
                        organizations.find(
                          ({ id }) => id === device.organizationId,
                        )?.name ?? device.organizationId,
                      ],
                      [
                        t('operator.generations'),
                        `${device.activeGeneration ?? '–'} / ${device.issuedGeneration}`,
                      ],
                      [t('operator.queuedEvents'), device.queuedEvents],
                    ]}
                  />
                  <Button
                    kind="danger"
                    aria-label={t('revoke.actionNamed', {
                      name: device.screenId,
                    })}
                    onClick={() => setRevoking(device)}
                  >
                    {t('revoke.action')}
                  </Button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Show>
      {creating && (
        <OrganizationDialog
          onClose={() => setCreating(false)}
          onCreated={async (created) => {
            setCreating(false);
            setInvitation(created);
            await loaded.reload();
          }}
        />
      )}
      {revoking && (
        <RevokeDialog
          api={api}
          bindingId={revoking.bindingId}
          onClose={() => setRevoking(null)}
          onRevoked={async () => {
            setRevoking(null);
            setIsRevoked(true);
            await loaded.reload();
          }}
        />
      )}
    </>
  );
}

function OrganizationDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (invitation: { name: string; link: string }) => Promise<void>;
}) {
  const { t } = useLanguage();
  const { api } = useAccount();
  const action = useAction();
  const [name, setName] = useState('');
  const [administratorName, setAdministratorName] = useState('');
  const labels = {
    name: t('operator.organizationName'),
    administratorName: t('operator.administratorName'),
  };
  return (
    <Dialog title={t('operator.newOrganization')} onClose={onClose}>
      <Form
        error={action.error}
        labels={labels}
        onSubmit={() =>
          void action.run(async () => {
            const { administratorInvitation } = await api.post<{
              administratorInvitation: { link: string };
            }>('/organizations', { body: { name, administratorName } });
            await onCreated({
              name: administratorName,
              link: administratorInvitation.link,
            });
          })
        }
      >
        <TextField
          name="name"
          label={labels.name}
          limit={100}
          value={name}
          onChange={setName}
        />
        <TextField
          name="administratorName"
          label={labels.administratorName}
          limit={100}
          value={administratorName}
          onChange={setAdministratorName}
        />
        <div className="actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button kind="primary" type="submit" busy={action.busy}>
            {t('operator.create')}
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}
