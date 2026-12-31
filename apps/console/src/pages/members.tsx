import { useState } from 'react';
import type { AccessGrant, Membership, Role, Venue } from '../api/types.ts';
import { useLanguage } from '../language.tsx';
import { useAccount, useOrganization } from '../organization.tsx';
import { FormError } from '../ui/errors.tsx';
import {
  ChoiceField,
  DateTimeField,
  Form,
  readTime,
  TextField,
  toLocalTime,
} from '../ui/form.tsx';
import { useAction, useLoaded } from '../ui/hooks.ts';
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  Facts,
  Heading,
  Show,
  Success,
} from '../ui/ui.tsx';
import { ownZone } from './media.tsx';

export function MembersPage() {
  const { t, dateTime, list } = useLanguage();
  const { api, role } = useOrganization();
  const { me, reload: reloadAccount } = useAccount();
  const canWrite = role === 'administrator';
  const removal = useAction();
  const [editing, setEditing] = useState<Membership | 'new' | null>(null);
  const [removing, setRemoving] = useState<Membership | null>(null);
  const [invitation, setInvitation] = useState<{
    name: string;
    link: string;
  }>();
  const loaded = useLoaded('members', () =>
    Promise.all([
      api.all<Membership>('/memberships'),
      api.all<Venue>('/venues'),
      api.all<AccessGrant>('/access-grants'),
    ]),
  );
  return (
    <>
      <div className="title-row">
        <Heading>{t('nav.members')}</Heading>
        {canWrite && (
          <Button kind="primary" onClick={() => setEditing('new')}>
            {t('member.invite')}
          </Button>
        )}
      </div>
      {invitation && (
        <InvitationLink name={invitation.name} link={invitation.link} />
      )}
      <Show loaded={loaded}>
        {([members, venues, grants]) => (
          <>
            <ul className="cards">
              {members.map((member) => {
                const { id, name, venueIds, status, invitationExpiresAt } =
                  member;
                const isExpired =
                  invitationExpiresAt !== null &&
                  Date.parse(invitationExpiresAt) <= Date.now();
                return (
                  <li className="card" key={id}>
                    <h2>
                      {name}
                      {member.userId === me.id && <> ({t('member.you')})</>}
                    </h2>
                    {status === 'invited' && (
                      <p>
                        <Badge tone={isExpired ? 'bad' : 'waiting'}>
                          {t(isExpired ? 'member.expired' : 'member.invited')}
                        </Badge>
                      </p>
                    )}
                    {isExpired && <p>{t('member.expiredHelp')}</p>}
                    <Facts
                      items={[
                        [t('member.role'), t(`role.${member.role}`)],
                        [
                          t('nav.venues'),
                          member.role === 'administrator'
                            ? t('member.allVenues')
                            : list(
                                venues
                                  .filter((venue) =>
                                    venueIds.includes(venue.id),
                                  )
                                  .map((venue) => venue.name),
                              ) || t('member.noVenues'),
                        ],
                        [
                          t('member.invitationEnds'),
                          invitationExpiresAt && !isExpired
                            ? dateTime(invitationExpiresAt)
                            : null,
                        ],
                      ]}
                    />
                    {canWrite && (
                      <div className="actions">
                        <Button
                          aria-label={t('member.editNamed', { name })}
                          onClick={() => setEditing(member)}
                        >
                          {t('common.edit')}
                        </Button>
                        <Button
                          aria-label={t('member.removeNamed', { name })}
                          onClick={() => setRemoving(member)}
                        >
                          {t('common.remove')}
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <Grants grants={grants} reload={loaded.reload} />
            {editing && (
              <MemberDialog
                member={editing === 'new' ? null : editing}
                venues={venues}
                onClose={() => setEditing(null)}
                onSaved={async (link) => {
                  setEditing(null);
                  if (link) setInvitation(link);
                  // A change of the own role changes the whole page.
                  if (editing !== 'new' && editing.userId === me.id) {
                    await reloadAccount();
                  }
                  await loaded.reload();
                }}
              />
            )}
            {removing && (
              <ConfirmDialog
                title={t('member.removeNamed', { name: removing.name })}
                action={t('common.remove')}
                busy={removal.busy}
                error={removal.error}
                onClose={() => {
                  removal.setError(null);
                  setRemoving(null);
                }}
                onConfirm={() =>
                  void removal.run(async () => {
                    await api.delete(`/memberships/${removing.id}`);
                    setRemoving(null);
                    setInvitation(undefined);
                    if (removing.userId === me.id) await reloadAccount();
                    else await loaded.reload();
                  })
                }
              >
                <p>{t('member.removeHelp')}</p>
              </ConfirmDialog>
            )}
          </>
        )}
      </Show>
    </>
  );
}

/** Shown once, because only its hash is stored. */
export function InvitationLink({ name, link }: { name: string; link: string }) {
  const { t } = useLanguage();
  const [isCopied, setIsCopied] = useState(false);
  return (
    <section className="panel" aria-labelledby="invitation-title">
      <h2 id="invitation-title">{t('member.linkTitle', { name })}</h2>
      <p>{t('member.linkHelp')}</p>
      <div className="field">
        <label htmlFor="invitation-link">{t('member.link')}</label>
        <input
          id="invitation-link"
          readOnly
          value={link}
          onFocus={({ target }) => target.select()}
        />
      </div>
      <Button
        onClick={() =>
          void navigator.clipboard.writeText(link).then(
            () => setIsCopied(true),
            // The field above can still be copied by hand.
            () => undefined,
          )
        }
      >
        {t('member.copy')}
      </Button>
      {isCopied && <Success>{t('member.copied')}</Success>}
    </section>
  );
}

function MemberDialog({
  member,
  venues,
  onClose,
  onSaved,
}: {
  member: Membership | null;
  venues: Venue[];
  onClose: () => void;
  onSaved: (invitation?: { name: string; link: string }) => Promise<void>;
}) {
  const { t } = useLanguage();
  const { api } = useOrganization();
  const action = useAction();
  const [name, setName] = useState(member?.name ?? '');
  const [role, setRole] = useState<Role>(member?.role ?? 'editor');
  const [venueIds, setVenueIds] = useState(member?.venueIds ?? []);
  const labels = {
    name: t('member.name'),
    role: t('member.role'),
    venueIds: t('nav.venues'),
  };
  return (
    <Dialog
      title={t(member ? 'member.edit' : 'member.invite')}
      onClose={onClose}
    >
      <Form
        error={action.error}
        labels={labels}
        onSubmit={() =>
          void action.run(async () => {
            const body = {
              name,
              role,
              venueIds: role === 'administrator' ? [] : venueIds,
            };
            if (member) {
              await api.patch(`/memberships/${member.id}`, { body });
              await onSaved();
            } else {
              const created = await api.post<
                Membership & { invitationLink: string }
              >('/memberships', { body });
              await onSaved({
                name: created.name,
                link: created.invitationLink,
              });
            }
          })
        }
      >
        <TextField
          name="name"
          label={labels.name}
          hint={t('member.nameHint')}
          limit={100}
          value={name}
          onChange={setName}
        />
        <ChoiceField
          name="role"
          label={labels.role}
          choices={(['editor', 'administrator'] as const).map((value) => ({
            value,
            label: t(`role.${value}`),
            detail: t(`role.${value}.help`),
          }))}
          selected={[role]}
          onChange={([value]) => value && setRole(value)}
        />
        {role === 'editor' && venues.length > 0 && (
          <ChoiceField
            name="venueIds"
            label={labels.venueIds}
            multiple
            choices={venues.map(({ id, name: label }) => ({
              value: id,
              label,
            }))}
            selected={venueIds}
            onChange={setVenueIds}
          />
        )}
        <div className="actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button kind="primary" type="submit" busy={action.busy}>
            {t(member ? 'common.save' : 'member.createLink')}
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}

/** Temporary read access for a platform operator (decision 0007). */
function Grants({
  grants,
  reload,
}: {
  grants: AccessGrant[];
  reload: () => Promise<void>;
}) {
  const { t, dateTime } = useLanguage();
  const { api, role } = useOrganization();
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<AccessGrant | null>(null);
  const removal = useAction();
  const open = grants.filter(
    ({ endedAt, expiresAt }) =>
      endedAt === null && Date.parse(expiresAt) > Date.now(),
  );
  return (
    <section aria-labelledby="grants-title">
      <div className="title-row">
        <h2 id="grants-title">{t('grant.title')}</h2>
        {role === 'administrator' && (
          <Button onClick={() => setAdding(true)}>{t('grant.new')}</Button>
        )}
      </div>
      <p>{t('grant.explanation')}</p>
      {open.length === 0 ? (
        <p>{t('grant.none')}</p>
      ) : (
        <ul className="cards">
          {open.map((grant) => (
            <li className="card" key={grant.id}>
              <Facts
                items={[
                  [
                    t('grant.operatorId'),
                    <code key="id">{grant.operatorId}</code>,
                  ],
                  [t('time.ends'), dateTime(grant.expiresAt)],
                ]}
              />
              {role === 'administrator' && (
                <div className="actions">
                  <Button onClick={() => setEnding(grant)}>
                    {t('grant.end')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <GrantDialog
          onClose={() => setAdding(false)}
          onSaved={async () => {
            setAdding(false);
            await reload();
          }}
        />
      )}
      {ending && (
        <ConfirmDialog
          title={t('grant.endTitle')}
          action={t('grant.end')}
          busy={removal.busy}
          error={removal.error}
          onClose={() => {
            removal.setError(null);
            setEnding(null);
          }}
          onConfirm={() =>
            void removal.run(async () => {
              await api.delete(`/access-grants/${ending.id}`);
              setEnding(null);
              await reload();
            })
          }
        />
      )}
    </section>
  );
}

function GrantDialog({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const { api } = useOrganization();
  const action = useAction();
  const zone = ownZone();
  const [operatorId, setOperatorId] = useState('');
  const [expiresAt, setExpiresAt] = useState(() =>
    toLocalTime(Date.now() + 60 * 60 * 1000, zone),
  );
  const labels = {
    operatorId: t('grant.operatorId'),
    expiresAt: t('time.ends'),
  };
  return (
    <Dialog title={t('grant.new')} onClose={onClose}>
      <Form
        error={action.error}
        labels={labels}
        onSubmit={() =>
          void action.run(async () => {
            const { instant, problem } = readTime(expiresAt, zone);
            if (problem) {
              throw new FormError([{ path: 'expiresAt', code: problem }]);
            }
            await api.post('/access-grants', {
              body: { operatorId: operatorId.trim(), expiresAt: instant },
            });
            await onSaved();
          })
        }
      >
        <TextField
          name="operatorId"
          label={labels.operatorId}
          hint={t('grant.operatorIdHint')}
          value={operatorId}
          onChange={setOperatorId}
        />
        <DateTimeField
          name="expiresAt"
          label={labels.expiresAt}
          hint={t('grant.endHint')}
          zone={zone}
          value={expiresAt}
          onChange={setExpiresAt}
        />
        <div className="actions">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button kind="primary" type="submit" busy={action.busy}>
            {t('grant.create')}
          </Button>
        </div>
      </Form>
    </Dialog>
  );
}
