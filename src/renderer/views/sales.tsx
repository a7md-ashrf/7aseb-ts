/**
 * Port of 7aseb-rs/src/views/sales.rs
 */
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDatetime, parseDateEnd, parseDateStart } from '@shared/clock';
import { formatMinor } from '@shared/domain/money';
import {
  paymentMethodLabelKey,
  saleItemRemainingQuantity,
  type PaymentMethod,
  type SaleDetail,
  type SaleStatus,
} from '@shared/domain/sale';
import { saleStatusKey } from '@shared/i18n';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import { ReceiptView } from '../components/Receipt';
import { Badge, EmptyState, PageHeader, SectionCard, Spinner } from '../components/ui';

export interface SaleFilters {
  query: string;
  from: string;
  to: string;
  cashier_id: number | null;
  payment: PaymentMethod | null;
  status: SaleStatus | null;
}

function defaultFilters(): SaleFilters {
  return {
    query: '',
    from: '',
    to: '',
    cashier_id: null,
    payment: null,
    status: null,
  };
}

export function statusTone(status: SaleStatus): string {
  if (status === 'partially_refunded') {
    return 'warning';
  }
  if (status === 'fully_refunded') {
    return 'danger';
  }
  return 'neutral';
}

export function paymentTone(method: PaymentMethod): string {
  if (method === 'card') {
    return 'info';
  }
  if (method === 'credit') {
    return 'warning';
  }
  return 'success';
}

