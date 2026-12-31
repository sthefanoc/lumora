import { useState } from 'react';
import type { Api } from '../api/client.ts';
import type { Binding, Group, Pairing, Screen, Venue } from '../api/types.ts';
import { contactOf, useContactText, useContactTime } from '../data.ts';
import { useLanguage } from '../language.tsx';
import { useOrganization } from '../organization.tsx';
import { Link } from '../router.tsx';
import { ErrorMessage } from '../ui/errors.tsx';
import { ChoiceField, Form, TextField } from '../ui/form.tsx';
import { useAction, useLoaded, useNow } from '../ui/hooks.ts';
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  Facts,
  Info,
  Show,
  Success,
  Warning,
} from '../ui/ui.tsx';
import { VenueFrame, VersionConflict } from './venues.tsx';

function ContactBadge({ lastContactAt }: { lastContactAt: string | null }) {
  const { t } = useLanguage();
  const isRecent = contactOf(lastContactAt, useNow()) === 'recent';
  return (
    <Badge tone={isRecent ? 'good' : 'waiting'}>
      {t(isRecent ? 'contact.online' : 'contact.offline')}
    </Badge>
  );
}

export function ScreensPage({ venueId }: { venueId: string }) {
  const { t } = useLanguage();
  const { api, role, path } = useOrganization();
  const contactText = useContactText();
  const now = useNow();
  const [editing, setEditing] = useState<Group | 'new' | null>(null);
  const [removing, setRemoving] = useState<Group | null>(null);
  const [adding, setAdding] = useState(false);
  const removal = useAction();
  const loaded = useLoaded(
    `screens ${venueId}`,
    () =>
      Promise.all([
        api.get<Venue>(`/venues/${venueId}`),
        api.all<Screen>(`/venues/${venueId}/screens`),
        api.all<Group>(`/venues/${venueId}/groups`),
      ]),
    { everyMs: 15_000 },
  );
  const canWrite = role === 'administrator';
  return (
    <Show loaded={loaded}>
      {([venue, screens, groups]) => (
        <VenueFrame
          venue={venue}
          title={t('venue.screens')}
          current="screens"
          action={
            canWrite && (
              <Button kind="primary" onClick={() => setAdding(true)}>
                {t('screen.new')}
              </Button>
            )
          }
        >
          {screens.length === 0 ? (
            <p>{t('screen.none')}</p>
          ) : (
            <ul className="cards">
              {screens.map(({ id, placement, lastContactAt }) => (
                <li className="card" key={id}>
                  <h2>
                    <Link to={path(`/screens/${id}`)}>{placement}</Link>
                  </h2>
                  <p>
                    <ContactBadge lastContactAt={lastContactAt} />{' '}
                    {contactText(lastContactAt, now, venue.timeZone)}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <div className="title-row">
            <h2>{t('group.title')}</h2>
            {canWrite && screens.length > 0 && (
              <Button onClick={() => setEditing('new')}>
                {t('group.new')}
              </Button>
            )}
          </div>
          <p>{t('group.explanation')}</p>
          {groups.length === 0 ? (
            <p>{t('group.none')}</p>
          ) : (
            <ul className="cards">
              {groups.map((group) => (
                <li className="card" key={group.id}>
                  <h3>{group.name}</h3>
                  <ul>
                    {screens
                      .filter(({ id }) => group.screenIds.includes(id))
                      .map(({ id, placement }) => (
                        <li key={id}>{placement}</li>
                      ))}
                  </ul>
                  {canWrite && (
                    <div className="actions">
                      <Button
                        aria-label={t('group.editNamed', { name: group.name })}
                        onClick={() => setEditing(group)}
                      >
                        {t('common.edit')}
                      </Button>
                      <Button
                        aria-label={t('group.removeNamed', {
                          name: group.name,
                        })}
                        onClick={() => setRemoving(group)}
                      >
                        {t('common.remove')}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {adding && (
            <ScreenDialog
              venueId={venueId}
              onClose={() => setAdding(false)}
              onSaved={loaded.reload}
            />
          )}
          {editing && (
            <GroupDialog
              venueId={venueId}
              group={editing === 'new' ? null : editing}
              screens={screens}
              onClose={() => setEditing(null)}
              onSaved={loaded.reload}
            />
          )}
          {removing && (
            <ConfirmDialog
              title={t('group.removeNamed', { name: removing.name })}
              action={t('common.remove')}
              busy={removal.busy}
              error={removal.error}
              onClose={() => {
                removal.setError(null);
                setRemoving(null);
              }}
              onConfirm={() =>
                void removal.run(async () => {
                  await api.delete(`/groups/${removing.id}`, {
                    version: removing.version,
                  });
                  await loaded.reload();
                  setRemoving(null);
                })
              }
            >
              <p>{t('group.removeHelp')}</p>
            </ConfirmDialog>
          )}
        </VenueFrame>
      )}
    </Show>
  );
}

function ScreenDialog({
  venueId,
  screen,
  onClose,
  onSaved,
}: {
  venueId: string;
  screen?: Screen;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const { api } = useOrganization();
  const action = useAction();
  const [placement, setPlacement] = useState(screen?.placement ?? '');
  const labels = { placement: t('screen.placement') };
  return (
    <Dialog
      title={t(screen ? 'screen.rename' : 'screen.new')}
      onClose={onClose}
    >
      <Form
        error={action.error}
        labels={labels}
        onSubmit={() =>
          void action.run(async () => {
            if (screen) {
              await api.patch(`/screens/${screen.id}`, {
                body: { placement },
                version: screen.version,
              });
            } else {
              await api.post(`/venues/${venueId}/screens`, {
                body: { placement, orientation: 'portrait' },
              });
            }
            await onSaved();
            onClose();
          })
        }
      >
        <VersionConflict
          error={action.error}
          onReload={() => void onSaved().then(onClose)}
        />
        <TextField
          name="placement"
          label={labels.placement}
          hint={t('screen.placementHint')}
          limit={60}
          value={placement}
          onChange={setPlacement}
        />
        <div className="actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button kind="primary" type="submit" busy={action.busy}>
            {t('common.save')}
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}

function GroupDialog({
  venueId,
  group,
  screens,
  onClose,
  onSaved,
}: {
  venueId: string;
  group: Group | null;
  screens: Screen[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const { api } = useOrganization();
  const action = useAction();
  const [name, setName] = useState(group?.name ?? '');
  const [screenIds, setScreenIds] = useState(group?.screenIds ?? []);
  const labels = { name: t('group.name'), screenIds: t('group.screens') };
  return (
    <Dialog title={t(group ? 'group.edit' : 'group.new')} onClose={onClose}>
      <Form
        error={action.error}
        labels={labels}
        onSubmit={() =>
          void action.run(async () => {
            const body = { name, screenIds };
            if (group) {
              await api.patch(`/groups/${group.id}`, {
                body,
                version: group.version,
              });
            } else {
              await api.post(`/venues/${venueId}/groups`, { body });
            }
            await onSaved();
            onClose();
          })
        }
      >
        <VersionConflict
          error={action.error}
          onReload={() => void onSaved().then(onClose)}
        />
        <TextField
          name="name"
          label={labels.name}
          limit={60}
          value={name}
          onChange={setName}
        />
        <ChoiceField
          name="screenIds"
          label={labels.screenIds}
          multiple
          choices={screens.map(({ id, placement }) => ({
            value: id,
            label: placement,
          }))}
          selected={screenIds}
          onChange={setScreenIds}
        />
        <div className="actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button kind="primary" type="submit" busy={action.busy}>
            {t('common.save')}
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}

export function ScreenPage({ screenId }: { screenId: string }) {
  const { api } = useOrganization();
  const loaded = useLoaded(
    `screen ${screenId}`,
    async () => {
      const screen = await api.get<Screen>(`/screens/${screenId}`);
      const [venue, bindings] = await Promise.all([
        api.get<Venue>(`/venues/${screen.venueId}`),
        api.all<Binding>(`/screens/${screenId}/bindings`),
      ]);
      return { screen, venue, bindings };
    },
    { everyMs: 3_000 },
  );
  return (
    <Show loaded={loaded}>
      {(data) => <ScreenView {...data} reload={loaded.reload} />}
    </Show>
  );
}

const TONES = {
  pending: 'waiting',
  current: 'good',
  revoked: 'neutral',
  expired: 'neutral',
} as const;

type RevokeReason = 'lost' | 'compromised' | 'retired' | 'other';
const revokeReasons: readonly RevokeReason[] = [
  'lost',
  'compromised',
  'retired',
  'other',
];

function ScreenView({
  screen,
  venue,
  bindings,
  reload,
}: {
  screen: Screen;
  venue: Venue;
  bindings: Binding[];
  reload: () => Promise<void>;
}) {
  const { t, dateTime } = useLanguage();
  const { api, role } = useOrganization();
  const zone = venue.timeZone;
  const contactText = useContactText();
  const contactTime = useContactTime();
  const now = useNow(1_000);
  const canWrite = role === 'administrator';
  const pairing = useAction();
  const confirmation = useAction();
  const [code, setCode] = useState<Pairing | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [revoking, setRevoking] = useState<Binding | null>(null);
  const [message, setMessage] = useState<'confirmed' | 'revoked'>();

  const current = bindings.find(({ status }) => status === 'current');
  const pending = bindings.filter(({ status }) => status === 'pending');
  const history = bindings
    .filter(({ status }) => status === 'revoked' || status === 'expired')
    .reverse();
  const isCodeValid = code !== null && Date.parse(code.expiresAt) > now;

  return (
    <VenueFrame
      venue={venue}
      title={screen.placement}
      action={
        canWrite && (
          <Button onClick={() => setRenaming(true)}>
            {t('screen.rename')}
          </Button>
        )
      }
    >
      <p>
        <ContactBadge lastContactAt={screen.lastContactAt} />{' '}
        {contactText(screen.lastContactAt, now, zone)}
      </p>
      {message && <Success>{t(`pairing.${message}`)}</Success>}

      <h2>{t('pairing.device')}</h2>
      {current ? (
        <div className="card">
          <p>
            <Badge tone="good">{t('binding.current')}</Badge>
          </p>
          <Facts
            items={[
              [
                t('pairing.fingerprint'),
                <code key="fingerprint">{current.fingerprint}</code>,
              ],
              [
                t('pairing.confirmedAt'),
                current.confirmedAt && dateTime(current.confirmedAt, zone),
              ],
              [t('contact.label'), contactTime(current.lastContactAt, zone)],
            ]}
          />
          {canWrite && (
            <div className="actions">
              <Button kind="danger" onClick={() => setRevoking(current)}>
                {t('revoke.action')}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <p>{t('pairing.noDevice')}</p>
      )}

      {canWrite && (
        <section className="panel" aria-labelledby="pairing-title">
          <h2 id="pairing-title">
            {t(current ? 'pairing.replace' : 'pairing.title')}
          </h2>
          {current && (
            <Warning>
              {t('pairing.replaceWarning')}{' '}
              {current.queuedEvents !== null && current.queuedEvents > 0
                ? t('pairing.queuedEvents', { count: current.queuedEvents })
                : contactOf(current.lastContactAt, now) !== 'recent' &&
                  t('pairing.unknownEvents')}
            </Warning>
          )}
          <ol>
            <li>{t('pairing.step1')}</li>
            <li>{t('pairing.step2')}</li>
            <li>{t('pairing.step3')}</li>
          </ol>
          <ErrorMessage error={pairing.error} />
          {code && (
            <div role="status">
              {isCodeValid ? (
                <>
                  <p className="pairing-code">
                    <span className="visually-hidden">
                      {t('pairing.code')}{' '}
                    </span>
                    {code.code.slice(0, 5)}-{code.code.slice(5)}
                  </p>
                  <p>
                    {t('pairing.validUntil', {
                      time: dateTime(code.expiresAt, zone),
                    })}
                  </p>
                </>
              ) : (
                <p>{t('pairing.codeExpired')}</p>
              )}
            </div>
          )}
          <Button
            kind={code ? 'secondary' : 'primary'}
            busy={pairing.busy}
            onClick={() =>
              void pairing.run(async () => {
                setMessage(undefined);
                setCode(await api.post(`/screens/${screen.id}/pairings`));
              })
            }
          >
            {t(code ? 'pairing.newCode' : 'pairing.create')}
          </Button>
        </section>
      )}

      <div aria-live="polite">
        {pending.map((binding) => (
          <section
            className="panel"
            key={binding.id}
            aria-label={t('pairing.waiting')}
          >
            <h2>{t('pairing.waiting')}</h2>
            <p>{t('pairing.compare')}</p>
            <p className="fingerprint">
              <code>{binding.fingerprint}</code>
            </p>
            {binding.expiresAt && (
              <p>
                {t('pairing.confirmBefore', {
                  time: dateTime(binding.expiresAt, zone),
                })}
              </p>
            )}
            <ErrorMessage error={confirmation.error} />
            {canWrite && (
              <div className="actions">
                <Button
                  kind="primary"
                  busy={confirmation.busy}
                  onClick={() =>
                    void confirmation.run(async () => {
                      await api.post(`/bindings/${binding.id}/confirm`, {
                        body: { fingerprint: binding.fingerprint },
                      });
                      setCode(null);
                      setMessage('confirmed');
                      await reload();
                    })
                  }
                >
                  {t('pairing.match')}
                </Button>
                <Button
                  kind="danger"
                  busy={confirmation.busy}
                  onClick={() =>
                    void confirmation.run(async () => {
                      await api.post(`/bindings/${binding.id}/revoke`, {
                        body: { reason: 'other' },
                      });
                      setCode(null);
                      setMessage('revoked');
                      await reload();
                    })
                  }
                >
                  {t('pairing.noMatch')}
                </Button>
              </div>
            )}
          </section>
        ))}
      </div>

      {history.length > 0 && (
        <details>
          <summary>{t('pairing.history', { count: history.length })}</summary>
          <ul className="cards">
            {history.map((binding) => (
              <li className="card" key={binding.id}>
                <Badge tone={TONES[binding.status]}>
                  {t(`binding.${binding.status}`)}
                </Badge>
                <Facts
                  items={[
                    [
                      t('pairing.fingerprint'),
                      <code key="fingerprint">{binding.fingerprint}</code>,
                    ],
                    [t('pairing.claimedAt'), dateTime(binding.createdAt, zone)],
                    [
                      t('pairing.revokedAt'),
                      binding.revokedAt && dateTime(binding.revokedAt, zone),
                    ],
                    [
                      t('publication.reason'),
                      binding.revocationReason &&
                        t(
                          `revoke.${binding.revocationReason as RevokeReason | 'replaced'}`,
                        ),
                    ],
                  ]}
                />
              </li>
            ))}
          </ul>
        </details>
      )}

      {renaming && (
        <ScreenDialog
          venueId={venue.id}
          screen={screen}
          onClose={() => setRenaming(false)}
          onSaved={reload}
        />
      )}
      {revoking && (
        <RevokeDialog
          api={api}
          bindingId={revoking.id}
          onClose={() => setRevoking(null)}
          onRevoked={async () => {
            setRevoking(null);
            setMessage('revoked');
            await reload();
          }}
        />
      )}
    </VenueFrame>
  );
}

export function RevokeDialog({
  api,
  bindingId,
  onClose,
  onRevoked,
}: {
  api: Api;
  bindingId: string;
  onClose: () => void;
  onRevoked: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const action = useAction();
  const [reason, setReason] = useState<RevokeReason>('lost');
  return (
    <ConfirmDialog
      title={t('revoke.title')}
      action={t('revoke.confirm')}
      busy={action.busy}
      error={action.error}
      onClose={onClose}
      onConfirm={() =>
        void action.run(async () => {
          await api.post(`/bindings/${bindingId}/revoke`, { body: { reason } });
          await onRevoked();
        })
      }
    >
      <p>{t('revoke.explanation')}</p>
      <Info>{t('revoke.offline')}</Info>
      <ChoiceField
        name="reason"
        label={t('publication.reason')}
        choices={revokeReasons.map((value) => ({
          value,
          label: t(`revoke.${value}`),
        }))}
        selected={[reason]}
        onChange={([value]) => value && setReason(value)}
      />
    </ConfirmDialog>
  );
}
