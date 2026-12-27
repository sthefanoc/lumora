import { describe, expect, it } from 'vitest';
import { TrustedClock, type ClockRecord, type ClockStorage } from './clock.ts';
import {
  HOUR,
  MINUTE,
  SECOND,
  SimulatedClock,
  START,
} from './testing/support.ts';

const FLOOR = START - HOUR;

function setUp({ floor = FLOOR } = {}) {
  const source = new SimulatedClock(START);
  let record: ClockRecord | null = null;
  let isWritable = true;
  const storage: ClockStorage = {
    clock: () => record,
    saveClock: (next) => {
      record = next;
      return isWritable;
    },
  };
  const logged: string[] = [];
  const start = () =>
    new TrustedClock(
      source,
      storage,
      () => floor,
      (event) => logged.push(event),
    );
  /** Advances in steps of one second, as the agent does. */
  const run = (clock: TrustedClock, ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += SECOND) {
      source.advance(SECOND);
      clock.tick();
    }
  };
  const setWritable = (value: boolean) => (isWritable = value);
  const saved = () => record?.trustedMs;
  return { source, start, run, saved, setWritable, logged };
}

describe('trust at start', () => {
  it('accepts a hardware clock that agrees with the system', () => {
    expect(setUp().start().now()).toBe(START);
  });

  it('rejects a plausible system time without a hardware clock', () => {
    const { source, start } = setUp();
    source.rtc = null;
    expect(start().now()).toBeNull();
  });

  it.each([
    ['accepts', -120, true],
    ['rejects', -121, false],
  ])('%s a hardware clock %i s before the build', (_, seconds, trusted) => {
    const { source, start } = setUp({ floor: START });
    source.rtc = START + seconds * SECOND;
    source.jump(seconds * SECOND);
    expect(start().now() !== null).toBe(trusted);
  });

  it('rejects a reset hardware clock', () => {
    const { source, start } = setUp();
    source.rtc = Date.UTC(2000, 0, 1);
    source.reboot();
    expect(start().now()).toBeNull();
  });

  it.each([
    ['accepts', 120, true],
    ['rejects', 121, false],
    ['rejects', -121, false],
  ])('%s a hardware clock %i s off the system', (_, seconds, trusted) => {
    const { source, start } = setUp();
    source.rtc = START + seconds * SECOND;
    expect(start().now() !== null).toBe(trusted);
  });

  it('accepts a synchronization in this boot without a hardware clock', () => {
    const { source, start } = setUp();
    source.rtc = null;
    source.synchronize(START + MINUTE);
    expect(start().now()).toBe(START + MINUTE);
  });

  it('starts from the saved time when the hardware clock is behind', () => {
    const { source, start, run } = setUp();
    run(start(), 10 * MINUTE);
    source.rtc = START + 9 * MINUTE;
    source.reboot(0);

    const clock = start();
    expect(clock.now()).toBe(START + 10 * MINUTE);
    run(clock, MINUTE);
    expect(clock.now()).toBe(START + 11 * MINUTE);
  });

  it('rejects a hardware clock far behind the saved time', () => {
    const { source, start, run } = setUp();
    run(start(), 10 * MINUTE);
    source.rtc = START + 7 * MINUTE;
    source.reboot(0);
    expect(start().now()).toBeNull();
  });
});

describe('saved time', () => {
  it('is saved every 60 seconds', () => {
    const { start, run, saved } = setUp();
    const clock = start();
    run(clock, 59 * SECOND);
    expect(saved()).toBe(START);
    run(clock, SECOND);
    expect(saved()).toBe(START + MINUTE);
  });

  it('is replaced by a synchronization, also with an earlier time', () => {
    const { source, start, run, saved } = setUp();
    source.rtc = START + HOUR;
    source.reboot(0);
    const clock = start();
    expect(saved()).toBe(START + HOUR);

    source.synchronize(START);
    run(clock, SECOND);
    expect(clock.now()).toBe(START + SECOND);
    expect(saved()).toBe(START + SECOND);
  });
});

