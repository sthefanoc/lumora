import type { FeedItem } from '@lumora/contracts';
import { fontWidths } from '../../../packages/display/src/font-widths.ts';
import {
  measureText,
  normalizeText,
} from '../../../packages/display/src/text.ts';
import type { Page } from '@playwright/test';
import {
  expect,
  feedsOf,
  files,
  loadManifest,
  LOCALES,
  normal,
  play,
  stateAt,
  test,
} from './setup.ts';

interface Line {
  text: string;
  weight: number;
  size: number;
  textWidth: number;
  /** Text inside its region, with the region inside the canvas. */
  isInside: boolean;
  contrast: number;
}

/** Measures every visible text on the page. */
const readLines = (page: Page) =>
  page.evaluate((): Line[] => {
    const luminance = (color: string) => {
      const channels = color.match(/[\d.]+/g)!.map(Number);
      if (channels.length > 3 && channels[3] !== 1) return null;
      const [red, green, blue] = channels.map((channel) => {
        const value = channel / 255;
        return value <= 0.04045
          ? value / 12.92
          : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
    };
    const backgroundOf = (element: Element | null): number => {
      if (!element) return 1;
      return (
        luminance(getComputedStyle(element).backgroundColor) ??
        backgroundOf(element.parentElement)
      );
    };

    const lines: Line[] = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const element = node.parentElement!;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (node.textContent!.trim() === '') continue;
      const region = (
        element.closest('.region') ?? element.closest('.lumora-display')!
      ).getBoundingClientRect();
      const style = getComputedStyle(element);
      const levels = [luminance(style.color)!, backgroundOf(element)];
      const own = element.getBoundingClientRect();
      lines.push({
        text: node.textContent!,
        weight: Number(style.fontWeight),
        size: parseFloat(style.fontSize),
        textWidth: box.width,
        isInside:
          box.left >= region.left + 53.9 &&
          box.right <= region.right - 53.9 &&
          own.top >= region.top + 0.05 * region.height - 0.1 &&
          own.bottom <= region.bottom - 0.05 * region.height + 0.1,
        contrast: (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05),
      });
    }
    return lines;
  });

async function expectReadable(page: Page): Promise<Line[]> {
  await page.evaluate(() => document.fonts.ready);
  const lines = await readLines(page);
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    expect(line.isInside, `inside its region: ${line.text}`).toBe(true);
    expect(line.size, line.text).toBeGreaterThanOrEqual(40);
    expect(line.contrast, line.text).toBeGreaterThanOrEqual(4.5);
  }
  return lines;
}

/** Line breaks depend on this agreement between calculation and browser. */
function expectMeasured(lines: Line[]) {
  for (const { text, weight, size, textWidth } of lines) {
    const style = { weight: weight as 400 | 700, size };
    expect(Math.abs(measureText(text, style) - textWidth), text).toBeLessThan(
      1,
    );
  }
}

const regions = (page: Page) =>
  page.locator('.region').evaluateAll((elements) =>
    elements.map((element) => {
      const { top, height, width } = element.getBoundingClientRect();
      return [element.classList[1], Math.round(top), Math.round(height), width];
    }),
  );

const expected = {
  'pt-BR': {
    clock: ['09:00', 'quinta-feira', '1 de abril'],
    page: 'BRL 12,34 · queda de 0,50%',
    footer: 'Dados sintéticos · Referência: 08:43 · atraso de 15',
    weather: 'parcialmente nublado',
    priority: 'Aviso prioritário',
    slate: 'Nenhuma informação para exibir no momento.',
  },
  en: {
    clock: ['9:00 AM', 'Thursday', 'April 1'],
    page: 'BRL 12.34 · down 0.50%',
    footer: 'Synthetic data · As of 8:43 AM · delayed by 15',
    weather: 'partly cloudy',
    priority: 'Priority notice',
    slate: 'There is no information to show right now.',
  },
  es: {
    clock: ['9:00', 'jueves', '1 de abril'],
    page: '12,34 BRL · baja 0,50 %',
    footer: 'Datos sintéticos · Referencia: 8:43 · retraso de 15',
    weather: 'parcialmente nublado',
    priority: 'Aviso prioritario',
    slate: 'No hay información para mostrar en este momento.',
  },
  fr: {
    clock: ['09:00', 'jeudi', '1 avril'],
    page: '12,34 BRL · en baisse de 0,50 %',
    footer: 'Données synthétiques · Relevé : 08:43 · différé de 15',
    weather: 'partiellement nuageux',
    priority: 'Avis prioritaire',
    slate: 'Aucune information à afficher pour le moment.',
  },
};

const joined = (lines: Line[]) =>
  lines.map(({ text }) => text.replaceAll('\u00A0', ' ')).join(' ');

