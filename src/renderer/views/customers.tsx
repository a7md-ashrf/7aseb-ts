/**
 * Port of 7aseb-rs/src/views/customers.rs
 */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { formatDatetime } from '@shared/clock';
import type { DebtLedgerEntry, DebtSummary } from '@shared/domain/debt';
import { toAppError } from '@shared/domain/errors';
import { formatMinor } from '@shared/domain/money';
import { paymentMethodLabelKey } from '@shared/domain/sale';
import { t } from '@shared/i18n';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import { printReceipt } from '../print';
import { ReceiptWatermark } from '../components/Receipt';
import {
  ConfirmDialog,
  EmptyState,
  FieldError,
  PageHeader,
  SectionCard,
  Spinner,
} from '../components/ui';

function sumOutstanding(debts: DebtSummary[]): number {
  let total = 0n;
  for (const debt of debts) {
    total += BigInt(debt.outstanding_minor);
    if (total > 9223372036854775807n) {
      return Number(9223372036854775807n);
    }
  }
  return Number(total);
}

export function CustomersPage() {
  const state = useAppState();
  const tr = state.tr;
  const symbol = state.settings.currency_symbol;
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const rowsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('debts.customersWithBalance', { actor, query: applied });
  }, [applied, refresh, state.session]);

  const create = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    try {
      await invoke('debts.createCustomer', { actor, name: newName, note: null });
      setNewName('');
      setError(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const items = rowsResource.data;

  return (
    <div className="page-stack">
      <PageHeader title={tr('debt_customers')} subtitle={tr('debt_outstanding')} />
      <SectionCard title={tr('debt_customers')}>
        <div className="stack">
          <div className="row gap-sm" style={{ alignItems: 'flex-end' }}>
            <label className="field grow">
              <span>{tr('search')}</span>
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    setApplied(query);
                  }
                }}
              />
            </label>
            <button className="btn btn-secondary" type="button" onClick={() => setApplied(query)}>
              {tr('search')}
            </button>
          </div>
          <div className="row gap-sm" style={{ alignItems: 'flex-end' }}>
            <label className="field grow">
              <span>{tr('new_customer')}</span>
              <input
                type="text"
                placeholder={tr('customer')}
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
            </label>
            <button className="btn btn-primary" type="button" onClick={() => void create()}>
              {tr('new_customer')}
            </button>
          </div>
        </div>
        <FieldError message={error} />
      </SectionCard>
      <SectionCard title={tr('debt_customers')}>
        {rowsResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : rowsResource.error !== null ? (
          <EmptyState title={tr(rowsResource.error.key)} icon="alert-circle" />
        ) : !items || items.length === 0 ? (
          <EmptyState title={tr('no_data')} icon="users" />
        ) : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{tr('customer')}</th>
                  <th>{tr('debt_outstanding')}</th>
                  <th>{''}</th>
                </tr>
              </thead>
              <tbody>
                {items.map(([customer, balance]) => (
                  <tr key={customer.id}>
                    <td>
                      <strong>{customer.name}</strong>
                      {customer.linked_user_id !== null ? (
                        <div className="muted small">{tr('system_user')}</div>
                      ) : null}
                    </td>
                    <td dir="ltr">
                      {formatMinor(balance)} {symbol}
                    </td>
                    <td>
                      <Link to={`/customers/${customer.id}`} className="btn btn-ghost btn-sm">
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

export function CustomerDetailPage() {
  const state = useAppState();
  const tr = state.tr;
  const navigate = useNavigate();
  const params = useParams();
  const customerId = Number(params.id ?? 0);
  const symbol = state.settings.currency_symbol;
  const receiptWidth = state.settings.receipt_width_mm;
  const isAdmin = state.isAdmin();

  const [refresh, setRefresh] = useState(0);
  const [renameValue, setRenameValue] = useState('');
  const [mergeTarget, setMergeTarget] = useState<number | null>(null);
  const [confirmMerge, setConfirmMerge] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const statementResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      throw new Error('login_required');
    }
    return invoke('debts.customerStatement', { actor, customer_id: customerId });
  }, [customerId, refresh, state.session]);

  const statement = statementResource.data;
  useEffect(() => {
    if (statement && renameValue === '') {
      // Seed the rename field from the fetched statement.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRenameValue(statement[0].name);
    }
  }, [statement, renameValue]);

  const resolvedId = statement ? statement[0].id : customerId;

  const customersResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('debts.customersWithBalance', { actor, query: '' });
  }, [state.session, refresh]);

  const rename = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    try {
      await invoke('debts.renameCustomer', {
        actor,
        customer_id: resolvedId,
        name: renameValue,
      });
      setError(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const merge = async () => {
    const actor = state.actor();
    if (!actor || mergeTarget === null) {
      return;
    }
    try {
      await invoke('debts.mergeCustomers', {
        actor,
        source_id: resolvedId,
        target_id: mergeTarget,
      });
      setError(null);
      navigate(`/customers/${mergeTarget}`);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const mergeOptions = customersResource.data ?? [];

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('customer_statement')}
          actions={
            <Link to="/customers" className="btn btn-secondary">
              {tr('back')}
            </Link>
          }
        />

        {statementResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : statementResource.error !== null ? (
          <EmptyState title={tr(statementResource.error.key)} icon="alert-circle" />
        ) : statement ? (
          <>
            <div className="receipt-print-area" style={{ width: `${receiptWidth}mm` }}>
              <SectionCard title={statement[0].name}>
                <div className="summary-row">
                  <span>{tr('debt_outstanding')}</span>
                  <strong dir="ltr">
                    {formatMinor(sumOutstanding(statement[1]))} {symbol}
                  </strong>
                </div>
              </SectionCard>
              <SectionCard title={tr('debts')}>
                <div className="table-wrap">
                  <table className="data-table compact">
                    <thead>
                      <tr>
                        <th>{tr('id')}</th>
                        <th>{tr('debt_principal')}</th>
                        <th>{tr('debt_outstanding')}</th>
                        <th>{tr('status')}</th>
                        <th>{tr('due_date')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {statement[1].map((debt) => (
                        <DebtLine key={debt.id} debt={debt} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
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
                      {statement[2].map((entry) => (
                        <EntryLine key={entry.id} entry={entry} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </SectionCard>
              <ReceiptWatermark />
            </div>
            <div className="row gap-sm">
              <button className="btn btn-secondary" type="button" onClick={() => printReceipt()}>
                {tr('print')}
              </button>
            </div>

            {isAdmin ? (
              <SectionCard title={tr('customer_management')}>
                <div className="form-grid">
                  <label className="field">
                    <span>{tr('rename')}</span>
                    <input
                      type="text"
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                    />
                  </label>
                  <button className="btn btn-secondary" type="button" onClick={() => void rename()}>
                    {tr('save')}
                  </button>
                  <label className="field">
                    <span>{tr('merge_into')}</span>
                    <select
                      value={mergeTarget !== null ? String(mergeTarget) : ''}
                      onChange={(event) => {
                        const value = event.target.value;
                        setMergeTarget(value === '' ? null : Number(value));
                      }}
                    >
                      <option value="">—</option>
                      {mergeOptions
                        .filter(([other]) => other.id !== resolvedId)
                        .map(([other]) => (
                          <option key={other.id} value={other.id}>
                            {other.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button
                    className="btn btn-danger"
                    type="button"
                    disabled={mergeTarget === null}
                    onClick={() => setConfirmMerge(true)}
                  >
                    {tr('merge')}
                  </button>
                </div>
                <FieldError message={error} />
              </SectionCard>
            ) : null}
          </>
        ) : null}
      </div>

      {confirmMerge ? (
        <ConfirmDialog
          title={tr('merge')}
          message={tr('are_you_sure')}
          confirmLabel={tr('merge')}
          danger
          onConfirm={() => {
            setConfirmMerge(false);
            void merge();
          }}
          onCancel={() => setConfirmMerge(false)}
        />
      ) : null}
    </>
  );
}

function DebtLine({ debt }: { debt: DebtSummary }) {
  const state = useAppState();
  const lang = state.lang();
  return (
    <tr>
      <td>
        <Link to={`/debts/${debt.id}`}>{debt.id}</Link>
      </td>
      <td dir="ltr">{formatMinor(debt.principal_minor)}</td>
      <td dir="ltr">{formatMinor(debt.outstanding_minor)}</td>
      <td>{t(lang, `debt_status.${debt.status}`)}</td>
      <td dir="ltr">{debt.due_at !== null ? formatDatetime(debt.due_at) : ''}</td>
    </tr>
  );
}

function EntryLine({ entry }: { entry: DebtLedgerEntry }) {
  const state = useAppState();
  const lang = state.lang();
  return (
    <tr>
      <td dir="ltr">{formatDatetime(entry.created_at)}</td>
      <td>{t(lang, `debt_entry.${entry.entry_type}`)}</td>
      <td dir="ltr">{formatMinor(entry.amount_minor)}</td>
      <td dir="ltr">{formatMinor(entry.balance_after_minor)}</td>
      <td>
        {entry.payment_method !== null ? t(lang, paymentMethodLabelKey(entry.payment_method)) : ''}
      </td>
    </tr>
  );
}
