import { describe, expect, it } from 'vitest';
import { describeTarget, type TargetFacts } from './status.ts';

const at = (minutes: number) => new Date(Date.UTC(2027, 0, 1, 0, minutes));
const now = at(100);
const publication = { endsAt: at(200), endedAt: null };
const ended = { endsAt: at(200), endedAt: at(90) };

/** Generation 5 has the publication and the player shows generation 4. */
const facts = (change: Partial<TargetFacts> = {}): TargetFacts => ({
  screenId: 'screen',
  firstGeneration: 5,
  removedGeneration: null,
  hasDevice: true,
  receivedAt: at(80),
  stagedGeneration: null,
  errors: [],
  activeGeneration: 4,
  activeValidUntil: at(150),
  activatedAt: at(70),
  availableSince: at(75),
  removalAvailableSince: null,
  leaseEndsAt: at(180),
  ...change,
});

const describeAt = (
  change: Partial<TargetFacts>,
  state: { endsAt: Date; endedAt: Date | null } = publication,
) => {
  const { status, removalStatus, error } = describeTarget(
    facts(change),
    state,
    now,
  );
  return [status, removalStatus, error];
};

describe('the status of a current publication', () => {
  it.each<[string, Partial<TargetFacts>, string, string | null]>([
    ['nothing was reported', {}, 'pending', null],
    ['it is not compiled yet', { firstGeneration: null }, 'pending', null],
    ['there is no device', { hasDevice: false }, 'pending', 'no_device'],
    ['its generation waits', { stagedGeneration: 5 }, 'downloaded', null],
    ['its generation is active', { activeGeneration: 5 }, 'active', null],
    ['a later one is active', { activeGeneration: 9 }, 'active', null],
    [
      'the lease has passed',
      { activeGeneration: 5, activeValidUntil: at(99) },
      'expired',
      'lease_expired',
    ],
    ['the player failed', { errors: ['x', 'y'] }, 'failed', 'x'],
    [
      'the failure is older than the manifest',
      { errors: ['x'], availableSince: at(81) },
      'pending',
      null,
    ],
    [
      'it is active despite another failure',
      { errors: ['x'], activeGeneration: 5 },
      'active',
      null,
    ],
  ])('when %s', (_, change, status, error) => {
    expect(describeAt(change)).toEqual([status, null, error]);
  });

  it('is expired after its end, whatever the player reports', () => {
    for (const change of [{}, { activeGeneration: 5 }, { hasDevice: false }]) {
      expect(describeAt(change, { endsAt: now, endedAt: null })).toEqual([
        'expired',
        null,
        null,
      ]);
    }
  });
});

describe('the status of an ended publication', () => {
  const removed = {
    activeGeneration: 5,
    removedGeneration: 7,
    removalAvailableSince: at(75),
  };
  it.each<
    [string, Partial<TargetFacts>, [string, string | null, string | null]]
  >([
    [
      'the removal is not compiled',
      { activeGeneration: 5 },
      ['active', 'pending', null],
    ],
    ['the screen is silent', removed, ['active', 'pending', null]],
    [
      'the replacement waits',
      { ...removed, stagedGeneration: 7 },
      ['active', 'downloaded', null],
    ],
    [
      'the replacement failed',
      { ...removed, errors: ['x'] },
      ['active', 'failed', 'x'],
    ],
    [
      'the replacement is active',
      { ...removed, activeGeneration: 7 },
      ['expired', 'active', null],
    ],
    [
      'it never reached a manifest',
      { firstGeneration: null },
      ['expired', 'active', null],
    ],
    [
      'the device was revoked',
      { ...removed, hasDevice: false, activeGeneration: null },
      ['pending', 'pending', 'no_device'],
    ],
    [
      'every lease has passed',
      { ...removed, activeValidUntil: at(99), leaseEndsAt: at(99) },
      ['expired', 'expired', null],
    ],
  ])('when %s', (_, change, expected) => {
    expect(describeAt(change, ended)).toEqual(expected);
  });
});
