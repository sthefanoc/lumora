import { localeSchema, type Locale } from '@lumora/contracts';
import { useEffect, useState, type ReactNode } from 'react';
import type { Asset, Publication, Venue } from '../api/types.ts';
import { currentPublications, newestFirst, titleOf } from '../data.ts';
import { LANGUAGES, useLanguage } from '../language.tsx';
import { useOrganization } from '../organization.tsx';
import { Link, useRouter } from '../router.tsx';
import {
  ChoiceField,
  Form,
  SelectField,
  TextField,
  type Choice,
} from '../ui/form.tsx';
import { useAction, useLoaded, useUnsavedGuard } from '../ui/hooks.ts';
import {
  Button,
  ButtonLink,
  Facts,
  Heading,
  Show,
  Success,
  Warning,
} from '../ui/ui.tsx';
import { MediaImage } from './media.tsx';

export const languageName = (locale: Locale) =>
  LANGUAGES.find((language) => language.locale === locale)?.name ?? locale;

export function VenuesPage() {
  const { t } = useLanguage();
  const { api, role, path } = useOrganization();
  const loaded = useLoaded('venues', () => api.all<Venue>('/venues'));
  return (
    <>
      <div className="title-row">
        <Heading>{t('nav.venues')}</Heading>
        {role === 'administrator' && (
          <ButtonLink kind="primary" to={path('/venues/new')}>
            {t('venue.new')}
          </ButtonLink>
        )}
      </div>
      <Show loaded={loaded}>
        {(venues) =>
          venues.length === 0 ? (
            <p>
              {t(
                role === 'administrator' ? 'venue.none' : 'venue.noneAssigned',
              )}
            </p>
          ) : (
            <ul className="cards">
              {venues.map((venue) => (
                <li className="card" key={venue.id}>
                  <h2>
                    <Link to={path(`/venues/${venue.id}`)}>{venue.name}</Link>
                  </h2>
                  <Facts
                    items={[
                      [t('venue.timeZone'), venue.timeZone],
                      [t('venue.locale'), languageName(venue.locale)],
                    ]}
                  />
                </li>
              ))}
            </ul>
          )
        }
      </Show>
    </>
  );
}