describe('a running clock', () => {
  it('keeps trust when the network is lost after a synchronization', () => {
    const { source, start, run } = setUp();
    source.rtc = null;
    source.synchronize(START);
    const clock = start();
    run(clock, 5 * HOUR);
    expect(clock.now()).toBe(START + 5 * HOUR);
  });

  it.each([-HOUR, HOUR])('ends trust within a second of a %i ms jump', (ms) => {
    const { source, start, run } = setUp();
    source.synchronize(START);
    source.rtc = null;
    const clock = start();
    run(clock, MINUTE);
    source.jump(ms);
    run(clock, SECOND);
    // The earlier synchronization no longer counts, now or later.
    expect(clock.now()).toBeNull();
    run(clock, 2 * HOUR);
    expect(clock.now()).toBeNull();
  });

  it('recovers with a newer synchronization', () => {
    const { source, start, run } = setUp();
    source.synchronize(START);
    source.rtc = null;
    const clock = start();
    source.jump(-HOUR);
    run(clock, SECOND);
    expect(clock.now()).toBeNull();

    source.synchronize(START + 10 * SECOND);
    run(clock, SECOND);
    expect(clock.now()).toBe(START + 11 * SECOND);
  });

  it('accepts a jump that a synchronization made', () => {
    const { source, start, run } = setUp();
    const clock = start();
    run(clock, SECOND);
    source.synchronize(START + HOUR);
    run(clock, SECOND);
    expect(clock.now()).toBe(START + HOUR + SECOND);
  });

  it('distrusts a synchronization followed by a jump in one second', () => {
    const { source, start, run } = setUp();
    source.rtc = null;
    const clock = start();
    source.synchronize(START);
    source.jump(HOUR);
    run(clock, SECOND);
    expect(clock.now()).toBeNull();
  });

  it('passes the hardware check after a small jump back without going back', () => {
    const { source, start, run } = setUp();
    source.synchronize(START);
    const clock = start();
    run(clock, 90 * SECOND);
    source.jump(-100 * SECOND);
    run(clock, SECOND);
    expect(clock.now()).toBe(START + 91 * SECOND);
  });

  it('ignores steps of up to two seconds', () => {
    const { source, start, run } = setUp();
    source.rtc = null;
    source.synchronize(START);
    const clock = start();
    source.jump(-2 * SECOND);
    run(clock, SECOND);
    expect(clock.now()).toBe(START + SECOND);
  });

  it('runs a failed rule again after one minute', () => {
    const { source, start, run } = setUp();
    source.rtc = null;
    const clock = start();
    source.rtc = START;
    run(clock, 59 * SECOND);
    expect(clock.now()).toBeNull();
    run(clock, SECOND);
    expect(clock.now()).toBe(START + MINUTE);
  });
});

describe('an agent restart in the same boot', () => {
  it('still distrusts the synchronization before a jump', () => {
    const { source, start, run } = setUp();
    source.rtc = null;
    source.synchronize(START);
    const clock = start();
    source.jump(-HOUR);
    run(clock, SECOND);
    expect(start().now()).toBeNull();
  });

  it('notices a jump while it was stopped', () => {
    const { source, start } = setUp();
    source.rtc = null;
    source.synchronize(START);
    start();
    source.advance(10 * SECOND);
    source.jump(HOUR);
    expect(start().now()).toBeNull();
  });

  it('accepts the first synchronization while it was stopped', () => {
    const { source, start } = setUp();
    source.rtc = null;
    expect(start().now()).toBeNull();
    source.advance(10 * SECOND);
    source.synchronize(START + HOUR);
    source.advance(10 * SECOND);
    expect(start().now()).toBe(START + HOUR + 10 * SECOND);
  });

  it('notices a clock set back before the first start', () => {
    const { source, start } = setUp();
    source.rtc = null;
    source.synchronize(START);
    source.jump(-HOUR);
    expect(start().now()).toBeNull();
  });
});

describe('72 simulated hours offline', () => {
  it.each([300, -300])(
    'stays trusted at %i ppm with reboots and never runs back',
    (ppm) => {
      const { source, start, run } = setUp();
      source.rtcDriftPpm = ppm;
      let clock = start();
      let previous = START;
      for (let hour = 1; hour <= 72; hour += 1) {
        run(clock, HOUR);
        if (hour % 9 === 0) {
          source.reboot();
          clock = start();
        }
        const now = clock.now();
        expect(now).not.toBeNull();
        expect(now).toBeGreaterThan(previous);
        previous = now ?? 0;
      }
    },
  );
});

describe('a hardware clock that fails to read', () => {
  const failing = () => {
    throw Object.assign(new Error('Remote I/O error'), { code: 'EREMOTEIO' });
  };

  it('does not matter while a synchronization gives trust', () => {
    const { source, start, logged } = setUp();
    source.rtcMs = failing;
    source.synchronize(START);
    expect(start().now()).toBe(START);
    expect(logged).toEqual([]);
  });

  it('is no evidence and does not stop a later synchronization', () => {
    const { source, start, run, logged } = setUp();
    source.rtcMs = failing;
    const clock = start();
    run(clock, 5 * MINUTE);
    expect(clock.now()).toBeNull();
    expect(logged).toEqual(['rtc-failed']);
    source.synchronize(START + HOUR);
    run(clock, SECOND);
    expect(clock.now()).toBe(START + HOUR + SECOND);
  });

  it.each([HOUR, -HOUR])('ends trust after a %i ms jump', (ms) => {
    const { source, start, run } = setUp();
    source.synchronize(START);
    const clock = start();
    source.rtcMs = failing;
    source.jump(ms);
    run(clock, SECOND);
    expect(clock.now()).toBeNull();
    run(clock, 5 * MINUTE);
    expect(clock.now()).toBeNull();
  });
});

it('does not take a marker that could not be read for a new one', () => {
  const { source, start, run } = setUp();
  source.rtc = null;
  source.synchronize(START);
  const clock = start();
  const { synchronizedMs } = source;
  source.synchronizedMs = () => {
    throw new Error('Input/output error');
  };
  source.jump(HOUR);
  run(clock, SECOND);
  source.synchronizedMs = synchronizedMs;
  run(clock, 2 * MINUTE);
  expect(clock.now()).toBeNull();
});

it('saves the time again each second until it is durable', () => {
  const { start, run, saved, setWritable } = setUp();
  const clock = start();
  setWritable(false);
  run(clock, MINUTE);
  run(clock, SECOND);
  expect(saved()).toBe(START + MINUTE + SECOND);
});
