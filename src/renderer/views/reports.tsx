/**
 * Port of 7aseb-rs/src/views/reports.rs
 */
import { useState } from 'react';
import { formatDatetime, localDateKey, parseDateEnd, parseDateStart } from '@shared/clock';
import { inventoryCsv, returnsCsv, salesCsv, shiftsCsv } from '@shared/domain/csv';
import { toAppError } from '@shared/domain/errors';
import { formatMinor } from '@shared/domain/money';
import type { Return } from '@shared/domain/returns';
import type { Sale } from '@shared/domain/sale';
import type { ShiftSummary } from '@shared/domain/shift';
import { saleStatusKey } from '@shared/i18n';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import {
  Badge,
  EmptyState,
  FieldError,
  PageHeader,
  SectionCard,
  Spinner,
  StatCard,
} from '../components/ui';
import { statusTone } from './sales';

interface ReportBundle {
  sales: Sale[];
  returns: Return[];
  shifts: ShiftSummary[];
  profit_minor: number;
  gross_minor: number;
  refunds_minor: number;
  net_minor: number;
}

export function todayInput(): string {
  return localDateKey(new Date());
}

export function ReportsPage() {
  const state = useAppState();
  const tr = state.tr;
  const isAdmin = state.isAdmin();
  const symbol = state.settings.currency_symbol;

  const [fromInput, setFromInput] = useState(() => todayInput());
  const [toInput, setToInput] = useState(() => todayInput());
  const [cashierFilter, setCashierFilter] = useState<number | null>(null);
  const [applied, setApplied] = useState<[string, string, number | null]>(() => [
    todayInput(),
    todayInput(),
    null,
  ]);
  const [error, setError] = useState<string | null>(null);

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

  const dataResource = useAsyncResource<ReportBundle>(async () => {
    const actor = state.actor();
    if (!actor) {
      return {
        sales: [],
        returns: [],
        shifts: [],
        profit_minor: 0,
        gross_minor: 0,
        refunds_minor: 0,
        net_minor: 0,
      };
    }
    const from = parseDateStart(applied[0]);
    const to = parseDateEnd(applied[1]);
    const cashierId = applied[2];
    const [sales, returnsList, shifts, summary] = await Promise.all([
      invoke('reports.salesReport', {
        actor,
        filter: {
          from,
          to,
          cashier_id: cashierId,
          shift_id: null,
          payment: null,
          status: null,
          query: null,
          limit: 0,
        },
      }),
      invoke('reports.returnsReport', {
        actor,
        filter: {
          from,
          to,
          shift_id: null,
          cashier_id: cashierId,
          product_id: null,
          limit: 0,
        },
      }),
      invoke('reports.shiftSummaries', {
        actor,
        user_id: cashierId,
        from,
        to,
        limit: 0,
      }),
      invoke('reports.reportSummary', {
        actor,
        from,
        to,
        cashier_id: cashierId,
      }),
    ]);
    return {
      sales,
      returns: returnsList,
      shifts,
      profit_minor: summary.profit_minor,
      gross_minor: summary.gross_minor,
      refunds_minor: summary.refunds_minor,
      net_minor: summary.net_minor,
    };
  }, [applied, state.session]);

  const apply = () => {
    if (fromInput.trim() === '' || toInput.trim() === '') {
      setError(tr('error.invalid_date'));
      return;
    }
    setError(null);
    setApplied([fromInput, toInput, cashierFilter]);
  };

  const selectToday = () => {
    const value = todayInput();
    setFromInput(value);
    setToInput(value);
    setError(null);
    setApplied([todayInput(), todayInput(), cashierFilter]);
  };

  const exportCsv = async (fileName: string, contents: string) => {
    try {
      const saved = await invoke('dialog.saveCsv', { file_name: fileName, contents });
      if (saved) {
        state.ok('export_saved');
      }
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const exportInventory = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    try {
      const items = await invoke('catalog.listProducts', {
        actor,
        filter: {
          query: '',
          category_id: null,
          only_active: false,
          low_stock: false,
          limit: 0,
          offset: 0,
        },
      });
      await exportCsv('inventory-report.csv', inventoryCsv(items));
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const bundle = dataResource.data;

  return (
    <div className="page-stack">
      <PageHeader
        title={tr('reports')}
        subtitle={tr('date_range')}
        actions={
          <button className="btn btn-secondary" type="button" onClick={selectToday}>
            {tr('today')}
          </button>
        }
      />

      <section className="card filter-bar">
        <div className="filter-grid">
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
          {isAdmin ? (
            <label className="field">
              <span>{tr('user')}</span>
              <select
                value={cashierFilter !== null ? String(cashierFilter) : ''}
                onChange={(event) => {
                  const value = event.target.value;
                  setCashierFilter(value === '' ? null : Number(value));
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
          ) : null}
        </div>
        <button className="btn btn-primary" type="button" onClick={apply}>
          {tr('apply')}
        </button>
      </section>

      <FieldError message={error} />

      {dataResource.loading ? (
        <Spinner label={tr('loading')} />
      ) : dataResource.error !== null ? (
        <EmptyState
          title={tr(dataResource.error.key)}
          hint={dataResource.error.detail}
          icon="alert-circle"
        />
      ) : bundle ? (
        <>
          <div className="stat-grid">
            <StatCard
              label={tr('gross_revenue')}
              value={formatMinor(bundle.gross_minor)}
              hint={symbol}
              tone="tone-green"
              icon="trending-up"
            />
            <StatCard
              label={tr('returns_total')}
              value={formatMinor(bundle.refunds_minor)}
              hint={`${symbol} · ${tr('by_refund_date')}`}
              tone="tone-red"
              icon="trending-down"
            />
            <StatCard
              label={tr('net_revenue')}
              value={formatMinor(bundle.net_minor)}
              hint={`${symbol} · ${tr('by_sale_date')}`}
              tone="tone-blue"
              icon="wallet"
            />
            <StatCard
              label={tr('profit')}
              value={formatMinor(bundle.profit_minor)}
              hint={tr('cost_of_goods')}
              tone="tone-amber"
              icon="coins"
            />
          </div>

          <SectionCard
            title={tr('sales_report')}
            subtitle={`${bundle.sales.length} ${tr('results_count')}`}
            actions={
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => void exportCsv('sales-report.csv', salesCsv(bundle.sales))}
              >
                {tr('export_csv')}
              </button>
            }
          >
            {bundle.sales.length === 0 ? (
              <EmptyState title={tr('no_sales')} icon="receipt" />
            ) : (
              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>{tr('receipt_no')}</th>
                      <th>{tr('date_time')}</th>
                      <th>{tr('user')}</th>
                      <th>{tr('payment_method')}</th>
                      <th>{tr('total')}</th>
                      <th>{tr('status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bundle.sales.map((sale) => (
                      <tr key={sale.id}>
                        <td dir="ltr">{sale.receipt_no}</td>
                        <td dir="ltr">{formatDatetime(sale.created_at)}</td>
                        <td>{sale.cashier_name}</td>
                        <td>{tr(sale.payment_method)}</td>
                        <td dir="ltr">{formatMinor(sale.total_minor)}</td>
                        <td>
                          <Badge
                            label={tr(saleStatusKey(sale.status))}
                            tone={statusTone(sale.status)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title={tr('returns_report')}
            subtitle={`${bundle.returns.length} ${tr('results_count')}`}
            actions={
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => void exportCsv('returns-report.csv', returnsCsv(bundle.returns))}
              >
                {tr('export_csv')}
              </button>
            }
          >
            {bundle.returns.length === 0 ? (
              <EmptyState title={tr('no_returns')} icon="rotate-ccw" />
            ) : (
              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>{tr('receipt_no')}</th>
                      <th>{tr('original_receipt')}</th>
                      <th>{tr('date_time')}</th>
                      <th>{tr('user')}</th>
                      <th>{tr('refund_total')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bundle.returns.map((ret) => (
                      <tr key={ret.id}>
                        <td dir="ltr">{ret.return_no}</td>
                        <td dir="ltr">{ret.sale_receipt_no}</td>
                        <td dir="ltr">{formatDatetime(ret.created_at)}</td>
                        <td>{ret.processed_by_name}</td>
                        <td dir="ltr">{formatMinor(ret.total_minor)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title={tr('shift_history')}
            subtitle={tr('shift_period')}
            actions={
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => void exportCsv('shifts-report.csv', shiftsCsv(bundle.shifts))}
              >
                {tr('export_csv')}
              </button>
            }
          >
            {bundle.shifts.length === 0 ? (
              <EmptyState title={tr('no_data')} icon="clock" />
            ) : (
              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th>{tr('user')}</th>
                      <th>{tr('started')}</th>
                      <th>{tr('ended')}</th>
                      <th>{tr('sales_count')}</th>
                      <th>{tr('sales_total')}</th>
                      <th>{tr('refunds')}</th>
                      <th>{tr('variance')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bundle.shifts.map((shift) => (
                      <tr key={shift.shift.id}>
                        <td>{shift.shift.user_name}</td>
                        <td dir="ltr">{formatDatetime(shift.shift.started_at)}</td>
                        <td>
                          {shift.shift.ended_at !== null ? (
                            <span dir="ltr">{formatDatetime(shift.shift.ended_at)}</span>
                          ) : (
                            <span className="muted">{tr('shift_open')}</span>
                          )}
                        </td>
                        <td dir="ltr">{shift.sales_count}</td>
                        <td dir="ltr">{formatMinor(shift.sales_gross_minor)}</td>
                        <td dir="ltr">{formatMinor(shift.refunds_total_minor)}</td>
                        <td dir="ltr">
                          {shift.variance_minor !== null ? formatMinor(shift.variance_minor) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title={tr('inventory_report')}
            subtitle={tr('inventory_value_retail')}
            actions={
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => void exportInventory()}
              >
                {tr('export_csv')}
              </button>
            }
          >
            <p className="muted small">{tr('inventory_report')}</p>
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
