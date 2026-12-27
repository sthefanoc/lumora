import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  loopbackPaths,
  rendererReportSchema,
  screenStateSchema,
} from './index.ts';
import { problems } from './testing.ts';

const stateId = 'd0a3c1f4-7b62-4e0f-9c1b-2f5e8a7d6c30';
const playbackId = '8e4b2d17-6c3a-4f95-b0d8-1a7c9e5f3b26';
const digest = 'a'.repeat(64);

const notice = { title: 'Water service', body: 'At noon.' };
const media = {
  playbackId,
  digest,
  mimeType: 'image/png',
  durationMs: 10_000,
};
const content = {
  template: 'portrait-v1',
  locale: 'fr',
  showUntil: '2027-04-02T16:00:00Z',
};
const slate = { kind: 'slate', reason: 'lease-expired', locale: 'es' };
const priority = { kind: 'priority', ...content, notice };
const loop = {
  kind: 'loop',
  ...content,
  timeZone: 'America/Sao_Paulo',
  branding: { name: 'Example Residence', logoDigest: null },
  media,
  notice,
  feeds: [],
};
const progress = {
  type: 'progress',
  stateId,
  frames: 300,
  playback: { playbackId, playedMs: 5_000 },
};
const ended = {
  type: 'playback-ended',
  playbackId,
  outcome: 'completed',
  playedMs: 10_000,
};

const checkView = (view: unknown) =>
  problems(screenStateSchema, { stateId, view });
const checkReport = (report: unknown) => problems(rendererReportSchema, report);

describe('screenStateSchema', () => {
  it.each([
    ...['untrusted-time', 'no-valid-set', 'lease-expired', 'outside-hours'].map(
      (reason) => ({ ...slate, reason }),
    ),
    priority,
    loop,
    { ...loop, media: null, notice: null },
    { ...loop, media: { ...media, mimeType: 'video/mp4', durationMs: 1 } },
  ])('accepts %j', (view) => {
    expect(checkView(view)).toEqual([]);
  });

  it.each([
    ['an unknown slate reason', { ...slate, reason: 'error' }, 'view.reason'],
    [
      'a priority view without a notice',
      { ...priority, notice: null },
      'view.notice',
    ],
    [
      'content without a limit',
      { ...loop, showUntil: undefined },
      'view.showUntil',
    ],
    [
      'a still that is not 10 seconds',
      { ...loop, media: { ...media, durationMs: 9_000 } },
      'view.media.durationMs',
    ],
  ])('rejects %s', (_name, view, path) => {
    expect(checkView(view)).toEqual([path]);
  });
});

describe('rendererReportSchema', () => {
  it.each([
    progress,
    { ...progress, stateId: null, playback: null },
    { type: 'playback-started', playbackId },
    ended,
    { ...ended, outcome: 'interrupted', playedMs: 0 },
    { ...ended, outcome: 'failed', reason: 'decode' },
  ])('accepts %j', (report) => {
    expect(checkReport(report)).toEqual([]);
  });

  it.each([
    ['a failure without a reason', { ...ended, outcome: 'failed' }, 'reason'],
    ['a reason on success', { ...ended, reason: 'load' }, ''],
    ['an unknown outcome', { ...ended, outcome: 'skipped' }, 'outcome'],
    ['play time over the limit', { ...ended, playedMs: 30_001 }, 'playedMs'],
    ['negative frames', { ...progress, frames: -1 }, 'frames'],
    ['an unknown type', { type: 'log' }, 'type'],
  ])('rejects %s', (_name, report, path) => {
    expect(checkReport(report)).toEqual([path]);
  });
});

describe('loopback boundary', () => {
  // Adding a field here is a security decision: the renderer must never
  // receive or return credentials, device identity or manifest signatures.
  const allowed = [
    'body',
    'branding',
    'digest',
    'durationMs',
    'expiry',
    'feeds',
    'frames',
    'id',
    'kind',
    'locale',
    'logoDigest',
    'media',
    'mimeType',
    'name',
    'notice',
    'observedAt',
    'outcome',
    'playback',
    'playbackId',
    'playedMs',
    'reason',
    'showUntil',
    'source',
    'stateId',
    'template',
    'timeZone',
    'title',
    'type',
    'view',
  ];

  it('is closed at every level and carries only reviewed fields', () => {
    const fields = new Set<string>();
    let objects = 0;
    const visit = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) return;
      if ('type' in node && node.type === 'object') {
        objects += 1;
        expect(node).toHaveProperty('additionalProperties', false);
        const { properties } = node as unknown as { properties: object };
        for (const name of Object.keys(properties)) fields.add(name);
      }
      Object.values(node).forEach(visit);
    };
    visit(z.toJSONSchema(screenStateSchema));
    visit(z.toJSONSchema(rendererReportSchema));
    expect(objects).toBeGreaterThan(10);
    expect([...fields].sort()).toEqual(allowed);
  });
});

describe('docs/player-loopback.md', () => {
  const doc = readFileSync(
    new URL('../../../docs/player-loopback.md', import.meta.url),
    'utf8',
  );
  const examples = [...doc.matchAll(/^```json\n(.*?)^```/gms)].map(
    ([, json = '']) => JSON.parse(json) as object,
  );

  it('has valid examples of a state and a report', () => {
    expect(examples).toHaveLength(2);
    expect(problems(screenStateSchema, examples[0])).toEqual([]);
    expect(problems(rendererReportSchema, examples[1])).toEqual([]);
  });

  it('names the implemented paths', () => {
    expect(doc).toContain(`GET ${loopbackPaths.state}`);
    expect(doc).toContain(`POST ${loopbackPaths.reports}`);
    expect(doc).toContain(`GET ${loopbackPaths.asset('{digest}')}`);
  });
});
