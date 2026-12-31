import { useEffect, useRef, useState } from 'react';
import { assetFailureKeys } from '../codes.ts';
import type { Asset } from '../api/types.ts';
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES, uploadFile } from '../api/upload.ts';
import { newestFirst } from '../data.ts';
import { useLanguage } from '../language.tsx';
import { useOrganization } from '../organization.tsx';
import { FormError, type FieldProblem } from '../ui/errors.tsx';
import {
  ChoiceField,
  DateTimeField,
  emptyTime,
  Form,
  readTime,
} from '../ui/form.tsx';
import { useAction, useLoaded } from '../ui/hooks.ts';
import { Badge, Button, Facts, Heading, Show, Success } from '../ui/ui.tsx';

/** Media belongs to no venue, so its times use the zone of the browser. */
export const ownZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const isWaiting = ({ state }: Asset) =>
  state === 'uploading' || state === 'processing';

export function MediaPage() {
  const { t } = useLanguage();
  const { api, role } = useOrganization();
  const [waiting, setWaiting] = useState(false);
  const loaded = useLoaded(
    'media',
    async () => {
      const assets = await api.all<Asset>('/assets');
      setWaiting(assets.some(isWaiting));
      return assets;
    },
    { everyMs: waiting ? 2_000 : undefined },
  );
  return (
    <>
      <Heading>{t('nav.media')}</Heading>
      {role === 'administrator' && <UploadForm onDone={loaded.reload} />}
      <h2>{t('media.library')}</h2>
      <Show loaded={loaded}>
        {(assets) =>
          assets.length === 0 ? (
            <p>{t('media.none')}</p>
          ) : (
            <ul className="cards">
              {newestFirst(assets).map((asset) => (
                <MediaCard key={asset.id} asset={asset} />
              ))}
            </ul>
          )
        }
      </Show>
    </>
  );
}

function UploadForm({ onDone }: { onDone: () => Promise<void> }) {
  const { t, number } = useLanguage();
  const { api } = useOrganization();
  const { busy, error, run, setError } = useAction();
  const input = useRef<HTMLInputElement>(null);
  const [rights, setRights] = useState<'none' | 'until' | undefined>();
  const [end, setEnd] = useState(emptyTime);
  const [progress, setProgress] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  /** Starts with an empty field again. */
  const [uploads, setUploads] = useState(0);
  const zone = ownZone();

  const submit = () =>
    void run(async () => {
      setDone(false);
      const file = input.current?.files?.[0];
      const problems: FieldProblem[] = [];
      if (!file) problems.push({ path: 'file', code: 'required' });
      else if (!(UPLOAD_TYPES as readonly string[]).includes(file.type)) {
        problems.push({ path: 'file', code: 'file_type_not_allowed' });
      } else if (file.size > MAX_UPLOAD_BYTES) {
        problems.push({ path: 'file', code: 'exceeds_100_mib' });
      }
      const until = readTime(end, zone);
      if (rights === undefined) {
        problems.push({ path: 'rights', code: 'choose_one' });
      } else if (rights === 'until' && until.problem) {
        problems.push({ path: 'rightsExpireAt', code: until.problem });
      }
      if (problems.length > 0 || !file) throw new FormError(problems);
      try {
        setProgress(0);
        await uploadFile(
          api,
          file,
          rights === 'until' ? until.instant : null,
          setProgress,
        );
        setDone(true);
        setUploads((count) => count + 1);
        setRights(undefined);
        setEnd(emptyTime);
      } finally {
        setProgress(null);
        // Also shows an upload that did not finish.
        await onDone();
      }
    });

  const labels = {
    file: t('media.file'),
    sourceLength: t('media.file'),
    mimeType: t('media.file'),
    rights: t('media.rights'),
    rightsExpireAt: t('media.rightsEnd'),
  };
  return (
    <section className="panel" aria-labelledby="upload-title">
      <h2 id="upload-title">{t('media.upload')}</h2>
      <Form error={error} labels={labels} onSubmit={submit}>
        <FileField
          key={uploads}
          ref={input}
          label={labels.file}
          hint={t('media.fileHint')}
          error={error}
          onChange={() => {
            setDone(false);
            setError(null);
          }}
        />
        <ChoiceField
          name="rights"
          label={labels.rights}
          hint={t('media.rightsHint')}
          choices={[
            { value: 'until', label: t('media.rightsUntil') },
            { value: 'none', label: t('media.rightsNone') },
          ]}
          selected={rights ? [rights] : []}
          onChange={([value]) => setRights(value)}
        />
        {rights === 'until' && (
          <DateTimeField
            name="rightsExpireAt"
            label={labels.rightsExpireAt}
            zone={zone}
            value={end}
            onChange={setEnd}
          />
        )}
        <div className="actions">
          <Button kind="primary" type="submit" busy={busy}>
            {t('media.uploadAction')}
          </Button>
        </div>
        {progress !== null && (
          <p>
            <label>
              {t('media.progress')} <progress max={1} value={progress} />
            </label>{' '}
            {number(progress, { style: 'percent' })}
          </p>
        )}
      </Form>
      {done && <Success>{t('media.uploaded')}</Success>}
    </section>
  );
}

