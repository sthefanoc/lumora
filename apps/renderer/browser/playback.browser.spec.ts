import { manifestPayloadSchema } from '@lumora/contracts';
import { evaluateSchedule, type OpenPlay } from '@lumora/schedule';
import type { Locator } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { FakeAgent } from './fake-agent.ts';
import {
  CLIP_MS,
  expect,
  files,
  loadManifest,
  LOCALES,
  normal,
  play,
  test,
} from './setup.ts';

const notice = { title: 'Water service', body: 'Back at 2 PM.' };

const after = (milliseconds: number) =>
  new Date(Date.parse('2027-04-01T12:00:00Z') + milliseconds).toISOString();

/** Milliseconds until the element is visible, measured in this process. */
async function timeUntilVisible(locator: Locator): Promise<number> {
  const start = performance.now();
  await locator.waitFor({ state: 'visible', timeout: 10_000 });
  return performance.now() - start;
}

const outcomeOf = async (agent: FakeAgent, playId: string, timeout = 8_000) => {
  const find = () => agent.outcomes.find((report) => report.playId === playId);
  await expect.poll(find, { timeout }).toBeDefined();
  return find()!;
};

test.describe('deadlines', () => {
  test('shows a slate in all languages before the first state', async ({
    agent,
    screen,
  }) => {
    await expect(screen.locator('.slate p')).toHaveCount(LOCALES.length);
    await expect
      .poll(() => agent.progress.at(-1))
      .toMatchObject({ sequence: null, playId: null, playedMs: 0 });
  });

  test('hides content within a second of its end when the agent does not', async ({
    agent,
    screen,
  }) => {
    const media = play(files.still);
    agent.send(normal({ until: after(2_000), notice, media }));
    await expect(screen.locator('.media img')).toBeVisible();
    const time = await timeUntilVisible(screen.locator('.slate'));
    // The grace of 500 ms follows the end. Showing the state took a moment.
    expect(time).toBeGreaterThan(1_500);
    expect(time).toBeLessThan(3_000);
    await expect(screen.locator('.slate p')).toHaveCount(1);
    await expect(screen.locator('.picture')).toHaveCount(0);
    expect(await outcomeOf(agent, media.playId)).toMatchObject({
      outcome: 'interrupted',
    });
    await expect.poll(() => agent.progress.at(-1)?.sequence).toBeNull();
  });

  test('switches at the end without a slate when the agent follows', async ({
    agent,
    screen,
  }) => {
    await screen.evaluate(() => {
      const seen = window as unknown as { slates: number };
      seen.slates = 0;
      new MutationObserver(() => {
        seen.slates += document.querySelectorAll('.slate').length;
      }).observe(document.body, { childList: true, subtree: true });
    });
    agent.send(normal({ until: after(1_500), notice }));
    await expect(screen.locator('.notice')).toContainText(notice.title);
    await screen.waitForTimeout(1_600);
    agent.send(normal({ now: after(1_600) }));
    await expect(screen.locator('.notice')).not.toContainText(notice.title);
    expect(
      await screen.evaluate(
        () => (window as unknown as { slates: number }).slates,
      ),
    ).toBe(0);
  });

  test('shows the slate after three silent seconds, then recovers', async ({
    agent,
    screen,
  }) => {
    agent.send(normal({ locale: 'fr', notice }));
    await expect(screen.locator('.notice')).toContainText(notice.title);
    agent.pause();
    const time = await timeUntilVisible(screen.locator('.slate'));
    expect(time).toBeGreaterThan(2_500);
    expect(time).toBeLessThan(3_500);
    await expect(screen.locator('.slate')).toHaveText(/^Aucune information/);

    // The renderer replaces the silent stream and shows what it receives.
    await expect.poll(() => agent.connections).toBeGreaterThan(1);
    agent.send(normal({ notice }));
    await expect(screen.locator('.notice')).toContainText(notice.title);
  });

  test('keeps the picture while a dropped stream reconnects', async ({
    agent,
    screen,
  }) => {
    agent.send(normal({ notice }));
    await expect(screen.locator('.notice')).toContainText(notice.title);
    agent.disconnect();
    await expect.poll(() => agent.connections).toBe(2);
    await expect(screen.locator('.notice')).toContainText(notice.title);
  });

  test('shows the slate for an invalid state', async ({ agent, screen }) => {
    for (const invalid of [
      '{',
      JSON.stringify({ ...normal(), sequence: 9, generation: 4 }),
    ]) {
      agent.send(normal({ notice }));
      await expect(screen.locator('.notice')).toContainText(notice.title);
      agent.pause();
      agent.sendRaw(invalid);
      await expect(screen.locator('.slate')).toBeVisible({ timeout: 1_000 });
    }
  });

  test('shows the slate when a state cannot be rendered', async ({
    page,
    agent,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
        get() {
          throw new Error('Simulated failure');
        },
      });
    });
    await page.goto(agent.origin);
    await expect.poll(() => agent.connections).toBe(1);
    agent.send(normal({ media: play(files.still) }));
    await expect.poll(() => agent.outcomes.length).toBe(1);
    await expect(page.locator('.slate')).toBeVisible();
    expect(agent.progress.at(-1)?.sequence).toBeNull();
  });
});

