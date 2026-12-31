import { useEffect, useMemo, useState } from 'react';
import { noticeOverflows } from '@lumora/display/text';
import { noticeDraftTextSchema } from '@lumora/contracts';
import type { Notice, Publication, Venue } from '../api/types.ts';
import {
  currentPublications,
  loadVenueData,
  newestFirst,
  type VenueData,
} from '../data.ts';
import { useLanguage } from '../language.tsx';
import { useOrganization } from '../organization.tsx';
import type { Draft } from '../preview/manifest.ts';
import { Preview } from '../preview/preview.tsx';
import { Link, useRouter } from '../router.tsx';
import { FormError, type FieldProblem } from '../ui/errors.tsx';
import {
  ChoiceField,
  DateTimeField,
  emptyTime,
  Form,
  readTime,
  SelectField,
  TextField,
  toLocalTime,
  type LocalTime,
} from '../ui/form.tsx';
import { useAction, useLoaded, useUnsavedGuard } from '../ui/hooks.ts';
import {
  Badge,
  Button,
  ButtonLink,
  Facts,
  Info,
  Show,
  Success,
} from '../ui/ui.tsx';
import { VenueFrame, VersionConflict } from './venues.tsx';

/** Where a notice is in its life, for the list and the page itself. */
function NoticeState({
  notice,
  publication,
}: {
  notice: Notice;
  publication: Publication | undefined;
}) {
  const { t } = useLanguage();
  if (!publication) return <Badge tone="neutral">{t('notice.draft')}</Badge>;
  return (
    <>
      <Badge tone="good">{t('notice.published')}</Badge>
      {publication.notice?.revision.id !== notice.revision.id && (
        <>
          {' '}
          <Badge tone="waiting">{t('notice.changesNotPublished')}</Badge>
        </>
      )}
    </>
  );
}

