import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  displayStateSchema,
  loopbackPaths,
  PLAY_GRACE_MS,
  PROGRESS_INTERVAL_MS,
  STATE_INTERVAL_MS,
  STATE_TIMEOUT_MS,
  UNTIL_GRACE_MS,
  outcomeReportSchema,
  progressReportSchema,
} from './index.ts';
import { problems } from './testing.ts';

const schemas = {
  states: displayStateSchema,
  progress: progressReportSchema,
  outcomes: outcomeReportSchema,
};
type Fixtures<Case> = Record<keyof typeof schemas, Case[]>;

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), 'utf8');
const valid = JSON.parse(read('../fixtures/loopback/valid.json')) as Fixtures<{
  name: string;
  value: unknown;
}>;
const invalid = JSON.parse(
  read('../fixtures/loopback/invalid.json'),
) as Fixtures<{ name: string; path: string; value: unknown }>;

describe.each(['states', 'progress', 'outcomes'] as const)(
  'loopback %s',
  (group) => {
    it.each(valid[group])('accepts $name', ({ value }) => {
      expect(problems(schemas[group], value)).toEqual([]);
    });

    it.each(invalid[group])('rejects $name', ({ value, path }) => {
      expect(problems(schemas[group], value)).toEqual([path]);
    });
  },
);

it('fixes the timing both sides rely on', () => {
  expect({
    STATE_INTERVAL_MS,
    STATE_TIMEOUT_MS,
    UNTIL_GRACE_MS,
    PLAY_GRACE_MS,
    PROGRESS_INTERVAL_MS,
  }).toEqual({
    STATE_INTERVAL_MS: 1_000,
    STATE_TIMEOUT_MS: 3_000,
    UNTIL_GRACE_MS: 500,
    PLAY_GRACE_MS: 5_000,
    PROGRESS_INTERVAL_MS: 5_000,
  });
});

describe('loopback boundary', () => {
  // Adding a field here is a security decision: the renderer must never
  // receive or return credentials, device identity or manifest signatures.
  const allowed = {
    state:
      'sequence now until locale timeZone template mode reason branding name ' +
      'logoDigest notice title body media playId digest mimeType durationMs ' +
      'feeds',
    feed:
      'id kind feed source attribution observedAt fetchedAt delayMinutes ' +
      'expiry values location temperatureCelsius highCelsius lowCelsius ' +
      'condition text language publishedAt base quote symbol exchange ' +
      'currency value changePercent',
    reports: 'playedMs outcome',
  };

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
    for (const schema of Object.values(schemas)) visit(z.toJSONSchema(schema));
    expect(objects).toBeGreaterThan(10);
    expect([...fields].sort()).toEqual(
      Object.values(allowed).join(' ').split(' ').sort(),
    );
  });
});

describe('docs/player-loopback.md', () => {
  const doc = read('../../../docs/player-loopback.md');

  it('has a valid example of each message', () => {
    const examples = [...doc.matchAll(/^```json\n(.*?)^```/gms)].map(
      ([, json = '']): unknown => JSON.parse(json),
    );
    expect(examples).toHaveLength(3);
    Object.values(schemas).forEach((schema, index) => {
      expect(problems(schema, examples[index])).toEqual([]);
    });
  });

  it('names the implemented paths', () => {
    expect(doc).toContain(`GET \`${loopbackPaths.state}\``);
    expect(doc).toContain(`GET \`${loopbackPaths.media('{digest}')}\``);
    expect(doc).toContain(`POST \`${loopbackPaths.progress}\``);
    expect(doc).toContain(`POST \`${loopbackPaths.outcome}\``);
  });
});