function FileField({
  ref,
  label,
  hint,
  error,
  onChange,
}: {
  ref: React.Ref<HTMLInputElement>;
  label: string;
  hint: string;
  error: unknown;
  onChange: () => void;
}) {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const problems =
    error instanceof FormError
      ? error.fieldErrors.filter(({ path }) => path === 'file')
      : [];
  return (
    <div className="field">
      <span className="label" id="media-file-label">
        {label}
      </span>
      <div className="file">
        <input
          ref={ref}
          id="media-file"
          className="visually-hidden"
          type="file"
          accept={UPLOAD_TYPES.join()}
          required
          aria-labelledby="media-file-label media-file-button media-file-name"
          aria-invalid={problems.length > 0}
          aria-describedby="media-file-hint media-file-error"
          onChange={({ target }) => {
            setName(target.files?.[0]?.name ?? '');
            onChange();
          }}
        />
        <label className="button" id="media-file-button" htmlFor="media-file">
          {t('media.choose')}
        </label>
        <span id="media-file-name">{name || t('media.noFile')}</span>
      </div>
      <p className="hint" id="media-file-hint">
        {hint}
      </p>
      <p className="field-error" id="media-file-error">
        {problems.map(({ code }) => t(`field.${code}`)).join(' ')}
      </p>
    </div>
  );
}

const TONES = {
  uploading: 'waiting',
  processing: 'waiting',
  ready: 'good',
  failed: 'bad',
} as const;

function MediaCard({ asset }: { asset: Asset }) {
  const { t, exactTime } = useLanguage();
  const { state, failureCode } = asset;
  return (
    <li className="card">
      <h3>
        {t(
          asset.source.mimeType === 'video/mp4'
            ? 'media.clipFrom'
            : 'media.imageFrom',
          {
            time: exactTime(asset.createdAt),
          },
        )}
      </h3>
      <p>
        <Badge tone={TONES[state]}>{t(`media.state.${state}`)}</Badge>
      </p>
      {failureCode && (
        <p className="field-error">
          {t(assetFailureKeys[failureCode] ?? 'mediaError.processing_failed')}
        </p>
      )}
      {asset.publishable && <MediaImage asset={asset} />}
      <MediaFacts asset={asset} />
    </li>
  );
}

export function MediaFacts({ asset }: { asset: Asset }) {
  const { t, dateTime, number } = useLanguage();
  const { width, height, durationMs, mimeType, rightsExpireAt } = asset;
  return (
    <Facts
      items={[
        [
          t('media.size'),
          width && height ? `${number(width)} × ${number(height)}` : null,
        ],
        [
          t('media.duration'),
          mimeType === 'video/mp4' && durationMs
            ? number(durationMs / 1000, {
                style: 'unit',
                unit: 'second',
                unitDisplay: 'long',
                maximumFractionDigits: 1,
              })
            : null,
        ],
        [
          t('media.rights'),
          rightsExpireAt === null
            ? t('media.rightsNone')
            : Date.parse(rightsExpireAt) <= Date.now()
              ? t('media.rightsEnded')
              : dateTime(rightsExpireAt),
        ],
      ]}
    />
  );
}

/** The normalized file, as a screen shows it. */
export function MediaImage({
  asset,
  small = false,
}: {
  asset: Asset;
  small?: boolean;
}) {
  const { t, exactTime } = useLanguage();
  const { api } = useOrganization();
  const [url, setUrl] = useState<string>();
  const box = useRef<HTMLDivElement>(null);

  // Asks for the address only once the picture is near the visible part.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
        observer.disconnect();
        api.get<{ url: string }>(`/assets/${asset.id}/content`).then(
          (link) => setUrl(link.url),
          () => undefined,
        );
      },
      { rootMargin: '200px' },
    );
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [api, asset.id]);

  const isClip = asset.mimeType === 'video/mp4';
  const name = t(isClip ? 'media.clipFrom' : 'media.imageFrom', {
    time: exactTime(asset.createdAt),
  });
  return (
    <div ref={box} className={small ? 'thumbnail small' : 'thumbnail'}>
      {url &&
        (isClip ? (
          <video
            src={url}
            controls
            muted
            preload="metadata"
            aria-label={name}
          />
        ) : (
          <img src={url} alt={name} />
        ))}
    </div>
  );
}
