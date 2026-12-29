/**
 * Port of 7aseb-rs/src/views/sell.rs
 */
import { useEffect, useState, type KeyboardEvent } from 'react';
import { nowMs, parseDateEnd } from '@shared/clock';
import { toAppError, type AppError } from '@shared/domain/errors';
import {
  I64_MAX_NUMBER,
  formatMinor,
  parseAmount,
  saturatingSubI64,
  toBigInt,
} from '@shared/domain/money';
import type { Product } from '@shared/domain/product';
import {
  cartAdd,
  cartSetQuantity,
  cartTotalQuantity,
  changeFor,
  cloneCart,
  lineFor,
  quote,
  type CartLine,
  type CartNotice,
  type CheckoutRequest,
  type PaymentMethod,
  type SaleDetail,
} from '@shared/domain/sale';
import { settingsTaxConfig } from '@shared/domain/settings';
import { parseUserInt } from '@shared/domain/text';
import { t, type Language } from '@shared/i18n';
import logoUrl from '../../../assets/7-logo.png';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState, type AppState } from '../app/state';
import { ReceiptModal } from '../components/Receipt';
import {
  ConfirmDialog,
  EmptyState,
  FieldError,
  Icon,
  Modal,
  MoneyText,
  Spinner,
} from '../components/ui';
import { printReceipt } from '../print';

/**
 * The single source of truth for what the sell-page grid shows. Keyboard
 * navigation and Enter must resolve through this same function, so the
 * highlighted item and the added item can never diverge.
 */
async function resolveSaleItems(text: string, categoryId: number | null): Promise<Product[]> {
  if (text.trim() === '') {
    return invoke('catalog.browseForSale', { category_id: categoryId, limit: 48 });
  }
  return invoke('catalog.searchForSale', { query: text.trim() });
}

function addToCart(state: AppState, product: Product, quantity: number): string | null {
  if (!product.is_active) {
    return 'error.product_inactive';
  }
  if (product.stock_qty <= 0) {
    return 'error.insufficient_stock';
  }
  const existing = state.cart.lines.find((line) => line.product_id === product.id)?.quantity ?? 0;
  if (existing + quantity > product.stock_qty) {
    return 'error.insufficient_stock';
  }
  state.set_cart((previous) => {
    const next = cloneCart(previous);
    cartAdd(next, lineFor(product, quantity));
    return next;
  });
  return null;
}

function noticeText(lang: Language, notice: CartNotice): string {
  if (notice.kind === 'removed') {
    return `${t(lang, 'product_removed')}: ${notice.product_name}`;
  }
  if (notice.kind === 'quantity_reduced') {
    return `${t(lang, 'quantity_reduced')}: ${notice.product_name} (${notice.new_value} ← ${notice.old_value})`;
  }
  return `${t(lang, 'price_changed')}: ${notice.product_name} (${formatMinor(notice.new_value)} ← ${formatMinor(notice.old_value)})`;
}

function focusSearch(): void {
  setTimeout(() => {
    const el = document.getElementById('sell-search');
    if (el) {
      el.focus();
      if (el instanceof HTMLInputElement) {
        el.select();
      }
    }
  }, 0);
}

function saturatingSub(a: number, b: number): number {
  return Number(saturatingSubI64(toBigInt(a), toBigInt(b)));
}

interface ResultsState {
  text: string;
  category: number | null;
  items: Product[] | null;
  error: AppError | null;
}