for (const locale of LOCALES) {
  test(`shows the ${locale} schedule in every mode`, async ({
    agent,
    screen,
  }, info) => {
    const manifest = loadManifest(locale);
    const text = expected[locale];
    const capture = async (name: string) => {
      await screen.screenshot({ path: info.outputPath(`${name}.png`) });
    };

    // The page selected at 12:00:10 is the weather, at 12:00:30 the venue.
    agent.send(stateAt(manifest, '2027-04-01T12:00:10Z'));
    await expect(screen.locator('.picture img')).toBeVisible();
    await expect(screen.locator('html')).toHaveAttribute('lang', locale);
    expect(await regions(screen)).toEqual([
      ['header', 0, 192, 1080],
      ['media', 192, 864, 1080],
      ['notice', 1056, 480, 1080],
      ['headlines', 1536, 230, 1080],
      ['quotes', 1766, 154, 1080],
    ]);
    const lines = await expectReadable(screen);
    expectMeasured(lines);
    expect(joined(lines)).toContain(text.clock.join(' '));
    expect(joined(lines)).toContain(text.weather);
    expect(joined(lines)).toContain(text.page);
    expect(joined(lines)).toContain(text.footer);
    await capture('normal');

    agent.send(stateAt(manifest, '2027-04-01T12:00:31Z'));
    await expect(screen.locator('.header')).toContainText(
      manifest.branding.name.split(' ')[0]!,
    );
    expectMeasured(await expectReadable(screen));

    agent.send(stateAt(manifest, '2027-04-02T15:00:00Z'));
    await expect(screen.locator('.priority')).toContainText(text.priority);
    await expectReadable(screen);
    await expect(screen.locator('.region')).toHaveCount(0);
    await capture('priority');

    for (const time of ['2027-04-02T03:00:00Z', '2027-04-05T12:00:00Z']) {
      agent.send(stateAt(manifest, time));
      await expect(screen.locator('.slate')).toHaveText(text.slate);
      await expectReadable(screen);
    }
    await capture('slate');
  });

  test(`shows long labels in ${locale} without clipping`, async ({
    agent,
    screen,
  }, info) => {
    test.setTimeout(60_000);
    const fill = (length: number) =>
      'Çãoção Ünïvérsité Ñandú '.repeat(10).slice(0, length - 1) + 'W';
    const quote = {
      symbol: fill(40),
      name: fill(40),
      exchange: fill(40),
      value: '1234567890.123456',
      changePercent: '-1234.5678',
    };
    const change: Record<FeedItem['feed'], object[]> = {
      weather: [
        {
          location: fill(40),
          temperatureCelsius: -21.5,
          highCelsius: -10,
          lowCelsius: -31,
          condition: 'partly-cloudy',
        },
      ],
      headlines: [
        {
          text: fill(120),
          language: 'fr',
          publishedAt: '2027-04-01T11:00:00Z',
        },
      ],
      fx: [],
      equities: [{ ...quote, currency: 'BRL' }],
      indices: [],
    };
    const feeds = feedsOf(locale).map(
      (feed) =>
        ({
          ...feed,
          attribution: fill(80),
          delayMinutes: 1_440,
          values: change[feed.feed],
        }) as FeedItem,
    );
    const branding = { name: fill(60), logoDigest: null };
    const long = {
      title: 'Interrupção programada do fornecimento de água quente hoje',
      body: 'A manutenção preventiva da caldeira ocorrerá na quinta-feira, entre 9h e 17h. Durante esse período, não haverá água quente nos apartamentos dos blocos A, B e C. Em caso de dúvida, fale com a administração do condomínio pelo ramal 1234.',
    };

    // Each region repeats its pages after at most 12 steps of ten seconds.
    const seen = new Map<string, Set<string>>();
    for (let step = 0; step < 12; step += 1) {
      const time = Date.parse('2027-04-01T12:00:00Z') + step * 10_000;
      const now = new Date(time).toISOString();
      agent.send(
        normal({
          now,
          locale,
          branding,
          feeds,
          notice: long,
          until: feeds.map(({ expiry }) => expiry).sort()[0]!,
        }),
      );
      await expect
        .poll(() => agent.progress.at(-1)?.sequence)
        .toBe(agent.sequence);
      expectMeasured(await expectReadable(screen));
      for (const region of [
        'header > div:first-child',
        'headlines',
        'quotes',
      ]) {
        const lines = await screen
          .locator(`.${region} .line`)
          .allTextContents();
        const words = seen.get(region) ?? new Set();
        lines
          .join(' ')
          .split(/\s+/)
          .forEach((word) => words.add(word));
        seen.set(region, words);
      }
      if (step === 0) {
        await screen.screenshot({ path: info.outputPath('long.png') });
      }
    }
    const words = (text: string) => text.split(/\s+/);
    const header = seen.get('header > div:first-child')!;
    expect([...header]).toEqual(
      expect.arrayContaining([...words(fill(60)), ...words(fill(80))]),
    );
    expect([...seen.get('headlines')!]).toEqual(
      expect.arrayContaining([...words(fill(120)), ...words(fill(80))]),
    );
    // The disclosure of this price cannot fit, so the price is not shown.
    expect([...seen.get('quotes')!].join('')).toBe('');
  });
}

