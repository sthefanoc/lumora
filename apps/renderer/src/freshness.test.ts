import { describe, expect, it } from 'vitest';
import { Freshness } from './freshness.ts';

const state = (change: object = {}) =>
  JSON.stringify({
    mode: 'normal',
    sequence: 1,
    now: '2027-04-01T12:00:00Z',
    until: '2027-04-01T12:00:02Z',
    locale: 'es',
    timeZone: 'America/Sao_Paulo',
    template: 'portrait-v1',
    branding: { name: 'Example', logoDigest: null },
    notice: null,
    media: null,
    feeds: [],
    ...change,
  });
const noon = Date.parse('2027-04-01T12:00:00Z');

describe('Freshness', () => {
  it('hides a state 500 ms after its end on the monotonic timer', () => {
    const freshness = new Freshness();
    expect(freshness.current(0)).toBeNull();
    freshness.receive(state(), 5_000);
    expect(freshness.current(7_499)).not.toBeNull();
    expect(freshness.current(7_500)).toBeNull();
    expect(freshness.locale).toBe('es');
  });

  it('measures the end again from every repeated state', () => {
    const freshness = new Freshness();
    freshness.receive(state(), 0);
    freshness.receive(state({ now: '2027-04-01T12:00:01.500Z' }), 1_000);
    expect(freshness.current(1_999)).not.toBeNull();
    expect(freshness.current(2_000)).toBeNull();
  });

  it('hides any state after three seconds of silence', () => {
    const slate = {
      mode: 'slate',
      until: null,
      reason: 'outside-hours',
      branding: undefined,
      notice: undefined,
      media: undefined,
      feeds: undefined,
    };
    for (const change of [{ until: '2027-04-02T12:00:00Z' }, slate]) {
      const freshness = new Freshness();
      freshness.receive(state(change), 0);
      expect(freshness.current(2_999)).not.toBeNull();
      expect(freshness.current(3_000)).toBeNull();
    }
  });

  it('drops the previous state when an invalid one arrives', () => {
    for (const invalid of ['', 'null', state({ bindingId: 'x' })]) {
      const freshness = new Freshness();
      freshness.receive(state(), 0);
      freshness.receive(invalid, 100);
      expect(freshness.current(100)).toBeNull();
      expect(freshness.locale).toBe('es');
      freshness.receive(state(), 200);
      expect(freshness.current(200)).not.toBeNull();
    }
  });

  it('runs a steady clock that follows only a real difference', () => {
    const freshness = new Freshness();
    freshness.receive(state(), 1_000);
    expect(freshness.instant(1_250)).toBe(noon + 250);
    freshness.receive(state({ now: '2027-04-01T12:00:00.950Z' }), 2_000);
    expect(freshness.instant(2_000)).toBe(noon + 1_000);
    freshness.receive(state({ now: '2027-04-01T12:00:01.400Z' }), 3_000);
    expect(freshness.instant(3_000)).toBe(noon + 1_400);
  });
});
