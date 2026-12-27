import type {
  FeedItem,
  Locale,
  NormalState,
  PriorityState,
  SlateState,
} from '@lumora/contracts';
import {
  createFormatter,
  createTranslator,
  playerMessages,
  type Formatter,
} from '@lumora/i18n';
import { useMemo, useState, type ReactNode } from 'react';
import {
  layoutNotice,
  layoutPriorityNotice,
  type NoticeLayout,
  type NoticeText,
} from './notice.ts';
import {
  breakIntoLines,
  feedPages,
  pageAt,
  paginate,
  type Line,
  type Page,
  type PlayerTranslator,
} from './pages.ts';
import { CONTENT_WIDTH, REGIONS } from './template.ts';

/** `sequence` belongs to the loopback transport, so a preview has none. */
export type VisibleState =
  | Omit<NormalState, 'sequence'>
  | Omit<PriorityState, 'sequence'>
  | Omit<SlateState, 'sequence'>;

export interface PortraitDisplayProps {
  state: VisibleState;
  /** Schedule clock in UTC milliseconds. It selects the page of each feed. */
  instant: number;
  mediaUrl: (digest: string) => string;
  /** The current picture. Branding fills the region when it is null. */
  media: ReactNode;
}

/**
 * The `portrait-v1` template, 1080 × 1920 pixels. The player and the console
 * preview both use it. It renders all text as plain text.
 */
export function PortraitDisplay(props: PortraitDisplayProps) {
  const { state, instant, mediaUrl, media } = props;
  switch (state.mode) {
    case 'slate':
      return <Slate locale={state.locale} />;
    case 'priority':
      return <PriorityNotice state={state} />;
    case 'normal':
      return (
        <NormalLayout
          state={state}
          instant={instant}
          mediaUrl={mediaUrl}
          media={media}
        />
      );
  }
}

const locales = Object.keys(playerMessages) as Locale[];

/**
 * The bundled neutral slate. Without a known display language it appears in
 * all of them.
 */
export function Slate({ locale }: { locale: Locale | null }) {
  return (
    <main className="lumora-display slate" lang={locale ?? undefined}>
      <div className="slate-mark" />
      {(locale ? [locale] : locales).map((language) => (
        <p key={language} lang={language}>
          {playerMessages[language].slate as string}
        </p>
      ))}
    </main>
  );
}

function PriorityNotice({ state }: { state: Omit<PriorityState, 'sequence'> }) {
  const { title, body } = state.notice;
  const layout = useMemo(
    () => layoutPriorityNotice({ title, body }),
    [title, body],
  );
  return (
    <main className="lumora-display priority" lang={state.locale}>
      <p className="priority-label">
        {playerMessages[state.locale].priorityNotice as string}
      </p>
      <NoticeLines layout={layout} />
      <p className="priority-venue">
        {breakIntoLines(
          state.branding.name,
          { width: CONTENT_WIDTH, lines: 2 },
          { size: 48, weight: 400 },
        ).map(({ text }, index) => (
          <TextLine key={index} text={text} size={48} lineHeight={60} />
        ))}
      </p>
    </main>
  );
}

function NormalLayout(
  props: PortraitDisplayProps & { state: Omit<NormalState, 'sequence'> },
) {
  const { state, instant, mediaUrl, media } = props;
  const { locale, timeZone, branding, notice, feeds } = state;
  const { format, translate } = useMemo(
    () => ({
      format: createFormatter(locale, timeZone),
      translate: createTranslator(playerMessages, locale),
    }),
    [locale, timeZone],
  );
  const select = (...names: FeedItem['feed'][]) =>
    feeds.filter(({ feed }) => names.includes(feed));
  const weather = select('weather');
  const headlines = select('headlines');
  const quotes = select('fx', 'equities', 'indices');

  // An absent region gives its height to the notice.
  const noticeHeight =
    REGIONS.notice +
    (headlines.length === 0 ? REGIONS.headlines : 0) +
    (quotes.length === 0 ? REGIONS.quotes : 0);

  return (
    <main className="lumora-display normal" lang={locale}>
      <Header
        venue={branding.name}
        weather={weather}
        instant={instant}
        format={format}
        translate={translate}
      />
      <section className="region media" style={{ height: REGIONS.media }}>
        {media ?? <Branding {...branding} mediaUrl={mediaUrl} />}
      </section>
      <section className="region notice" style={{ height: noticeHeight }}>
        {notice ? (
          <Notice {...notice} regionHeight={noticeHeight} />
        ) : (
          <Branding
            name={branding.name}
            logoDigest={null}
            mediaUrl={mediaUrl}
          />
        )}
      </section>
      {headlines.length > 0 && (
        <section
          className="region headlines"
          style={{ height: REGIONS.headlines }}
        >
          <PageLines
            page={pageAt(
              feedPages(
                headlines,
                { width: CONTENT_WIDTH, lines: 4 },
                format,
                translate,
              ),
              instant,
            )}
            lineHeight={51}
          />
        </section>
      )}
      {quotes.length > 0 && (
        <section className="region quotes" style={{ height: REGIONS.quotes }}>
          <PageLines
            page={pageAt(
              feedPages(
                quotes,
                { width: CONTENT_WIDTH, lines: 3 },
                format,
                translate,
              ),
              instant,
            )}
            lineHeight={46}
          />
        </section>
      )}
    </main>
  );
}

