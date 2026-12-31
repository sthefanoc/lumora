import { CANVAS, PortraitDisplay } from '@lumora/display';
import { evaluateSchedule } from '@lumora/schedule';
import type { ConsoleKey } from '@lumora/i18n';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLanguage } from '../language.tsx';
import { useOrganization } from '../organization.tsx';
import {
  DateTimeField,
  readTime,
  toLocalTime,
  type LocalTime,
} from '../ui/form.tsx';
import { Button, Warning } from '../ui/ui.tsx';
import {
  composeManifest,
  type Draft,
  type PreviewContext,
} from './manifest.ts';

/** Notices take turns every ten seconds (decision 0005). */
const STEP_MS = 10_000;
const PLAY_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Shows what the player would show at a chosen local time. The schedule engine
 * and the template are those of the player, in the language of the venue.
 */
export function Preview({
  context,
  draft,
}: {
  context: PreviewContext;
  /** Null while the form has no complete interval. */
  draft: Draft | null;
}) {
  const { t, locale } = useLanguage();
  const { venue } = context;
  const zone = venue.timeZone;
  const [chosen, setChosen] = useState<LocalTime | null>(null);
  const [steps, setSteps] = useState(0);

  const now = useMemo(() => Date.now(), []);
  // Starts when the content does, or now if it already has.
  const start = Math.max(now, draft ? Date.parse(draft.startsAt) : now);
  const time = chosen ?? toLocalTime(start, zone);
  const base = readTime(time, zone).instant;

  const result = useMemo(() => {
    if (base === null) return null;
    const at = Date.parse(base);
    const manifest = composeManifest(context, draft, at);
    // Media starts with the first item, or with the one that is being edited.
    const own = manifest.items.find(
      (item) => item.kind === 'media' && item.id === draft?.id,
    );
    const evaluate = (instant: number) =>
      evaluateSchedule(manifest, instant, {
        open: own?.kind === 'media' ? { playId: PLAY_ID, item: own } : null,
        after: null,
        nextPlayId: PLAY_ID,
      }).state;
    const shows = (state: ReturnType<typeof evaluate>) =>
      draft?.kind === 'notice' &&
      state.mode !== 'slate' &&
      state.notice?.title === draft.title &&
      state.notice.body === draft.body;

    // Finds the turn of this notice within the chosen minutes.
    const notices = manifest.items.filter(({ kind }) => kind === 'notice');
    let first = 0;
    if (draft?.kind === 'notice') {
      const turn = notices.findIndex((_, index) =>
        shows(evaluate(at + index * STEP_MS)),
      );
      first = Math.max(0, turn);
    }
    const instant = at + (first + steps) * STEP_MS;
    const state = evaluate(instant);
    return { manifest, instant, state, showsDraft: shows(state) };
  }, [context, draft, base, steps]);

  const warnings: ConsoleKey[] = [];
  if (result?.state.mode === 'slate') {
    warnings.push('preview.closed');
  } else if (result && draft) {
    const { state, instant, manifest, showsDraft } = result;
    if (instant < Date.parse(draft.startsAt)) {
      warnings.push('preview.notStarted');
    } else if (instant >= Date.parse(draft.endsAt)) {
      warnings.push('preview.ended');
    } else if (state.mode === 'priority' && !showsDraft) {
      warnings.push('preview.covered');
    } else if (draft.kind === 'notice' && !showsDraft) {
      warnings.push('preview.otherTurn');
    } else if (
      draft.kind === 'media' &&
      manifest.items.filter(({ kind }) => kind === 'media').length > 1
    ) {
      warnings.push('preview.mediaOrder');
    }
  }

  return (
    <section className="preview" aria-labelledby="preview-title">
      <h2 id="preview-title">{t('preview.title')}</h2>
      <DateTimeField
        name="preview"
        label={t('preview.time')}
        zone={zone}
        value={time}
        onChange={(value) => {
          setChosen(value);
          setSteps(0);
        }}
      />
      <div role="status">
        {base === null && <Warning>{t('preview.noTime')}</Warning>}
        {warnings.map((warning) => (
          <Warning key={warning}>{t(warning)}</Warning>
        ))}
      </div>
      {result && (
        <>
          <Canvas
            result={result}
            context={context}
            label={t('preview.label', {
              time: new Intl.DateTimeFormat(locale, {
                dateStyle: 'long',
                timeStyle: 'short',
                timeZone: zone,
              }).format(result.instant),
            })}
          />
          <div className="actions">
            <Button onClick={() => setSteps(steps + 1)}>
              {t('preview.next')}
            </Button>
          </div>
        </>
      )}
      <p className="hint">{t('preview.explanation')}</p>
    </section>
  );
}

type Evaluated = {
  instant: number;
  state: ReturnType<typeof evaluateSchedule>['state'];
};

function Canvas({
  result: { state, instant },
  context,
  label,
}: {
  result: Evaluated;
  context: PreviewContext;
  label: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current!;
    const measure = () => setScale(element.clientWidth / CANVAS.width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const media = state.mode === 'normal' ? state.media : null;
  const logo = state.mode === 'normal' ? state.branding.logoDigest : null;
  const urlOf = useMediaUrls(context, [media?.digest, logo]);
  const source = media && urlOf(media.digest);
  // The template would give up on a logo without an address.
  const shown =
    state.mode === 'normal' && logo !== null && !urlOf(logo)
      ? { ...state, branding: { ...state.branding, logoDigest: null } }
      : state;
  const visible =
    state.mode !== 'slate' && state.notice
      ? `${state.notice.title}. ${state.notice.body}`
      : '';

  return (
    <div className="preview-frame" ref={frame}>
      {/* One picture for a screen reader. Its text is not part of the page. */}
      <div role="img" aria-label={[label, visible].filter(Boolean).join(' ')}>
        <div
          className="preview-canvas"
          style={{ transform: `scale(${scale})` }}
        >
          <PortraitDisplay
            state={shown}
            instant={instant}
            mediaUrl={(digest) => urlOf(digest) ?? ''}
            media={
              media && (
                <div className="picture">
                  {source &&
                    (media.mimeType === 'video/mp4' ? (
                      // Without motion: its first picture is enough here.
                      <video src={source} muted playsInline preload="auto" />
                    ) : (
                      <img src={source} alt="" />
                    ))}
                </div>
              )
            }
          />
        </div>
      </div>
    </div>
  );
}

/** Finds the short-lived address of a file by its digest. */
function useMediaUrls(
  { assets }: PreviewContext,
  digests: (string | null | undefined)[],
): (digest: string) => string | undefined {
  const { api } = useOrganization();
  const [links, setLinks] = useState<
    Record<string, { url: string; expiresAt: string }>
  >({});
  const urlOf = (digest: string) => {
    const link = links[digest];
    return link && Date.parse(link.expiresAt) > Date.now()
      ? link.url
      : undefined;
  };
  const missing = digests.filter(
    (digest) => typeof digest === 'string' && !urlOf(digest),
  );
  const key = missing.join();
  useEffect(() => {
    for (const digest of key.split(',')) {
      const asset = assets.find(
        (candidate) => candidate.digest === digest && candidate.publishable,
      );
      if (!asset) continue;
      api
        .get<{ url: string; expiresAt: string }>(`/assets/${asset.id}/content`)
        .then(
          (link) => setLinks((before) => ({ ...before, [digest]: link })),
          // The preview stays usable without the picture.
          () => undefined,
        );
    }
  }, [key, assets, api]);
  return urlOf;
}
