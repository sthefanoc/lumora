import { useState } from 'react';
import { targetErrorKeys } from '../codes.ts';
import type {
  DeliveryStatus,
  Page,
  Publication,
  PublicationWithTargets,
  Screen,
  Target,
  Venue,
} from '../api/types.ts';
import { withQuery } from '../api/client.ts';
import { contactOf, titleOf, useContactText } from '../data.ts';
import { useLanguage } from '../language.tsx';
import { useOrganization } from '../organization.tsx';
import { Link } from '../router.tsx';
import { ErrorMessage } from '../ui/errors.tsx';
import { ChoiceField } from '../ui/form.tsx';
import { useAction, useLoaded, useNow } from '../ui/hooks.ts';
import {
  Badge,
  Button,
  ButtonLink,
  ConfirmDialog,
  Facts,
  Show,
  Success,
  Warning,
} from '../ui/ui.tsx';
import { VenueFrame } from './venues.tsx';

const isOver = ({ effectiveEndsAt }: Publication, now: number) =>
  Date.parse(effectiveEndsAt) <= now;

function PublicationState({ publication }: { publication: Publication }) {
  const { t } = useLanguage();
  const now = useNow();
  if (publication.endedAt !== null) {
    const replaced = publication.endReason === 'replaced';
    return (
      <Badge tone="neutral">
        {t(replaced ? 'publication.replaced' : 'publication.withdrawn')}
      </Badge>
    );
  }
  if (isOver(publication, now)) {
    return <Badge tone="neutral">{t('publication.over')}</Badge>;
  }
  return Date.parse(publication.startsAt) > now ? (
    <Badge tone="waiting">{t('publication.scheduled')}</Badge>
  ) : (
    <Badge tone="good">{t('publication.current')}</Badge>
  );
}

