/**
 * Port of 7aseb-rs/src/views/inventory.rs
 */
import { useState } from 'react';
import { formatDatetime } from '@shared/clock';
import { AppError, toAppError } from '@shared/domain/errors';
import { formatMinor, parseAmount } from '@shared/domain/money';
import type { Product } from '@shared/domain/product';
import type { StockMovement } from '@shared/domain/stock';
import { parseUserInt } from '@shared/domain/text';
import type { PurchaseReceipt } from '@shared/domain/treasury';
import { movementKey, t, type Language } from '@shared/i18n';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import { PurchaseReceiptModal } from '../components/Receipt';
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  FieldError,
  Modal,
  PageHeader,
  SectionCard,
  Spinner,
  StatCard,
} from '../components/ui';

type AdjustMode = 'delta' | 'set' | 'damage';

function errorKey(error: unknown): string {
  return error instanceof AppError ? error.key : toAppError(error).key;
}

export function InventoryPage() {
  const state = useAppState();
  const tr = state.tr;
  const lang = state.lang();
  const symbol = state.settings.currency_symbol;
  const isAdmin = state.isAdmin();

  const [queryInput, setQueryInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [tick, setTick] = useState(0);

  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustMode, setAdjustMode] = useState<AdjustMode>('delta');
  const [adjustValue, setAdjustValue] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [purchaseReceipt, setPurchaseReceipt] = useState<PurchaseReceipt | null>(null);
  const [unitCost, setUnitCost] = useState('');
  const [payExternal, setPayExternal] = useState(false);
  const [showRepair, setShowRepair] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [movementTarget, setMovementTarget] = useState<Product | null>(null);

  const reportResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return {
        total_products: 0,
        total_units: 0,
        cost_value_minor: 0,
        retail_value_minor: 0,
      };
    }
    return invoke('reports.inventoryReport', { actor });
  }, [tick, state.session]);

  const mismatchesResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('inventory.reconciliation', { actor });
  }, [tick, state.session]);

  const productsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('catalog.listProducts', {
      actor,
      filter: {
        query: appliedQuery,
        category_id: null,
        only_active: false,
        low_stock: lowOnly,
        limit: 200,
        offset: 0,
      },
    });
  }, [tick, appliedQuery, lowOnly, state.session]);

  const movementsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('reports.movements', { actor, limit: 60 });
  }, [tick, state.session]);

  const historyResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor || !movementTarget) {
      return [];
    }
    return invoke('inventory.historyForProduct', {
      actor,
      product_id: movementTarget.id,
      limit: 100,
    });
  }, [movementTarget, tick, state.session]);

  const openAdjust = (product: Product) => {
    setAdjustTarget(product);
    setAdjustMode('set');
    setAdjustValue('');
    setAdjustReason('');
    setAdjustError(null);
    setUnitCost(formatMinor(product.cost_minor));
  };

  const parsedAdjustValue =
    /^[+-]?\d+$/.test(adjustValue.trim()) && adjustValue.trim() !== ''
      ? parseUserInt(adjustValue)
      : null;
  const adjustIsPurchase =
    adjustMode === 'delta' && parsedAdjustValue !== null && parsedAdjustValue > 0;

  let restockTotalPreview = 0;
  if (adjustIsPurchase) {
    const quantity = parseUserInt(adjustValue);
    const cost = parseAmount(unitCost);
    if (quantity !== null && cost !== null) {
      const total = BigInt(quantity) * BigInt(cost);
      if (total <= 9223372036854775807n) {
        restockTotalPreview = Number(total);
      }
    }
  }

  const applyAdjust = async () => {
    const actor = state.actor();
    if (!actor || !adjustTarget) {
      return;
    }
    const product = adjustTarget;
    const reason = adjustReason.trim();
    const raw = adjustValue.trim();
    const parsed = parseUserInt(raw);
    const positivePurchase = adjustMode === 'delta' && parsed !== null && parsed > 0;

    if (reason === '' && !positivePurchase) {
      setAdjustError(tr('adjustment_reason_required'));
      return;
    }

    try {
      if (adjustMode === 'delta') {
        if (parsed === null) {
          throw new Error('error.invalid_amount');
        }
        if (parsed > 0) {
          const unit = parseAmount(unitCost);
          if (unit === null) {
            throw new Error('error.invalid_amount');
          }
          if (unit <= 0) {
            throw new Error('error.price_positive');
          }
          const totalBig = BigInt(parsed) * BigInt(unit);
          if (totalBig > 9223372036854775807n) {
            throw new Error('error.numeric_overflow');
          }
          const total = Number(totalBig);
          const payments = [
            {
              source_kind: (payExternal ? 'external' : 'pos_cash') as 'external' | 'pos_cash',
              amount_minor: total,
            },
          ];
          const purchaseId = await invoke('purchases.restock', {
            actor,
            lines: [{ product_id: product.id, quantity: parsed, unit_cost_minor: unit }],
            payments,
            supplier_reference: null,
            note: null,
          });
          try {
            const receipt = await invoke('purchases.detail', {
              actor,
              purchase_id: purchaseId,
            });
            setPurchaseReceipt(receipt);
          } catch {
            // Rust: ignore detail failure after a successful restock.
          }
        } else if (parsed < 0) {
          await invoke('inventory.adjust', {
            actor,
            product_id: product.id,
            delta: parsed,
            reason,
            movement_type: 'adjustment',
          });
        } else {
          throw new Error('error.stock_no_change');
        }
      } else if (adjustMode === 'set') {
        if (parsed === null) {
          throw new Error('error.invalid_amount');
        }
        if (parsed < 0) {
          throw new Error('error.negative_value');
        }
        await invoke('inventory.setStock', {
          actor,
          product_id: product.id,
          new_stock: parsed,
          reason,
          stocktake: true,
        });
      } else {
        if (parsed === null) {
          throw new Error('error.invalid_amount');
        }
        if (parsed <= 0) {
          throw new Error('error.quantity_positive');
        }
        await invoke('inventory.damage', {
          actor,
          product_id: product.id,
          qty: parsed,
          reason,
        });
      }
      state.ok('stock_adjusted');
      setAdjustTarget(null);
      setTick((value) => value + 1);
      setError(null);
    } catch (failure) {
      setAdjustError(tr(errorKey(failure)));
    }
  };

  const repair = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    try {
      await invoke('inventory.repairReconciliation', { actor });
      setShowRepair(false);
      state.ok('ledger_repaired');
      setTick((value) => value + 1);
    } catch (failure) {
      setShowRepair(false);
      setError(tr(toAppError(failure).key));
    }
  };

  const report = reportResource.data;
  const mismatches = mismatchesResource.data ?? [];
  const items = productsResource.data;
  const movements = movementsResource.data;
  const history = historyResource.data;

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('nav.inventory')}
          subtitle={tr('stock_ledger')}
          actions={
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => setTick((value) => value + 1)}
            >
              {tr('refresh')}
            </button>
          }
        />

        {reportResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : reportResource.error !== null ? (
          <EmptyState title={tr(reportResource.error.key)} icon="alert-circle" />
        ) : report ? (
          <div className="stat-grid">
            <StatCard
              label={tr('inventory_value_cost')}
              value={`${formatMinor(report.cost_value_minor)} ${symbol}`}
              icon="coins"
            />
            <StatCard
              label={tr('inventory_value_retail')}
              value={`${formatMinor(report.retail_value_minor)} ${symbol}`}
              tone="tone-green"
              icon="trending-up"
            />
            <StatCard label={tr('total_units')} value={String(report.total_units)} icon="boxes" />
            <StatCard
              label={tr('products_count')}
              value={String(report.total_products)}
              icon="package"
            />
          </div>
        ) : null}

        {mismatches.length > 0 ? (
          <div className="callout danger">
            <strong>{tr('ledger_mismatch')}</strong>
            <p className="muted small">
              {mismatches.length} {tr('mismatch')}
            </p>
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
                  {mismatches.map((item) => (
                    <tr key={item.product_id}>
                      <td>{item.product_name}</td>
                      <td dir="ltr">{item.cached_stock}</td>
                      <td dir="ltr">{item.ledger_sum}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {isAdmin ? (
              <button className="btn btn-danger" type="button" onClick={() => setShowRepair(true)}>
                {tr('repair_ledger')}
              </button>
            ) : null}
          </div>
        ) : mismatchesResource.error !== null ? (
          <div className="callout danger">{tr(mismatchesResource.error.key)}</div>
        ) : null}

        <FieldError message={error} />

        <SectionCard
          title={tr('stock_ledger')}
          subtitle={tr('stock_qty')}
          actions={
            <div className="row gap-xs">
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={lowOnly}
                  onChange={(event) => setLowOnly(event.target.checked)}
                />
                <span>{tr('low_stock_only')}</span>
              </label>
            </div>
          }
        >
          <div className="row gap-sm filter-row">
            <input
              type="text"
              className="grow"
              placeholder={tr('search_products')}
              value={queryInput}
              onChange={(event) => setQueryInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  setAppliedQuery(queryInput.trim());
                  setTick((value) => value + 1);
                }
              }}
            />
            <button
              className="btn btn-secondary"
              type="button"
              onClick={() => {
                setAppliedQuery(queryInput.trim());
                setTick((value) => value + 1);
              }}
            >
              {tr('search')}
            </button>
          </div>
          {productsResource.loading ? (
            <Spinner />
          ) : productsResource.error !== null ? (
            <EmptyState title={tr(productsResource.error.key)} icon="alert-circle" />
          ) : !items || items.length === 0 ? (
            <EmptyState title={tr('no_products_found')} icon="package" />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr('product_name')}</th>
                    <th>{tr('sku')}</th>
                    <th>{tr('stock')}</th>
                    <th>{tr('reorder_level')}</th>
                    <th>{tr('cost')}</th>
                    <th>{tr('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((product) => {
                    let stockClass = 'stock-pill';
                    if (product.stock_qty <= 0) {
                      stockClass = 'stock-pill out';
                    } else if (product.stock_qty <= product.reorder_level && product.is_active) {
                      stockClass = 'stock-pill low';
                    }
                    return (
                      <tr key={product.id}>
                        <td>
                          <strong>{product.name}</strong>
                          {!product.is_active ? (
                            <Badge label={tr('inactive')} tone="neutral" />
                          ) : null}
                        </td>
                        <td dir="ltr">{product.sku}</td>
                        <td>
                          <span className={stockClass} dir="ltr">
                            {product.stock_qty}
                          </span>
                        </td>
                        <td dir="ltr">{product.reorder_level}</td>
                        <td dir="ltr">{formatMinor(product.cost_minor)}</td>
                        <td>
                          <div className="row gap-xs">
                            {isAdmin ? (
                              <button
                                className="btn btn-secondary btn-sm"
                                type="button"
                                onClick={() => openAdjust(product)}
                              >
                                {tr('adjust_stock')}
                              </button>
                            ) : null}
                            <button
                              className="btn btn-ghost btn-sm"
                              type="button"
                              onClick={() => setMovementTarget(product)}
                            >
                              {tr('movement_history')}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard title={tr('movement_history')} subtitle={tr('movement_type')}>
          {movementsResource.loading ? (
            <Spinner />
          ) : movementsResource.error !== null ? (
            <EmptyState title={tr(movementsResource.error.key)} />
          ) : !movements || movements.length === 0 ? (
            <EmptyState title={tr('no_data')} />
          ) : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{tr('date_time')}</th>
                    <th>{tr('product_name')}</th>
                    <th>{tr('delta')}</th>
                    <th>{tr('balance_after')}</th>
                    <th>{tr('movement_type')}</th>
                    <th>{tr('actor')}</th>
                    <th>{tr('reason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((movement) => (
                    <MovementRow key={movement.id} movement={movement} lang={lang} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      {adjustTarget !== null ? (
        <Modal
          title={`${tr('adjust_stock')} — ${adjustTarget.name}`}
          onClose={() => setAdjustTarget(null)}
          footer={
            <>
              <button className="btn btn-ghost" type="button" onClick={() => setAdjustTarget(null)}>
                {tr('cancel')}
              </button>
              <button className="btn btn-primary" type="button" onClick={() => void applyAdjust()}>
                {tr('save')}
              </button>
            </>
          }
        >
          <div className="segmented">
            <button
              className={adjustMode === 'set' ? 'active' : ''}
              type="button"
              onClick={() => setAdjustMode('set')}
            >
              {tr('set_stock')}
            </button>
            <button
              className={adjustMode === 'delta' ? 'active' : ''}
              type="button"
              onClick={() => setAdjustMode('delta')}
            >
              {tr('adjust_stock')}
            </button>
            <button
              className={adjustMode === 'damage' ? 'active' : ''}
              type="button"
              onClick={() => setAdjustMode('damage')}
            >
              {tr('damage')}
            </button>
          </div>
          <div className="summary-row">
            <span>{tr('stock')}</span>
            <strong dir="ltr">{adjustTarget.stock_qty}</strong>
          </div>
          <label className="field">
            <span>
              {adjustMode === 'set'
                ? tr('counted_qty')
                : adjustMode === 'damage'
                  ? tr('quantity')
                  : tr('delta')}
            </span>
            <input
              type="number"
              dir="ltr"
              className="amount-input"
              value={adjustValue}
              onChange={(event) => setAdjustValue(event.target.value)}
            />
            {adjustMode === 'delta' ? <span className="hint">-5 / 5</span> : null}
          </label>
          {!adjustIsPurchase ? (
            <label className="field">
              <span>{tr('reason')} *</span>
              <textarea
                rows={2}
                value={adjustReason}
                onChange={(event) => setAdjustReason(event.target.value)}
              />
            </label>
          ) : null}
          {adjustIsPurchase ? (
            <>
              <div className="summary-row">
                <span>{tr('total')}</span>
                <strong dir="ltr">{formatMinor(restockTotalPreview)}</strong>
              </div>
              <label className="field">
                <span>{tr('unit_cost')}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={unitCost}
                  onChange={(event) => setUnitCost(event.target.value)}
                />
              </label>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={payExternal}
                  onChange={(event) => setPayExternal(event.target.checked)}
                />
                <span>{tr('paid_by_external_cash')}</span>
              </label>
            </>
          ) : null}
          <FieldError message={adjustError} />
        </Modal>
      ) : null}

      {movementTarget !== null ? (
        <Modal
          title={`${tr('movement_history')} — ${movementTarget.name}`}
          wide
          onClose={() => setMovementTarget(null)}
        >
          {historyResource.loading ? (
            <Spinner />
          ) : historyResource.error !== null ? (
            <EmptyState title={tr(historyResource.error.key)} />
          ) : !history || history.length === 0 ? (
            <EmptyState title={tr('no_data')} />
          ) : (
            <div className="table-wrap">
              <table className="data-table compact">
                <thead>
                  <tr>
                    <th>{tr('date_time')}</th>
                    <th>{tr('product')}</th>
                    <th>{tr('delta')}</th>
                    <th>{tr('balance_after')}</th>
                    <th>{tr('movement_type')}</th>
                    <th>{tr('user')}</th>
                    <th>{tr('reason')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((movement) => (
                    <MovementRow key={movement.id} movement={movement} lang={lang} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Modal>
      ) : null}

      {showRepair ? (
        <ConfirmDialog
          title={tr('repair_ledger')}
          message={tr('are_you_sure')}
          confirmLabel={tr('repair_ledger')}
          danger
          onConfirm={() => void repair()}
          onCancel={() => setShowRepair(false)}
        />
      ) : null}

      {purchaseReceipt !== null ? (
        <PurchaseReceiptModal data={purchaseReceipt} onClose={() => setPurchaseReceipt(null)} />
      ) : null}
    </>
  );
}

function MovementRow({ movement, lang }: { movement: StockMovement; lang: Language }) {
  const tr = (key: string) => t(lang, key);
  return (
    <tr>
      <td dir="ltr">{formatDatetime(movement.created_at)}</td>
      <td>
        {movement.product_name === '' ? (
          <span>—</span>
        ) : (
          <>
            <span>{movement.product_name}</span>
            <div className="muted small" dir="ltr">
              {movement.sku}
            </div>
          </>
        )}
      </td>
      <td>
        <span className={movement.delta >= 0 ? 'delta-positive' : 'delta-negative'} dir="ltr">
          {movement.delta}
        </span>
      </td>
      <td dir="ltr">{movement.balance_after}</td>
      <td>{tr(movementKey(movement.movement_type))}</td>
      <td>{movement.actor_name}</td>
      <td>
        {movement.reason !== null ? (
          <span className="truncate">{movement.reason}</span>
        ) : (
          <span className="muted">—</span>
        )}
      </td>
    </tr>
  );
}
