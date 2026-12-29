/**
 * Port of 7aseb-rs/src/views/diagnostics.rs
 */
import { useState } from 'react';
import type { Diagnostics } from '@shared/domain/system';
import { toAppError } from '@shared/domain/errors';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import { Badge, EmptyState, PageHeader, SectionCard, Spinner } from '../components/ui';

export function DiagnosticsPage() {
  const state = useAppState();
  const tr = state.tr;
  const [tick, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const diagnosticsResource = useAsyncResource(() => invoke('system.diagnostics', null), [tick]);

  const rebuild = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    try {
      await invoke('catalog.rebuildSearchIndex', { actor });
      state.ok('saved');
      setError(null);
      setTick((value) => value + 1);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="page-stack">
      <PageHeader
        title={tr('diagnostics')}
        subtitle={tr('schema_version')}
        actions={
          <>
            <button className="btn btn-secondary" type="button" onClick={() => void rebuild()}>
              {tr('rebuild_search_index')}
            </button>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => setTick((value) => value + 1)}
            >
              {tr('refresh')}
            </button>
          </>
        }
      />

      {error !== null ? <div className="callout danger">{error}</div> : null}

      {diagnosticsResource.loading ? (
        <Spinner label={tr('loading')} />
      ) : diagnosticsResource.error !== null ? (
        <EmptyState
          title={tr(diagnosticsResource.error.key)}
          hint={diagnosticsResource.error.detail}
          icon="alert-circle"
        />
      ) : diagnosticsResource.data ? (
        <DiagnosticCards data={diagnosticsResource.data} />
      ) : null}
    </div>
  );
}

function DiagnosticCards({ data }: { data: Diagnostics }) {
  const state = useAppState();
  const tr = state.tr;
  const healthOk =
    data.integrity === 'ok' &&
    data.fts_ok &&
    data.ledger_mismatches.length === 0 &&
    data.invariant_violations.length === 0;
  return (
    <>
      <div className="diag-grid">
        <div className="card diag-card">
          <span className="muted small">{tr('app_version')}</span>
          <strong dir="ltr">7aseb {data.app_version}</strong>
        </div>
        <div className="card diag-card">
          <span className="muted small">{tr('schema_version')}</span>
          <strong dir="ltr">{data.schema_version}</strong>
        </div>
        <div className="card diag-card">
          <span className="muted small">{tr('integrity')}</span>
          {data.integrity === 'ok' ? (
            <Badge label={tr('ok')} tone="success" />
          ) : (
            <Badge label={data.integrity} tone="danger" />
          )}
        </div>
        <div className="card diag-card">
          <span className="muted small">{tr('fts')}</span>
          {data.fts_ok ? (
            <Badge label={tr('ok')} tone="success" />
          ) : (
            <Badge label={tr('error')} tone="danger" />
          )}
        </div>
        <div className="card diag-card">
          <span className="muted small">{tr('pepper')}</span>
          {data.pepper_enabled ? (
            <Badge label={tr('yes_label')} tone="success" />
          ) : (
            <Badge label={tr('no_label')} tone="neutral" />
          )}
        </div>
        <div className="card diag-card">
          <span className="muted small">{tr('ledger_ok')}</span>
          {data.ledger_mismatches.length === 0 ? (
            <Badge label={tr('ok')} tone="success" />
          ) : (
            <Badge label={`${data.ledger_mismatches.length} ${tr('mismatch')}`} tone="danger" />
          )}
        </div>
        <div className="card diag-card">
          <span className="muted small">{tr('invariant_issues')}</span>
          {data.invariant_violations.length === 0 ? (
            <Badge label={tr('ok')} tone="success" />
          ) : (
            <Badge label={`${data.invariant_violations.length} ${tr('mismatch')}`} tone="danger" />
          )}
        </div>
      </div>

      <SectionCard title={tr('diagnostics')} subtitle={healthOk ? tr('ledger_ok') : tr('warning')}>
        <div className="detail-list">
          <div className="summary-row">
            <span>{tr('db_path')}</span>
            <strong className="mono" dir="ltr">
              {data.db_path}
            </strong>
          </div>
          <div className="summary-row">
            <span>{tr('data_dir')}</span>
            <strong className="mono" dir="ltr">
              {data.data_dir}
            </strong>
          </div>
          <div className="summary-row">
            <span>{tr('backup_dir')}</span>
            <strong className="mono" dir="ltr">
              {data.backup_dir}
            </strong>
          </div>
        </div>
      </SectionCard>

      {data.invariant_violations.length > 0 ? (
        <SectionCard title={tr('invariant_issues')}>
          <div className="callout danger">
            {data.invariant_violations.map((issue, index) => (
              <div key={index} dir="ltr">
                {issue}
              </div>
            ))}
          </div>
        </SectionCard>
      ) : null}

      {data.clock_anomaly !== null ? (
        <div className="callout warning">
          <strong>{tr('clock_anomaly')}</strong>
          <p dir="ltr">{data.clock_anomaly}</p>
        </div>
      ) : null}

      {data.ledger_mismatches.length > 0 ? (
        <SectionCard title={tr('ledger_mismatch')}>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{tr('product_name')}</th>
                  <th>{tr('stock')}</th>
                  <th>{tr('reference')}</th>
                </tr>
              </thead>
              <tbody>
                {data.ledger_mismatches.map((item) => (
                  <tr key={item.product_id}>
                    <td>{item.product_name}</td>
                    <td dir="ltr">{item.cached_stock}</td>
                    <td dir="ltr">{item.ledger_sum}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      ) : null}
    </>
  );
}
