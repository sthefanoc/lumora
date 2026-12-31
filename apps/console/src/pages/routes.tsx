import { type ReactNode } from 'react';
import { NotFound } from '../shell.tsx';
import { useOrganization } from '../organization.tsx';
import { match, useRouter } from '../router.tsx';
import { CampaignPage, CampaignsPage, NewCampaignPage } from './campaigns.tsx';
import { HistoryPage } from './history.tsx';
import { MediaPage } from './media.tsx';
import { MembersPage } from './members.tsx';
import { NewNoticePage, NoticePage, NoticesPage } from './notices.tsx';
import { PublicationPage, PublicationsPage } from './publications.tsx';
import { PublishCampaignPage, PublishNoticePage } from './publish.tsx';
import { ScreenPage, ScreensPage } from './screens.tsx';
import { NewVenuePage, VenueSettingsPage, VenuesPage } from './venues.tsx';

/** Views of one organization, by the address after its ID. */
const routes: readonly [
  string,
  (id: string) => ReactNode,
  access?: 'administrator' | 'no-editor',
][] = [
  ['', () => <VenuesPage />],
  ['/venues/new', () => <NewVenuePage />, 'administrator'],
  ['/venues/:id', (id) => <NoticesPage venueId={id} />],
  ['/venues/:id/notices/new', (id) => <NewNoticePage venueId={id} />],
  ['/venues/:id/publications', (id) => <PublicationsPage venueId={id} />],
  ['/venues/:id/screens', (id) => <ScreensPage venueId={id} />],
  [
    '/venues/:id/settings',
    (id) => <VenueSettingsPage venueId={id} />,
    'administrator',
  ],
  ['/notices/:id', (id) => <NoticePage noticeId={id} />],
  ['/notices/:id/publish', (id) => <PublishNoticePage noticeId={id} />],
  ['/publications/:id', (id) => <PublicationPage publicationId={id} />],
  ['/screens/:id', (id) => <ScreenPage screenId={id} />],
  ['/campaigns', () => <CampaignsPage />],
  ['/campaigns/new', () => <NewCampaignPage />, 'administrator'],
  ['/campaigns/:id', (id) => <CampaignPage campaignId={id} />],
  [
    '/campaigns/:id/publish',
    (id) => <PublishCampaignPage campaignId={id} />,
    'administrator',
  ],
  ['/media', () => <MediaPage />, 'no-editor'],
  ['/members', () => <MembersPage />, 'no-editor'],
  ['/history', () => <HistoryPage />, 'no-editor'],
];

/** The API enforces all rights. This only avoids views that would be empty. */
export function OrganizationView() {
  const { path } = useRouter();
  const { role, path: address } = useOrganization();
  const inside = path.slice(address('').length).replace(/\/$/, '');
  for (const [pattern, render, access] of routes) {
    const values = match(pattern, inside);
    if (!values) continue;
    if (access === 'administrator' && role !== 'administrator') break;
    if (access === 'no-editor' && role === 'editor') break;
    return render(values.id ?? '');
  }
  return <NotFound />;
}
