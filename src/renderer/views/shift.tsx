/**
 * Port of 7aseb-rs/src/views/shift.rs
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDatetime, nowMs } from '@shared/clock';
import { formatMinor } from '@shared/domain/money';
import type { ShiftSummary } from '@shared/domain/shift';
import type { Language } from '@shared/i18n';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  PageHeader,
  SectionCard,
  Spinner,
  StatCard,
} from '../components/ui';

const I64_MIN_NUMBER = Number(-9223372036854775808n);
const I64_MAX_NUMBER = Number(9223372036854775807n);

export function durationLabel(
  startedAt: number,
  endedAt: number | null,
  language: Language,
): string {
  const end = endedAt ?? nowMs();
  const minutes = Math.max(Math.floor(Math.max(end - startedAt, 0) / 60_000), 0);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (language === 'ar') {
    return hours > 0 ? `${hours}س ${rest}د` : `${rest}د`;
  }
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`;
}

export function ShiftPage() {
  const state = useAppState();
  const navigate = useNavigate();
  const tr = state.tr;
  const symbol = state.settings.currency_symbol;

  const [refresh, setRefresh] = useState(0);
  const [showClose, setShowClose] = useState(false);

  const summaryResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return null;
    }
    return invoke('shifts.currentSummary', { actor });
  }, [refresh, state.session]);

  const historyResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('shifts.summaries', {
      actor,
      user_id: null,
      from: I64_MIN_NUMBER,
      to: I64_MAX_NUMBER,
      limit: 20,
    });
  }, [refresh, state.session]);

  const confirmClose = async () => {
    setShowClose(false);
    try {
      await state.signOut();
      state.ok('shift_ended');
      navigate('/login');
    } catch (error) {
      state.failError(error);
    }
  };

  const current = summaryResource.data;
  const history = historyResource.data;

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('nav.shift')}
          subtitle={tr('shift_summary')}
          actions={
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => setRefresh((value) => value + 1)}
            >
              {tr('refresh')}
            </button>
          }
        />

        {summaryResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : summaryResource.error !== null ? (
          <EmptyState
            title={tr(summaryResource.error.key)}
            hint={summaryResource.error.detail}
            icon="alert-circle"
          />
        ) : current === null ? (
          <EmptyState title={tr('no_active_shift')} hint={tr('shift_open_hint')} icon="clock" />
        ) : (
          <ShiftDetail summary={current} symbol={symbol} onClose={() => setShowClose(true)} />
        )}

        <SectionCard title={tr('shift_history')} subtitle={tr('shift_period')}>
          {historyResource.loading ? (
            <Spinner label={tr('loading')} />
          ) : historyResource.error !== null ? (
            <EmptyState
              title={tr(historyResource.error.key)}
              hint={historyResource.error.detail}
              icon="alert-circle"
            />
          ) : !history || history.length === 0 ? (
            <EmptyState title={tr('no_data')} icon="clock" />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr('user')}</th>
                    <th>{tr('started')}</th>
                    <th>{tr('ended')}</th>
                    <th>{tr('sales_count')}</th>
                    <th>{tr('sales_total')}</th>
                    <th>{tr('refunds')}</th>
                    <th>{tr('status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((item) => (
                    <ShiftHistoryRow key={item.shift.id} summary={item} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      {showClose ? (
        <ConfirmDialog
          title={tr('end_shift')}
          message={tr('close_shift_confirm')}
          confirmLabel={tr('end_shift')}
          danger
          onConfirm={() => void confirmClose()}
          onCancel={() => setShowClose(false)}
        />
      ) : null}
    </>
  );
}

function ShiftDetail({
  summary,
  symbol,
  onClose,
}: {
  summary: ShiftSummary;
  symbol: string;
  onClose: () => void;
}) {
  const state = useAppState();
  const tr = state.tr;
  const lang = state.lang();
  const shift = summary.shift;
  const [clock, setClock] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setClock((value) => value + 1), 60_000);
    return () => clearInterval(timer);
  }, []);
  void clock;

  const duration = durationLabel(shift.started_at, null, lang);

  return (
    <>
      <div className="stat-grid">
        <StatCard
          label={tr('opening_cash')}
          value={formatMinor(shift.opening_cash_snapshot_minor)}
          hint={`${tr('shift_open')} ${symbol}`}
          icon="wallet"
        />
        <StatCard
          label={tr('cash_sales')}
          value={formatMinor(summary.cash_sales_minor)}
          tone="tone-green"
          icon="banknote"
        />
        <StatCard
          label={tr('card_sales')}
          value={formatMinor(summary.card_sales_minor)}
          tone="tone-blue"
          icon="credit-card"
        />
        <StatCard
          label={tr('credit_sales')}
          value={formatMinor(summary.credit_sales_minor)}
          tone="tone-amber"
          icon="wallet"
        />
        <StatCard
          label={tr('debt_collections')}
          value={formatMinor(
            Number(
              BigInt(summary.debt_cash_collections_minor) +
                BigInt(summary.debt_card_collections_minor),
            ),
          )}
          tone="tone-green"
          icon="banknote"
        />
        <StatCard
          label={tr('debt_reductions')}
          value={formatMinor(summary.debt_return_reductions_minor)}
          tone="tone-blue"
          icon="rotate-ccw"
        />
        <StatCard
          label={tr('refunds')}
          value={formatMinor(summary.refunds_total_minor)}
          hint={`${summary.refunds_count} ${tr('refunds')}`}
          tone="tone-red"
          icon="rotate-ccw"
        />
      </div>

      <SectionCard
        title={tr('current_shift')}
        subtitle={`${shift.user_name} · ${formatDatetime(shift.started_at)}`}
        actions={<Badge label={tr('shift_open')} tone="success" />}
      >
        <div className="shift-detail-grid">
          <div className="detail-list">
            <div className="summary-row">
              <span>{tr('user')}</span>
              <strong>{shift.user_name}</strong>
            </div>
            <div className="summary-row">
              <span>{tr('started')}</span>
              <strong dir="ltr">{formatDatetime(shift.started_at)}</strong>
            </div>
            <div className="summary-row">
              <span>{tr('duration')}</span>
              <strong dir="ltr">{duration}</strong>
            </div>
            <div className="summary-row">
              <span>{tr('sales_count')}</span>
              <strong dir="ltr">{summary.sales_count}</strong>
            </div>
            <div className="summary-row">
              <span>{tr('sales_total')}</span>
              <strong dir="ltr">{formatMinor(summary.sales_gross_minor)}</strong>
            </div>
          </div>
          <div className="cash-box">
            <button
              className="btn btn-danger btn-block"
              type="button"
              data-testid="end-shift-btn"
              onClick={onClose}
            >
              {tr('end_shift')}
            </button>
          </div>
        </div>
      </SectionCard>
    </>
  );
}

function ShiftHistoryRow({ summary }: { summary: ShiftSummary }) {
  const state = useAppState();
  const tr = state.tr;
  const shift = summary.shift;
  return (
    <tr>
      <td>{shift.user_name}</td>
      <td dir="ltr">{formatDatetime(shift.started_at)}</td>
      <td>
        {shift.ended_at !== null ? (
          <span dir="ltr">{formatDatetime(shift.ended_at)}</span>
        ) : (
          <Badge label={tr('shift_open')} tone="success" />
        )}
      </td>
      <td dir="ltr">{summary.sales_count}</td>
      <td dir="ltr">{formatMinor(summary.sales_gross_minor)}</td>
      <td dir="ltr">{formatMinor(summary.refunds_total_minor)}</td>
      <td>
        {shift.is_open ? (
          <Badge label={tr('shift_open')} tone="success" />
        ) : (
          <Badge label={tr('shift_closed')} tone="neutral" />
        )}
      </td>
    </tr>
  );
}