export function SellPage() {
  const state = useAppState();
  const tr = state.tr;
  const lang = state.lang();
  const symbol = state.settings.currency_symbol;
  const settings = state.settings;

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<number | null>(null);
  const [selected, setSelected] = useState(0);
  const [showPayment, setShowPayment] = useState(false);
  const [showHeld, setShowHeld] = useState(false);
  const [showClear, setShowClear] = useState(false);
  const [receipt, setReceipt] = useState<SaleDetail | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [offerDiscount, setOfferDiscount] = useState('');
  const [offerNote, setOfferNote] = useState('');
  const [notices, setNotices] = useState<string[]>([]);
  const [processing, setProcessing] = useState(false);
  const [creditCustomerId, setCreditCustomerId] = useState<number | null>(null);
  const [creditCustomerName, setCreditCustomerName] = useState('');
  const [creditUserId, setCreditUserId] = useState<number | null>(null);
  const [creditDeposit, setCreditDeposit] = useState('');
  const [creditDepositMethod, setCreditDepositMethod] = useState<PaymentMethod>('cash');
  const [creditCashReceived, setCreditCashReceived] = useState('');
  const [creditDue, setCreditDue] = useState('');
  const [creditNote, setCreditNote] = useState('');
  const [creditOperation, setCreditOperation] = useState(() => `credit-${nowMs()}`);
  const [refreshTick, setRefreshTick] = useState(0);
  const [results, setResults] = useState<ResultsState | null>(null);

  const creditCustomersResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('debts.customers', { actor, query: '' });
  }, [refreshTick, state.session]);

  const debtorUsersResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('debts.debtorUsers', { actor });
  }, [refreshTick, state.session]);

  const categoriesResource = useAsyncResource(
    () => invoke('catalog.listCategories', { include_inactive: false }),
    [state.session],
  );
  const categories = categoriesResource.data ?? [];
  const creditCustomers = creditCustomersResource.data ?? [];
  const debtorUsers = debtorUsersResource.data ?? [];

  useEffect(() => {
    let cancelled = false;
    const text = query;
    const selectedCategory = category;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResults(null);
    resolveSaleItems(text, selectedCategory)
      .then((items) => {
        if (!cancelled) {
          setResults({ text, category: selectedCategory, items, error: null });
        }
      })
      .catch((failure) => {
        if (!cancelled) {
          setResults({ text, category: selectedCategory, items: null, error: toAppError(failure) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [query, category, refreshTick]);

  const cart = state.cart;
  const priced = quote(cart, settingsTaxConfig(settings));
  const cartQuantity = cartTotalQuantity(cart);
  const cartIsEmpty = cart.lines.length === 0;
  const heldCount = state.held_sales.length;

  const creditDepositPreview = parseAmount(creditDeposit) ?? 0;
  const creditRemainingPreview = saturatingSub(priced.total_minor, creditDepositPreview);
  const offerPreview = parseAmount(offerDiscount) ?? 0;
  const payablePreview = saturatingSub(priced.total_minor, offerPreview);

  const visibleResults =
    results !== null && results.text === query && results.category === category ? results : null;

  const addSelected = async () => {
    let items: Product[];
    try {
      items = await resolveSaleItems(query, category);
    } catch (failure) {
      state.fail(toAppError(failure).key);
      return;
    }
    if (items.length === 0) {
      state.fail('scan_unknown');
      return;
    }
    const index = Math.min(selected, Math.max(items.length - 1, 0));
    const product = items[index];
    // Keyboard cannot land on / add an out-of-stock card.
    if (product.stock_qty <= 0) {
      state.fail('error.insufficient_stock');
      return;
    }
    const failure = addToCart(state, product, 1);
    if (failure === null) {
      setQuery('');
      setSelected(0);
      setNotices([]);
      focusSearch();
    } else {
      state.fail(failure);
    }
  };

  const onSearchKeyDown = async (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      await addSelected();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      let items: Product[];
      try {
        items = await resolveSaleItems(query, category);
      } catch {
        return;
      }
      // Skip disabled (out-of-stock) cards.
      const order: number[] = [];
      items.forEach((product, index) => {
        if (product.stock_qty > 0) {
          order.push(index);
        }
      });
      if (order.length === 0) {
        setSelected(0);
        return;
      }
      const position = order.indexOf(selected);
      let nextPosition: number;
      if (position >= 0) {
        nextPosition =
          event.key === 'ArrowDown'
            ? Math.min(position + 1, order.length - 1)
            : Math.max(position - 1, 0);
      } else {
        nextPosition = 0;
      }
      setSelected(order[nextPosition]);
      return;
    }
    if (event.key === 'Escape' && query !== '') {
      setQuery('');
    }
  };

  const addProduct = (product: Product) => {
    const failure = addToCart(state, product, 1);
    if (failure === null) {
      setNotices([]);
      focusSearch();
    } else {
      state.fail(failure);
    }
  };

  const changeQuantity = (productId: number, quantity: number) => {
    const stock =
      state.cart.lines.find((line) => line.product_id === productId)?.stock_available ?? 0;
    if (quantity > stock) {
      state.fail('error.insufficient_stock');
      return;
    }
    state.set_cart((previous) => {
      const next = cloneCart(previous);
      cartSetQuantity(next, productId, quantity);
      return next;
    });
    setNotices([]);
  };

  const openPayment = () => {
    if (state.cart.lines.length === 0) {
      state.fail('error.cart_empty');
      return;
    }
    const total = quote(state.cart, settingsTaxConfig(state.settings)).total_minor;
    setCashReceived(formatMinor(total));
    setPaymentMethod('cash');
    setCreditCustomerId(null);
    setCreditCustomerName('');
    setCreditUserId(null);
    setCreditDeposit('');
    setCreditDepositMethod('cash');
    setCreditCashReceived('');
    setCreditDue('');
    setCreditNote('');
    setOfferDiscount('');
    setOfferNote('');
    setPaymentError(null);
    setNotices([]);
    setShowPayment(true);
  };

  const confirmPayment = async () => {
    if (processing) {
      return;
    }
    setPaymentError(null);
    try {
      const validation = await invoke('checkout.revalidate', { cart: state.cart });
      if (validation.notices.length > 0) {
        setNotices(validation.notices.map((notice) => noticeText(lang, notice)));
        state.set_cart(validation.cart);
        setPaymentError(tr('cart_changed'));
        return;
      }

      const method = paymentMethod;
      const settingsNow = state.settings;
      const productsTotal = quote(validation.cart, settingsTaxConfig(settingsNow)).total_minor;

      let offerMinor = 0;
      if (offerDiscount.trim() !== '') {
        const parsed = parseAmount(offerDiscount);
        if (parsed === null) {
          setPaymentError(tr('error.invalid_amount'));
          return;
        }
        offerMinor = parsed;
      }
      const dueBig = BigInt(productsTotal) - BigInt(offerMinor);
      if (dueBig <= 0n || dueBig > 9223372036854775807n) {
        setPaymentError(tr('error.offer_exceeds_total'));
        return;
      }
      const dueTotal = Number(dueBig);

      let received: number | null = null;
      if (method === 'cash') {
        const parsed = parseAmount(cashReceived);
        if (parsed === null) {
          setPaymentError(tr('error.invalid_amount'));
          return;
        }
        if (parsed < dueTotal) {
          setPaymentError(tr('error.cash_insufficient'));
          return;
        }
        received = parsed;
      }

      let credit = null;
      if (method === 'credit') {
        let deposit = 0;
        if (creditDeposit.trim() !== '') {
          const parsed = parseAmount(creditDeposit);
          if (parsed === null) {
            setPaymentError(tr('error.invalid_amount'));
            return;
          }
          deposit = parsed;
        }
        const depositMethod: PaymentMethod | null = deposit > 0 ? creditDepositMethod : null;
        let depositCash: number | null = null;
        if (deposit > 0 && depositMethod === 'cash') {
          const parsed = parseAmount(creditCashReceived);
          if (parsed === null) {
            setPaymentError(tr('error.invalid_amount'));
            return;
          }
          if (parsed < deposit) {
            setPaymentError(tr('error.cash_insufficient'));
            return;
          }
          depositCash = parsed;
        }
        let dueAt: number | null = null;
        if (creditDue.trim() !== '') {
          try {
            dueAt = parseDateEnd(creditDue.trim());
          } catch {
            setPaymentError(tr('error.invalid_date'));
            return;
          }
        }
        credit = {
          customer_id: creditCustomerId,
          system_user_id: creditUserId,
          new_customer_name: creditCustomerName.trim() !== '' ? creditCustomerName : null,
          deposit_amount_minor: deposit,
          deposit_method: depositMethod,
          cash_received_minor: depositCash,
          due_at: dueAt,
          note: creditNote.trim() !== '' ? creditNote.trim() : null,
          client_operation_id: creditOperation,
        };
      }

      const actor = state.actor();
      if (!actor) {
        setPaymentError(tr('login_required'));
        return;
      }
      setProcessing(true);
      const request: CheckoutRequest = {
        cart: validation.cart,
        payment_method: method,
        cash_received_minor: received,
        credit,
        offer_discount_minor: offerMinor,
        offer_note: offerNote.trim() !== '' ? offerNote.trim() : null,
      };
      try {
        const detail = await invoke('checkout.checkout', { actor, request });
        state.set_cart({ lines: [] });
        state.ok('sale_completed');
        setShowPayment(false);
        setNotices([]);
        setOfferDiscount('');
        setOfferNote('');
        setReceipt(detail);
        setCreditOperation(`credit-${nowMs()}`);
        setRefreshTick((value) => value + 1);
        focusSearch();
        if (settingsNow.receipt_print_automatically) {
          printReceipt();
        }
      } catch (failure) {
        setPaymentError(tr(toAppError(failure).key));
        setRefreshTick((value) => value + 1);
      } finally {
        setProcessing(false);
      }
    } catch (failure) {
      setPaymentError(tr(toAppError(failure).key));
    }
  };

  const toggleCategory = (id: number | null) => {
    setCategory(category === id ? null : id);
    setQuery('');
    setSelected(0);
    focusSearch();
  };

  const anyModalOpen = showPayment || showHeld || showClear || receipt !== null;

  const onRootKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'F2') {
      event.preventDefault();
      if (!anyModalOpen) {
        focusSearch();
      }
      return;
    }
    if (event.key === 'F4') {
      event.preventDefault();
      if (!anyModalOpen && state.cart.lines.length > 0) {
        setNotices([]);
        openPayment();
      }
      return;
    }
    if (event.key === 'F9') {
      event.preventDefault();
      if (!anyModalOpen && state.cart.lines.length > 0) {
        const current = cloneCart(state.cart);
        state.set_held_sales((held) => [...held, current]);
        state.set_cart({ lines: [] });
        setNotices([]);
        state.ok('hold_sale');
        focusSearch();
      }
      return;
    }
    if (event.key === 'Escape') {
      if (showPayment) {
        setShowPayment(false);
      }
      if (showHeld) {
        setShowHeld(false);
      }
      if (showClear) {
        setShowClear(false);
      }
      if (receipt !== null) {
        setReceipt(null);
        focusSearch();
      }
    }
  };

  return (
    <div className="sell-root" onKeyDown={onRootKeyDown}>
      <div className="sell-layout">
        <div className="sell-main">
          <div className="sell-search-row">
            <div className="search-box">
              <span className="search-icon">
                <Icon name="search" size={20} />
              </span>
              <input
                id="sell-search"
                data-testid="sell-search"
                type="text"
                className="search-input"
                placeholder={tr('search_placeholder')}
                value={query}
                autoFocus
                autoComplete="off"
                onChange={(event) => {
                  setQuery(event.target.value);
                  setSelected(0);
                }}
                onKeyDown={(event) => void onSearchKeyDown(event)}
              />
              <span className="search-kbd">F2</span>
            </div>
            <button
              className="btn btn-secondary"
              type="button"
              disabled={heldCount === 0}
              onClick={() => setShowHeld(true)}
            >
              {tr('held_sales')}
              {heldCount > 0 ? (
                <span className="count-pill" dir="ltr">
                  {heldCount}
                </span>
              ) : null}
            </button>
          </div>

          <div className="category-chips">
            <button
              className={category === null ? 'chip active' : 'chip'}
              type="button"
              onClick={() => toggleCategory(null)}
            >
              {tr('all')}
            </button>
            {categories.map((item) => (
              <button
                key={item.id}
                className={category === item.id ? 'chip active' : 'chip'}
                type="button"
                onClick={() => toggleCategory(item.id)}
              >
                {item.name}
                <span className="chip-count" dir="ltr">
                  {item.product_count}
                </span>
              </button>
            ))}
          </div>

          {visibleResults === null ? (
            <Spinner label={tr('loading')} />
          ) : visibleResults.error !== null ? (
            <EmptyState
              title={tr(visibleResults.error.key)}
              hint={visibleResults.error.detail}
              icon="alert-circle"
            />
          ) : visibleResults.items && visibleResults.items.length === 0 ? (
            <EmptyState title={tr('no_products_found')} hint={tr('search_hint')} icon="search" />
          ) : (
            <div className="product-grid">
              {(visibleResults.items ?? []).map((product, index) => {
                const disabled = product.stock_qty <= 0;
                const selectedCard = index === selected;
                const className = disabled
                  ? 'product-card disabled'
                  : selectedCard
                    ? 'product-card selected'
                    : 'product-card';
                const price = product.discount_price_minor ?? product.price_minor;
                return (
                  <button
                    key={product.id}
                    type="button"
                    className={className}
                    disabled={disabled}
                    onClick={() => addProduct(product)}
                  >
                    <div className="product-thumb">
                      {product.image_data_url ? (
                        <img src={product.image_data_url} alt={product.name} />
                      ) : (
                        <img
                          src={logoUrl}
                          alt={product.name}
                          className="product-placeholder-logo"
                        />
                      )}
                      {product.stock_qty <= 0 ? (
                        <span className="stock-badge out">{tr('out_of_stock')}</span>
                      ) : product.is_active && product.stock_qty <= product.reorder_level ? (
                        <span className="stock-badge low">{tr('low_stock')}</span>
                      ) : (
                        <span className="stock-badge" dir="ltr">
                          {product.stock_qty}
                        </span>
                      )}
                    </div>
                    <div className="product-card-body">
                      <strong className="product-name">{product.name}</strong>
                      <span className="product-category muted small">
                        {product.category_name ?? ''}
                      </span>
                      <div className="product-card-foot">
                        <MoneyText minor={price} symbol={symbol} />
                        {product.discount_price_minor !== null ? (
                          <span className="old-price" dir="ltr">
                            {formatMinor(product.price_minor)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <aside className="cart-panel">
          <div className="cart-head">
            <div>
              <h2>{tr('nav.sell')}</h2>
              <span className="muted small">
                {cartQuantity} {tr('quantity')}
              </span>
            </div>
            <div className="row gap-xs">
              <button
                className="icon-btn"
                type="button"
                title={tr('hold_sale')}
                disabled={cartIsEmpty}
                onClick={() => {
                  if (state.cart.lines.length === 0) {
                    return;
                  }
                  const current = cloneCart(state.cart);
                  state.set_held_sales((held) => [...held, current]);
                  state.set_cart({ lines: [] });
                  state.ok('hold_sale');
                  focusSearch();
                }}
              >
                <Icon name="pause" size={16} />
              </button>
              <button
                className="icon-btn danger"
                type="button"
                title={tr('clear_cart')}
                disabled={cartIsEmpty}
                onClick={() => setShowClear(true)}
              >
                <Icon name="trash-2" size={16} />
              </button>
            </div>
          </div>

          {cartIsEmpty ? (
            <EmptyState
              title={tr('cart_empty')}
              hint={tr('cart_empty_hint')}
              icon="shopping-cart"
            />
          ) : (
            <div className="cart-lines">
              {cart.lines.map((line) => (
                <CartRow
                  key={line.product_id}
                  line={line}
                  symbol={symbol}
                  onChange={changeQuantity}
                />
              ))}
            </div>
          )}

          <div className="cart-summary">
            <div className="summary-row">
              <span>{tr('subtotal')}</span>
              <MoneyText minor={priced.gross_subtotal_minor} symbol={symbol} />
            </div>
            {priced.discount_total_minor > 0 ? (
              <div className="summary-row muted">
                <span>{tr('discount')}</span>
                <MoneyText minor={-priced.discount_total_minor} symbol={symbol} />
              </div>
            ) : null}
            {settings.tax_enabled && priced.tax_total_minor > 0 ? (
              <div className="summary-row muted">
                <span>{tr('tax')}</span>
                <MoneyText minor={priced.tax_total_minor} symbol={symbol} />
              </div>
            ) : null}
            <div className="summary-row total">
              <span>{tr('total')}</span>
              <MoneyText minor={priced.total_minor} symbol={symbol} />
            </div>
            <button
              className="btn btn-primary btn-block btn-xl"
              type="button"
              data-testid="pay-btn"
              disabled={cartIsEmpty}
              onClick={openPayment}
            >
              {tr('pay')}
              <span className="kbd-hint">F4</span>
            </button>
          </div>
        </aside>
      </div>

      {showPayment ? (
        <Modal
          title={tr('payment')}
          onClose={() => setShowPayment(false)}
          footer={
            <>
              <button className="btn btn-ghost" type="button" onClick={() => setShowPayment(false)}>
                {tr('cancel')}
              </button>
              <button
                className="btn btn-primary btn-lg"
                type="button"
                disabled={processing}
                onClick={() => void confirmPayment()}
              >
                {processing ? tr('loading') : tr('complete')}
              </button>
            </>
          }
        >
          <div className="payment-body">
            <div className="payment-total">
              <span>{tr('total')}</span>
              <MoneyText minor={payablePreview} symbol={symbol} />
            </div>
            <div className="form-grid">
              <label className="field">
                <span>{tr('offer_discount')}</span>
                <input
                  type="text"
                  inputMode="numeric"
                  lang="en"
                  dir="ltr"
                  value={offerDiscount}
                  onChange={(event) => setOfferDiscount(event.target.value)}
                />
              </label>
              <label className="field">
                <span>{tr('note')}</span>
                <input
                  type="text"
                  value={offerNote}
                  onChange={(event) => setOfferNote(event.target.value)}
                />
              </label>
            </div>
            <div className="segmented">
              <button
                className={paymentMethod === 'cash' ? 'active' : ''}
                type="button"
                onClick={() => setPaymentMethod('cash')}
              >
                {tr('cash')}
              </button>
              <button
                className={paymentMethod === 'card' ? 'active' : ''}
                type="button"
                onClick={() => setPaymentMethod('card')}
              >
                {tr('card')}
              </button>
              <button
                className={paymentMethod === 'credit' ? 'active' : ''}
                type="button"
                onClick={() => setPaymentMethod('credit')}
              >
                {tr('credit')}
              </button>
            </div>

            {paymentMethod === 'cash' ? (
              <>
                <label className="field">
                  <span>{tr('cash_received')}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    className="amount-input"
                    value={cashReceived}
                    onChange={(event) => setCashReceived(event.target.value)}
                  />
                </label>
                <div className="quick-cash">
                  <button
                    className="btn btn-secondary btn-sm"
                    type="button"
                    onClick={() => setCashReceived(formatMinor(payablePreview))}
                  >
                    {tr('amount')}: {formatMinor(payablePreview)}
                  </button>
                  {[5000, 10000, 20000, 50000, 100000].map((denomination) => (
                    <button
                      key={denomination}
                      className="btn btn-secondary btn-sm"
                      type="button"
                      onClick={() => setCashReceived(formatMinor(denomination))}
                    >
                      {formatMinor(denomination)}
                    </button>
                  ))}
                </div>
                <div className="change-row">
                  <span>{tr('change_due')}</span>
                  <MoneyText
                    minor={changeFor(payablePreview, parseAmount(cashReceived) ?? 0)}
                    symbol={symbol}
                  />
                </div>
              </>
            ) : paymentMethod === 'card' ? (
              <p className="muted small">{tr('card_terminal_note')}</p>
            ) : (
              <div className="form-grid">
                <label className="field">
                  <span>{tr('customer')}</span>
                  <select
                    value={creditCustomerId !== null ? String(creditCustomerId) : ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      setCreditCustomerId(value === '' ? null : Number(value));
                      if (value !== '') {
                        setCreditUserId(null);
                        setCreditCustomerName('');
                      }
                    }}
                  >
                    <option value="">—</option>
                    {creditCustomers.map((customer) => (
                      <option key={customer.id} value={customer.id}>
                        {customer.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{tr('system_user')}</span>
                  <select
                    value={creditUserId !== null ? String(creditUserId) : ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      setCreditUserId(value === '' ? null : Number(value));
                      if (value !== '') {
                        setCreditCustomerId(null);
                        setCreditCustomerName('');
                      }
                    }}
                  >
                    <option value="">—</option>
                    {debtorUsers.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{tr('new_customer_name')}</span>
                  <input
                    type="text"
                    value={creditCustomerName}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value.trim() !== '') {
                        setCreditCustomerId(null);
                        setCreditUserId(null);
                      }
                      setCreditCustomerName(value);
                    }}
                  />
                </label>
                <label className="field">
                  <span>{tr('deposit')}</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={creditDeposit}
                    onChange={(event) => {
                      const value = event.target.value;
                      setCreditCashReceived(value);
                      setCreditDeposit(value);
                    }}
                  />
                </label>
                {creditDepositPreview > 0 ? (
                  <>
                    <label className="field">
                      <span>{tr('payment_method')}</span>
                      <select
                        value={creditDepositMethod}
                        onChange={(event) =>
                          setCreditDepositMethod(event.target.value === 'card' ? 'card' : 'cash')
                        }
                      >
                        <option value="cash">{tr('cash')}</option>
                        <option value="card">{tr('card')}</option>
                      </select>
                    </label>
                    {creditDepositMethod === 'cash' ? (
                      <label className="field">
                        <span>{tr('cash_received')}</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          dir="ltr"
                          value={creditCashReceived}
                          onChange={(event) => setCreditCashReceived(event.target.value)}
                        />
                      </label>
                    ) : null}
                  </>
                ) : null}
                <label className="field">
                  <span>{tr('due_date')}</span>
                  <input
                    type="date"
                    dir="ltr"
                    value={creditDue}
                    onChange={(event) => setCreditDue(event.target.value)}
                  />
                </label>
                <label className="field span-2">
                  <span>{tr('note')}</span>
                  <input
                    type="text"
                    value={creditNote}
                    onChange={(event) => setCreditNote(event.target.value)}
                  />
                </label>
                <div className="callout">
                  <div className="summary-row">
                    <span>{tr('total')}</span>
                    <strong dir="ltr">{formatMinor(priced.total_minor)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>{tr('deposit')}</span>
                    <strong dir="ltr">{formatMinor(creditDepositPreview)}</strong>
                  </div>
                  <div className="summary-row">
                    <span>{tr('initial_outstanding')}</span>
                    <strong dir="ltr">{formatMinor(creditRemainingPreview)}</strong>
                  </div>
                </div>
              </div>
            )}

            {notices.length > 0 ? (
              <div className="callout warning">
                <strong>{tr('cart_changed')}</strong>
                <ul>
                  {notices.map((notice, index) => (
                    <li key={index}>{notice}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <FieldError message={paymentError} />
          </div>
        </Modal>
      ) : null}

      {showHeld ? (
        <Modal title={tr('held_sales')} onClose={() => setShowHeld(false)}>
          <div className="stack">
            <p className="warning-note">{tr('held_warning')}</p>
            {state.held_sales.length === 0 ? (
              <EmptyState title={tr('hold_empty')} icon="pause" />
            ) : (
              state.held_sales.map((held, index) => (
                <div key={index} className="held-row">
                  <div>
                    <strong>#{index + 1}</strong>
                    <span className="muted small">
                      {cartTotalQuantity(held)} {tr('quantity')}
                    </span>
                  </div>
                  <div className="row gap-sm">
                    <span className="held-total" dir="ltr">
                      {formatMinor(quote(held, settingsTaxConfig(settings)).total_minor)}
                    </span>
                    <button
                      className="btn btn-secondary btn-sm"
                      type="button"
                      onClick={() => {
                        const current = cloneCart(state.cart);
                        state.set_held_sales((list) => {
                          const next = [...list];
                          next.splice(index, 1);
                          if (current.lines.length > 0) {
                            next.push(current);
                          }
                          return next;
                        });
                        state.set_cart(cloneCart(held));
                        setShowHeld(false);
                        focusSearch();
                      }}
                    >
                      {tr('resume')}
                    </button>
                    <button
                      className="icon-btn danger"
                      type="button"
                      onClick={() => {
                        state.set_held_sales((list) => list.filter((_, i) => i !== index));
                      }}
                    >
                      <Icon name="trash-2" size={16} />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </Modal>
      ) : null}

      {showClear ? (
        <ConfirmDialog
          title={tr('clear_cart')}
          message={tr('are_you_sure')}
          confirmLabel={tr('clear_cart')}
          onConfirm={() => {
            state.set_cart({ lines: [] });
            setNotices([]);
            setShowClear(false);
            focusSearch();
          }}
          onCancel={() => setShowClear(false)}
        />
      ) : null}

      {receipt !== null ? (
        <ReceiptModal
          data={{ kind: 'sale', detail: receipt }}
          onClose={() => {
            setReceipt(null);
            focusSearch();
          }}
        />
      ) : null}
    </div>
  );
}

function CartRow({
  line,
  symbol,
  onChange,
}: {
  line: CartLine;
  symbol: string;
  onChange: (productId: number, quantity: number) => void;
}) {
  const state = useAppState();
  const tr = state.tr;
  const productId = line.product_id;
  const quantity = line.quantity;
  const stockAvailable = line.stock_available;
  let lineTotal = Number(9223372036854775807n);
  {
    const total = BigInt(line.unit_price_minor) * BigInt(line.quantity);
    if (total <= 9223372036854775807n) {
      lineTotal = Number(total);
    }
  }
  const commitQuantity = (raw: string) => {
    const parsed = parseUserInt(raw);
    if (parsed !== null) {
      const clamped = Math.min(Math.max(parsed, 1), Math.max(stockAvailable, 1));
      onChange(productId, clamped);
    }
  };
  return (
    <div className="cart-line">
      <div className="cart-line-info">
        <strong>{line.name}</strong>
        <span className="muted small">
          <MoneyText minor={line.unit_price_minor} symbol={symbol} />
        </span>
      </div>
      <div className="qty-stepper">
        <button
          className="qty-btn"
          type="button"
          aria-label="decrease"
          onClick={() => onChange(productId, Math.max(quantity - 1, 0))}
        >
          <Icon name="minus" size={14} />
        </button>
        <input
          key={quantity}
          className="qty-input"
          type="text"
          inputMode="numeric"
          lang="en"
          dir="ltr"
          defaultValue={quantity}
          onBlur={(event) => commitQuantity(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitQuantity(event.currentTarget.value);
              event.currentTarget.blur();
            }
          }}
        />
        <button
          className="qty-btn"
          type="button"
          aria-label="increase"
          onClick={() => onChange(productId, Math.min(quantity + 1, I64_MAX_NUMBER))}
        >
          <Icon name="plus" size={14} />
        </button>
      </div>
      <div className="cart-line-total">
        <MoneyText minor={lineTotal} symbol={symbol} />
      </div>
      <button
        className="icon-btn danger small"
        type="button"
        aria-label={tr('remove')}
        onClick={() => onChange(productId, 0)}
      >
        <Icon name="trash-2" size={14} />
      </button>
    </div>
  );
}
