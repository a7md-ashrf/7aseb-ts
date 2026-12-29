/**
 * Port of 7aseb-rs/src/views/returns.rs
 */
import { useState } from 'react';
import { formatDatetime, parseDateEnd, parseDateStart } from '@shared/clock';
import { toAppError } from '@shared/domain/errors';
import { formatMinor } from '@shared/domain/money';
import {
  calculateRefund,
  type ReturnDetail,
  type ReturnDisposition,
  type ReturnEligibility,
} from '@shared/domain/returns';
import type { PaymentMethod, Sale, SaleDetail, SaleStatus } from '@shared/domain/sale';
import { saleStatusKey } from '@shared/i18n';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import { ReceiptModal, ReceiptView } from '../components/Receipt';
import {
  Badge,
  EmptyState,
  FieldError,
  Icon,
  Modal,
  MoneyText,
  PageHeader,
  SectionCard,
  Spinner,
} from '../components/ui';
import { printReceipt } from '../print';

function statusTone(status: SaleStatus): string {
  if (status === 'partially_refunded') {
    return 'warning';
  }
  if (status === 'fully_refunded') {
    return 'danger';
  }
  return 'neutral';
}

function paymentTone(method: PaymentMethod): string {
  if (method === 'cash') {
    return 'success';
  }
  if (method === 'card') {
    return 'info';
  }
  return 'warning';
}

function clampQuantity(value: number, max: number): number {
  if (value < 0) {
    return 0;
  }
  if (value > max) {
    return max;
  }
  return value;
}

function defaultsFor(elig: ReturnEligibility): Map<number, number> {
  const map = new Map<number, number>();
  for (const line of elig.lines) {
    map.set(line.sale_item_id, 0);
  }
  return map;
}

export function ReturnsPage() {
  const state = useAppState();
  const [tick, setTick] = useState(0);
  return (
    <div className="page-stack">
      <PageHeader title={state.tr('nav.returns')} subtitle={state.tr('returns_settings')} />
      <ReturnWorkspace onDone={() => setTick((value) => value + 1)} />
      <ReturnsList refresh={tick} />
    </div>
  );
}