const CLOCK_WIDTH = 380;
const headerRegion = { width: CONTENT_WIDTH - CLOCK_WIDTH - 32, lines: 3 };

/** The clock stays. Venue and weather take turns beside it. */
function Header({
  venue,
  weather,
  instant,
  format,
  translate,
}: {
  venue: string;
  weather: FeedItem[];
  instant: number;
  format: Formatter;
  translate: PlayerTranslator;
}) {
  const name = breakIntoLines(venue, headerRegion, { size: 48, weight: 700 });
  const pages = [
    ...paginate([name], [], headerRegion),
    ...feedPages(weather, headerRegion, format, translate),
  ];
  return (
    <header className="region header" style={{ height: REGIONS.header }}>
      <div>
        <PageLines page={pageAt(pages, instant)} lineHeight={56} />
      </div>
      <div className="clock" style={{ width: CLOCK_WIDTH }}>
        <TextLine
          text={format.time(instant)}
          size={64}
          lineHeight={72}
          weight={700}
        />
        <TextLine text={format.weekday(instant)} size={40} lineHeight={50} />
        <TextLine text={format.day(instant)} size={40} lineHeight={50} />
      </div>
    </header>
  );
}

function Notice({
  title,
  body,
  regionHeight,
}: NoticeText & { regionHeight: number }) {
  const layout = useMemo(
    () => layoutNotice({ title, body }, regionHeight),
    [title, body, regionHeight],
  );
  return <NoticeLines layout={layout} />;
}

function NoticeLines({ layout }: { layout: NoticeLayout }) {
  const { title, gap, body, titleLines, bodyLines } = layout;
  return (
    <article>
      <h1 style={{ marginBottom: gap }}>
        {titleLines.map((text, index) => (
          <TextLine key={index} text={text} {...title} weight={700} />
        ))}
      </h1>
      <div>
        {bodyLines.map((text, index) => (
          <TextLine key={index} text={text} {...body} />
        ))}
      </div>
    </article>
  );
}

/** The logo, or the venue name when there is none or it does not load. */
function Branding({
  name,
  logoDigest,
  mediaUrl,
}: {
  name: string;
  logoDigest: string | null;
  mediaUrl: (digest: string) => string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className="branding">
      {logoDigest !== null && logoDigest !== failed ? (
        <img
          alt={name}
          src={mediaUrl(logoDigest)}
          onError={() => setFailed(logoDigest)}
        />
      ) : (
        breakIntoLines(
          name,
          { width: CONTENT_WIDTH, lines: 4 },
          { size: 72, weight: 700 },
        ).map((line, index) => (
          <TextLine key={index} {...line} lineHeight={88} />
        ))
      )}
    </div>
  );
}

function PageLines({ page, lineHeight }: { page: Page; lineHeight: number }) {
  return page.map((line, index) => (
    <TextLine key={index} {...line} lineHeight={lineHeight} />
  ));
}

/** One line, already broken. The style sheet prevents another break. */
function TextLine({
  text,
  size,
  lineHeight,
  weight = 400,
  language,
}: Omit<Line, 'weight'> & {
  lineHeight: number;
  weight?: Line['weight'];
}) {
  return (
    <span
      className="line"
      lang={language}
      style={{
        fontSize: size,
        fontWeight: weight,
        height: lineHeight,
        lineHeight: `${lineHeight}px`,
      }}
    >
      {text}
    </span>
  );
}
