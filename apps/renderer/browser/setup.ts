import {
  manifestPayloadSchema,
  type CurrentMedia,
  type FeedItem,
  type ManifestPayload,
  type NormalState,
} from '@lumora/contracts';
import { evaluateSchedule } from '@lumora/schedule';
import { test as base, expect, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FakeAgent, type MediaFile } from './fake-agent.ts';

export { expect };
export const LOCALES = ['pt-BR', 'en', 'es', 'fr'] as const;

const read = (specifier: string) =>
  readFileSync(fileURLToPath(import.meta.resolve(specifier)));
const digestOf = (content: Buffer) =>
  createHash('sha256').update(content).digest('hex');

const file = (type: CurrentMedia['mimeType'], content: Buffer) => ({
  digest: digestOf(content),
  type,
  content,
});

/** `clip` lasts four seconds. See fixtures/README.md. */
export const files = {
  still: file('image/png', read('@lumora/contracts/fixtures/still.png')),
  logo: file('image/png', read('@lumora/contracts/fixtures/logo.png')),
  clip: file(
    'video/mp4',
    readFileSync(new URL('./fixtures/clip.mp4', import.meta.url)),
  ),
  badImage: file('image/png', Buffer.from('This is not an image.')),
  badClip: file('video/mp4', Buffer.from('This is not a clip.')),
};
export const CLIP_MS = 4_000;

export const loadManifest = (locale: string): ManifestPayload =>
  manifestPayloadSchema.parse(
    JSON.parse(read(`@lumora/contracts/fixtures/${locale}.json`).toString()),
  );

export const feedsOf = (locale: string): FeedItem[] =>
  loadManifest(locale).items.filter((item) => item.kind === 'feed');

/** The state that the schedule engine produces for a fixture. */
export const stateAt = (manifest: ManifestPayload, time: string | number) =>
  evaluateSchedule(manifest, new Date(time).getTime(), {
    open: null,
    after: null,
    nextPlayId: randomUUID(),
  }).state;

/** A normal state without content that lasts for a day. */
export const normal = (
  change: Partial<NormalState> = {},
): Omit<NormalState, 'sequence'> => ({
  mode: 'normal',
  now: '2027-04-01T12:00:00Z',
  until: '2027-04-02T12:00:00Z',
  locale: 'en',
  timeZone: 'America/Sao_Paulo',
  template: 'portrait-v1',
  branding: { name: 'Example Residence', logoDigest: null },
  notice: null,
  media: null,
  feeds: [],
  ...change,
});

export const play = (
  { digest, type }: (typeof files)[keyof typeof files],
  durationMs = type === 'video/mp4' ? CLIP_MS : 10_000,
): CurrentMedia => ({
  playId: randomUUID(),
  digest,
  mimeType: type,
  durationMs,
});

/** Opens the renderer and fails the test on any error or foreign request. */
export const test = base.extend<{ agent: FakeAgent; screen: Page }>({
  // eslint-disable-next-line no-empty-pattern
  agent: async ({}, use) => {
    const agent = new FakeAgent();
    for (const { digest, ...media } of Object.values(files)) {
      agent.media.set(digest, media satisfies MediaFile);
    }
    await agent.start();
    await use(agent);
    await agent.stop();
    expect(agent.violations).toEqual([]);
  },
  screen: async ({ page, agent }, use) => {
    const problems: string[] = [];
    page.on('pageerror', (error) => problems.push(String(error)));
    page.on('console', (message) => {
      // The browser logs every failed request, which some tests cause.
      if (!message.text().startsWith('Failed to load resource')) {
        problems.push(message.text());
      }
    });
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== agent.origin) {
        problems.push(`external request to ${request.url()}`);
      }
    });
    await page.goto(agent.origin);
    await expect.poll(() => agent.connections).toBeGreaterThan(0);
    await use(page);
    expect(problems).toEqual([]);
  },
});
