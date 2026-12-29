/**
 * Port of 7aseb-rs/src/views/treasury.rs
 */
import { useEffect, useState } from 'react';
import { formatDatetime } from '@shared/clock';
import { toAppError } from '@shared/domain/errors';
import { formatMinor, parseAmount } from '@shared/domain/money';
import type { TreasuryEntry, TreasuryEntryType, TreasurySummary } from '@shared/domain/treasury';
import { t, type Language } from '@shared/i18n';
import { invoke } from '../api';
import { useAppState } from '../app/state';
import {
  EmptyState,
  FieldError,
  PageHeader,
  SectionCard,
  Spinner,
  StatCard,
} from '../components/ui';

export function TreasurySetupPage() {
  const state = useAppState();
  const tr = state.tr;
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    const value = parseAmount(amount);
    if (value === null) {
      setError(tr('error.invalid_amount'));
      return;
    }
    try {
      await invoke('treasury.initialize', { actor, amount_minor: value });
      state.set_treasury_initialized(true);
      setError(null);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="page-stack">
      <PageHeader title={tr('treasury')} />
      <div className="compact-form-card">
        <SectionCard title={tr('treasury_change')}>
          <label className="field">
            <span>{tr('total')}</span>
            <input
              type="text"
              inputMode="numeric"
              lang="en"
              dir="ltr"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
            <span className="hint">{tr('treasury_setup_hint')}</span>
          </label>
          <FieldError message={error} />
          <div className="form-actions">
            <button className="btn btn-primary" type="button" onClick={() => void submit()}>
              {tr('save')}
            </button>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

export function entryLabel(lang: Language, entry: TreasuryEntryType): string {
  return t(lang, `treasury_entry.${entry}`);
}

export function TreasuryPage() {
  const state = useAppState();
  const tr = state.tr;
  const lang = state.lang();
  const symbol = state.settings.currency_symbol;
  const [refresh, setRefresh] = useState(0);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [deposit, setDeposit] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summaryState, setSummaryState] = useState<{
    loading: boolean;
    data: TreasurySummary | null;
    error: string | null;
  }>({ loading: true, data: null, error: null });
  const [ledgerState, setLedgerState] = useState<{
    loading: boolean;
    items: TreasuryEntry[];
    error: string | null;
  }>({ loading: true, items: [], error: null });

  useEffect(() => {
    let cancelled = false;
    const actor = state.actor();
    if (!actor) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSummaryState({ loading: false, data: null, error: 'login_required' });
      setLedgerState({ loading: false, items: [], error: null });
      return;
    }
    invoke('treasury.summary', { actor })
      .then((data) => {
        if (!cancelled) {
          setSummaryState({ loading: false, data, error: null });
        }
      })
      .catch((failure) => {
        if (!cancelled) {
          setSummaryState({ loading: false, data: null, error: toAppError(failure).key });
        }
      });
    invoke('treasury.ledger', { actor, limit: 500 })
      .then((items) => {
        if (!cancelled) {
          setLedgerState({ loading: false, items, error: null });
        }
      })
      .catch((failure) => {
        if (!cancelled) {
          setLedgerState({ loading: false, items: [], error: toAppError(failure).key });
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  const submit = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    const value = parseAmount(amount);
    if (value === null) {
      setError(tr('error.invalid_amount'));
      return;
    }
    try {
      if (deposit) {
        await invoke('treasury.deposit', { actor, amount_minor: value, reason });
      } else {
        await invoke('treasury.withdraw', { actor, amount_minor: value, reason });
      }
      setAmount('');
      setReason('');
      setError(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="page-stack">
      <PageHeader title={tr('treasury')} subtitle={tr('treasury_subtitle')} />

      {summaryState.loading ? (
        <Spinner label={tr('loading')} />
      ) : summaryState.error !== null || !summaryState.data ? (
        <EmptyState title={tr(summaryState.error ?? 'unexpected_error')} icon="alert-circle" />
      ) : (
        <div className="stat-grid">
          <StatCard
            label={tr('total')}
            value={formatMinor(summaryState.data.total_minor)}
            hint={symbol}
            icon="wallet"
          />
        </div>
      )}

      <SectionCard title={tr('treasury_change')}>
        <div className="form-grid">
          <label className="field">
            <span>{tr('action')}</span>
            <select
              value={deposit ? 'deposit' : 'withdraw'}
              onChange={(event) => setDeposit(event.target.value === 'deposit')}
            >
              <option value="deposit">{tr('deposit_action')}</option>
              <option value="withdraw">{tr('withdraw_action')}</option>
            </select>
          </label>
          <label className="field">
            <span>{tr('amount')}</span>
            <input
              type="text"
              inputMode="numeric"
              dir="ltr"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          <label className="field span-2">
            <span>{tr('reason')}</span>
            <input type="text" value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        </div>
        <FieldError message={error} />
        <div className="form-actions">
          <button className="btn btn-primary" type="button" onClick={() => void submit()}>
            {tr('save')}
          </button>
        </div>
      </SectionCard>

      <SectionCard title={tr('history')}>
        {ledgerState.loading ? (
          <Spinner label={tr('loading')} />
        ) : ledgerState.error !== null ? (
          <EmptyState title={tr(ledgerState.error)} icon="alert-circle" />
        ) : ledgerState.items.length === 0 ? (
          <EmptyState title={tr('no_data')} icon="clipboard-list" />
        ) : (
          <div className="table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>{tr('date_time')}</th>
                  <th>{tr('type')}</th>
                  <th>{tr('amount')}</th>
                  <th>{tr('balance')}</th>
                  <th>{tr('reason')}</th>
                </tr>
              </thead>
              <tbody>
                {ledgerState.items.map((entry) => (
                  <tr key={entry.id}>
                    <td dir="ltr">{formatDatetime(entry.created_at)}</td>
                    <td>{entryLabel(lang, entry.entry_type)}</td>
                    <td dir="ltr">{formatMinor(entry.delta_minor)}</td>
                    <td dir="ltr">{formatMinor(entry.balance_after_minor)}</td>
                    <td>{entry.reason ?? ''}</td>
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
