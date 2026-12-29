/**
 * Port of 7aseb-rs/src/views/products.rs
 */
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toAppError } from '@shared/domain/errors';
import { formatMinor, parseAmount } from '@shared/domain/money';
import {
  effectivePriceMinor,
  isLowStock,
  type Category,
  type Product,
} from '@shared/domain/product';
import { parseUserInt } from '@shared/domain/text';
import logoUrl from '../../../assets/7-logo.png';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  FieldError,
  Icon,
  Modal,
  MoneyText,
  PageHeader,
  Spinner,
} from '../components/ui';

interface Draft {
  name: string;
  sku: string;
  barcode: string;
  description: string;
  category_id: number | null;
  price: string;
  discount: string;
  cost: string;
  reorder: string;
  initial_stock: string;
  is_active: boolean;
}

function newDraft(): Draft {
  return {
    name: '',
    sku: '',
    barcode: '',
    description: '',
    category_id: null,
    price: '',
    discount: '',
    cost: '',
    reorder: '',
    initial_stock: '',
    is_active: true,
  };
}

function draftFromProduct(product: Product): Draft {
  return {
    name: product.name,
    sku: product.sku,
    barcode: product.barcode ?? '',
    description: product.description,
    category_id: product.category_id,
    price: formatMinor(product.price_minor),
    discount:
      product.discount_price_minor !== null ? formatMinor(product.discount_price_minor) : '',
    cost: formatMinor(product.cost_minor),
    reorder: String(product.reorder_level),
    initial_stock: String(product.stock_qty),
    is_active: product.is_active,
  };
}

export function parseRequiredAmount(value: string): number {
  const amount = parseAmount(value);
  if (amount === null) {
    throw new Error('error.invalid_amount');
  }
  if (amount <= 0) {
    throw new Error('error.price_positive');
  }
  return amount;
}

export function parseOptionalAmount(value: string): number | null {
  if (value.trim() === '') {
    return null;
  }
  const amount = parseAmount(value);
  if (amount === null) {
    throw new Error('error.invalid_amount');
  }
  if (amount <= 0) {
    throw new Error('error.discount_invalid');
  }
  return amount;
}

/**
 * Cost parsing (AUD-02): empty -> null, explicit "0" -> 0.
 * `cost_minor` allows zero; `parseOptionalAmount` is for discounts (> 0).
 */
export function parseOptionalNonNegativeAmount(value: string): number | null {
  if (value.trim() === '') {
    return null;
  }
  const amount = parseAmount(value);
  if (amount === null) {
    throw new Error('error.invalid_amount');
  }
  if (amount < 0) {
    throw new Error('error.negative_value');
  }
  return amount;
}

export function parseNonNegativeInt(value: string): number {
  if (value.trim() === '') {
    return 0;
  }
  const parsed = parseUserInt(value);
  if (parsed === null || parsed < 0) {
    throw new Error('error.negative_value');
  }
  return parsed;
}

function errorKeyOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function ProductsPage() {
  const state = useAppState();
  const tr = state.tr;
  const symbol = state.settings.currency_symbol;
  const isAdmin = state.isAdmin();

  const [queryInput, setQueryInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<number | null>(null);
  const [onlyActive, setOnlyActive] = useState(false);
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [tick, setTick] = useState(0);
  const [deactivateTarget, setDeactivateTarget] = useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const categoriesResource = useAsyncResource(
    () => invoke('catalog.listCategories', { include_inactive: true }),
    [],
  );
  const categories: Category[] = categoriesResource.data ?? [];

  const productsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('catalog.listProducts', {
      actor,
      filter: {
        query: appliedQuery,
        category_id: categoryFilter,
        only_active: onlyActive,
        low_stock: lowStockOnly,
        limit: 200,
        offset: 0,
      },
    });
  }, [appliedQuery, categoryFilter, onlyActive, lowStockOnly, tick, state.session]);

  const applySearch = () => {
    setAppliedQuery(queryInput.trim());
    setTick((value) => value + 1);
  };

  const toggleActive = async () => {
    const actor = state.actor();
    if (!actor || !deactivateTarget) {
      return;
    }
    const product = deactivateTarget;
    try {
      await invoke('catalog.setProductActive', {
        actor,
        id: product.id,
        active: !product.is_active,
      });
      setDeactivateTarget(null);
      setError(null);
      state.ok(product.is_active ? 'product_deactivated' : 'product_activated');
      productsResource.refresh();
    } catch (failure) {
      setDeactivateTarget(null);
      setError(tr(toAppError(failure).key));
    }
  };

  const confirmDelete = async () => {
    const actor = state.actor();
    if (!actor || !deleteTarget) {
      return;
    }
    try {
      await invoke('catalog.deleteProduct', {
        actor,
        current_password: deletePassword,
        product_id: deleteTarget.id,
        reason: 'Deleted by administrator',
      });
      setDeleteTarget(null);
      setDeletePassword('');
      setDeleteError(null);
      state.ok('deleted_product');
      productsResource.refresh();
    } catch (failure) {
      setDeleteError(tr(toAppError(failure).key));
    }
  };

  const items = productsResource.data;

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('nav.products')}
          subtitle={tr('products_total')}
          actions={
            isAdmin ? (
              <Link to="/products/new" className="btn btn-primary">
                {tr('new_product')}
              </Link>
            ) : undefined
          }
        />

        <section className="card filter-bar">
          <div className="row gap-sm wrap">
            <label className="field grow">
              <span>{tr('search')}</span>
              <input
                type="text"
                placeholder={tr('search_products')}
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    applySearch();
                  }
                }}
              />
            </label>
            <button className="btn btn-primary" type="button" onClick={applySearch}>
              {tr('search')}
            </button>
          </div>
          <div className="row gap-md wrap filter-toggles">
            <label className="field">
              <span>{tr('category')}</span>
              <select
                value={categoryFilter !== null ? String(categoryFilter) : ''}
                onChange={(event) => {
                  const value = event.target.value;
                  const parsed = parseUserInt(value);
                  setCategoryFilter(parsed === null ? null : parsed);
                }}
              >
                <option value="">{tr('all_categories')}</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={onlyActive}
                onChange={(event) => setOnlyActive(event.target.checked)}
              />
              <span>{tr('active_only')}</span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={lowStockOnly}
                onChange={(event) => setLowStockOnly(event.target.checked)}
              />
              <span>{tr('low_stock_only')}</span>
            </label>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => {
                setQueryInput('');
                setAppliedQuery('');
                setCategoryFilter(null);
                setOnlyActive(false);
                setLowStockOnly(false);
                setTick((value) => value + 1);
              }}
            >
              {tr('clear_filters')}
            </button>
          </div>
          <FieldError message={error} />
        </section>

        {productsResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : productsResource.error !== null ? (
          <EmptyState
            title={tr(productsResource.error.key)}
            hint={productsResource.error.detail}
            icon="alert-circle"
          />
        ) : !items || items.length === 0 ? (
          <EmptyState title={tr('no_products_found')} hint={tr('new_product')} icon="package" />
        ) : (
          <div className="table-wrap">
            <table className="data-table products-table">
              <thead>
                <tr>
                  <th>{tr('product_name')}</th>
                  <th>{tr('sku')}</th>
                  <th>{tr('category')}</th>
                  <th>{tr('price')}</th>
                  <th>{tr('cost')}</th>
                  <th>{tr('stock')}</th>
                  <th>{tr('status')}</th>
                  <th>{tr('actions')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((product) => {
                  let stockClass = 'stock-pill';
                  if (product.stock_qty <= 0) {
                    stockClass = 'stock-pill out';
                  } else if (isLowStock(product)) {
                    stockClass = 'stock-pill low';
                  }
                  return (
                    <tr key={product.id} className={product.is_active ? '' : 'row-inactive'}>
                      <td>
                        <div className="product-cell">
                          <div className="product-thumb small">
                            {product.image_data_url ? (
                              <img src={product.image_data_url} alt={product.name} />
                            ) : (
                              <img
                                src={logoUrl}
                                alt={product.name}
                                className="product-placeholder-logo"
                              />
                            )}
                          </div>
                          <div>
                            <strong>{product.name}</strong>
                            {product.barcode ? (
                              <div className="muted small" dir="ltr">
                                {product.barcode}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td dir="ltr">{product.sku}</td>
                      <td>{product.category_name ?? '—'}</td>
                      <td>
                        {product.discount_price_minor !== null ? (
                          <>
                            <div>
                              <MoneyText minor={effectivePriceMinor(product)} symbol={symbol} />
                            </div>
                            <div className="muted small old-price" dir="ltr">
                              {formatMinor(product.price_minor)}
                            </div>
                          </>
                        ) : (
                          <MoneyText minor={product.price_minor} symbol={symbol} />
                        )}
                      </td>
                      <td dir="ltr">{formatMinor(product.cost_minor)}</td>
                      <td>
                        <span className={stockClass} dir="ltr">
                          {product.stock_qty}
                        </span>
                        <div className="muted small">
                          {tr('reorder_level')}: {product.reorder_level}
                        </div>
                      </td>
                      <td>
                        {product.is_active ? (
                          <Badge label={tr('active')} tone="success" />
                        ) : (
                          <Badge label={tr('inactive')} tone="neutral" />
                        )}
                      </td>
                      <td>
                        <div className="row gap-xs">
                          {isAdmin ? (
                            <>
                              <Link to={`/products/${product.id}`} className="btn btn-ghost btn-sm">
                                <Icon name="pencil" size={14} />
                                {tr('edit')}
                              </Link>
                              <button
                                className={
                                  product.is_active
                                    ? 'btn btn-ghost btn-sm danger-text'
                                    : 'btn btn-ghost btn-sm'
                                }
                                type="button"
                                onClick={() => setDeactivateTarget(product)}
                              >
                                {product.is_active ? tr('deactivate') : tr('activate')}
                              </button>
                              <button
                                className="btn btn-ghost btn-sm danger-text"
                                type="button"
                                onClick={() => {
                                  setDeletePassword('');
                                  setDeleteError(null);
                                  setDeleteTarget(product);
                                }}
                              >
                                {tr('product_delete')}
                              </button>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {deactivateTarget !== null ? (
        <ConfirmDialog
          title={deactivateTarget.is_active ? tr('deactivate') : tr('activate')}
          message={deactivateTarget.is_active ? tr('confirm_deactivate') : tr('are_you_sure')}
          confirmLabel={deactivateTarget.is_active ? tr('deactivate') : tr('activate')}
          danger={deactivateTarget.is_active}
          onConfirm={() => void toggleActive()}
          onCancel={() => setDeactivateTarget(null)}
        />
      ) : null}

      {deleteTarget !== null ? (
        <Modal title={tr('product_delete')} onClose={() => setDeleteTarget(null)}>
          <div className="page-stack">
            <p>
              {deleteTarget.name} ({deleteTarget.sku})
            </p>
            <div className="callout warning">{tr('product_delete_warning')}</div>
            <label className="field">
              <span>{tr('current_password')}</span>
              <input
                type="password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
              />
            </label>
            <FieldError message={deleteError} />
            <div className="row gap-sm">
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => setDeleteTarget(null)}
              >
                {tr('cancel')}
              </button>
              <button className="btn btn-danger" type="button" onClick={() => void confirmDelete()}>
                {tr('product_delete')}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Product form
// ---------------------------------------------------------------------------

export function ProductFormPage({ productId = null }: { productId?: number | null }) {
  const state = useAppState();
  const tr = state.tr;

  const existingResource = useAsyncResource<{
    ok: boolean;
    product: Product | null;
    errorKey: string | null;
  }>(async () => {
    if (productId === null) {
      return { ok: true, product: null, errorKey: null };
    }
    try {
      const product = await invoke('catalog.findProduct', { id: productId });
      return { ok: true, product, errorKey: null };
    } catch (failure) {
      return { ok: false, product: null, errorKey: toAppError(failure).key };
    }
  }, [productId]);

  const categoriesResource = useAsyncResource(
    () => invoke('catalog.listCategories', { include_inactive: true }),
    [],
  );

  if (existingResource.loading || categoriesResource.loading) {
    return <Spinner label={tr('loading')} />;
  }
  const existingResult = existingResource.data;
  if (existingResult && !existingResult.ok && existingResult.errorKey) {
    return (
      <EmptyState
        title={tr(existingResult.errorKey)}
        hint={tr('error.product_missing')}
        icon="alert-circle"
      />
    );
  }
  const existing = existingResult?.product ?? null;
  const allCategories = categoriesResource.data ?? [];
  const categories = allCategories.filter(
    (category) => category.is_active || category.id === (existing ? existing.category_id : null),
  );

  return (
    <ProductForm
      key={productId === null ? 'new' : `edit-${productId}`}
      productId={productId}
      existing={existing}
      categories={categories}
    />
  );
}

function ProductForm({
  productId,
  existing,
  categories,
}: {
  productId: number | null;
  existing: Product | null;
  categories: Category[];
}) {
  const state = useAppState();
  const navigate = useNavigate();
  const tr = state.tr;
  const symbol = state.settings.currency_symbol;

  const [draft, setDraft] = useState<Draft>(() =>
    existing ? draftFromProduct(existing) : newDraft(),
  );
  const [imageBytesBase64, setImageBytesBase64] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(existing?.image_data_url ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [payExternal, setPayExternal] = useState(false);

  const updateDraft = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((previous) => ({ ...previous, [key]: value }));
  };

  let initialStockPreview = 0;
  try {
    initialStockPreview = parseNonNegativeInt(draft.initial_stock);
  } catch {
    initialStockPreview = 0;
  }
  let costPreview = 0;
  try {
    costPreview = parseOptionalNonNegativeAmount(draft.cost) ?? 0;
  } catch {
    costPreview = 0;
  }
  const initialCostTotal = Number(
    (() => {
      const product = BigInt(initialStockPreview) * BigInt(costPreview);
      return product > 9223372036854775807n ? 9223372036854775807n : product;
    })(),
  );

  const selectImage = async () => {
    try {
      const picked = await invoke('dialog.pickImage', null);
      if (picked === null) {
        return;
      }
      setImagePreview(picked.data_url);
      setImageBytesBase64(picked.bytes_base64);
      setError(null);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const generateSku = async () => {
    try {
      const sku = await invoke('catalog.nextSku', null);
      updateDraft('sku', sku);
    } catch {
      // Mirrors Rust: ignore failure when generating a suggested SKU.
    }
  };

  const save = async () => {
    if (busy) {
      return;
    }
    setError(null);
    const actor = state.actor();
    if (!actor) {
      return;
    }

    let priceMinor: number;
    let discountMinor: number | null;
    let costMinor: number;
    let reorderLevel: number;
    let initialStock: number;
    try {
      priceMinor = parseRequiredAmount(draft.price);
    } catch (failure) {
      setError(tr(errorKeyOf(failure)));
      return;
    }
    try {
      discountMinor = parseOptionalAmount(draft.discount);
    } catch (failure) {
      setError(tr(errorKeyOf(failure)));
      return;
    }
    try {
      costMinor = parseOptionalNonNegativeAmount(draft.cost) ?? 0;
    } catch (failure) {
      setError(tr(errorKeyOf(failure)));
      return;
    }
    try {
      reorderLevel = parseNonNegativeInt(draft.reorder);
    } catch (failure) {
      setError(tr(errorKeyOf(failure)));
      return;
    }
    try {
      initialStock = parseNonNegativeInt(draft.initial_stock);
    } catch (failure) {
      setError(tr(errorKeyOf(failure)));
      return;
    }

    const initialPayments: Array<{ source_kind: 'external' | 'pos_cash'; amount_minor: number }> =
      [];
    if (productId === null && initialStock > 0 && costMinor > 0) {
      const totalBig = BigInt(initialStock) * BigInt(costMinor);
      if (totalBig > 9223372036854775807n) {
        setError(tr('error.numeric_overflow'));
        return;
      }
      initialPayments.push({
        source_kind: payExternal ? 'external' : 'pos_cash',
        amount_minor: Number(totalBig),
      });
    }

    setBusy(true);
    if (productId !== null) {
      const edit = {
        sku: draft.sku,
        barcode: draft.barcode.trim() === '' ? null : draft.barcode,
        name: draft.name,
        description: draft.description,
        category_id: draft.category_id,
        price_minor: priceMinor,
        discount_price_minor: discountMinor,
        cost_minor: costMinor,
        reorder_level: reorderLevel,
        is_active: draft.is_active,
      };
      try {
        await invoke('catalog.updateProduct', { actor, id: productId, edit });
        if (imageBytesBase64 !== null) {
          await invoke('catalog.setProductImage', {
            actor,
            id: productId,
            bytes_base64: imageBytesBase64,
          });
        }
        setBusy(false);
        state.ok('product_saved');
        navigate('/products');
      } catch (failure) {
        setBusy(false);
        setError(tr(toAppError(failure).key));
      }
    } else {
      const newProduct = {
        sku: draft.sku.trim() === '' ? null : draft.sku,
        barcode: draft.barcode.trim() === '' ? null : draft.barcode,
        name: draft.name,
        description: draft.description,
        category_id: draft.category_id,
        price_minor: priceMinor,
        discount_price_minor: discountMinor,
        cost_minor: costMinor,
        initial_stock: initialStock,
        reorder_level: reorderLevel,
        is_active: draft.is_active,
      };
      try {
        const created =
          initialStock > 0 && costMinor > 0
            ? await invoke('catalog.createProductFunded', {
                actor,
                new_product: newProduct,
                payments: initialPayments,
              })
            : await invoke('catalog.createProduct', { actor, new_product: newProduct });
        let imageFailed = false;
        if (imageBytesBase64 !== null) {
          try {
            await invoke('catalog.setProductImage', {
              actor,
              id: created.id,
              bytes_base64: imageBytesBase64,
            });
          } catch {
            imageFailed = true;
          }
        }
        setBusy(false);
        if (imageFailed) {
          state.fail('error.image_save');
        } else {
          state.ok('product_saved');
        }
        navigate('/products');
      } catch (failure) {
        setBusy(false);
        setError(tr(toAppError(failure).key));
      }
    }
  };

  const title = existing !== null ? tr('edit_product') : tr('new_product');

  return (
    <div className="page-stack">
      <PageHeader
        title={title}
        subtitle={existing !== null ? tr('product_detail') : tr('new_product')}
        actions={
          <Link to="/products" className="btn btn-ghost">
            {tr('back')}
          </Link>
        }
      />

      <div className="product-form-layout">
        <section className="card form-card">
          <div className="form-grid">
            <label className="field span-2">
              <span>{tr('product_name')} *</span>
              <input
                type="text"
                value={draft.name}
                onChange={(event) => updateDraft('name', event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('sku')}</span>
              <div className="input-with-button">
                <input
                  type="text"
                  dir="ltr"
                  value={draft.sku}
                  placeholder={tr('generate_sku')}
                  onChange={(event) => updateDraft('sku', event.target.value)}
                />
                <button
                  className="btn btn-secondary btn-sm"
                  type="button"
                  onClick={() => void generateSku()}
                >
                  {tr('generate_sku')}
                </button>
              </div>
            </label>
            <label className="field">
              <span>{tr('barcode')}</span>
              <input
                type="text"
                dir="ltr"
                value={draft.barcode}
                onChange={(event) => updateDraft('barcode', event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('category')}</span>
              <select
                value={draft.category_id !== null ? String(draft.category_id) : ''}
                onChange={(event) => {
                  const parsed = parseUserInt(event.target.value);
                  updateDraft('category_id', parsed === null ? null : parsed);
                }}
              >
                <option value="">{tr('no_data')}</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field span-2">
              <span>{tr('description')}</span>
              <textarea
                rows={3}
                value={draft.description}
                onChange={(event) => updateDraft('description', event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('price')} *</span>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={draft.price}
                onChange={(event) => updateDraft('price', event.target.value)}
              />
              <span className="hint">{tr('price_hint')}</span>
            </label>
            <label className="field">
              <span>{tr('discount_price')}</span>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={draft.discount}
                onChange={(event) => updateDraft('discount', event.target.value)}
              />
              <span className="hint">{tr('discount_hint')}</span>
            </label>
            <label className="field">
              <span>{tr('cost')}</span>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={draft.cost}
                onChange={(event) => updateDraft('cost', event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('reorder_level')}</span>
              <input
                type="number"
                min="0"
                dir="ltr"
                value={draft.reorder}
                onChange={(event) => updateDraft('reorder', event.target.value)}
              />
              <span className="hint">{tr('reorder_hint')}</span>
            </label>
            {productId === null ? (
              <>
                <label className="field">
                  <span>{tr('initial_stock')}</span>
                  <input
                    type="number"
                    min="0"
                    dir="ltr"
                    value={draft.initial_stock}
                    onChange={(event) => updateDraft('initial_stock', event.target.value)}
                  />
                  <span className="hint">{tr('initial_stock_hint')}</span>
                </label>
                {initialCostTotal > 0 ? (
                  <div className="span-2 form-grid">
                    <div className="span-2 summary-row">
                      <span>{tr('initial_stock_cost')}</span>
                      <strong dir="ltr">
                        {formatMinor(initialCostTotal)} {symbol}
                      </strong>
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
                ) : null}
              </>
            ) : null}
            <label className="check-row span-2">
              <input
                type="checkbox"
                checked={draft.is_active}
                onChange={(event) => updateDraft('is_active', event.target.checked)}
              />
              <span>{tr('active')}</span>
            </label>
          </div>
          <FieldError message={error} />
          <div className="form-actions">
            <Link to="/products" className="btn btn-ghost">
              {tr('cancel')}
            </Link>
            <button
              className="btn btn-primary btn-lg"
              type="button"
              disabled={busy}
              onClick={() => void save()}
            >
              {busy ? tr('loading') : tr('save')}
            </button>
          </div>
        </section>

        <section className="card image-card">
          <h2>{tr('image')}</h2>
          <div className="image-drop">
            {imagePreview ? (
              <img src={imagePreview} alt={tr('image')} />
            ) : (
              <div className="image-placeholder">
                <img src={logoUrl} alt={tr('image')} className="product-placeholder-logo large" />
                <span className="muted small">{tr('no_image')}</span>
              </div>
            )}
          </div>
          <button
            className="btn btn-secondary btn-block"
            type="button"
            onClick={() => void selectImage()}
          >
            {tr('upload_image')}
          </button>
          <p className="muted small">{tr('image_hint')}</p>
          {existing !== null ? (
            <div className="image-meta">
              <div className="summary-row">
                <span>{tr('stock')}</span>
                <strong dir="ltr">{existing.stock_qty}</strong>
              </div>
              <div className="summary-row">
                <span>{tr('price')}</span>
                <strong dir="ltr">
                  {formatMinor(existing.price_minor)} {symbol}
                </strong>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
