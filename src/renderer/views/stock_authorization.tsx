/**
 * Port of 7aseb-rs/src/views/stock_authorization.rs
 */
import { useState } from 'react';
import { formatDatetime, nowMs } from '@shared/clock';
import { toAppError } from '@shared/domain/errors';
import { parseAmount } from '@shared/domain/money';
import type { StockAuthorizationKey } from '@shared/domain/stock_keys';
import { parseUserInt } from '@shared/domain/text';
import type { PurchaseReceipt } from '@shared/domain/treasury';
import type { User } from '@shared/domain/user';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import { PurchaseReceiptModal } from '../components/Receipt';
import { Badge, EmptyState, FieldError, PageHeader, SectionCard, Spinner } from '../components/ui';

function saturatingAddMs(base: number, hours: number): number {
  const value = BigInt(Math.trunc(base)) + BigInt(Math.trunc(hours)) * 3_600_000n;
  if (value > 9223372036854775807n) {
    return Number(9223372036854775807n);
  }
  if (value < -9223372036854775808n) {
    return Number(-9223372036854775808n);
  }
  return Number(value);
}

export function StockAuthorizationPage() {
  const state = useAppState();
  const tr = state.tr;
  const isAdmin = state.isAdmin();
  const [refresh, setRefresh] = useState(0);

  const [cashierId, setCashierId] = useState<number | null>(null);
  const [expiryHours, setExpiryHours] = useState('24');
  const [maxUses, setMaxUses] = useState('1');
  const [batchCount, setBatchCount] = useState('1');
  const [currentPassword, setCurrentPassword] = useState('');
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<Array<[string, string]>>([]);

  const [keyCode, setKeyCode] = useState('');
  const [stockLines, setStockLines] = useState<Array<[string, string, string]>>([['', '1', '1']]);
  const reason = '';
  const [payExternal, setPayExternal] = useState(false);
  const [consumeError, setConsumeError] = useState<string | null>(null);
  const [consumeOk, setConsumeOk] = useState<string | null>(null);
  const [purchaseReceipt, setPurchaseReceipt] = useState<PurchaseReceipt | null>(null);

  const cashiersResource = useAsyncResource(async (): Promise<User[]> => {
    const actor = state.actor();
    if (!actor || !isAdmin) {
      return [];
    }
    return invoke('users.list', { actor });
  }, [isAdmin, state.session]);

  const productsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('catalog.listProducts', {
      actor,
      filter: {
        query: '',
        category_id: null,
        only_active: true,
        low_stock: false,
        limit: 0,
        offset: 0,
      },
    });
  }, [state.session]);

  const keysResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('stockAuthorization.list', { actor, limit: 200 });
  }, [refresh, state.session]);

  const cashierList = cashiersResource.data ?? [];
  const productList = productsResource.data ?? [];

  const generate = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    if (cashierId === null) {
      setGenerationError(tr('required'));
      return;
    }
    const hours = parseUserInt(expiryHours);
    if (hours === null) {
      setGenerationError(tr('error.invalid_amount'));
      return;
    }
    const countText = batchCount.trim();
    const count = /^\d+$/.test(countText) ? Number(countText) : null;
    if (count === null || !Number.isFinite(count)) {
      setGenerationError(tr('error.invalid_amount'));
      return;
    }
    const uses = parseUserInt(maxUses);
    if (uses === null) {
      setGenerationError(tr('error.invalid_amount'));
      return;
    }
    const expiresAt = saturatingAddMs(nowMs(), hours);
    try {
      const result = await invoke('stockAuthorization.generate', {
        actor,
        current_password: currentPassword,
        cashier_id: cashierId,
        expires_at: expiresAt,
        max_uses: uses,
        batch_count: count,
      });
      setGenerated(result.map((item) => [String(item.id), item.code]));
      setCurrentPassword('');
      setGenerationError(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setGenerationError(tr(toAppError(failure).key));
    }
  };

  const consume = async () => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    const parsed: Array<{
      product_id: number;
      quantity: number;
      unit_cost_minor: number;
    }> = [];
    for (const [product, quantity, unitCost] of stockLines) {
      const productId = /^[+-]?\d+$/.test(product.trim()) ? parseUserInt(product) : null;
      if (productId === null) {
        setConsumeError(tr('select_product'));
        return;
      }
      const qty = parseUserInt(quantity);
      if (qty === null) {
        setConsumeError(tr('error.invalid_amount'));
        return;
      }
      const unit = parseAmount(unitCost);
      if (unit === null) {
        setConsumeError(tr('error.invalid_amount'));
        return;
      }
      if (qty <= 0 || unit <= 0) {
        setConsumeError(tr('error.quantity_positive'));
        return;
      }
      parsed.push({ product_id: productId, quantity: qty, unit_cost_minor: unit });
    }
    if (parsed.length === 0) {
      setConsumeError(tr('select_product'));
      return;
    }
    let totalBig = 0n;
    for (const line of parsed) {
      totalBig += BigInt(line.quantity) * BigInt(line.unit_cost_minor);
    }
    if (totalBig > 9223372036854775807n) {
      setConsumeError(tr('error.numeric_overflow'));
      return;
    }
    const total = Number(totalBig);
    const payments = [
      {
        source_kind: (payExternal ? 'external' : 'pos_cash') as 'external' | 'pos_cash',
        amount_minor: total,
      },
    ];
    try {
      const result = await invoke('stockAuthorization.consume', {
        actor,
        code: keyCode,
        reason,
        lines: parsed,
        payments,
      });
      setConsumeOk(
        `${result.lines.length} ${tr('products_count')} / ${result.total_quantity} ${tr('quantity')}`,
      );
      try {
        const receipt = await invoke('purchases.detail', {
          actor,
          purchase_id: result.purchase_id,
        });
        setPurchaseReceipt(receipt);
      } catch {
        // Rust ignores detail failures after a successful consumption.
      }
      setKeyCode('');
      setStockLines([['', '1', '1']]);
      setConsumeError(null);
      setRefresh((value) => value + 1);
    } catch (failure) {
      setConsumeError(tr(toAppError(failure).key));
    }
  };

  const revokeKey = async (id: number) => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    try {
      await invoke('stockAuthorization.revoke', { actor, key_id: id });
      setRefresh((value) => value + 1);
    } catch (failure) {
      setGenerationError(tr(toAppError(failure).key));
    }
  };

  const keys = keysResource.data;

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('stock_authorizations')}
          subtitle={isAdmin ? tr('stock_key_generate') : tr('stock_key_consume')}
        />

        {!isAdmin ? (
          <SectionCard title={tr('stock_key_consume')}>
            <div className="form-grid">
              <label className="field span-2">
                <span>{tr('stock_key')}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={keyCode}
                  onChange={(event) => setKeyCode(event.target.value)}
                />
              </label>
              <div className="span-2 stack">
                {stockLines.map(([product, qty, unitCost], index) => (
                  <div className="row gap-sm" key={index}>
                    <select
                      className="grow"
                      value={product}
                      onChange={(event) => {
                        const value = event.target.value;
                        setStockLines((lines) =>
                          lines.map((line, lineIndex) =>
                            lineIndex === index ? [value, line[1], line[2]] : line,
                          ),
                        );
                      }}
                    >
                      <option value="">{tr('select_product')}</option>
                      {productList.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.sku})
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="1"
                      dir="ltr"
                      style={{ maxWidth: '100px' }}
                      value={qty}
                      onChange={(event) => {
                        const value = event.target.value;
                        setStockLines((lines) =>
                          lines.map((line, lineIndex) =>
                            lineIndex === index ? [line[0], value, line[2]] : line,
                          ),
                        );
                      }}
                    />
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      style={{ maxWidth: '110px' }}
                      placeholder={tr('unit_cost')}
                      value={unitCost}
                      onChange={(event) => {
                        const value = event.target.value;
                        setStockLines((lines) =>
                          lines.map((line, lineIndex) =>
                            lineIndex === index ? [line[0], line[1], value] : line,
                          ),
                        );
                      }}
                    />
                    {stockLines.length > 1 ? (
                      <button
                        className="btn btn-ghost btn-sm"
                        type="button"
                        onClick={() =>
                          setStockLines((lines) => lines.filter((_, i) => i !== index))
                        }
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                ))}
                <button
                  className="btn btn-secondary btn-sm"
                  type="button"
                  onClick={() => setStockLines((lines) => [...lines, ['', '1', '1']])}
                >
                  {tr('add_line')}
                </button>
              </div>
              <label className="check-row span-2">
                <input
                  type="checkbox"
                  checked={payExternal}
                  onChange={(event) => setPayExternal(event.target.checked)}
                />
                <span>{tr('paid_by_external_cash')}</span>
              </label>
            </div>
            {consumeOk !== null ? <div className="callout success">{consumeOk}</div> : null}
            <FieldError message={consumeError} />
            <button className="btn btn-primary" type="button" onClick={() => void consume()}>
              {tr('save')}
            </button>
          </SectionCard>
        ) : null}

        {isAdmin ? (
          <>
            <SectionCard title={tr('stock_key_generate')}>
              <div className="form-grid">
                <label className="field">
                  <span>{tr('cashier')}</span>
                  <select
                    value={cashierId !== null ? String(cashierId) : ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      const parsed = /^[+-]?\d+$/.test(value) ? parseUserInt(value) : null;
                      setCashierId(parsed);
                    }}
                  >
                    <option value="">—</option>
                    {cashierList
                      .filter((user) => user.is_active && user.role !== 'admin')
                      .map((user) => (
                        <option key={user.id} value={user.id}>
                          {user.display_name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="field">
                  <span>{tr('expires_in_hours')}</span>
                  <input
                    type="number"
                    min="1"
                    dir="ltr"
                    value={expiryHours}
                    onChange={(event) => setExpiryHours(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>{tr('uses_per_key')}</span>
                  <input
                    type="number"
                    min="1"
                    dir="ltr"
                    value={maxUses}
                    onChange={(event) => setMaxUses(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>{tr('count')}</span>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    dir="ltr"
                    value={batchCount}
                    onChange={(event) => setBatchCount(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>{tr('current_password')}</span>
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                  />
                </label>
              </div>
              <FieldError message={generationError} />
              <button className="btn btn-primary" type="button" onClick={() => void generate()}>
                {tr('stock_key_generate')}
              </button>
              {generated.length > 0 ? (
                <div className="callout warning">
                  <p>{tr('stock_key_show_once')}</p>
                  {generated.map(([id, code]) => (
                    <div key={id} className="mono" dir="ltr">
                      {code}
                    </div>
                  ))}
                </div>
              ) : null}
            </SectionCard>

            <SectionCard title={tr('stock_authorizations')}>
              {keysResource.loading ? (
                <Spinner label={tr('loading')} />
              ) : keysResource.error !== null ? (
                <EmptyState title={tr(keysResource.error.key)} icon="alert-circle" />
              ) : !keys || keys.length === 0 ? (
                <EmptyState title={tr('no_data')} icon="key-round" />
              ) : (
                <div className="table-wrap">
                  <table className="data-table compact">
                    <thead>
                      <tr>
                        <th>{tr('id')}</th>
                        <th>{tr('cashier')}</th>
                        <th>{tr('used')}</th>
                        <th>{tr('status')}</th>
                        <th>{tr('expires_at')}</th>
                        <th>{''}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {keys.map((item) => (
                        <KeyRow key={item.id} item={item} onRevoke={(id) => void revokeKey(id)} />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>
          </>
        ) : null}
      </div>

      {purchaseReceipt !== null ? (
        <PurchaseReceiptModal data={purchaseReceipt} onClose={() => setPurchaseReceipt(null)} />
      ) : null}
    </>
  );
}

function KeyRow({
  item,
  onRevoke,
}: {
  item: StockAuthorizationKey;
  onRevoke: (id: number) => void;
}) {
  const state = useAppState();
  const tr = state.tr;
  let status: 'used' | 'revoked' | 'expired' | 'active';
  let tone: string;
  if (item.used_at !== null) {
    status = 'used';
    tone = 'success';
  } else if (item.revoked_at !== null) {
    status = 'revoked';
    tone = 'danger';
  } else if (item.expires_at <= nowMs()) {
    status = 'expired';
    tone = 'neutral';
  } else {
    status = 'active';
    tone = 'info';
  }
  return (
    <tr>
      <td dir="ltr">#{item.id}</td>
      <td>{item.cashier_id}</td>
      <td>
        <div dir="ltr">
          {item.used_count} / {item.max_uses}
        </div>
        <div className="muted small" dir="ltr">
          {item.used_lines} / {item.used_quantity}
        </div>
        {item.used_products !== null ? (
          <div className="muted small">{item.used_products}</div>
        ) : null}
      </td>
      <td>
        <Badge label={tr(status)} tone={tone} />
      </td>
      <td dir="ltr">{formatDatetime(item.expires_at)}</td>
      <td>
        {status === 'active' ? (
          <button
            className="btn btn-ghost btn-sm danger-text"
            type="button"
            onClick={() => onRevoke(item.id)}
          >
            {tr('stock_key_revoke')}
          </button>
        ) : null}
      </td>
    </tr>
  );
}
