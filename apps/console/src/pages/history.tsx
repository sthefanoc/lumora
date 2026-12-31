import { useState } from 'react';
import { auditActionKeys } from '../codes.ts';
import { withQuery } from '../api/client.ts';
import type { AuditEvent, Membership, Page } from '../api/types.ts';
import { useLanguage } from '../language.tsx';
import { useOrganization } from '../organization.tsx';
import { ErrorMessage, FormError, type FieldProblem } from '../ui/errors.tsx';
import {
  DateTimeField,
  emptyTime,
  Form,
  readTime,
  SelectField,
} from '../ui/form.tsx';
import { useAction, useLoaded } from '../ui/hooks.ts';
import { Button, Facts, Heading, Show } from '../ui/ui.tsx';
import { ownZone } from './media.tsx';

type Filter = Record<'action' | 'actorId' | 'from' | 'to', string | null>;

const nothing: Filter = { action: null, actorId: null, from: null, to: null };

export function HistoryPage() {
  const { t, dateTime } = useLanguage();
  const { api } = useOrganization();
  const zone = ownZone();
  const [action, setAction] = useState('');
  const [actorId, setActorId] = useState('');
  const [from, setFrom] = useState(emptyTime);
  const [to, setTo] = useState(emptyTime);
  const [filter, setFilter] = useState(nothing);
  const [older, setOlder] = useState<AuditEvent[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const apply = useAction();
  const more = useAction();
  const download = useAction();

  const members = useLoaded('history members', () =>
    api.all<Membership>('/memberships'),
  );
  const loaded = useLoaded(`history ${JSON.stringify(filter)}`, async () => {
    const page = await api.get<Page<AuditEvent>>(
      withQuery('/audit-events', filter),
    );
    setOlder([]);
    setNext(page.nextCursor);
    return page.items;
  });

  /** People keep their entries after they leave, but no name is stored. */
  const nameOf = ({ actorId: id, actorType }: AuditEvent) =>
    members.data?.find(({ userId }) => userId === id)?.name ??
    t(actorType === 'operator' ? 'history.operator' : 'history.formerMember', {
      id,
    });

  const labels = { from: t('history.from'), to: t('history.to') };
  const submit = () =>
    void apply.run(() => {
      const problems: FieldProblem[] = [];
      const read = (name: 'from' | 'to', value: typeof from) => {
        if (value.text === '') return null;
        const { instant, problem } = readTime(value, zone);
        if (problem) problems.push({ path: name, code: problem });
        return instant;
      };
      const chosen = {
        action: action || null,
        actorId: actorId || null,
        from: read('from', from),
        to: read('to', to),
      };
      if (problems.length > 0) return Promise.reject(new FormError(problems));
      setFilter(chosen);
      return Promise.resolve();
    });

  return (
    <>
      <Heading>{t('nav.history')}</Heading>
      <p>{t('history.explanation')}</p>
      <Form error={apply.error} labels={labels} onSubmit={submit}>
        <div className="filters">
          <SelectField
            name="action"
            label={t('history.action')}
            value={action}
            options={[
              { value: '', label: t('history.all') },
              ...Object.entries(auditActionKeys)
                .map(([value, key]) => ({ value, label: t(key) }))
                .sort((a, b) => a.label.localeCompare(b.label)),
            ]}
            onChange={setAction}
          />
          <SelectField
            name="actorId"
            label={t('history.person')}
            value={actorId}
            options={[
              { value: '', label: t('history.everyone') },
              ...(members.data ?? []).flatMap(({ userId, name }) =>
                userId ? [{ value: userId, label: name }] : [],
              ),
            ]}
            onChange={setActorId}
          />
          <DateTimeField
            name="from"
            label={labels.from}
            zone={zone}
            required={false}
            value={from}
            onChange={setFrom}
          />
          <DateTimeField
            name="to"
            label={labels.to}
            zone={zone}
            required={false}
            value={to}
            onChange={setTo}
          />
        </div>
        <div className="actions">
          <Button type="submit" kind="primary">
            {t('history.apply')}
          </Button>
          <Button
            busy={download.busy}
            onClick={() =>
              void download.run(async () => {
                const lines: string[] = [];
                let cursor: string | null = null;
                do {
                  const response = await api.send(
                    'GET',
                    withQuery('/audit-events', {
                      ...filter,
                      format: 'csv',
                      limit: '100',
                      cursor,
                    }),
                  );
                  const text = await response.text();
                  const end = text.indexOf('\n') + 1;
                  // Every page repeats the header.
                  lines.push(lines.length === 0 ? text : text.slice(end));
                  cursor = response.headers.get('X-Next-Cursor');
                } while (cursor !== null);
                save(new Blob(lines, { type: 'text/csv' }), 'history.csv');
              })
            }
          >
            {t('history.download')}
          </Button>
        </div>
      </Form>
      <ErrorMessage error={download.error} />
      <Show loaded={loaded}>
        {(items) =>
          items.length === 0 ? (
            <p>{t('history.none')}</p>
          ) : (
            <ol className="cards history">
              {[...items, ...older].map((event) => {
                const known = auditActionKeys[event.action];
                return (
                  <li className="card" key={event.id}>
                    <h2>{known ? t(known) : event.action}</h2>
                    <Facts
                      items={[
                        [t('history.time'), dateTime(event.occurredAt)],
                        [t('history.person'), nameOf(event)],
                        [
                          t('history.target'),
                          <code key="target">{event.targetId}</code>,
                        ],
                      ]}
                    />
                  </li>
                );
              })}
            </ol>
          )
        }
      </Show>
      <ErrorMessage error={more.error} />
      {next && loaded.state === 'ready' && (
        <Button
          busy={more.busy}
          onClick={() =>
            void more.run(async () => {
              const page = await api.get<Page<AuditEvent>>(
                withQuery('/audit-events', { ...filter, cursor: next }),
              );
              setOlder([...older, ...page.items]);
              setNext(page.nextCursor);
            })
          }
        >
          {t('common.more')}
        </Button>
      )}
    </>
  );
}

function save(blob: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  // The download has its own reference by then.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
