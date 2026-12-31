import { isOpen } from '@lumora/schedule';
import { useRef, useState } from 'react';
import { RequestError } from '../api/client.ts';
import type {
  Asset,
  Campaign,
  Group,
  Notice,
  Publication,
  PublicationWithTargets,
  Venue,
} from '../api/types.ts';
import {
  contactOf,
  loadVenueData,
  overlaps,
  titleOf,
  useContactText,
  type VenueData,
} from '../data.ts';
import { useLanguage } from '../language.tsx';
import { useOrganization } from '../organization.tsx';
import type { Draft } from '../preview/manifest.ts';
import { Preview } from '../preview/preview.tsx';
import { Link, useRouter } from '../router.tsx';
import { ErrorMessage, FormError, type FieldProblem } from '../ui/errors.tsx';
import {
  ChoiceField,
  DateTimeField,
  Form,
  readTime,
  SelectField,
  toLocalTime,
  type LocalTime,
} from '../ui/form.tsx';
import { useAction, useLoaded, useNow } from '../ui/hooks.ts';
import { Badge, Button, Facts, Heading, Show, Warning } from '../ui/ui.tsx';
import { NotFound } from '../shell.tsx';
import { VenueFrame } from './venues.tsx';

/** The exact revision that the person decided to publish. */
interface Content {
  kind: 'notice' | 'campaign';
  id: string;
  version: number;
  revisionId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  isPriority: boolean;
  draft: Draft;
  editPath: string;
}

export function PublishNoticePage({ noticeId }: { noticeId: string }) {
  const { api, role, path } = useOrganization();
  const loaded = useLoaded(`publish ${noticeId}`, async () => {
    const notice = await api.get<Notice>(`/notices/${noticeId}`);
    return { notice, data: await loadVenueData(api, notice.venueId) };
  });
  if (role === 'operator') return <NotFound />;
  return (
    <Show loaded={loaded}>
      {({ notice: { id, version, revision }, data }) => (
        <Publish
          data={data}
          reload={loaded.reload}
          content={{
            kind: 'notice',
            id,
            version,
            revisionId: revision.id,
            title: revision.title,
            startsAt: revision.startsAt,
            endsAt: revision.endsAt,
            isPriority: revision.priority === 'priority',
            draft: {
              kind: 'notice',
              id,
              title: revision.title,
              body: revision.body,
              priority: revision.priority,
              startsAt: revision.startsAt,
              endsAt: revision.endsAt,
            },
            editPath: path(`/notices/${id}`),
          }}
        />
      )}
    </Show>
  );
}

/** A campaign has no venue of its own, so the person chooses one first. */
export function PublishCampaignPage({ campaignId }: { campaignId: string }) {
  const { t } = useLanguage();
  const { api, path } = useOrganization();
  const [venueId, setVenueId] = useState('');
  const loaded = useLoaded(`campaign ${campaignId}`, async () => {
    const [campaign, venues] = await Promise.all([
      api.get<Campaign>(`/campaigns/${campaignId}`),
      api.all<Venue>('/venues'),
    ]);
    if (venues.length === 1 && venues[0]) setVenueId(venues[0].id);
    const asset = await api.get<Asset>(`/assets/${campaign.revision.assetId}`);
    return { campaign, venues, asset };
  });
  const venue = useLoaded(`campaign venue ${venueId}`, async () =>
    venueId === '' ? null : loadVenueData(api, venueId),
  );
  return (
    <Show loaded={loaded}>
      {({ campaign: { id, version, revision }, venues, asset }) => {
        const chooser = (
          <SelectField
            name="venue"
            label={t('publish.venue')}
            value={venueId}
            options={[
              { value: '', label: t('publish.chooseVenue') },
              ...venues.map(({ id: value, name }) => ({ value, label: name })),
            ]}
            onChange={setVenueId}
          />
        );
        const rights = asset.rightsExpireAt;
        const endsAt =
          rights && rights < revision.endsAt ? rights : revision.endsAt;
        return (
          <>
            {venueId === '' && (
              <>
                <Heading>{t('publish.title')}</Heading>
                <p>{revision.name}</p>
              </>
            )}
            {chooser}
            {venueId !== '' && (
              <Show loaded={venue}>
                {(data) =>
                  data && (
                    <Publish
                      key={venueId}
                      data={data}
                      reload={venue.reload}
                      content={{
                        kind: 'campaign',
                        id,
                        version,
                        revisionId: revision.id,
                        title: revision.name,
                        startsAt: revision.startsAt,
                        endsAt,
                        isPriority: false,
                        draft: {
                          kind: 'media',
                          id,
                          assetId: revision.assetId,
                          position: revision.position,
                          startsAt: revision.startsAt,
                          endsAt,
                        },
                        editPath: path(`/campaigns/${id}`),
                      }}
                    />
                  )
                }
              </Show>
            )}
          </>
        );
      }}
    </Show>
  );
}