test('gives the height of absent feeds to the notice', async ({
  agent,
  screen,
}) => {
  const feeds = feedsOf('en');
  const notice = { title: 'Water service', body: 'Back at 2 PM.' };
  const until = '2027-04-01T12:10:00Z';
  const heights = async (kinds: string[]) => {
    agent.send(
      normal({
        until,
        notice,
        feeds: feeds.filter(({ feed }) => kinds.includes(feed)),
      }),
    );
    await expect
      .poll(() => agent.progress.at(-1)?.sequence)
      .toBe(agent.sequence);
    await expectReadable(screen);
    return (await regions(screen)).map(([name, , height]) => [name, height]);
  };
  const top = [
    ['header', 192],
    ['media', 864],
  ];
  expect(await heights([])).toEqual([...top, ['notice', 864]]);
  expect(await heights(['weather'])).toEqual([...top, ['notice', 864]]);
  expect(await heights(['headlines'])).toEqual([
    ...top,
    ['notice', 634],
    ['headlines', 230],
  ]);
  expect(await heights(['equities'])).toEqual([
    ...top,
    ['notice', 710],
    ['quotes', 154],
  ]);
});

test('fills empty regions with branding and survives a missing logo', async ({
  agent,
  screen,
}, info) => {
  const branding = { name: 'Example Residence', logoDigest: files.logo.digest };
  agent.send(normal({ branding }));
  const logo = screen.locator('.media img');
  await expect(logo).toBeVisible();
  await expect(screen.locator('.notice')).toContainText(branding.name);
  await expectReadable(screen);
  await screen.screenshot({ path: info.outputPath('branding.png') });

  agent.send(normal({ branding: { ...branding, logoDigest: 'c'.repeat(64) } }));
  await expect(logo).toHaveCount(0);
  await expect(screen.locator('.media')).toContainText(branding.name);
});

test('scales media to fit inside the inset', async ({ agent, screen }) => {
  agent.send(normal({ media: play(files.clip) }));
  const video = screen.locator('.media video');
  await expect(video).toBeVisible();
  const box = await video.boundingBox();
  expect(box).toMatchObject({ x: 54, width: 972 });
  expect(box!.y).toBeCloseTo(192 + 43.2, 0);
  expect(box!.height).toBeCloseTo(777.6, 0);
  await expect(video).toHaveCSS('object-fit', 'contain');
});

test('renders authored text as plain text', async ({ agent, screen }) => {
  const text = '<img src=/x onerror="document.title=1"> &amp; <b>5 < 9</b>';
  agent.send(
    normal({
      branding: { name: text, logoDigest: null },
      notice: { title: text, body: `${text}\n\u202Etxt` },
    }),
  );
  await expect(screen.locator('.notice h1')).toContainText('<img');
  await expect(screen.locator('.notice article')).toContainText('&amp;');
  await expect(screen.locator('img, b')).toHaveCount(0);
  await expect(screen).toHaveTitle('Lumora');
  await expectReadable(screen);
});

test('draws every bundled character at its calculated width', async ({
  agent,
  screen,
}) => {
  agent.send(normal());
  await expect(screen.locator('.notice')).toBeVisible();
  for (const weight of [400, 700] as const) {
    const samples = Object.values(fontWidths[weight])
      .flatMap((characters) => [...characters])
      // Layout replaces the others before it draws them.
      .filter((character) => normalizeText(character) === character)
      .map((character) => `n${character}n`);
    expect(samples.length).toBeGreaterThan(700);
    const drawn = await screen.evaluate(
      async ({ samples, weight }) => {
        await Promise.all([...document.fonts].map((face) => face.load()));
        const parent = document.querySelector('.lumora-display')!;
        const spans = samples.map((sample) => {
          const span = document.createElement('span');
          span.textContent = sample;
          span.style.cssText = `position:absolute;white-space:pre;font-size:100px;font-weight:${weight}`;
          return span;
        });
        parent.append(...spans);
        const widths = spans.map((span) => span.getBoundingClientRect().width);
        spans.forEach((span) => span.remove());
        return widths;
      },
      { samples, weight },
    );
    const wrong = samples.filter(
      (sample, index) =>
        Math.abs(measureText(sample, { weight, size: 100 }) - drawn[index]!) >
        0.2,
    );
    expect(wrong).toEqual([]);
  }
});

test('fits the widest venue names and symbols', async ({ agent, screen }) => {
  for (const character of ['W', '⸻', '🛗']) {
    const branding = { name: character.repeat(60), logoDigest: null };
    const state = {
      branding,
      feeds: feedsOf('en'),
      until: '2027-04-01T12:10:00Z',
    };
    agent.send(normal(state));
    await expect(screen.locator('.notice .branding')).toContainText(character);
    await expect
      .poll(() => agent.progress.at(-1)?.sequence)
      .toBe(agent.sequence);
    expect(await regions(screen)).toContainEqual(['notice', 1056, 480, 1080]);
    await expectReadable(screen);

    agent.send({
      ...normal({ branding }),
      mode: 'priority',
      media: null,
      feeds: [],
      notice: { title: character.repeat(60), body: character.repeat(240) },
    });
    await expect(screen.locator('.priority')).toBeVisible();
    await expectReadable(screen);
  }
});