/** Heading and navigation of the views that belong to one venue. */
export function VenueFrame({
  venue,
  title,
  current,
  action,
  children,
}: {
  venue: Pick<Venue, 'id' | 'name'>;
  title: string;
  current?: 'notices' | 'publications' | 'screens' | 'settings';
  action?: ReactNode;
  children: ReactNode;
}) {
  const { t } = useLanguage();
  const { role, path } = useOrganization();
  const base = path(`/venues/${venue.id}`);
  const views = [
    ['notices', base],
    ['publications', `${base}/publications`],
    ['screens', `${base}/screens`],
    ...(role === 'administrator'
      ? ([['settings', `${base}/settings`]] as const)
      : []),
  ] as const;
  return (
    <>
      <p className="venue-name">{venue.name}</p>
      <nav
        className="views"
        aria-label={t('venue.views', { name: venue.name })}
      >
        <ul>
          {views.map(([name, to]) => (
            <li key={name}>
              <Link
                to={to}
                aria-current={current === name ? 'page' : undefined}
              >
                {t(`venue.${name}`)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="title-row">
        <Heading>{title}</Heading>
        {action}
      </div>
      {children}
    </>
  );
}

interface Draft {
  name: string;
  timeZone: string;
  locale: Locale;
  always: boolean;
  intervals: { key: number; day: string; open: string; close: string }[];
  brandingName: string;
  logoDigest: string | null;
}

const toDraft = (venue: Venue): Draft => ({
  name: venue.name,
  timeZone: venue.timeZone,
  locale: venue.locale,
  always: venue.hours === 'always',
  intervals: (venue.hours === 'always' ? [] : venue.hours).map(
    ({ day, open, close }, key) => ({ key, day: String(day), open, close }),
  ),
  brandingName: venue.branding.name,
  logoDigest: venue.branding.logoDigest,
});

const toBody = (draft: Draft) => ({
  name: draft.name,
  timeZone: draft.timeZone,
  locale: draft.locale,
  hours: draft.always
    ? 'always'
    : draft.intervals.map(({ day, open, close }) => ({
        day: Number(day),
        open,
        close,
      })),
  branding: { name: draft.brandingName, logoDigest: draft.logoDigest },
});

export function NewVenuePage() {
  const { t, locale } = useLanguage();
  const { api, path } = useOrganization();
  const { navigate } = useRouter();
  const action = useAction();
  const [draft, setDraft] = useState<Draft>({
    name: '',
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    locale,
    always: true,
    intervals: [],
    brandingName: '',
    logoDigest: null,
  });
  return (
    <>
      <Heading>{t('venue.new')}</Heading>
      <VenueForm
        draft={draft}
        onChange={setDraft}
        action={action}
        submit={t('venue.create')}
        onSubmit={() =>
          void action.run(async () => {
            const { id } = await api.post<Venue>('/venues', {
              body: toBody(draft),
            });
            navigate(path(`/venues/${id}/screens`), { saved: true });
          })
        }
        isDirty={draft.name !== '' || draft.brandingName !== ''}
      />
    </>
  );
}

export function VenueSettingsPage({ venueId }: { venueId: string }) {
  const { api } = useOrganization();
  const loaded = useLoaded(`settings ${venueId}`, () =>
    Promise.all([
      api.get<Venue>(`/venues/${venueId}`),
      currentPublications(api, venueId),
    ]),
  );
  return (
    <Show loaded={loaded}>
      {([venue, publications]) => (
        <VenueSettings
          // Another version replaces what was typed.
          key={venue.version}
          venue={venue}
          publications={publications}
          reload={loaded.reload}
        />
      )}
    </Show>
  );
}

function VenueSettings({
  venue,
  publications,
  reload,
}: {
  venue: Venue;
  publications: Publication[];
  reload: () => Promise<void>;
}) {
  const { t, dateTime } = useLanguage();
  const { api } = useOrganization();
  const action = useAction();
  const [draft, setDraft] = useState(() => toDraft(venue));
  const [saved, setSaved] = useState<Venue | null>(null);
  const current = saved ?? venue;
  const isDirty =
    JSON.stringify(toBody(draft)) !== JSON.stringify(toBody(toDraft(current)));
  const zoneChanges = draft.timeZone !== current.timeZone;
  return (
    <VenueFrame venue={current} title={t('venue.settings')} current="settings">
      {saved && !isDirty && <Success>{t('venue.saved')}</Success>}
      <VenueForm
        draft={draft}
        onChange={setDraft}
        action={action}
        submit={t('common.save')}
        isDirty={isDirty}
        onReload={() => {
          action.setError(null);
          setSaved(null);
          void reload();
        }}
        onSubmit={() =>
          void action.run(async () => {
            const next = await api.patch<Venue>(`/venues/${venue.id}`, {
              body: toBody(draft),
              version: current.version,
            });
            setSaved(next);
            setDraft(toDraft(next));
          })
        }
      >
        {zoneChanges && publications.length > 0 && (
          <Warning>
            <p>{t('venue.zoneChange')}</p>
            <ul>
              {publications.map((publication) => (
                <li key={publication.id}>
                  {t('venue.zoneChangeItem', {
                    title: titleOf(publication),
                    before: dateTime(publication.startsAt, current.timeZone),
                    after: dateTime(publication.startsAt, draft.timeZone),
                  })}
                </li>
              ))}
            </ul>
          </Warning>
        )}
      </VenueForm>
    </VenueFrame>
  );
}

const timeZones = Intl.supportedValuesOf('timeZone');

function VenueForm({
  draft,
  onChange,
  action,
  submit,
  onSubmit,
  onReload,
  isDirty,
  children,
}: {
  draft: Draft;
  onChange: (draft: Draft) => void;
  action: ReturnType<typeof useAction>;
  submit: string;
  onSubmit: () => void;
  onReload?: () => void;
  isDirty: boolean;
  children?: ReactNode;
}) {
  const { t, weekday } = useLanguage();
  useUnsavedGuard(isDirty, t('form.leave'));
  const set = (change: Partial<Draft>) => onChange({ ...draft, ...change });
  // A venue can use an older name that the list leaves out.
  const zones = timeZones.includes(draft.timeZone)
    ? timeZones
    : [draft.timeZone, ...timeZones];
  const labels = {
    name: t('venue.name'),
    timeZone: t('venue.timeZone'),
    locale: t('venue.locale'),
    hours: t('venue.hours'),
    'branding.name': t('venue.brandingName'),
    'branding.logoDigest': t('venue.logo'),
  };
  const setInterval = (key: number, change: object) =>
    set({
      intervals: draft.intervals.map((interval) =>
        interval.key === key ? { ...interval, ...change } : interval,
      ),
    });
  return (
    <Form error={action.error} labels={labels} onSubmit={onSubmit}>
      <VersionConflict error={action.error} onReload={onReload} />
      <TextField
        name="name"
        label={labels.name}
        limit={60}
        value={draft.name}
        onChange={(name) =>
          set({
            name,
            // The two are usually equal.
            ...(draft.brandingName === draft.name && { brandingName: name }),
          })
        }
      />
      <TextField
        name="branding.name"
        label={labels['branding.name']}
        hint={t('venue.brandingHint')}
        limit={60}
        value={draft.brandingName}
        onChange={(brandingName) => set({ brandingName })}
      />
      <SelectField
        name="timeZone"
        label={labels.timeZone}
        hint={t('venue.timeZoneHint')}
        value={draft.timeZone}
        options={zones.map((zone) => ({ value: zone, label: zone }))}
        onChange={(timeZone) => set({ timeZone })}
      />
      {children}
      <SelectField
        name="locale"
        label={labels.locale}
        hint={t('venue.localeHint')}
        value={draft.locale}
        options={localeSchema.options.map((value) => ({
          value,
          label: languageName(value),
        }))}
        onChange={(locale) => set({ locale })}
      />
      <ChoiceField
        name="hours"
        label={labels.hours}
        hint={t('venue.hoursHint')}
        selected={[draft.always ? 'always' : 'custom']}
        choices={[
          { value: 'always', label: t('venue.hoursAlways') },
          { value: 'custom', label: t('venue.hoursCustom') },
        ]}
        onChange={([value]) =>
          set({
            always: value === 'always',
            intervals:
              value === 'custom' && draft.intervals.length === 0
                ? [1, 2, 3, 4, 5].map((day) => ({
                    key: day,
                    day: String(day),
                    open: '08:00',
                    close: '18:00',
                  }))
                : draft.intervals,
          })
        }
      />
      {!draft.always && (
        <div className="intervals">
          {draft.intervals.map(({ key, day, open, close }, index) => (
            <fieldset key={key} className="interval">
              <legend>{t('venue.interval', { count: index + 1 })}</legend>
              <SelectField
                name={`hours.${index}.day`}
                label={t('venue.day')}
                value={day}
                options={[1, 2, 3, 4, 5, 6, 7].map((value) => ({
                  value: String(value),
                  label: weekday(value),
                }))}
                onChange={(value) => setInterval(key, { day: value })}
              />
              <TextField
                name={`hours.${index}.open`}
                label={t('venue.opens')}
                type="time"
                value={open}
                onChange={(value) => setInterval(key, { open: value })}
              />
              <TextField
                name={`hours.${index}.close`}
                label={t('venue.closes')}
                type="time"
                value={close}
                onChange={(value) => setInterval(key, { close: value })}
              />
              <Button
                aria-label={t('venue.removeInterval', { count: index + 1 })}
                onClick={() =>
                  set({
                    intervals: draft.intervals.filter(
                      (interval) => interval.key !== key,
                    ),
                  })
                }
              >
                {t('common.remove')}
              </Button>
            </fieldset>
          ))}
          <Button
            onClick={() =>
              set({
                intervals: [
                  ...draft.intervals,
                  {
                    key:
                      Math.max(0, ...draft.intervals.map(({ key }) => key)) + 1,
                    day: '6',
                    open: '08:00',
                    close: '18:00',
                  },
                ],
              })
            }
          >
            {t('venue.addInterval')}
          </Button>
        </div>
      )}
      <LogoField
        label={labels['branding.logoDigest']}
        value={draft.logoDigest}
        onChange={(logoDigest) => set({ logoDigest })}
      />
      <div className="actions">
        <Button kind="primary" type="submit" busy={action.busy}>
          {submit}
        </Button>
      </div>
    </Form>
  );
}

function LogoField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (digest: string | null) => void;
}) {
  const { t, exactTime } = useLanguage();
  const { api, path } = useOrganization();
  const [assets, setAssets] = useState<Asset[]>([]);
  useEffect(() => {
    api.all<Asset>('/assets').then(setAssets, () => setAssets([]));
  }, [api]);

  const images = new Map<string, Asset>();
  for (const asset of newestFirst(assets)) {
    if (asset.digest === null || asset.mimeType === 'video/mp4') continue;
    if (images.has(asset.digest)) continue;
    if (asset.publishable || asset.digest === value) {
      images.set(asset.digest, asset);
    }
  }
  const choices: Choice<string>[] = [
    { value: 'none', label: t('venue.logoNone') },
    ...[...images].map(([digest, asset]) => ({
      value: digest,
      label: t('media.imageFrom', { time: exactTime(asset.createdAt) }),
      detail: asset.publishable ? (
        <MediaImage asset={asset} small />
      ) : (
        t('media.rightsEnded')
      ),
    })),
  ];
  return (
    <>
      <ChoiceField
        name="branding.logoDigest"
        label={label}
        hint={t('venue.logoHint')}
        choices={choices}
        selected={[value ?? 'none']}
        onChange={([digest]) =>
          onChange(digest === undefined || digest === 'none' ? null : digest)
        }
      />
      <p>
        <Link to={path('/media')}>{t('venue.logoUpload')}</Link>
      </p>
    </>
  );
}

/** Offers the version of the other person after a refused edit. */
export function VersionConflict({
  error,
  onReload,
}: {
  error: unknown;
  onReload?: (() => void) | undefined;
}) {
  const { t } = useLanguage();
  if (
    !onReload ||
    (error as { code?: string } | null)?.code !== 'version_mismatch'
  )
    return null;
  return (
    <p>
      <Button onClick={onReload}>{t('form.loadLatest')}</Button>{' '}
      {t('form.loadLatestHint')}
    </p>
  );
}
