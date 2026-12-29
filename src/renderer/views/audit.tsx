/**
 * Port of 7aseb-rs/src/views/audit.rs
 */
import { useState } from 'react';
import { formatDatetime, parseDateEnd, parseDateStart } from '@shared/clock';
import type { AuditEvent } from '@shared/domain/audit';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import { EmptyState, Modal, PageHeader, SectionCard, Spinner } from '../components/ui';

interface Applied {
  actor_id: number | null;
  action: string;
  from: string;
  to: string;
}

function defaultApplied(): Applied {
  return { actor_id: null, action: '', from: '', to: '' };
}

export function AuditPage() {
  const state = useAppState();
  const tr = state.tr;

  const [actorInput, setActorInput] = useState<number | null>(null);
  const [actionInput, setActionInput] = useState('');
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [applied, setApplied] = useState<Applied>(() => defaultApplied());
  const [selected, setSelected] = useState<AuditEvent | null>(null);

  const usersResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    try {
      return await invoke('reports.usersForFilter', { actor });
    } catch {
      return [];
    }
  }, [state.session]);
  const users = usersResource.data ?? [];

  const eventsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    const from = applied.from.trim() === '' ? null : parseDateStart(applied.from);
    const to = applied.to.trim() === '' ? null : parseDateEnd(applied.to);
    return invoke('reports.auditEvents', {
      actor,
      filter: {
        actor_id: applied.actor_id,
        action: applied.action.trim() === '' ? null : applied.action.trim(),
        from,
        to,
        limit: 1000,
      },
    });
  }, [applied, state.session]);

  const authEventsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    let from: number | null;
    let to: number | null;
    try {
      from = parseDateStart(applied.from);
    } catch {
      from = null;
    }
    try {
      to = parseDateEnd(applied.to);
    } catch {
      to = null;
    }
    return invoke('reports.authEvents', {
      actor,
      filter: {
        actor_id: applied.actor_id,
        action: applied.action.trim() === '' ? null : applied.action,
        from,
        to,
        limit: 200,
      },
    });
  }, [applied, state.session]);

  const apply = () => {
    setApplied({ actor_id: actorInput, action: actionInput, from: fromInput, to: toInput });
  };
  const clear = () => {
    setActorInput(null);
    setActionInput('');
    setFromInput('');
    setToInput('');
    setApplied(defaultApplied());
  };

  const events = eventsResource.data;
  const authEvents = authEventsResource.data;

  let selectedJson = '';
  if (selected && selected.details_json !== null) {
    try {
      selectedJson = JSON.stringify(JSON.parse(selected.details_json), null, 2);
    } catch {
      selectedJson = selected.details_json;
    }
  }

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('audit_log')}
          subtitle={tr('entity')}
          actions={
            <button className="btn btn-secondary" type="button" onClick={apply}>
              {tr('refresh')}
            </button>
          }
        />

        <section className="card filter-bar">
          <div className="filter-grid">
            <label className="field">
              <span>{tr('actor')}</span>
              <select
                value={actorInput !== null ? String(actorInput) : ''}
                onChange={(event) => {
                  const value = event.target.value;
                  setActorInput(value === '' ? null : Number(value));
                }}
              >
                <option value="">{tr('all_users')}</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.display_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{tr('action')}</span>
              <input
                type="text"
                dir="ltr"
                value={actionInput}
                onChange={(event) => setActionInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    apply();
                  }
                }}
              />
            </label>
            <label className="field">
              <span>{tr('from')}</span>
              <input
                type="date"
                dir="ltr"
                value={fromInput}
                onChange={(event) => setFromInput(event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('to')}</span>
              <input
                type="date"
                dir="ltr"
                value={toInput}
                onChange={(event) => setToInput(event.target.value)}
              />
            </label>
          </div>
          <div className="row gap-sm">
            <button className="btn btn-primary" type="button" onClick={apply}>
              {tr('apply')}
            </button>
            <button className="btn btn-ghost" type="button" onClick={clear}>
              {tr('clear_filters')}
            </button>
          </div>
        </section>

        <SectionCard title={tr('audit_log')}>
          {eventsResource.loading ? (
            <Spinner label={tr('loading')} />
          ) : eventsResource.error !== null ? (
            <EmptyState
              title={tr(eventsResource.error.key)}
              hint={eventsResource.error.detail}
              icon="alert-circle"
            />
          ) : !events || events.length === 0 ? (
            <EmptyState title={tr('no_events')} icon="clipboard-list" />
          ) : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{tr('date_time')}</th>
                    <th>{tr('actor')}</th>
                    <th>{tr('action')}</th>
                    <th>{tr('entity')}</th>
                    <th>{tr('details')}</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((event) => (
                    <tr key={event.id}>
                      <td dir="ltr">{formatDatetime(event.created_at)}</td>
                      <td>{event.actor_name ?? '—'}</td>
                      <td>
                        <span className="mono">{event.action}</span>
                      </td>
                      <td>
                        <span>{event.entity_type}</span>
                        {event.entity_id !== null ? (
                          <span className="muted" dir="ltr">
                            {' '}
                            #{event.entity_id}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <button
                          className="btn btn-ghost btn-sm"
                          type="button"
                          onClick={() => setSelected(event)}
                        >
                          {tr('details')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard title={tr('auth_events')}>
          {authEventsResource.loading ? (
            <Spinner label={tr('loading')} />
          ) : authEventsResource.error !== null ? (
            <EmptyState
              title={tr(authEventsResource.error.key)}
              hint={authEventsResource.error.detail}
              icon="alert-circle"
            />
          ) : !authEvents || authEvents.length === 0 ? (
            <EmptyState title={tr('no_events')} icon="clipboard-list" />
          ) : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{tr('date_time')}</th>
                    <th>{tr('username')}</th>
                    <th>{tr('action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {authEvents.map(([id, _userId, username, eventType, occurredAt]) => (
                    <tr key={id}>
                      <td dir="ltr">{formatDatetime(occurredAt)}</td>
                      <td>{username ?? '—'}</td>
                      <td>
                        <span className="mono">{eventType}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      {selected !== null ? (
        <Modal title={tr('details')} wide onClose={() => setSelected(null)}>
          <div className="detail-list">
            <div className="summary-row">
              <span>{tr('date_time')}</span>
              <strong dir="ltr">{formatDatetime(selected.created_at)}</strong>
            </div>
            <div className="summary-row">
              <span>{tr('actor')}</span>
              <strong>{selected.actor_name ?? '—'}</strong>
            </div>
            <div className="summary-row">
              <span>{tr('action')}</span>
              <strong dir="ltr">{selected.action}</strong>
            </div>
            <div className="summary-row">
              <span>{tr('entity')}</span>
              <strong>
                {selected.entity_type} #{selected.entity_id ?? ''}
              </strong>
            </div>
          </div>
          {selectedJson !== '' ? <pre className="json-box">{selectedJson}</pre> : null}
        </Modal>
      ) : null}
    </>
  );
}