export function SalesPage() {
  const state = useAppState();
  const tr = state.tr;
  const isAdmin = state.isAdmin();
  const symbol = state.settings.currency_symbol;

  const [input, setInput] = useState<SaleFilters>(() => defaultFilters());
  const [applied, setApplied] = useState<SaleFilters>(() => defaultFilters());
  const [tick, setTick] = useState(0);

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

  const salesResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    const from = applied.from.trim() === '' ? null : parseDateStart(applied.from);
    const to = applied.to.trim() === '' ? null : parseDateEnd(applied.to);
    return invoke('reports.salesReport', {
      actor,
      filter: {
        from,
        to,
        cashier_id: applied.cashier_id,
        shift_id: null,
        payment: applied.payment,
        status: applied.status,
        query: applied.query.trim() === '' ? null : applied.query.trim(),
        limit: 300,
      },
    });
  }, [applied, tick, state.session]);

  const apply = () => {
    setApplied({ ...input });
    setTick((value) => value + 1);
  };
  const clear = () => {
    setInput(defaultFilters());
    setApplied(defaultFilters());
    setTick((value) => value + 1);
  };

  const items = salesResource.data;

  return (
    <div className="page-stack">
      <PageHeader
        title={tr('sales_history')}
        subtitle={tr('sales_report')}
        actions={
          <button className="btn btn-secondary" type="button" onClick={apply}>
            {tr('refresh')}
          </button>
        }
      />

      <section className="card filter-bar">
        <div className="filter-grid">
          <label className="field">
            <span>{tr('search')}</span>
            <input
              type="text"
              dir="ltr"
              placeholder="INV-..."
              value={input.query}
              onChange={(event) => setInput({ ...input, query: event.target.value })}
            />
          </label>
          <label className="field">
            <span>{tr('from')}</span>
            <input
              type="date"
              dir="ltr"
              value={input.from}
              onChange={(event) => setInput({ ...input, from: event.target.value })}
            />
          </label>
          <label className="field">
            <span>{tr('to')}</span>
            <input
              type="date"
              dir="ltr"
              value={input.to}
              onChange={(event) => setInput({ ...input, to: event.target.value })}
            />
          </label>
          {isAdmin ? (
            <label className="field">
              <span>{tr('user')}</span>
              <select
                value={input.cashier_id !== null ? String(input.cashier_id) : ''}
                onChange={(event) => {
                  const value = event.target.value;
                  setInput({
                    ...input,
                    cashier_id: value === '' ? null : Number(value),
                  });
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
          <label className="field">
            <span>{tr('filter_payment')}</span>
            <select
              value={input.payment ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                const payment: PaymentMethod | null =
                  value === 'cash' || value === 'card' || value === 'credit' ? value : null;
                setInput({ ...input, payment });
              }}
            >
              <option value="">{tr('all_payments')}</option>
              <option value="cash">{tr('cash')}</option>
              <option value="card">{tr('card')}</option>
              <option value="credit">{tr('credit')}</option>
            </select>
          </label>
          <label className="field">
            <span>{tr('status')}</span>
            <select
              value={input.status ?? ''}
              onChange={(event) => {
                const value = event.target.value;
                const status: SaleStatus | null =
                  value === 'completed' ||
                  value === 'partially_refunded' ||
                  value === 'fully_refunded'
                    ? value
                    : null;
                setInput({ ...input, status });
              }}
            >
              <option value="">{tr('all_status')}</option>
              <option value="completed">{tr('sale_status.completed')}</option>
              <option value="partially_refunded">{tr('sale_status.partially_refunded')}</option>
              <option value="fully_refunded">{tr('sale_status.fully_refunded')}</option>
            </select>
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

      {salesResource.loading ? (
        <Spinner label={tr('loading')} />
      ) : salesResource.error !== null ? (
        <EmptyState
          title={tr(salesResource.error.key)}
          hint={salesResource.error.detail}
          icon="alert-circle"
        />
      ) : !items || items.length === 0 ? (
        <EmptyState title={tr('no_sales')} hint={tr('date_range')} icon="receipt" />
      ) : (
        <SectionCard title={`${items.length} ${tr('results_count')}`}>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{tr('receipt_no')}</th>
                  <th>{tr('date_time')}</th>
                  <th>{tr('user')}</th>
                  <th>{tr('payment_method')}</th>
                  <th>{tr('total')}</th>
                  <th>{tr('status')}</th>
                  <th>{tr('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((sale) => (
                  <tr key={sale.id}>
                    <td dir="ltr">{sale.receipt_no}</td>
                    <td dir="ltr">{formatDatetime(sale.created_at)}</td>
                    <td>{sale.cashier_name}</td>
                    <td>
                      <Badge
                        label={tr(paymentMethodLabelKey(sale.payment_method))}
                        tone={paymentTone(sale.payment_method)}
                      />
                    </td>
                    <td dir="ltr">
                      {formatMinor(sale.total_minor)} {symbol}
                    </td>
                    <td>
                      <Badge
                        label={tr(saleStatusKey(sale.status))}
                        tone={statusTone(sale.status)}
                      />
                    </td>
                    <td>
                      <Link to={`/sales/${sale.id}`} className="btn btn-secondary btn-sm">
                        {tr('view')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}
    </div>
  );
}

export function SaleDetailPage() {
  const state = useAppState();
  const tr = state.tr;
  const params = useParams();
  const saleId = Number(params.id ?? 0);

  const saleResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      throw new Error('login_required');
    }
    return invoke('reports.saleDetail', { actor, sale_id: saleId });
  }, [saleId, state.session]);

  return (
    <div className="page-stack">
      <PageHeader
        title={tr('sale_detail')}
        subtitle={`#${saleId}`}
        actions={
          <Link to="/sales" className="btn btn-ghost">
            {tr('back_to_list')}
          </Link>
        }
      />
      {saleResource.loading ? (
        <Spinner label={tr('loading')} />
      ) : saleResource.error !== null ? (
        <EmptyState
          title={tr(saleResource.error.key)}
          hint={saleResource.error.detail}
          icon="alert-circle"
        />
      ) : saleResource.data ? (
        <SaleDetailView detail={saleResource.data} />
      ) : null}
    </div>
  );
}

export function SaleDetailView({ detail }: { detail: SaleDetail }) {
  const state = useAppState();
  const tr = state.tr;
  const symbol = state.settings.currency_symbol;
  const sale = detail.sale;
  const grossSum = BigInt(sale.subtotal_minor) + BigInt(sale.discount_total_minor);
  const grossSubtotal =
    grossSum > 9223372036854775807n ? Number(9223372036854775807n) : Number(grossSum);
  return (
    <>
      <div className="detail-grid">
        <SectionCard title={tr('sale_detail')} subtitle={sale.receipt_no}>
          <div className="sale-facts">
            <div>
              <span>{tr('date_time')}</span>
              <strong dir="ltr">{formatDatetime(sale.created_at)}</strong>
            </div>
            <div>
              <span>{tr('user')}</span>
              <strong>{sale.cashier_name}</strong>
            </div>
            <div>
              <span>{tr('payment_method')}</span>
              <strong>{tr(paymentMethodLabelKey(sale.payment_method))}</strong>
            </div>
            <div>
              <span>{tr('subtotal')}</span>
              <strong dir="ltr">{formatMinor(grossSubtotal)}</strong>
            </div>
            <div>
              <span>{tr('discount')}</span>
              <strong dir="ltr">{formatMinor(sale.discount_total_minor)}</strong>
            </div>
            {sale.offer_discount_minor > 0 ? (
              <div>
                <span>{tr('offer_discount')}</span>
                <strong dir="ltr">-{formatMinor(sale.offer_discount_minor)}</strong>
              </div>
            ) : null}
            {sale.offer_note !== null ? (
              <div>
                <span>{tr('note')}</span>
                <strong>{sale.offer_note}</strong>
              </div>
            ) : null}
            <div>
              <span>{tr('tax')}</span>
              <strong dir="ltr">{formatMinor(sale.tax_total_minor)}</strong>
            </div>
            <div>
              <span>{tr('total')}</span>
              <strong dir="ltr">
                {formatMinor(sale.total_minor)} {symbol}
              </strong>
            </div>
            <div>
              <span>{tr('status')}</span>
              <Badge label={tr(saleStatusKey(sale.status))} tone={statusTone(sale.status)} />
            </div>
          </div>
        </SectionCard>

        <SectionCard title={tr('return_items')}>
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{tr('product_name')}</th>
                  <th>{tr('sold_qty')}</th>
                  <th>{tr('returnable')}</th>
                  <th>{tr('refund_amount')}</th>
                  <th>{tr('line_total')}</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <strong>{item.name_snapshot}</strong>
                      <div className="muted small" dir="ltr">
                        {item.sku_snapshot}
                      </div>
                    </td>
                    <td dir="ltr">{item.quantity}</td>
                    <td dir="ltr">{saleItemRemainingQuantity(item)}</td>
                    <td dir="ltr">{formatMinor(item.refunded_amount_minor)}</td>
                    <td dir="ltr">{formatMinor(item.final_amount_minor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>
      </div>

      <SectionCard title={tr('receipt_preview')}>
        <div className="receipt-preview-wrap">
          <ReceiptView data={{ kind: 'sale', detail }} printArea />
        </div>
      </SectionCard>
    </>
  );
}
