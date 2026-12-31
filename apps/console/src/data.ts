import { useCallback } from 'react';
import type { Api } from './api/client.ts';
import type { Asset, Group, Publication, Screen, Venue } from './api/types.ts';
import { useLanguage } from './language.tsx';

/** Three missed heartbeats of 60 seconds (R-OPS-01). */
const CONTACT_LIMIT_MS = 3 * 60 * 1000;

export type Contact = 'none' | 'recent' | 'lost';

export function contactOf(lastContactAt: string | null, now: number): Contact {
  if (lastContactAt === null) return 'none';
  return now - Date.parse(lastContactAt) <= CONTACT_LIMIT_MS
    ? 'recent'
    : 'lost';
}

/** Only the time, beside a label that says what it is. */
export function useContactTime() {
  const { t, dateTime } = useLanguage();
  return (lastContactAt: string | null, timeZone?: string) =>
    lastContactAt === null
      ? t('contact.none')
      : dateTime(lastContactAt, timeZone);
}

/** A sentence about the last contact, for example in a list of screens. */
export function useContactText() {
  const { t, dateTime } = useLanguage();
  return useCallback(
    (lastContactAt: string | null, now: number, timeZone?: string) => {
      const contact = contactOf(lastContactAt, now);
      if (contact === 'none' || lastContactAt === null) {
        return t('contact.none');
      }
      return t(`contact.${contact}`, {
        time: dateTime(lastContactAt, timeZone),
      });
    },
    [t, dateTime],
  );
}

export interface VenueData {
  venue: Venue;
  screens: Screen[];
  groups: Group[];
  /** Everything that is or will be on a screen of the venue. */
  publications: Publication[];
  assets: Asset[];
}

export const currentPublications = (api: Api, venueId: string) =>
  api.all<Publication>(`/publications?venueId=${venueId}&current=true`);

/** What a preview or publication in a venue needs. */
export async function loadVenueData(
  api: Api,
  venueId: string,
): Promise<VenueData> {
  const route = `/venues/${venueId}`;
  const [venue, screens, groups, publications, assets] = await Promise.all([
    api.get<Venue>(route),
    api.all<Screen>(`${route}/screens`),
    api.all<Group>(`${route}/groups`),
    currentPublications(api, venueId),
    api.all<Asset>('/assets'),
  ]);
  return { venue, screens, groups, publications, assets };
}

export const newestFirst = <
  Item extends { createdAt?: string; updatedAt?: string },
>(
  items: readonly Item[],
): Item[] =>
  [...items].sort((a, b) =>
    (b.updatedAt ?? b.createdAt ?? '').localeCompare(
      a.updatedAt ?? a.createdAt ?? '',
    ),
  );

export const titleOf = ({ notice, campaign }: Publication): string =>
  notice?.revision.title ?? campaign?.revision.name ?? '';

export const overlaps = (
  a: { startsAt: string; endsAt: string },
  b: { startsAt: string; endsAt: string },
) =>
  Date.parse(a.startsAt) < Date.parse(b.endsAt) &&
  Date.parse(b.startsAt) < Date.parse(a.endsAt);