export function NoticesPage({ venueId }: { venueId: string }) {
  const { t, dateTime } = useLanguage();
  const { api, role, path } = useOrganization();
  const loaded = useLoaded(`notices ${venueId}`, () =>
    Promise.all([
      api.get<Venue>(`/venues/${venueId}`),
      api.all<Notice>(`/notices?venueId=${venueId}`),
      currentPublications(api, venueId),
    ]),
  );
  return (
    <Show loaded={loaded}>
      {([venue, notices, publications]) => (
        <VenueFrame
          venue={venue}
          title={t('venue.notices')}
          current="notices"
          action={
            role !== 'operator' && (
              <ButtonLink
                kind="primary"
                to={path(`/venues/${venueId}/notices/new`)}
              >
                {t('notice.new')}
              </ButtonLink>
            )
          }
        >
          {notices.length === 0 ? (
            <p>{t('notice.none')}</p>
          ) : (
            <ul className="cards">
              {newestFirst(notices).map((notice) => (
                <li className="card" key={notice.id}>
                  <h2>
                    <Link to={path(`/notices/${notice.id}`)}>
                      {notice.revision.title}
                    </Link>
                  </h2>
                  <p>
                    <NoticeState
                      notice={notice}
                      publication={publications.find(
                        (publication) => publication.notice?.id === notice.id,
                      )}
                    />
                  </p>
                  <Facts
                    items={[
                      [
                        t('notice.priority'),
                        t(`notice.priority.${notice.revision.priority}`),
                      ],
                      [
                        t('time.starts'),
                        dateTime(notice.revision.startsAt, venue.timeZone),
                      ],
                      [
                        t('time.ends'),
                        dateTime(notice.revision.endsAt, venue.timeZone),
                      ],
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
        </VenueFrame>
      )}
    </Show>
  );
}

export function NewNoticePage({ venueId }: { venueId: string }) {
  const { api } = useOrganization();
  const loaded = useLoaded(`new notice ${venueId}`, () =>
    loadVenueData(api, venueId),
  );
  return (
    <Show loaded={loaded}>
      {(data) => <NoticeEditor data={data} notice={null} />}
    </Show>
  );
}

export function NoticePage({ noticeId }: { noticeId: string }) {
  const { api } = useOrganization();
  const loaded = useLoaded(`notice ${noticeId}`, async () => {
    const notice = await api.get<Notice>(`/notices/${noticeId}`);
    return { notice, data: await loadVenueData(api, notice.venueId) };
  });
  return (
    <Show loaded={loaded}>
      {({ notice, data }) => (
        <NoticeEditor
          key={notice.version}
          data={data}
          notice={notice}
          onReload={() => void loaded.reload()}
        />
      )}
    </Show>
  );
}

interface NoticeForm {
  title: string;
  body: string;
  priority: 'normal' | 'priority';
  startsAt: LocalTime;
  endsAt: LocalTime;
}

/** The rules of the API, so that most mistakes show without a request. */
function findProblems(form: NoticeForm, zone: string): FieldProblem[] {
  const problems: FieldProblem[] = [];
  const text = {
    title: form.title.normalize('NFC').trim(),
    body: form.body.normalize('NFC').trim(),
  };
  for (const field of ['title', 'body'] as const) {
    if (text[field] === '') {
      problems.push({ path: field, code: 'required' });
      continue;
    }
    const result = noticeDraftTextSchema.shape[field].safeParse(text[field]);
    for (const { message } of result.error?.issues ?? []) {
      problems.push({
        path: field,
        code:
          message === 'markup_not_allowed' ||
          message === 'control_character_not_allowed'
            ? message
            : 'too_long',
      });
    }
  }
  if (problems.length === 0 && noticeOverflows(text)) {
    problems.push({ path: 'body', code: 'text_overflow' });
  }
  const start = readTime(form.startsAt, zone);
  const end = readTime(form.endsAt, zone);
  if (start.problem) problems.push({ path: 'startsAt', code: start.problem });
  if (end.problem) problems.push({ path: 'endsAt', code: end.problem });
  if (start.instant && end.instant && end.instant <= start.instant) {
    problems.push({ path: 'endsAt', code: 'end_not_after_start' });
  }
  return problems;
}

function NoticeEditor({
  data,
  notice: initial,
  onReload,
}: {
  data: VenueData;
  notice: Notice | null;
  onReload?: () => void;
}) {
  const { t, dateTime } = useLanguage();
  const { api, role, path } = useOrganization();
  const { navigate, rename } = useRouter();
  const { venue, screens, publications, assets } = data;
  const zone = venue.timeZone;
  const canWrite = role !== 'operator';
  const action = useAction();
  const [notice, setNotice] = useState(initial);
  const [justSaved, setJustSaved] = useState(false);
  const toForm = (saved: Notice | null): NoticeForm =>
    saved
      ? {
          title: saved.revision.title,
          body: saved.revision.body,
          priority: saved.revision.priority,
          startsAt: toLocalTime(saved.revision.startsAt, zone),
          endsAt: toLocalTime(saved.revision.endsAt, zone),
        }
      : {
          title: '',
          body: '',
          priority: 'normal',
          startsAt: toLocalTime(Date.now(), zone),
          endsAt: emptyTime,
        };
  const [form, setForm] = useState(() => toForm(initial));
  const [clean, setClean] = useState(form);
  const isDirty = JSON.stringify(form) !== JSON.stringify(clean);
  useUnsavedGuard(isDirty, t('form.leave'));
  const set = (change: Partial<NoticeForm>) => {
    setForm({ ...form, ...change });
    setJustSaved(false);
  };

  const published = publications.find(
    (publication) => publication.notice?.id === notice?.id,
  );

  const save = async (): Promise<Notice> => {
    const problems = findProblems(form, zone);
    if (problems.length > 0) throw new FormError(problems);
    const body = {
      title: form.title,
      body: form.body,
      priority: form.priority,
      startsAt: readTime(form.startsAt, zone).instant,
      endsAt: readTime(form.endsAt, zone).instant,
    };
    const saved = notice
      ? await api.patch<Notice>(`/notices/${notice.id}`, {
          body,
          version: notice.version,
        })
      : await api.post<Notice>('/notices', {
          body: { ...body, venueId: venue.id },
        });
    setNotice(saved);
    setForm(toForm(saved));
    setClean(toForm(saved));
    return saved;
  };

  const labels = {
    title: t('notice.title'),
    body: t('notice.body'),
    priority: t('notice.priority'),
    startsAt: t('time.starts'),
    endsAt: t('time.ends'),
  };
  return (
    <VenueFrame venue={venue} title={t(notice ? 'notice.edit' : 'notice.new')}>
      {notice && (
        <p>
          <NoticeState notice={notice} publication={published} />{' '}
          {published && (
            <Link to={path(`/publications/${published.id}`)}>
              {t('publication.view')}
            </Link>
          )}
        </p>
      )}
      {published && canWrite && <Info>{t('notice.correctionHint')}</Info>}
      <div className="columns">
        <div>
          <Form
            error={action.error}
            labels={labels}
            onSubmit={() =>
              void action.run(async () => {
                const saved = await save();
                setJustSaved(true);
                if (!notice) rename(path(`/notices/${saved.id}`));
              })
            }
          >
            <VersionConflict error={action.error} onReload={onReload} />
            <fieldset className="plain-group" disabled={!canWrite}>
              <TextField
                name="title"
                label={labels.title}
                limit={60}
                value={form.title}
                onChange={(title) => set({ title })}
              />
              <TextField
                name="body"
                label={labels.body}
                lines={5}
                limit={240}
                value={form.body}
                onChange={(body) => set({ body })}
              />
              <ChoiceField
                name="priority"
                label={labels.priority}
                choices={[
                  {
                    value: 'normal',
                    label: t('notice.priority.normal'),
                    detail: t('notice.priorityNormalHint'),
                  },
                  {
                    value: 'priority',
                    label: t('notice.priority.priority'),
                    detail: t('notice.priorityHint'),
                  },
                ]}
                selected={[form.priority]}
                onChange={([priority]) => priority && set({ priority })}
              />
              <DateTimeField
                name="startsAt"
                label={labels.startsAt}
                zone={zone}
                value={form.startsAt}
                onChange={(startsAt) => set({ startsAt })}
              />
              <DateTimeField
                name="endsAt"
                label={labels.endsAt}
                hint={t('notice.endHint')}
                zone={zone}
                value={form.endsAt}
                onChange={(endsAt) => set({ endsAt })}
              />
            </fieldset>
            {canWrite && (
              <div className="actions">
                <Button type="submit" busy={action.busy}>
                  {t('notice.save')}
                </Button>
                <Button
                  kind="primary"
                  busy={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      const saved = isDirty || !notice ? await save() : notice;
                      navigate(path(`/notices/${saved.id}/publish`), {
                        saved: true,
                      });
                    })
                  }
                >
                  {t('notice.continue')}
                </Button>
              </div>
            )}
          </Form>
          {justSaved && notice && (
            <Success>
              {t('notice.saved', { time: dateTime(notice.updatedAt, zone) })}
            </Success>
          )}
        </div>
        <NoticePreview
          form={form}
          noticeId={notice?.id ?? NEW_NOTICE}
          data={{ venue, screens, publications, assets }}
        />
      </div>
    </VenueFrame>
  );
}

/** Sorts after every other ID, like nothing that exists. */
const NEW_NOTICE = 'ffffffff-ffff-4fff-bfff-ffffffffffff';

function NoticePreview({
  form,
  noticeId,
  data: { venue, screens, publications, assets },
}: {
  form: NoticeForm;
  noticeId: string;
  data: Omit<VenueData, 'groups'>;
}) {
  const { t } = useLanguage();
  const [screenId, setScreenId] = useState('');
  // Screens can change while the page is open.
  useEffect(() => {
    if (screenId === '' && screens[0]) setScreenId(screens[0].id);
  }, [screens, screenId]);

  const context = useMemo(
    () => ({
      venue,
      assets,
      publications: publications.filter(
        ({ notice, screenIds }) =>
          notice?.id !== noticeId && screenIds.includes(screenId),
      ),
    }),
    [venue, assets, publications, noticeId, screenId],
  );
  const start = readTime(form.startsAt, venue.timeZone).instant;
  const end = readTime(form.endsAt, venue.timeZone).instant;
  const title = form.title.normalize('NFC').trim();
  const body = form.body.normalize('NFC').trim();
  const draft = useMemo<Draft | null>(
    () =>
      start && title && body
        ? {
            kind: 'notice',
            id: noticeId,
            title,
            body,
            priority: form.priority,
            startsAt: start,
            // Without an end yet it is shown as if it had none.
            endsAt: end ?? new Date(Date.parse(start) + YEAR_MS).toISOString(),
          }
        : null,
    [noticeId, title, body, form.priority, start, end],
  );
  return (
    <div>
      {screens.length > 0 && (
        <SelectField
          name="preview-screen"
          label={t('preview.screen')}
          value={screenId}
          options={screens.map(({ id, placement }) => ({
            value: id,
            label: placement,
          }))}
          onChange={setScreenId}
        />
      )}
      <Preview context={context} draft={draft} />
    </div>
  );
}

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
