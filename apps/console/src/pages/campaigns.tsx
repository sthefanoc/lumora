import { useMemo, useState } from 'react';
import type { Asset, Campaign, Publication, Venue } from '../api/types.ts';
import { currentPublications, newestFirst } from '../data.ts';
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
  ConfirmDialog,
  Facts,
  Heading,
  Info,
  Show,
  Success,
} from '../ui/ui.tsx';
import { MediaImage, ownZone } from './media.tsx';
import { VersionConflict } from './venues.tsx';

const TONES = {
  pending: 'waiting',
  approved: 'good',
  rejected: 'bad',
} as const;

function ApprovalBadge({ campaign }: { campaign: Campaign }) {
  const { t } = useLanguage();
  const { status } = campaign.revision.approval;
  return <Badge tone={TONES[status]}>{t(`approval.${status}`)}</Badge>;
}

export function CampaignsPage() {
  const { t, dateTime } = useLanguage();
  const { api, role, path } = useOrganization();
  const loaded = useLoaded('campaigns', () => api.all<Campaign>('/campaigns'));
  return (
    <>
      <div className="title-row">
        <Heading>{t('nav.campaigns')}</Heading>
        {role === 'administrator' && (
          <ButtonLink kind="primary" to={path('/campaigns/new')}>
            {t('campaign.new')}
          </ButtonLink>
        )}
      </div>
      <p>{t('campaign.explanation')}</p>
      <Show loaded={loaded}>
        {(campaigns) =>
          campaigns.length === 0 ? (
            <p>
              {t(role === 'editor' ? 'campaign.noneShown' : 'campaign.none')}
            </p>
          ) : (
            <ul className="cards">
              {newestFirst(campaigns).map((campaign) => (
                <li className="card" key={campaign.id}>
                  <h2>
                    <Link to={path(`/campaigns/${campaign.id}`)}>
                      {campaign.revision.name}
                    </Link>
                  </h2>
                  <p>
                    <ApprovalBadge campaign={campaign} />
                  </p>
                  <Facts
                    items={[
                      [t('time.starts'), dateTime(campaign.revision.startsAt)],
                      [t('time.ends'), dateTime(campaign.revision.endsAt)],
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

interface CampaignData {
  assets: Asset[];
  venues: Venue[];
  publications: Publication[];
}

function useCampaignData(campaignId: string | null) {
  const { api } = useOrganization();
  return useLoaded(`campaign ${campaignId ?? 'new'}`, async () => {
    const [campaign, assets, venues] = await Promise.all([
      campaignId ? api.get<Campaign>(`/campaigns/${campaignId}`) : null,
      api.all<Asset>('/assets'),
      api.all<Venue>('/venues'),
    ]);
    const publications = await Promise.all(
      venues.map(({ id }) => currentPublications(api, id)),
    );
    return {
      campaign,
      data: { assets, venues, publications: publications.flat() },
    };
  });
}

export function NewCampaignPage() {
  const loaded = useCampaignData(null);
  return (
    <Show loaded={loaded}>
      {({ data }) => <CampaignEditor data={data} campaign={null} />}
    </Show>
  );
}

export function CampaignPage({ campaignId }: { campaignId: string }) {
  const loaded = useCampaignData(campaignId);
  return (
    <Show loaded={loaded}>
      {({ campaign, data }) => (
        <CampaignEditor
          key={campaign?.version}
          data={data}
          campaign={campaign}
          onReload={() => void loaded.reload()}
        />
      )}
    </Show>
  );
}

interface CampaignForm {
  name: string;
  assetId: string;
  position: string;
  startsAt: LocalTime;
  endsAt: LocalTime;
}

function CampaignEditor({
  data: { assets, venues, publications },
  campaign: initial,
  onReload,
}: {
  data: CampaignData;
  campaign: Campaign | null;
  onReload?: () => void;
}) {
  const { t, dateTime, exactTime } = useLanguage();
  const { api, role, path } = useOrganization();
  const { navigate, rename } = useRouter();
  const canWrite = role === 'administrator';
  const action = useAction();
  const decision = useAction();
  const zone = ownZone();
  const [campaign, setCampaign] = useState(initial);
  const [message, setMessage] = useState<'saved' | 'approved' | 'rejected'>();
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);

  const toForm = (saved: Campaign | null): CampaignForm => ({
    name: saved?.revision.name ?? '',
    assetId: saved?.revision.assetId ?? '',
    position: String(saved?.revision.position ?? 1),
    startsAt: toLocalTime(saved?.revision.startsAt ?? Date.now(), zone),
    endsAt: saved ? toLocalTime(saved.revision.endsAt, zone) : emptyTime,
  });
  const [form, setForm] = useState(() => toForm(initial));
  const [clean, setClean] = useState(form);
  const isDirty = JSON.stringify(form) !== JSON.stringify(clean);
  useUnsavedGuard(isDirty, t('form.leave'));
  const set = (change: Partial<CampaignForm>) => {
    setForm({ ...form, ...change });
    setMessage(undefined);
  };

  const save = async () => {
    const problems: FieldProblem[] = [];
    if (form.name.trim() === '') {
      problems.push({ path: 'name', code: 'required' });
    }
    if (form.assetId === '') {
      problems.push({ path: 'assetId', code: 'choose_one' });
    }
    if (!/^\d+$/.test(form.position)) {
      problems.push({ path: 'position', code: 'invalid_value' });
    }
    const start = readTime(form.startsAt, zone);
    const end = readTime(form.endsAt, zone);
    if (start.problem) problems.push({ path: 'startsAt', code: start.problem });
    if (end.problem) problems.push({ path: 'endsAt', code: end.problem });
    if (start.instant && end.instant && end.instant <= start.instant) {
      problems.push({ path: 'endsAt', code: 'end_not_after_start' });
    }
    if (problems.length > 0) throw new FormError(problems);
    const body = {
      name: form.name,
      assetId: form.assetId,
      position: Number(form.position),
      startsAt: start.instant,
      endsAt: end.instant,
    };
    const saved = campaign
      ? await api.patch<Campaign>(`/campaigns/${campaign.id}`, {
          body,
          version: campaign.version,
        })
      : await api.post<Campaign>('/campaigns', { body });
    setCampaign(saved);
    setForm(toForm(saved));
    setClean(toForm(saved));
    setMessage('saved');
    if (!campaign) rename(path(`/campaigns/${saved.id}`));
  };

  const decide = (choice: 'approve' | 'reject') =>
    void decision.run(async () => {
      if (!campaign) return;
      const { revision } = await api.post<Pick<Campaign, 'revision'>>(
        `/campaigns/${campaign.id}/${choice}`,
        { body: { revisionId: campaign.revision.id } },
      );
      setCampaign({ ...campaign, revision });
      setMessage(choice === 'approve' ? 'approved' : 'rejected');
      setDeciding(null);
    });

  const labels = {
    name: t('campaign.name'),
    assetId: t('campaign.media'),
    position: t('campaign.position'),
    startsAt: t('time.starts'),
    endsAt: t('time.ends'),
  };
  const choices = newestFirst(
    assets.filter(({ id, publishable }) => publishable || id === form.assetId),
  );
  const status = campaign?.revision.approval.status;
  return (
    <>
      <p>
        <Link to={path('/campaigns')}>{t('nav.campaigns')}</Link>
      </p>
      <Heading>{campaign ? campaign.revision.name : t('campaign.new')}</Heading>
      {campaign && (
        <>
          <p>
            <ApprovalBadge campaign={campaign} />
            {campaign.revision.approval.decidedAt && (
              <> {dateTime(campaign.revision.approval.decidedAt)}</>
            )}
          </p>
          {canWrite && <Info>{t(`approval.${status ?? 'pending'}.help`)}</Info>}
          {canWrite && (
            <div className="actions">
              {status === 'pending' && (
                <>
                  <Button
                    kind="primary"
                    disabled={isDirty}
                    onClick={() => setDeciding('approve')}
                  >
                    {t('approval.approve')}
                  </Button>
                  <Button
                    disabled={isDirty}
                    onClick={() => setDeciding('reject')}
                  >
                    {t('approval.reject')}
                  </Button>
                </>
              )}
              {status === 'approved' && (
                <Button
                  kind="primary"
                  disabled={isDirty}
                  onClick={() =>
                    navigate(path(`/campaigns/${campaign.id}/publish`))
                  }
                >
                  {t('notice.continue')}
                </Button>
              )}
            </div>
          )}
          {isDirty && canWrite && <p>{t('campaign.saveFirst')}</p>}
        </>
      )}
      {message && <Success>{t(`campaign.${message}`)}</Success>}
      <div className="columns">
        <Form
          error={action.error}
          labels={labels}
          onSubmit={() => void action.run(save)}
        >
          <VersionConflict error={action.error} onReload={onReload} />
          <fieldset className="plain-group" disabled={!canWrite}>
            <TextField
              name="name"
              label={labels.name}
              hint={t('campaign.nameHint')}
              limit={60}
              value={form.name}
              onChange={(name) => set({ name })}
            />
            {choices.length === 0 ? (
              <Info>
                {t('campaign.noMedia')}{' '}
                <Link to={path('/media')}>{t('media.upload')}</Link>
              </Info>
            ) : (
              <ChoiceField
                name="assetId"
                label={labels.assetId}
                choices={choices.map((asset) => ({
                  value: asset.id,
                  label: t(
                    asset.mimeType === 'video/mp4'
                      ? 'media.clipFrom'
                      : 'media.imageFrom',
                    { time: exactTime(asset.createdAt) },
                  ),
                  detail: (
                    <>
                      {asset.publishable ? (
                        <MediaImage asset={asset} small />
                      ) : (
                        t('media.rightsEnded')
                      )}
                      {asset.rightsExpireAt &&
                        t('media.rightsEndAt', {
                          time: dateTime(asset.rightsExpireAt),
                        })}
                    </>
                  ),
                }))}
                selected={[form.assetId]}
                onChange={([assetId]) => assetId && set({ assetId })}
              />
            )}
            <TextField
              name="position"
              label={labels.position}
              hint={t('campaign.positionHint')}
              type="number"
              value={form.position}
              onChange={(position) => set({ position })}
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
              zone={zone}
              value={form.endsAt}
              onChange={(endsAt) => set({ endsAt })}
            />
          </fieldset>
          {canWrite && (
            <div className="actions">
              <Button
                type="submit"
                kind={status === undefined ? 'primary' : 'secondary'}
                busy={action.busy}
              >
                {t('campaign.save')}
              </Button>
            </div>
          )}
        </Form>
        <CampaignPreview
          form={form}
          zone={zone}
          campaignId={campaign?.id ?? NEW_CAMPAIGN}
          data={{ assets, venues, publications }}
        />
      </div>
      {deciding && campaign && (
        <ConfirmDialog
          title={t(`approval.${deciding}Title`)}
          action={t(`approval.${deciding}`)}
          kind={deciding === 'approve' ? 'primary' : 'danger'}
          busy={decision.busy}
          error={decision.error}
          onConfirm={() => decide(deciding)}
          onClose={() => {
            decision.setError(null);
            setDeciding(null);
          }}
        >
          <p>{t(`approval.${deciding}Help`)}</p>
        </ConfirmDialog>
      )}
    </>
  );
}

const NEW_CAMPAIGN = 'ffffffff-ffff-4fff-bfff-ffffffffffff';

function CampaignPreview({
  form,
  zone,
  campaignId,
  data: { assets, venues, publications },
}: {
  form: CampaignForm;
  zone: string;
  campaignId: string;
  data: CampaignData;
}) {
  const { t } = useLanguage();
  const [venueId, setVenueId] = useState(venues[0]?.id ?? '');
  const venue = venues.find(({ id }) => id === venueId);
  const context = useMemo(
    () =>
      venue && {
        venue,
        assets,
        publications: publications.filter(
          (publication) =>
            publication.venueId === venue.id &&
            publication.campaign?.id !== campaignId,
        ),
      },
    [venue, assets, publications, campaignId],
  );
  const start = readTime(form.startsAt, zone).instant;
  const end = readTime(form.endsAt, zone).instant;
  const position = Number(form.position);
  const draft = useMemo<Draft | null>(
    () =>
      start && end && end > start && form.assetId
        ? {
            kind: 'media',
            id: campaignId,
            assetId: form.assetId,
            position,
            startsAt: start,
            endsAt: end,
          }
        : null,
    [campaignId, form.assetId, position, start, end],
  );
  if (!context) return <p>{t('campaign.noVenue')}</p>;
  return (
    <div>
      <SelectField
        name="preview-venue"
        label={t('preview.venue')}
        value={venueId}
        options={venues.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={setVenueId}
      />
      <Preview context={context} draft={draft} />
    </div>
  );
}
