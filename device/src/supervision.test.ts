import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentStatus } from './status.ts';
import { Supervision, type Alert, type Effects } from './supervision.ts';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

let now: number;
let effects: string[];
let alerts: (Alert | null)[];
let supervision: Supervision;
let agent: Omit<AgentStatus, 'aliveAtMs'> | null;
/** Whether the page draws frames. */
let draws: boolean;
let exited: boolean;

beforeEach(() => {
  now = 1_000_000;
  effects = [];
  alerts = [];
  agent = { pid: 1, progressAtMs: null, disconnectedAtMs: null };
  draws = true;
  exited = false;
  supervision = new Supervision(now, handlers());
});

const handlers = (): Effects => ({
  start: () => {
    exited = false;
    effects.push('start');
  },
  stop: () => effects.push('stop'),
  alert: (alert) => alerts.push(alert),
  log: () => {},
});

function run(ms: number) {
  for (const end = now + ms; now < end;) {
    now += 250;
    if (agent && draws) agent.progressAtMs = now;
    supervision.step(now, agent && { ...agent, aliveAtMs: now }, exited);
  }
}

describe('Supervision', () => {
  it('starts the browser only when the agent runs', () => {
    const later = agent;
    agent = null;
    run(20 * SECOND);
    expect(effects).toEqual([]);
    agent = later;
    run(SECOND);
    expect(effects).toEqual(['start']);
    run(60 * MINUTE);
    expect(effects).toEqual(['start']);
    expect(alerts).toEqual([]);
  });

  it('clears an alert from before a restart after five healthy minutes', () => {
    supervision = new Supervision(now, handlers(), true);
    run(5 * MINUTE - SECOND);
    expect(alerts).toEqual([]);
    run(2 * SECOND);
    expect(alerts).toEqual([null]);
    run(20 * MINUTE);
    expect(alerts).toEqual([null]);
  });

  it('replaces an alert from before a restart once by a new one', () => {
    supervision = new Supervision(now, handlers(), true);
    agent = null;
    run(5 * MINUTE);
    expect(alerts).toEqual([{ code: 'agent-unavailable', failures: [] }]);
  });

  it('alerts once when the agent does not come', () => {
    agent = null;
    run(59 * SECOND);
    expect(alerts).toEqual([]);
    run(10 * MINUTE);
    expect(alerts).toEqual([{ code: 'agent-unavailable', failures: [] }]);
    expect(effects).toEqual([]);
  });

  it('alerts while a loaded page waits and needs five healthy minutes to clear', () => {
    run(5 * SECOND);
    agent = null;
    run(MINUTE);
    expect(alerts).toEqual([]);
    run(250);
    expect(alerts).toEqual([{ code: 'agent-unavailable', failures: [] }]);
    run(6 * MINUTE);
    expect(effects).toEqual(['start']);
    agent = { pid: 2, progressAtMs: null, disconnectedAtMs: null };
    run(5 * MINUTE);
    expect(alerts).toHaveLength(1);
    run(250);
    expect(alerts.at(-1)).toBeNull();
  });

  it('does not relaunch a lost browser while the agent is absent', () => {
    run(5 * SECOND);
    agent = null;
    run(10 * SECOND);
    exited = true;
    run(51 * SECOND);
    expect(effects).toEqual(['start', 'stop']);
    expect(alerts).toEqual([{ code: 'agent-unavailable', failures: [] }]);
  });

  it('restarts the browser after 30 seconds without progress', () => {
    run(MINUTE);
    draws = false;
    run(29 * SECOND);
    expect(effects).toEqual(['start']);
    run(SECOND);
    expect(effects).toEqual(['start', 'stop', 'start']);
  });

  it('enters the fallback at the third failure in five minutes', () => {
    draws = false;
    run(89 * SECOND);
    expect(effects.filter((effect) => effect === 'start')).toHaveLength(3);
    expect(alerts).toEqual([]);
    run(2 * SECOND);
    expect(effects.at(-1)).toBe('stop');
    expect(alerts).toEqual([
      {
        code: 'renderer-fallback',
        failures: ['no-progress', 'no-progress', 'no-progress'],
      },
    ]);
  });

  it('makes one attempt every ten minutes while the fault lasts', () => {
    draws = false;
    run(91 * SECOND);
    effects.length = 0;
    run(9 * MINUTE);
    expect(effects).toEqual([]);
    run(51 * MINUTE);
    expect(effects.filter((effect) => effect === 'start')).toHaveLength(5);
    expect(effects.at(-1)).toBe('stop');
  });

  it('clears the alert after five minutes without a failure', () => {
    draws = false;
    run(91 * SECOND);
    draws = true;
    run(14 * MINUTE);
    expect(alerts).toHaveLength(1);
    run(2 * MINUTE);
    expect(alerts.at(-1)).toBeNull();
    // Probation is over, so one failure only restarts the browser.
    exited = true;
    run(SECOND);
    expect(alerts).toHaveLength(2);
    expect(effects.at(-1)).toBe('start');
  });

  it('does not count failures that are further apart', () => {
    for (let failures = 0; failures < 10; failures += 1) {
      run(3 * MINUTE);
      exited = true;
    }
    run(SECOND);
    expect(alerts).toEqual([]);
    expect(effects.filter((effect) => effect === 'start')).toHaveLength(11);
  });

  it('replaces a crashed page within two seconds', () => {
    run(MINUTE);
    draws = false;
    agent!.disconnectedAtMs = now;
    run(1_250);
    expect(effects).toEqual(['start']);
    run(500);
    expect(effects).toEqual(['start', 'stop', 'start']);
  });

  it('gives a new page time to connect after its first frames', () => {
    // The page draws its own slate before it has a connection.
    agent!.disconnectedAtMs = now - MINUTE;
    run(3 * SECOND);
    agent!.disconnectedAtMs = null;
    run(MINUTE);
    expect(effects).toEqual(['start']);
  });

  it('keeps a loaded page while the agent restarts, but counts it', () => {
    for (const pid of [2, 3]) {
      run(MINUTE);
      agent = null;
      run(2 * SECOND);
      agent = { pid, progressAtMs: null, disconnectedAtMs: now };
      draws = false;
      run(2 * SECOND);
      agent.disconnectedAtMs = null;
      draws = true;
    }
    expect(effects).toEqual(['start']);
    expect(alerts).toEqual([]);
    run(MINUTE);
    agent = { pid: 4, progressAtMs: null, disconnectedAtMs: null };
    run(SECOND);
    expect(alerts[0]?.failures).toEqual(Array(3).fill('agent-stopped'));
    expect(effects.at(-1)).toBe('stop');
  });

  it('stops a page that was still loading when the agent stopped', () => {
    draws = false;
    run(SECOND);
    agent = null;
    run(SECOND);
    expect(effects).toEqual(['start', 'stop']);
  });

  it('treats an agent with an old status as stopped', () => {
    run(MINUTE);
    const frozen = { ...agent!, aliveAtMs: now };
    now += 10 * SECOND;
    supervision.step(now, frozen, false);
    supervision.step(now + 250, { ...frozen, aliveAtMs: now + 250 }, false);
    expect(effects).toEqual(['start']);
  });
});
