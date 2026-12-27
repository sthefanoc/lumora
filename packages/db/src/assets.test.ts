import { describe, expect, it } from 'vitest';
import { isPublishable } from './assets.ts';

describe('isPublishable', () => {
  const now = new Date('2027-04-01T12:00:00Z');
  const at = (time: string) => new Date(`2027-04-01T${time}Z`);

  it.each([
    ['ready', null, true],
    ['ready', at('12:00:00.001'), true],
    // The end is exclusive, like every interval.
    ['ready', at('12:00:00.000'), false],
    ['ready', at('11:59:59.999'), false],
    ['uploading', null, false],
    ['processing', null, false],
    ['failed', null, false],
  ])('%s with rights until %s: %s', (state, rightsExpireAt, expected) => {
    expect(isPublishable({ state, rightsExpireAt }, now)).toBe(expected);
  });
});