/** What was confirmed. It is sent unchanged, also when it is sent again. */
interface Order {
  screenIds: string[];
  group: { id: string; version: number } | null;
  startsAt: string;
  endsAt: string;
  key: string;
}

const isMember = (group: Group, screenIds: readonly string[]) =>
  group.screenIds.length > 0 &&
  group.screenIds.every((id) => screenIds.includes(id));

function Publish({
  data,
  content,
  reload,
}: {
  data: VenueData;
  content: Content;
  reload: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const { api, path } = useOrganization();
  const { navigate } = useRouter();
  const { venue, screens, groups, publications } = data;
  const zone = venue.timeZone;
  const contactText = useContactText();
  const now = useNow();
  const choose = useAction();
  const send = useAction();
  const current = publications.find(
    (publication) =>
      (publication.notice?.id ?? publication.campaign?.id) === content.id,
  );

  const [selected, setSelected] = useState<string[]>(current?.screenIds ?? []);
  const [groupId, setGroupId] = useState('');
  const [startsAt, setStartsAt] = useState(() =>
    toLocalTime(content.startsAt, zone),
  );
  const [endsAt, setEndsAt] = useState(() => toLocalTime(content.endsAt, zone));
  const [order, setOrder] = useState<Order | null>(null);
  const [groupChanged, setGroupChanged] = useState(false);
  const review = useRef<HTMLHeadingElement>(null);

  /** Keeps seconds that the fields do not show. */
  const exact = (value: LocalTime, original: string) => {
    const { instant, problem } = readTime(value, zone);
    if (instant === null) return { instant, problem };
    const same =
      JSON.stringify(toLocalTime(original, zone)) === JSON.stringify(value);
    return { instant: same ? original : instant, problem };
  };

  const toReview = () =>
    void choose.run(() => {
      const start = exact(startsAt, content.startsAt);
      const end = exact(endsAt, content.endsAt);
      const problems: FieldProblem[] = [];
      if (selected.length === 0) {
        problems.push({ path: 'screenIds', code: 'choose_one' });
      }
      if (start.problem) {
        problems.push({ path: 'startsAt', code: start.problem });
      }
      if (end.problem) problems.push({ path: 'endsAt', code: end.problem });
      if (start.instant && end.instant) {
        if (end.instant <= start.instant) {
          problems.push({ path: 'endsAt', code: 'end_not_after_start' });
        } else if (Date.parse(end.instant) <= Date.now()) {
          problems.push({ path: 'endsAt', code: 'must_be_future' });
        }
      }
      if (problems.length > 0 || !start.instant || !end.instant) {
        return Promise.reject(new FormError(problems));
      }
      const group = groups.find(({ id }) => id === groupId);
      setOrder({
        // In the order of the page, so that a repeated request is equal.
        screenIds: screens
          .map(({ id }) => id)
          .filter((id) => selected.includes(id)),
        group:
          group && isMember(group, selected)
            ? { id: group.id, version: group.version }
            : null,
        startsAt: start.instant,
        endsAt: end.instant,
        key: crypto.randomUUID(),
      });
      setGroupChanged(false);
      send.setError(null);
      requestAnimationFrame(() => review.current?.focus());
      return Promise.resolve();
    });

  const publish = (confirmed: Order) =>
    void send.run(async () => {
      const { key, group, ...body } = confirmed;
      try {
        const { id } = await api.post<PublicationWithTargets>('/publications', {
          body: {
            ...body,
            revisionId: content.revisionId,
            ...(group && { group }),
          },
          version: content.version,
          idempotencyKey: key,
        });
        navigate(path(`/publications/${id}`), { saved: true });
      } catch (error) {
        if (
          error instanceof RequestError &&
          error.code === 'target_group_changed'
        ) {
          // The new members need a new confirmation (decision 0006).
          await reload();
          setOrder(null);
          setGroupChanged(true);
          setGroupId('');
        }
        throw error;
      }
    });

  const labels = {
    screenIds: t('publish.screens'),
    startsAt: t('time.starts'),
    endsAt: t('time.ends'),
    revisionId: content.title,
  };
  return (
    <VenueFrame venue={venue} title={t('publish.title')}>
      <p>
        <strong>{content.title}</strong>{' '}
        <Link to={content.editPath}>{t('publish.edit')}</Link>
      </p>
      {!order && (
        <div className="columns">
          <Form error={choose.error} labels={labels} onSubmit={toReview}>
            {groupChanged && <ErrorMessage error={send.error} focus />}
            {screens.length === 0 && (
              <Warning>{t('publish.noScreens')}</Warning>
            )}
            {groups.length > 0 && (
              <SelectField
                name="group"
                label={t('publish.group')}
                hint={t('publish.groupHint')}
                value={groupId}
                options={[
                  { value: '', label: t('publish.noGroup') },
                  ...groups.map(({ id, name }) => ({ value: id, label: name })),
                ]}
                onChange={(id) => {
                  setGroupId(id);
                  const group = groups.find((entry) => entry.id === id);
                  if (group) setSelected(group.screenIds);
                }}
              />
            )}
            <ChoiceField
              name="screenIds"
              label={labels.screenIds}
              multiple
              choices={screens.map(({ id, placement, lastContactAt }) => ({
                value: id,
                label: placement,
                detail: contactText(lastContactAt, now, zone),
              }))}
              selected={selected}
              onChange={setSelected}
            />
            <DateTimeField
              name="startsAt"
              label={labels.startsAt}
              zone={zone}
              value={startsAt}
              onChange={setStartsAt}
            />
            <DateTimeField
              name="endsAt"
              label={labels.endsAt}
              zone={zone}
              value={endsAt}
              onChange={setEndsAt}
            />
            <div className="actions">
              <Button kind="primary" type="submit" busy={choose.busy}>
                {t('publish.review')}
              </Button>
            </div>
          </Form>
          <PublishPreview data={data} content={content} selected={selected} />
        </div>
      )}
      {order && (
        <section className="panel" aria-labelledby="review-title">
          <h2 id="review-title" ref={review} tabIndex={-1}>
            {t('publish.reviewTitle')}
          </h2>
          <ErrorMessage error={send.error} labels={labels} focus />
          {send.error instanceof RequestError &&
            send.error.code === 'unreachable' && (
              <p>{t('publish.repeatHint')}</p>
            )}
          <Review
            data={data}
            content={content}
            order={order}
            current={current}
          />
          <div className="actions">
            <Button disabled={send.busy} onClick={() => setOrder(null)}>
              {t('common.back')}
            </Button>
            <Button
              kind="primary"
              busy={send.busy}
              onClick={() => publish(order)}
            >
              {t('publish.confirm', { count: order.screenIds.length })}
            </Button>
          </div>
        </section>
      )}
    </VenueFrame>
  );
}

function PublishPreview({
  data: { venue, assets, publications },
  content,
  selected,
}: {
  data: VenueData;
  content: Content;
  selected: string[];
}) {
  const [context] = useState({ venue, assets });
  const screenId = selected[0];
  return (
    <Preview
      context={{
        ...context,
        publications: publications.filter(
          ({ notice, campaign, screenIds }) =>
            (notice?.id ?? campaign?.id) !== content.id &&
            screenId !== undefined &&
            screenIds.includes(screenId),
        ),
      }}
      draft={content.draft}
    />
  );
}

/** Everything a person needs to know before the list is frozen. */
function Review({
  data: { venue, screens, publications },
  content,
  order,
  current,
}: {
  data: VenueData;
  content: Content;
  order: Order;
  current: Publication | undefined;
}) {
  const { t, dateTime, list } = useLanguage();
  const contactText = useContactText();
  const now = useNow();
  const zone = venue.timeZone;
  const nameOf = (id: string) =>
    screens.find((screen) => screen.id === id)?.placement ?? id;
  const targets = screens.filter(({ id }) => order.screenIds.includes(id));
  const offline = targets.filter(
    ({ lastContactAt }) => contactOf(lastContactAt, now) !== 'recent',
  );
  const removed = (current?.screenIds ?? []).filter(
    (id) => !order.screenIds.includes(id),
  );
  const added = current
    ? order.screenIds.filter((id) => !current.screenIds.includes(id))
    : [];
  const conflictsOf = (screenId: string) =>
    publications.filter(
      (publication) =>
        publication.id !== current?.id &&
        publication.screenIds.includes(screenId) &&
        overlaps(
          { ...publication, endsAt: publication.effectiveEndsAt },
          order,
        ) &&
        // Media fills another part of the screen than a notice.
        (publication.notice !== null) === (content.kind === 'notice'),
    );
  const isClosedAtStart = !isOpen(
    venue.hours,
    zone,
    Math.max(Date.parse(order.startsAt), now),
  );

  return (
    <>
      <Facts
        items={[
          [t('publish.content'), content.title],
          [t('time.starts'), dateTime(order.startsAt, zone)],
          [t('time.ends'), dateTime(order.endsAt, zone)],
        ]}
      />
      {content.isPriority && <Warning>{t('publish.priority')}</Warning>}
      {isClosedAtStart && <Warning>{t('publish.closed')}</Warning>}
      {offline.length > 0 && (
        <Warning>
          {t('publish.offline', {
            count: offline.length,
            screens: list(offline.map(({ placement }) => placement)),
          })}
        </Warning>
      )}
      {current && <p>{t('publish.replaces')}</p>}
      {removed.length > 0 && (
        <Warning>
          {t('publish.removed', { screens: list(removed.map(nameOf)) })}
        </Warning>
      )}
      {added.length > 0 && (
        <p>{t('publish.added', { screens: list(added.map(nameOf)) })}</p>
      )}
      <h3>{t('publish.targets', { count: targets.length })}</h3>
      <p>{t('publish.frozen')}</p>
      <ul className="cards">
        {targets.map(({ id, placement, lastContactAt }) => {
          const conflicts = conflictsOf(id);
          const isRecent = contactOf(lastContactAt, now) === 'recent';
          return (
            <li className="card" key={id}>
              <h4>{placement}</h4>
              <p>
                <Badge tone={isRecent ? 'good' : 'waiting'}>
                  {t(isRecent ? 'contact.online' : 'contact.offline')}
                </Badge>{' '}
                {contactText(lastContactAt, now, zone)}
              </p>
              {conflicts.length > 0 && (
                <>
                  <p>{t('publish.conflicts')}</p>
                  <ul>
                    {conflicts.map((conflict) => (
                      <li key={conflict.id}>
                        {t(
                          conflict.notice?.revision.priority === 'priority'
                            ? 'publish.conflictPriority'
                            : 'publish.conflict',
                          {
                            title: titleOf(conflict),
                            start: dateTime(conflict.startsAt, zone),
                            end: dateTime(conflict.effectiveEndsAt, zone),
                          },
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