export function PublicationsPage({ venueId }: { venueId: string }) {
  const { t, dateTime } = useLanguage();
  const { api, path } = useOrganization();
  const more = useAction();
  const [older, setOlder] = useState<Publication[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const route = `/publications?venueId=${venueId}`;
  const loaded = useLoaded(`publications ${venueId}`, async () => {
    const [venue, first] = await Promise.all([
      api.get<Venue>(`/venues/${venueId}`),
      api.get<Page<Publication>>(route),
    ]);
    setNext(first.nextCursor);
    return { venue, items: first.items };
  });
  return (
    <Show loaded={loaded}>
      {({ venue, items }) => (
        <VenueFrame
          venue={venue}
          title={t('venue.publications')}
          current="publications"
        >
          {items.length === 0 && <p>{t('publication.none')}</p>}
          <ul className="cards">
            {[...items, ...older].map((publication) => (
              <li className="card" key={publication.id}>
                <h2>
                  <Link to={path(`/publications/${publication.id}`)}>
                    {titleOf(publication)}
                  </Link>
                </h2>
                <p>
                  <PublicationState publication={publication} />
                </p>
                <Facts
                  items={[
                    [
                      t('publication.kind'),
                      t(
                        publication.notice
                          ? 'publication.notice'
                          : 'publication.campaign',
                      ),
                    ],
                    [
                      t('publication.publishedAt'),
                      dateTime(publication.publishedAt, venue.timeZone),
                    ],
                    [
                      t('time.starts'),
                      dateTime(publication.startsAt, venue.timeZone),
                    ],
                    [
                      t('time.ends'),
                      dateTime(publication.effectiveEndsAt, venue.timeZone),
                    ],
                  ]}
                />
              </li>
            ))}
          </ul>
          <ErrorMessage error={more.error} />
          {next && (
            <Button
              busy={more.busy}
              onClick={() =>
                void more.run(async () => {
                  const page = await api.get<Page<Publication>>(
                    withQuery(route, { cursor: next }),
                  );
                  setOlder([...older, ...page.items]);
                  setNext(page.nextCursor);
                })
              }
            >
              {t('common.more')}
            </Button>
          )}
        </VenueFrame>
      )}
    </Show>
  );
}

const TONES: Record<DeliveryStatus, 'good' | 'waiting' | 'bad' | 'neutral'> = {
  pending: 'waiting',
  downloaded: 'waiting',
  active: 'good',
  expired: 'neutral',
  failed: 'bad',
};

export function PublicationPage({ publicationId }: { publicationId: string }) {
  const { api } = useOrganization();
  const loaded = useLoaded(
    `publication ${publicationId}`,
    async () => {
      const publication = await api.get<PublicationWithTargets>(
        `/publications/${publicationId}`,
      );
      const { venueId } = publication;
      const [venue, screens] = await Promise.all([
        api.get<Venue>(`/venues/${venueId}`),
        api.all<Screen>(`/venues/${venueId}/screens`),
      ]);
      return { publication, venue, screens };
    },
    { everyMs: 5_000 },
  );
  return (
    <Show loaded={loaded}>
      {(data) => (
        <PublicationView
          {...data}
          isStale={loaded.isStale}
          reload={loaded.reload}
        />
      )}
    </Show>
  );
}

const reasons = ['incorrect', 'outdated', 'cancelled', 'other'] as const;

function PublicationView({
  publication,
  venue,
  screens,
  isStale,
  reload,
}: {
  publication: PublicationWithTargets;
  venue: Venue;
  screens: Screen[];
  isStale: boolean;
  reload: () => Promise<void>;
}) {
  const { t, dateTime } = useLanguage();
  const { api, role, path } = useOrganization();
  const now = useNow();
  const zone = venue.timeZone;
  const { notice, campaign, targets, endedAt } = publication;
  const [withdrawal, setWithdrawal] = useState<{
    key: string;
    reason: (typeof reasons)[number];
  } | null>(null);
  const [justWithdrawn, setJustWithdrawn] = useState(false);
  const action = useAction();
  const canWrite = role === 'administrator' || (role === 'editor' && !!notice);
  const isCurrent = endedAt === null && !isOver(publication, now);

  /** Screens that nobody can reach now and that may show old content. */
  const unreachable = targets.filter(
    ({ lastContactAt, status, removalStatus }) =>
      contactOf(lastContactAt, now) !== 'recent' &&
      (endedAt === null
        ? isCurrent && status !== 'expired'
        : removalStatus !== 'active' && removalStatus !== 'expired'),
  );

  const end = (key: string, reason: string) =>
    void action.run(async () => {
      await api.post(`/publications/${publication.id}/withdraw`, {
        body: { reason },
        idempotencyKey: key,
      });
      setWithdrawal(null);
      setJustWithdrawn(true);
      await reload();
    });

  return (
    <VenueFrame venue={venue} title={titleOf(publication)}>
      <p>
        <PublicationState publication={publication} />
      </p>
      {justWithdrawn && <Success>{t('publication.withdrawnNow')}</Success>}
      {isStale && <Warning>{t('publication.stale')}</Warning>}
      {unreachable.length > 0 && (
        <Warning>
          {t(
            endedAt === null
              ? 'publication.disconnected'
              : 'publication.disconnectedRemoval',
            { count: unreachable.length },
          )}
        </Warning>
      )}
      {notice && (
        <blockquote className="authored">
          <p>{notice.revision.body}</p>
        </blockquote>
      )}
      <Facts
        items={[
          [
            t('notice.priority'),
            notice && t(`notice.priority.${notice.revision.priority}`),
          ],
          [t('time.starts'), dateTime(publication.startsAt, zone)],
          [t('time.ends'), dateTime(publication.effectiveEndsAt, zone)],
          [
            t('publication.publishedAt'),
            dateTime(publication.publishedAt, zone),
          ],
          [
            t('publication.endedAt'),
            endedAt === null ? null : dateTime(endedAt, zone),
          ],
          [
            t('publication.reason'),
            publication.endReason === null ||
            publication.endReason === 'replaced'
              ? null
              : t(
                  `withdraw.${publication.endReason as (typeof reasons)[number]}`,
                ),
          ],
        ]}
      />
      <div className="actions">
        {canWrite && notice && (
          <ButtonLink to={path(`/notices/${notice.id}`)}>
            {t(isCurrent ? 'publication.correct' : 'publication.openNotice')}
          </ButtonLink>
        )}
        {campaign && (
          <ButtonLink to={path(`/campaigns/${campaign.id}`)}>
            {t('publication.openCampaign')}
          </ButtonLink>
        )}
        {canWrite && isCurrent && (
          <Button
            kind="danger"
            onClick={() => {
              action.setError(null);
              setWithdrawal({ key: crypto.randomUUID(), reason: 'incorrect' });
            }}
          >
            {t('withdraw.action')}
          </Button>
        )}
      </div>
      <h2>{t('publication.targets')}</h2>
      <p>{t('publication.statusHelp')}</p>
      <ul className="cards">
        {targets.map((target) => (
          <TargetCard
            key={target.screenId}
            target={target}
            name={
              screens.find(({ id }) => id === target.screenId)?.placement ?? ''
            }
            zone={zone}
            now={now}
          />
        ))}
      </ul>
      {withdrawal && (
        <ConfirmDialog
          title={t('withdraw.title')}
          action={t('withdraw.confirm')}
          busy={action.busy}
          error={action.error}
          onConfirm={() => end(withdrawal.key, withdrawal.reason)}
          onClose={() => setWithdrawal(null)}
        >
          <p>{t('withdraw.explanation')}</p>
          <ChoiceField
            name="reason"
            label={t('publication.reason')}
            choices={reasons.map((value) => ({
              value,
              label: t(`withdraw.${value}`),
            }))}
            selected={[withdrawal.reason]}
            onChange={([reason]) =>
              reason &&
              // Another request needs another key.
              setWithdrawal({ key: crypto.randomUUID(), reason })
            }
          />
        </ConfirmDialog>
      )}
    </VenueFrame>
  );
}

function TargetCard({
  target,
  name,
  zone,
  now,
}: {
  target: Target;
  name: string;
  zone: string;
  now: number;
}) {
  const { t, dateTime } = useLanguage();
  const { path } = useOrganization();
  const contactText = useContactText();
  const { status, removalStatus, error, leaseEndsAt } = target;
  const known = error === null ? undefined : targetErrorKeys[error];
  const mayStillShow =
    removalStatus !== null &&
    removalStatus !== 'active' &&
    removalStatus !== 'expired';
  return (
    <li className="card">
      <h3>
        <Link to={path(`/screens/${target.screenId}`)}>{name}</Link>
      </h3>
      {removalStatus === null ? (
        <p>
          <Badge tone={TONES[status]}>{t(`delivery.${status}`)}</Badge>{' '}
          {t(`delivery.${status}.help`)}
        </p>
      ) : (
        <p>
          <Badge tone={TONES[removalStatus]}>
            {t(`removal.${removalStatus}`)}
          </Badge>{' '}
          {t(`removal.${removalStatus}.help`)}
        </p>
      )}
      {error !== null && (
        <p className="field-error">
          {known ? t(known) : t('targetError.unknown', { code: error })}
        </p>
      )}
      <Facts
        items={[
          [t('contact.label'), contactText(target.lastContactAt, now, zone)],
          [
            t('delivery.activatedAt'),
            target.activatedAt === null
              ? null
              : dateTime(target.activatedAt, zone),
          ],
          [
            t('delivery.showsUntil'),
            leaseEndsAt === null || (removalStatus !== null && !mayStillShow)
              ? null
              : dateTime(leaseEndsAt, zone),
          ],
        ]}
      />
    </li>
  );
}
