/**
 * Port of 7aseb-rs/src/views/debts.rs
 */
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { formatDatetime, nowMs } from '@shared/clock';
import type { DebtStatus } from '@shared/domain/debt';
import { toAppError } from '@shared/domain/errors';
import { formatMinor, parseAmount } from '@shared/domain/money';
import { debtsCsv } from '@shared/domain/csv';
import { paymentMethodLabelKey, type PaymentMethod } from '@shared/domain/sale';
import { t, type Language } from '@shared/i18n';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import { ReceiptWatermark } from '../components/Receipt';
import { Badge, EmptyState, FieldError, PageHeader, SectionCard, Spinner } from '../components/ui';
import { printReceipt } from '../print';

function statusLabel(lang: Language, status: DebtStatus): string {
  return t(lang, `debt_status.${status}`);
}

function statusTone(status: DebtStatus): string {
  if (status === 'settled') {
    return 'success';
  }
  if (status === 'partial') {
    return 'warning';
  }
  return 'info';
}

export function DebtsPage() {
  const state = useAppState();
  const tr = state.tr;
  const lang = state.lang();
  const symbol = state.settings.currency_symbol;
  const [refresh, setRefresh] = useState(0);
  const [statusFilter, setStatusFilter] = useState<DebtStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rowsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('debts.list', {
      actor,
      filter: {
        customer_id: null,
        created_by: null,
        status: statusFilter,
        from: null,
        to: null,
        limit: 0,
      },
    });
  }, [refresh, statusFilter, state.session]);

  const rows = rowsResource.data;

  const exportCsv = async () => {
    if (!rows) {
      return;
    }
    try {
      const contents = debtsCsv(rows);
      await invoke('dialog.saveCsv', { file_name: 'debts-report.csv', contents });
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="page-stack">
      <PageHeader
        title={tr('debts')}
        subtitle={tr('debt_outstanding')}
        actions={
          <>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => setRefresh((value) => value + 1)}
            >
              {tr('refresh')}
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              disabled={rows === null}
              onClick={() => void exportCsv()}
            >
              {tr('export_csv')}
            </button>
          </>
        }
      />
      <section className="card filter-bar">
        <label className="field">
          <span>{tr('status')}</span>
          <select
            value={statusFilter ?? ''}
            onChange={(event) => {
              const value = event.target.value;
              setStatusFilter(
                value === 'open' || value === 'partial' || value === 'settled' ? value : null,
              );
            }}
          >
            <option value="">{tr('all')}</option>
            <option value="open">{tr('debt_status.open')}</option>
            <option value="partial">{tr('debt_status.partial')}</option>
            <option value="settled">{tr('debt_status.settled')}</option>
          </select>
        </label>
      </section>
      <FieldError message={error} />
      <SectionCard title={tr('debts')}>
        {rowsResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : rowsResource.error !== null ? (
          <EmptyState title={tr(rowsResource.error.key)} icon="alert-circle" />
        ) : !rows || rows.length === 0 ? (
          <EmptyState title={tr('no_data')} icon="wallet" />
        ) : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{tr('customer')}</th>
                  <th>{tr('debt_principal')}</th>
                  <th>{tr('debt_paid')}</th>
                  <th>{tr('debt_outstanding')}</th>
                  <th>{tr('status')}</th>
                  <th>{tr('due_date')}</th>
                  <th>{''}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((debt) => (
                  <tr key={debt.id}>
                    <td>
                      <Link to={`/customers/${debt.customer_id}`}>{debt.customer_name}</Link>
                    </td>
                    <td dir="ltr">
                      {formatMinor(debt.principal_minor)} {symbol}
                    </td>
                    <td dir="ltr">
                      {formatMinor(debt.principal_minor - debt.outstanding_minor)} {symbol}
                    </td>
                    <td dir="ltr">
                      {formatMinor(debt.outstanding_minor)} {symbol}
                    </td>
                    <td>
                      <Badge
                        label={statusLabel(lang, debt.status)}
                        tone={statusTone(debt.status)}
                      />
                    </td>
                    <td dir="ltr">{debt.due_at !== null ? formatDatetime(debt.due_at) : ''}</td>
                    <td>
                      <Link to={`/debts/${debt.id}`} className="btn btn-ghost btn-sm">
                        {tr('details')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

export function DebtDetailPage() {
  const state = useAppState();
  const tr = state.tr;
  const lang = state.lang();
  const params = useParams();
  const debtId = Number(params.id ?? 0);
  const symbol = state.settings.currency_symbol;
  const receiptWidth = state.settings.receipt_width_mm;

  const [refresh, setRefresh] = useState(0);
  const [payment, setPayment] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [operationId, setOperationId] = useState(() => `debt-payment-${nowMs()}`);
  const [lastPayment, setLastPayment] = useState<{
    amount: number;
    paymentMethod: PaymentMethod;
    balance: number;
    paidAt: number;
  } | null>(null);

  const detailResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      throw new Error('login_required');
    }
    return invoke('debts.detail', { actor, debt_id: debtId });
  }, [debtId, refresh, state.session]);

  const data = detailResource.data;

  const submitPayment = async () => {
    const actor = state.actor();
    if (!actor || !data) {
      return;
    }
    const amount = parseAmount(payment);
    if (amount === null) {
      setPaymentError(tr('error.invalid_amount'));
      return;
    }
    let received: number | null = null;
    if (method === 'cash') {
      const parsed = parseAmount(cashReceived);
      if (parsed === null) {
        setPaymentError(tr('error.invalid_amount'));
        return;
      }
      received = parsed;
    }
    try {
      const updated = await invoke('debts.pay', {
        actor,
        debt_id: data.debt.id,
        amount_minor: amount,
        method,
        cash_received_minor: received,
        client_operation_id: operationId,
      });
      state.ok('debt_payment_received');
      const lastEntry = updated.entries[updated.entries.length - 1];
      const paidAt = lastEntry ? lastEntry.created_at : nowMs();
      setLastPayment({
        amount,
        paymentMethod: method,
        balance: updated.debt.outstanding_minor,
        paidAt,
      });
      setPayment('');
      setCashReceived('');
      setPaymentError(null);
      setOperationId(`debt-payment-${nowMs()}`);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setPaymentError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="page-stack">
      <PageHeader
        title={tr('debts')}
        actions={
          <Link to="/debts" className="btn btn-secondary">
            {tr('back')}
          </Link>
        }
      />
      {detailResource.loading ? (
        <Spinner label={tr('loading')} />
      ) : detailResource.error !== null ? (
        <EmptyState title={tr(detailResource.error.key)} icon="alert-circle" />
      ) : data ? (
        <>
          <SectionCard title={data.debt.customer_name}>
            <div className="row gap-sm wrap" style={{ marginBottom: '12px' }}>
              <Link to={`/customers/${data.debt.customer_id}`} className="btn btn-ghost btn-sm">
                {tr('customer_statement')}
              </Link>
              <Link to={`/sales/${data.debt.sale_id}`} className="btn btn-ghost btn-sm">
                {tr('original_receipt')}
              </Link>
            </div>
            <div className="summary-row">
              <span>{tr('debt_principal')}</span>
              <strong dir="ltr">
                {formatMinor(data.debt.principal_minor)} {symbol}
              </strong>
            </div>
            <div className="summary-row">
              <span>{tr('initial_outstanding')}</span>
              <strong dir="ltr">
                {formatMinor(data.debt.initial_outstanding_minor)} {symbol}
              </strong>
            </div>
            <div className="summary-row">
              <span>{tr('current_outstanding')}</span>
              <strong dir="ltr">
                {formatMinor(data.debt.outstanding_minor)} {symbol}
              </strong>
            </div>
            <div className="summary-row">
              <span>{tr('due_date')}</span>
              <strong dir="ltr">
                {data.debt.due_at !== null ? formatDatetime(data.debt.due_at) : ''}
              </strong>
            </div>
            {data.debt.note !== null ? (
              <div className="summary-row">
                <span>{tr('note')}</span>
                <strong>{data.debt.note}</strong>
              </div>
            ) : null}
          </SectionCard>

          <SectionCard title={tr('debt_payment')}>
            {data.debt.outstanding_minor > 0 ? (
              <>
                <div className="form-grid">
                  <label className="field">
                    <span>{tr('amount')}</span>
                    <div className="row gap-sm">
                      <input
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        value={payment}
                        onChange={(event) => {
                          const value = event.target.value;
                          setCashReceived(value);
                          setPayment(value);
                        }}
                      />
                      <button
                        className="btn btn-secondary"
                        type="button"
                        onClick={() => {
                          const full = formatMinor(data.debt.outstanding_minor);
                          setCashReceived(full);
                          setPayment(full);
                        }}
                      >
                        {tr('pay_full')}
                      </button>
                    </div>
                    <span className="hint">
                      {tr('max_amount')}: {formatMinor(data.debt.outstanding_minor)} {symbol}
                    </span>
                  </label>
                  <label className="field">
                    <span>{tr('payment_method')}</span>
                    <select
                      value={method}
                      onChange={(event) => {
                        const value = event.target.value;
                        setMethod(value === 'card' ? 'card' : 'cash');
                      }}
                    >
                      <option value="cash">{tr('cash')}</option>
                      <option value="card">{tr('card')}</option>
                    </select>
                  </label>
                  {method === 'cash' ? (
                    <label className="field">
                      <span>{tr('cash_received')}</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        value={cashReceived}
                        onChange={(event) => setCashReceived(event.target.value)}
                      />
                    </label>
                  ) : null}
                </div>
                <FieldError message={paymentError} />
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => void submitPayment()}
                >
                  {tr('save')}
                </button>
              </>
            ) : (
              <p className="muted">{tr('debt_status.settled')}</p>
            )}
          </SectionCard>

          {lastPayment !== null ? (
            <div className="card stack payment-print-card">
              <div className="receipt-print-area" style={{ width: `${receiptWidth}mm` }}>
                <h3>{tr('debt_payment')}</h3>
                <div className="summary-row">
                  <span>{tr('customer')}</span>
                  <strong>{data.debt.customer_name}</strong>
                </div>
                <div className="summary-row">
                  <span>{tr('amount')}</span>
                  <strong dir="ltr">
                    {formatMinor(lastPayment.amount)} {symbol}
                  </strong>
                </div>
                <div className="summary-row">
                  <span>{tr('payment_method')}</span>
                  <strong>{tr(paymentMethodLabelKey(lastPayment.paymentMethod))}</strong>
                </div>
                <div className="summary-row">
                  <span>{tr('current_outstanding')}</span>
                  <strong dir="ltr">
                    {formatMinor(lastPayment.balance)} {symbol}
                  </strong>
                </div>
                <div className="summary-row">
                  <span>{tr('date_time')}</span>
                  <strong dir="ltr">{formatDatetime(lastPayment.paidAt)}</strong>
                </div>
                <ReceiptWatermark />
              </div>
              <div className="row end gap-sm no-print">
                <button
                  className="btn btn-ghost"
                  type="button"
                  onClick={() => setLastPayment(null)}
                >
                  {tr('close')}
                </button>
                <button className="btn btn-secondary" type="button" onClick={() => printReceipt()}>
                  {tr('print')}
                </button>
              </div>
            </div>
          ) : null}

          <SectionCard title={tr('history')}>
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{tr('date_time')}</th>
                    <th>{tr('type')}</th>
                    <th>{tr('amount')}</th>
                    <th>{tr('balance')}</th>
                    <th>{tr('payment_method')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td dir="ltr">{formatDatetime(entry.created_at)}</td>
                      <td>{t(lang, `debt_entry.${entry.entry_type}`)}</td>
                      <td dir="ltr">{formatMinor(entry.amount_minor)}</td>
                      <td dir="ltr">{formatMinor(entry.balance_after_minor)}</td>
                      <td>
                        {entry.payment_method !== null
                          ? t(lang, paymentMethodLabelKey(entry.payment_method))
                          : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