function ReturnWorkspace({ onDone }: { onDone: () => void }) {
  const state = useAppState();
  const tr = state.tr;
  const symbol = state.settings.currency_symbol;

  const [receiptNo, setReceiptNo] = useState('');
  const [receiptless, setReceiptless] = useState(false);
  const [sale, setSale] = useState<SaleDetail | null>(null);
  const [eligibility, setEligibility] = useState<ReturnEligibility | null>(null);
  const [quantities, setQuantities] = useState<Map<number, number>>(new Map());
  const [dispositions, setDispositions] = useState<Map<number, ReturnDisposition>>(new Map());
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<ReturnDetail | null>(null);
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<Sale[]>([]);
  const [searching, setSearching] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash');

  const currentSale = sale;
  const currentEligibility = eligibility;
  const currentOutstanding = currentSale?.debt?.outstanding_minor ?? 0;
  const isCreditSale = currentSale?.sale.payment_method === 'credit';
  const canProcess = currentEligibility?.can_process ?? false;
  const denialKey = currentEligibility?.denial_key ?? null;

  let selectedTotal = 0;
  if (currentEligibility) {
    for (const line of currentEligibility.lines) {
      const qty = quantities.get(line.sale_item_id) ?? 0;
      selectedTotal += calculateRefund(line.remaining_amount_minor, line.remaining_quantity, qty);
    }
  }

  const clearForm = () => {
    setSale(null);
    setEligibility(null);
    setQuantities(new Map());
    setDispositions(new Map());
    setReason('');
    setNote('');
    setReceiptNo('');
    setSearch('');
    setSearchResults([]);
    setShowSearch(false);
  };

  const loadReceipt = async () => {
    setReceiptless(false);
    const actor = state.actor();
    if (!actor) {
      setError(tr('login_required'));
      return;
    }
    const value = receiptNo.trim();
    if (value === '') {
      setError(tr('required'));
      return;
    }
    try {
      const detail = await invoke('returns.lookupByReceipt', {
        actor,
        receipt_no: value,
      });
      const elig = await invoke('returns.eligibility', {
        actor,
        sale_id: detail.sale.id,
        receiptless: false,
      });
      setQuantities(defaultsFor(elig));
      setDispositions(new Map());
      setSale(detail);
      setEligibility(elig);
      setReason('');
      setNote('');
      setError(null);
    } catch (failure) {
      setSale(null);
      setEligibility(null);
      setError(tr(toAppError(failure).key));
    }
  };

  const runSearch = async () => {
    const actor = state.actor();
    if (!actor) {
      setError(tr('login_required'));
      return;
    }
    const value = search.trim();
    setSearching(true);
    try {
      const list = await invoke('returns.searchSales', { actor, query: value });
      if (list.length === 0) {
        setError(tr('no_results'));
      } else {
        setError(null);
      }
      setSearchResults(list);
    } catch (failure) {
      setSearchResults([]);
      setError(tr(toAppError(failure).key));
    }
    setSearching(false);
  };

  const pickSale = async (saleId: number) => {
    const actor = state.actor();
    if (!actor) {
      setError(tr('login_required'));
      return;
    }
    try {
      const detail = await invoke('returns.findSale', { actor, sale_id: saleId });
      const elig = await invoke('returns.eligibility', {
        actor,
        sale_id: saleId,
        receiptless,
      });
      setQuantities(defaultsFor(elig));
      setDispositions(new Map());
      setSale(detail);
      setEligibility(elig);
      setReason('');
      setNote('');
      setShowSearch(false);
      setError(null);
    } catch (failure) {
      setSale(null);
      setEligibility(null);
      setQuantities(new Map());
      setError(tr(toAppError(failure).key));
    }
  };

  const submit = async () => {
    if (busy) {
      return;
    }
    const actor = state.actor();
    if (!actor) {
      setError(tr('login_required'));
      return;
    }
    if (!eligibility) {
      setError(tr('find_sale'));
      return;
    }
    const reasonValue = reason.trim();
    if (reasonValue === '') {
      setError(tr('error.reason_required'));
      return;
    }
    const selected = eligibility.lines
      .map((line) => {
        const qty = quantities.get(line.sale_item_id) ?? 0;
        if (qty <= 0) {
          return null;
        }
        return {
          sale_item_id: line.sale_item_id,
          quantity: Math.min(qty, line.remaining_quantity),
          disposition: dispositions.get(line.sale_item_id) ?? ('sellable' as ReturnDisposition),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    if (selected.length === 0) {
      setError(tr('select_items'));
      return;
    }

    const request = {
      sale_id: eligibility.sale_id,
      items: selected,
      reason: reasonValue,
      note: note.trim() === '' ? null : note.trim(),
      receiptless,
      monetary_refund_method: isCreditSale ? refundMethod : null,
    };

    setBusy(true);
    setError(null);
    try {
      const detail = await invoke('returns.createReturn', { actor, request });
      state.ok('return_saved');
      setReceipt(detail);
      setSale(null);
      setEligibility(null);
      setQuantities(new Map());
      setDispositions(new Map());
      setReason('');
      setNote('');
      setReceiptNo('');
      setSearch('');
      setSearchResults([]);
      setShowSearch(false);
      onDone();
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SectionCard title={tr('return_lookup')} subtitle={tr('receipt_lookup_hint')}>
        <div className="return-lookup">
          <div className="row gap-sm">
            <label className="field grow">
              <span>{tr('receipt_number')}</span>
              <input
                type="text"
                dir="ltr"
                placeholder="INV-YYYYMMDD-0001"
                value={receiptNo}
                autoComplete="off"
                onChange={(event) => setReceiptNo(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void loadReceipt();
                  }
                }}
              />
            </label>
            <button className="btn btn-primary" type="button" onClick={() => void loadReceipt()}>
              {tr('find_sale')}
            </button>
          </div>
          <div className="row gap-md wrap">
            <label className="check-row">
              <input
                type="checkbox"
                checked={receiptless}
                onChange={(event) => {
                  setReceiptless(event.target.checked);
                  setSale(null);
                  setEligibility(null);
                }}
              />
              <span>{tr('receiptless_return')}</span>
            </label>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => setShowSearch((value) => !value)}
            >
              {tr('search_sales')}
            </button>
          </div>
          <FieldError message={error} />
        </div>
      </SectionCard>

      {showSearch ? (
        <SectionCard title={tr('select_sale')} subtitle={tr('search_sales')}>
          <div className="row gap-sm">
            <input
              type="text"
              className="grow"
              placeholder={tr('search_sales')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void runSearch();
                }
              }}
            />
            <button
              className="btn btn-secondary"
              type="button"
              disabled={searching}
              onClick={() => void runSearch()}
            >
              {tr('search')}
            </button>
          </div>
          {searching ? (
            <Spinner label={tr('loading')} />
          ) : searchResults.length === 0 ? (
            <EmptyState title={tr('no_sales')} hint={tr('search_sales')} icon="search" />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr('receipt_no')}</th>
                    <th>{tr('date_time')}</th>
                    <th>{tr('user')}</th>
                    <th>{tr('total')}</th>
                    <th>{tr('status')}</th>
                    <th>{tr('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {searchResults.map((item) => (
                    <tr key={item.id}>
                      <td dir="ltr">{item.receipt_no}</td>
                      <td dir="ltr">{formatDatetime(item.created_at)}</td>
                      <td>{item.cashier_name}</td>
                      <td dir="ltr">{formatMinor(item.total_minor)}</td>
                      <td>
                        <Badge
                          label={tr(saleStatusKey(item.status))}
                          tone={statusTone(item.status)}
                        />
                      </td>
                      <td>
                        <button
                          className="btn btn-secondary btn-sm"
                          type="button"
                          onClick={() => void pickSale(item.id)}
                        >
                          {tr('select')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      ) : null}

      {currentSale ? (
        <SectionCard
          title={tr('sale_detail')}
          subtitle={currentSale.sale.receipt_no}
          actions={
            <Badge
              label={tr(saleStatusKey(currentSale.sale.status))}
              tone={statusTone(currentSale.sale.status)}
            />
          }
        >
          <div className="sale-facts">
            <div>
              <span>{tr('date_time')}</span>
              <strong dir="ltr">{formatDatetime(currentSale.sale.created_at)}</strong>
            </div>
            <div>
              <span>{tr('user')}</span>
              <strong>{currentSale.sale.cashier_name}</strong>
            </div>
            <div>
              <span>{tr('payment_method')}</span>
              <strong>{tr(currentSale.sale.payment_method)}</strong>
            </div>
            <div>
              <span>{tr('total')}</span>
              <strong dir="ltr">{formatMinor(currentSale.sale.total_minor)}</strong>
            </div>
            {currentSale.sale.return_deadline_at !== null ? (
              <div>
                <span>{tr('return_window')}</span>
                <strong dir="ltr">{formatDatetime(currentSale.sale.return_deadline_at)}</strong>
              </div>
            ) : null}
          </div>
        </SectionCard>
      ) : null}

      {currentEligibility ? (
        <SectionCard title={tr('return_items')} subtitle={tr('select_items')}>
          {currentEligibility.is_receiptless ? (
            <div className="callout warning">{tr('receiptless_return')}</div>
          ) : null}
          {currentEligibility.is_late ? (
            <div className="callout warning">{tr('late_return')}</div>
          ) : null}
          {currentEligibility.lines.length === 0 ? (
            <EmptyState title={tr('no_returnable_items')} />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr('product_name')}</th>
                    <th>{tr('sold_qty')}</th>
                    <th>{tr('returnable')}</th>
                    <th>{tr('refund_amount')}</th>
                    <th>{tr('return_qty')}</th>
                  </tr>
                </thead>
                <tbody>
                  {currentEligibility.lines.map((line) => {
                    const lineId = line.sale_item_id;
                    const remaining = line.remaining_quantity;
                    const qty = quantities.get(lineId) ?? 0;
                    const refund = calculateRefund(
                      line.remaining_amount_minor,
                      line.remaining_quantity,
                      qty,
                    );
                    return (
                      <tr key={lineId}>
                        <td>
                          <strong>{line.name}</strong>
                        </td>
                        <td dir="ltr">{line.sold_quantity}</td>
                        <td dir="ltr">{remaining}</td>
                        <td dir="ltr">{formatMinor(refund)}</td>
                        <td>
                          {!line.product_available ? (
                            <Badge label={tr('deleted_product')} tone="danger" />
                          ) : (
                            <>
                              <div className="qty-stepper">
                                <button
                                  className="qty-btn"
                                  type="button"
                                  onClick={() =>
                                    setQuantities((previous) => {
                                      const next = new Map(previous);
                                      next.set(
                                        lineId,
                                        clampQuantity((next.get(lineId) ?? 0) - 1, remaining),
                                      );
                                      return next;
                                    })
                                  }
                                >
                                  <Icon name="minus" size={14} />
                                </button>
                                <input
                                  type="number"
                                  min="0"
                                  max={remaining}
                                  className="qty-input"
                                  dir="ltr"
                                  value={qty}
                                  onChange={(event) => {
                                    const raw = event.target.value;
                                    const parsed = /^[+-]?\d+$/.test(raw.trim())
                                      ? Number(raw.trim())
                                      : 0;
                                    setQuantities((previous) => {
                                      const next = new Map(previous);
                                      next.set(lineId, clampQuantity(parsed, remaining));
                                      return next;
                                    });
                                  }}
                                />
                                <button
                                  className="qty-btn"
                                  type="button"
                                  onClick={() =>
                                    setQuantities((previous) => {
                                      const next = new Map(previous);
                                      next.set(
                                        lineId,
                                        clampQuantity((next.get(lineId) ?? 0) + 1, remaining),
                                      );
                                      return next;
                                    })
                                  }
                                >
                                  <Icon name="plus" size={14} />
                                </button>
                              </div>
                              <select
                                className="input"
                                value={dispositions.get(lineId) ?? 'sellable'}
                                onChange={(event) => {
                                  const value = event.target.value;
                                  if (
                                    value === 'sellable' ||
                                    value === 'damaged' ||
                                    value === 'write_off'
                                  ) {
                                    setDispositions((previous) => {
                                      const next = new Map(previous);
                                      next.set(lineId, value);
                                      return next;
                                    });
                                  }
                                }}
                              >
                                <option value="sellable">{tr('return_sellable')}</option>
                                <option value="damaged">{tr('return_damaged')}</option>
                                <option value="write_off">{tr('return_write_off')}</option>
                              </select>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="return-form-grid">
            <label className="field">
              <span>{tr('return_reason')} *</span>
              <input
                type="text"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <label className="field">
              <span>
                {tr('note')} ({tr('optional')})
              </span>
              <input type="text" value={note} onChange={(event) => setNote(event.target.value)} />
            </label>
          </div>

          {isCreditSale ? (
            <>
              <div className="callout warning">
                <div className="summary-row">
                  <span>{tr('current_outstanding')}</span>
                  <strong dir="ltr">{formatMinor(currentOutstanding)}</strong>
                </div>
                <div className="summary-row">
                  <span>{tr('debt_reduction')}</span>
                  <strong dir="ltr">
                    {formatMinor(Math.min(selectedTotal, currentOutstanding))}
                  </strong>
                </div>
                <div className="summary-row">
                  <span>{tr('monetary_refund')}</span>
                  <strong dir="ltr">
                    {formatMinor(Math.max(selectedTotal - currentOutstanding, 0))}
                  </strong>
                </div>
              </div>
              <label className="field">
                <span>{tr('refund_method')}</span>
                <select
                  value={refundMethod}
                  onChange={(event) =>
                    setRefundMethod(event.target.value === 'card' ? 'card' : 'cash')
                  }
                >
                  <option value="cash">{tr('cash')}</option>
                  <option value="card">{tr('card')}</option>
                </select>
              </label>
            </>
          ) : null}

          <div className="return-footer">
            <div className="return-total">
              <span>{tr('refund_total')}</span>
              <MoneyText minor={selectedTotal} symbol={symbol} />
            </div>
            <div className="row gap-sm">
              <button className="btn btn-ghost" type="button" onClick={clearForm}>
                {tr('cancel')}
              </button>
              <button
                className="btn btn-primary btn-lg"
                type="button"
                disabled={busy || selectedTotal <= 0 || !canProcess}
                onClick={() => void submit()}
              >
                {busy ? tr('loading') : tr('process_return')}
              </button>
            </div>
          </div>
          {denialKey !== null ? <div className="callout danger">{tr(denialKey)}</div> : null}
          {currentSale && currentSale.sale.payment_method === 'card' ? (
            <p className="muted small">{tr('card_refund_note')}</p>
          ) : null}
        </SectionCard>
      ) : null}

      {receipt !== null ? (
        <ReceiptModal data={{ kind: 'refund', detail: receipt }} onClose={() => setReceipt(null)} />
      ) : null}
    </>
  );
}

function ReturnsList({ refresh }: { refresh: number }) {
  const state = useAppState();
  const tr = state.tr;
  const symbol = state.settings.currency_symbol;
  const [fromInput, setFromInput] = useState('');
  const [toInput, setToInput] = useState('');
  const [applied, setApplied] = useState<[string, string]>(['', '']);
  const [selected, setSelected] = useState<ReturnDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const listResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    const from = applied[0].trim() === '' ? null : parseDateStart(applied[0]);
    const to = applied[1].trim() === '' ? null : parseDateEnd(applied[1]);
    return invoke('returns.list', {
      actor,
      filter: {
        from,
        to,
        shift_id: null,
        cashier_id: null,
        product_id: null,
        limit: 200,
      },
    });
  }, [refresh, applied, tick, state.session]);

  const openDetail = async (id: number) => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    try {
      const detail = await invoke('returns.detail', { actor, return_id: id });
      setError(null);
      setSelected(detail);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const items = listResource.data;

  return (
    <>
      <SectionCard
        title={tr('returns_report')}
        subtitle={tr('returns_list')}
        actions={
          <button
            className="btn btn-secondary btn-sm"
            type="button"
            onClick={() => {
              setFromInput('');
              setToInput('');
              setApplied(['', '']);
              setTick((value) => value + 1);
            }}
          >
            {tr('clear_filters')}
          </button>
        }
      >
        <div className="filter-row">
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
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => {
              setApplied([fromInput, toInput]);
              setTick((value) => value + 1);
            }}
          >
            {tr('apply')}
          </button>
        </div>
        <FieldError message={error} />
        {listResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : listResource.error !== null ? (
          <EmptyState
            title={tr(listResource.error.key)}
            hint={listResource.error.detail}
            icon="alert-circle"
          />
        ) : !items || items.length === 0 ? (
          <EmptyState title={tr('no_returns')} hint={tr('no_data')} icon="rotate-ccw" />
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{tr('receipt_no')}</th>
                  <th>{tr('original_receipt')}</th>
                  <th>{tr('date_time')}</th>
                  <th>{tr('user')}</th>
                  <th>{tr('reason')}</th>
                  <th>{tr('refund_total')}</th>
                  <th>{tr('payment_method')}</th>
                  <th>{tr('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td dir="ltr">{item.return_no}</td>
                    <td dir="ltr">{item.sale_receipt_no}</td>
                    <td dir="ltr">{formatDatetime(item.created_at)}</td>
                    <td>{item.processed_by_name}</td>
                    <td className="truncate">{item.reason}</td>
                    <td dir="ltr">{formatMinor(item.total_minor)}</td>
                    <td>
                      <Badge
                        label={tr(item.payment_method)}
                        tone={paymentTone(item.payment_method)}
                      />
                    </td>
                    <td>
                      <button
                        className="btn btn-secondary btn-sm"
                        type="button"
                        onClick={() => void openDetail(item.id)}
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

      {selected !== null ? (
        <Modal
          title={tr('return_details')}
          wide
          onClose={() => setSelected(null)}
          footer={
            <>
              <button className="btn btn-secondary" type="button" onClick={() => setSelected(null)}>
                {tr('close')}
              </button>
              <button className="btn btn-primary" type="button" onClick={() => printReceipt()}>
                {tr('print_receipt')}
              </button>
            </>
          }
        >
          <div className="receipt-detail-meta">
            <div>
              <span>{tr('return_details')}</span>
              <strong dir="ltr">{selected.ret.return_no}</strong>
            </div>
            <div>
              <span>{tr('original_receipt')}</span>
              <strong dir="ltr">{selected.ret.sale_receipt_no}</strong>
            </div>
            <div>
              <span>{tr('user')}</span>
              <strong>{selected.ret.processed_by_name}</strong>
            </div>
            <div>
              <span>{tr('refund_total')}</span>
              <strong dir="ltr">
                {formatMinor(selected.ret.total_minor)} {symbol}
              </strong>
            </div>
          </div>
          <ReceiptView data={{ kind: 'refund', detail: selected }} printArea />
        </Modal>
      ) : null}
    </>
  );
}