test('a priority notice takes over within a second, then the loop resumes', async ({
  agent,
  screen,
}) => {
  const manifest = manifestPayloadSchema.parse({
    ...loadManifest('en'),
    hours: 'always',
  });
  const urgent = manifest.items.find(
    (item) => item.kind === 'notice' && item.priority === 'priority',
  )!;
  // Runs the schedule engine as the agent will, from 3 s before the start.
  const start = Date.parse('2027-04-02T15:00:00Z');
  Object.assign(urgent, { end: new Date(start + 2_000).toISOString() });
  const offset = start - 3_000 - performance.now();
  let open: OpenPlay | null = null;
  let last = '';
  const timer = setInterval(() => {
    const result = evaluateSchedule(manifest, offset + performance.now(), {
      open,
      after: null,
      nextPlayId: randomUUID(),
    });
    open = result.play;
    const content = JSON.stringify({ ...result.state, now: null });
    if (content !== last) agent.send(result.state);
    last = content;
  }, 100);

  try {
    await expect(screen.locator('.picture img')).toBeVisible();
    const first = agent.progress.at(-1);
    await screen.locator('.priority').waitFor({ timeout: 10_000 });
    const shown = offset + performance.now() - start;
    expect(shown).toBeGreaterThanOrEqual(0);
    expect(shown).toBeLessThan(1_000);
    await expect(screen.locator('.region')).toHaveCount(0);

    await screen.locator('.priority').waitFor({ state: 'detached' });
    const ended = offset + performance.now() - start - 2_000;
    expect(ended).toBeGreaterThanOrEqual(0);
    expect(ended).toBeLessThan(1_000);
    await expect(screen.locator('.picture img')).toBeVisible();

    const [outcome] = agent.outcomes;
    expect(outcome).toMatchObject({ outcome: 'interrupted' });
    expect(outcome!.playedMs).toBeGreaterThan(1_000);
    expect(outcome!.playedMs).toBeLessThan(4_000);
    expect(first).toBeDefined();
    await expect
      .poll(() => agent.progress.at(-1)?.playId)
      .not.toBe(outcome!.playId);
  } finally {
    clearInterval(timer);
  }
});

test.describe('media', () => {
  test('plays a silent clip once and holds its last picture', async ({
    agent,
    screen,
  }) => {
    const media = play(files.clip);
    agent.send(normal({ media }));
    const video = screen.locator('.media video');
    await expect(video).toBeVisible();
    expect(await video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
    await screen.waitForTimeout(1_000);

    // Another notice is a new state, but not a new play.
    await video.evaluate((v) => v.setAttribute('data-same', ''));
    agent.send(normal({ media, notice, now: after(1_000) }));
    await expect(screen.locator('.notice')).toContainText(notice.title);
    await expect(video).toHaveAttribute('data-same');

    const outcome = await outcomeOf(agent, media.playId);
    expect(outcome).toMatchObject({ outcome: 'completed', playedMs: CLIP_MS });
    const reports = agent.progress.filter(
      ({ playId }) => playId === media.playId,
    );
    expect(reports[0]!.playedMs).toBeLessThan(1_000);
    // The position in the reports follows real time.
    const started = reports[0]!.at - reports[0]!.playedMs;
    expect(Math.abs(outcome.at - started - CLIP_MS)).toBeLessThan(1_000);

    await screen.waitForTimeout(1_500);
    await expect(video).toBeVisible();
    expect(
      await video.evaluate((v: HTMLVideoElement) => [v.paused, v.currentTime]),
    ).toEqual([true, expect.closeTo(CLIP_MS / 1000, 0)]);
    expect(agent.outcomes).toHaveLength(1);

    // The next play replaces it and the same file starts from the beginning.
    const next = play(files.clip);
    agent.send(normal({ media: next, now: after(6_000) }));
    await expect.poll(() => agent.progress.at(-1)?.playId).toBe(next.playId);
    expect(agent.progress.at(-1)!.playedMs).toBeLessThan(2_000);
  });

  test('ends a clip at the stated duration', async ({ agent, screen }) => {
    const media = play(files.clip, 1_000);
    agent.send(normal({ media }));
    expect(await outcomeOf(agent, media.playId)).toMatchObject({
      outcome: 'completed',
      playedMs: 1_000,
    });
    const position = await screen
      .locator('.media video')
      .evaluate((v: HTMLVideoElement) => v.currentTime);
    expect(position).toBeLessThan(1.5);
  });

  test('shows a still for ten seconds and reports progress', async ({
    agent,
    screen,
  }) => {
    const media = play(files.still);
    agent.send(normal({ media }));
    await expect(screen.locator('.media img')).toBeVisible();
    const start = performance.now();
    const outcome = await outcomeOf(agent, media.playId, 12_000);
    expect(outcome).toMatchObject({ outcome: 'completed', playedMs: 10_000 });
    expect(Math.abs(outcome.at - start - 10_000)).toBeLessThan(1_000);

    const times = agent.progress.map(({ at }) => at);
    const gaps = times.slice(1).map((time, index) => time - times[index]!);
    expect(Math.max(...gaps)).toBeLessThan(5_000);
    await expect(screen.locator('.media img')).toBeVisible();
  });

  test('reports an interruption and does not resume it', async ({
    agent,
    screen,
  }) => {
    const media = play(files.clip);
    agent.send(normal({ media }));
    await expect(screen.locator('.media video')).toBeVisible();
    await screen.waitForTimeout(1_000);
    agent.send(normal({ now: after(1_000) }));
    const { outcome, playedMs } = await outcomeOf(agent, media.playId);
    expect(outcome).toBe('interrupted');
    expect(playedMs).toBeGreaterThan(500);
    expect(playedMs).toBeLessThan(2_000);

    agent.send(normal({ media, now: after(2_000) }));
    await expect
      .poll(() => agent.progress.at(-1)?.sequence)
      .toBe(agent.sequence);
    await expect(screen.locator('.media')).toContainText('Example Residence');
    await expect(screen.locator('video')).toHaveCount(0);
    expect(agent.outcomes).toHaveLength(1);
  });

  const missing = { ...files.still, digest: 'd'.repeat(64) };
  for (const [name, broken] of [
    ['a damaged image', files.badImage],
    ['a damaged clip', files.badClip],
    ['a missing file', missing],
  ] as const) {
    test(`reports ${name} and shows branding`, async ({ agent, screen }) => {
      const media = play(broken);
      agent.send(normal({ media, notice }));
      expect(await outcomeOf(agent, media.playId, 2_000)).toMatchObject({
        outcome: 'failed',
        playedMs: 0,
      });
      await expect(screen.locator('.media')).toContainText('Example Residence');
      await expect(screen.locator('.media :is(img, video)')).toHaveCount(0);
      await expect(screen.locator('.notice')).toContainText(notice.title);

      // The next file plays normally.
      const next = play(files.clip);
      agent.send(normal({ media: next, notice }));
      await expect(screen.locator('.media video')).toBeVisible();
    });
  }

  for (const [name, stallAfter, minimum] of [
    ['stops advancing', 120_000, 1],
    ['never starts', 100, 0],
  ] as const) {
    test(`reports a clip that ${name} as failed`, async ({ agent, screen }) => {
      agent.media.set(files.clip.digest, { ...files.clip, stallAfter });
      const media = play(files.clip);
      const start = performance.now();
      agent.send(normal({ media }));
      const outcome = await outcomeOf(agent, media.playId, 10_000);
      expect(outcome.outcome).toBe('failed');
      expect(outcome.playedMs).toBeGreaterThanOrEqual(minimum);
      expect(outcome.playedMs).toBeLessThan(CLIP_MS);
      // Three seconds without progress, before the limit of the agent.
      const idle = outcome.at - start - outcome.playedMs;
      expect(idle).toBeGreaterThan(2_800);
      expect(idle).toBeLessThan(4_500);
      await expect(screen.locator('.media')).toContainText('Example Residence');
    });
  }
});

test.describe('reports', () => {
  test('repeats an outcome after a connection error', async ({
    agent,
    screen,
  }) => {
    agent.send(normal());
    await expect(screen.locator('.notice')).toBeVisible();
    await expect
      .poll(() => agent.progress.at(-1)?.sequence)
      .toBe(agent.sequence);
    const media = play(files.badImage);
    // Whichever report comes first, the outcome is among these.
    agent.nextReplies.push('drop', 'drop');
    agent.send(normal({ media }));
    expect(await outcomeOf(agent, media.playId)).toMatchObject({
      outcome: 'failed',
    });
    await screen.waitForTimeout(1_500);
    expect(agent.outcomes).toHaveLength(1);
  });
});
