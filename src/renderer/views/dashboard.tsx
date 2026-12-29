/**
 * Port of 7aseb-rs/src/views/dashboard.rs
 */
import { Link } from 'react-router-dom';
import { formatDatetime } from '@shared/clock';
import { formatMinor, saturatingAddI64, toBigInt } from '@shared/domain/money';
import type { Product } from '@shared/domain/product';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import {
  Badge,
  EmptyState,
  Icon,
  MoneyText,
  PageHeader,
  SectionCard,
  Spinner,
  StatCard,
} from '../components/ui';

export function DashboardPage() {
  const state = useAppState();
  const tr = state.tr;
  const symbol = state.settings.currency_symbol;
  const showLowStock = state.settings.low_stock_visible_on_dashboard;

  const statsResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      throw new Error('login_required');
    }
    return invoke('reports.dashboard', { actor });
  }, [state.session]);

  const lowStockResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('catalog.lowStock', { actor, limit: 6 });
  }, [state.session]);

  const data = statsResource.data;
  const lowStockItems = lowStockResource.data;

  return (
    <div className="page-stack">
      <PageHeader
        title={tr('nav.dashboard')}
        subtitle={tr('dashboard_welcome')}
        actions={
          <Link to="/" className="btn btn-primary">
            {tr('go_sell')}
          </Link>
        }
      />

      {statsResource.loading ? (
        <Spinner label={tr('loading')} />
      ) : statsResource.error !== null ? (
        <EmptyState
          title={tr(statsResource.error.key)}
          hint={statsResource.error.detail}
          icon="alert-circle"
        />
      ) : data ? (
        <>
          <div className="stat-grid">
            <StatCard
              label={tr('today_sales')}
              value={`${data.today_sales_count} / ${formatMinor(data.today_gross_minor)}`}
              hint={symbol}
              tone="tone-green"
              icon="trending-up"
            />
            <StatCard
              label={tr('today_net_sales')}
              value={formatMinor(data.today_net_minor)}
              hint={`${tr('tax')}: ${formatMinor(data.today_net_tax_minor)} · ${tr('by_sale_date')}`}
              tone="tone-blue"
              icon="coins"
            />
            <StatCard
              label={tr('today_refunds')}
              value={`${data.today_refunds_count} / ${formatMinor(data.today_refund_total_minor)}`}
              hint={`${symbol} · ${tr('by_refund_date')}`}
              tone="tone-red"
              icon="trending-down"
            />
            <StatCard
              label={tr('debt_outstanding')}
              value={formatMinor(data.total_outstanding_debt_minor)}
              hint={symbol}
              tone="tone-amber"
              icon="wallet"
            />
            <StatCard
              label={tr('today_collections')}
              value={formatMinor(
                Number(
                  saturatingAddI64(
                    toBigInt(data.today_debt_cash_collections_minor),
                    toBigInt(data.today_debt_card_collections_minor),
                  ),
                ),
              )}
              hint={`${symbol} · ${tr('by_payment_date')}`}
              tone="tone-green"
              icon="banknote"
            />
            <StatCard
              label={tr('low_stock_count')}
              value={String(data.low_stock_count)}
              hint={tr('products_count')}
              tone="tone-amber"
              icon="alert-triangle"
            />
            <StatCard
              label={tr('products_count')}
              value={String(data.total_products)}
              hint={`${data.users_count} ${tr('users_count')}`}
              tone="tone-blue"
              icon="package"
            />
          </div>

          <div className="dashboard-grid">
            <SectionCard
              title={tr('active_shift')}
              subtitle={
                data.active_shift
                  ? `${data.active_shift.user_name} · ${formatDatetime(data.active_shift.started_at)}`
                  : null
              }
            >
              {data.active_shift ? (
                <div className="shift-mini">
                  <div className="shift-mini-user">
                    <span className="avatar">{data.active_shift.user_name.charAt(0) || '7'}</span>
                    <div>
                      <strong>{data.active_shift.user_name}</strong>
                      <span className="muted small">
                        {tr('opened_at')} {formatDatetime(data.active_shift.started_at)}
                      </span>
                    </div>
                  </div>
                  <Link to="/shift" className="btn btn-secondary btn-sm">
                    {tr('view_all')}
                  </Link>
                </div>
              ) : (
                <EmptyState
                  title={tr('no_active_shift')}
                  hint={tr('shift_open_hint')}
                  icon="clock"
                />
              )}
            </SectionCard>

            <SectionCard title={tr('quick_actions')}>
              <div className="quick-grid">
                <Link to="/" className="quick-action">
                  <span className="quick-icon">
                    <Icon name="shopping-cart" size={18} />
                  </span>
                  <span>{tr('nav.sell')}</span>
                </Link>
                <Link to="/products" className="quick-action">
                  <span className="quick-icon">
                    <Icon name="package" size={18} />
                  </span>
                  <span>{tr('nav.products')}</span>
                </Link>
                <Link to="/returns" className="quick-action">
                  <span className="quick-icon">
                    <Icon name="rotate-ccw" size={18} />
                  </span>
                  <span>{tr('nav.returns')}</span>
                </Link>
                <Link to="/reports" className="quick-action">
                  <span className="quick-icon">
                    <Icon name="bar-chart-3" size={18} />
                  </span>
                  <span>{tr('nav.reports')}</span>
                </Link>
              </div>
            </SectionCard>
          </div>

          {data.ledger_mismatches.length > 0 ? (
            <div className="callout danger">
              <strong>{tr('ledger_mismatch')}</strong>
              <p className="muted small">{tr('reconcile')}</p>
              <Link to="/inventory" className="btn btn-danger btn-sm">
                {tr('nav.inventory')}
              </Link>
            </div>
          ) : null}

          {showLowStock ? (
            <SectionCard
              title={tr('low_stock_items')}
              actions={
                <Link to="/inventory" className="btn btn-ghost btn-sm">
                  {tr('view_all')}
                </Link>
              }
            >
              {lowStockResource.loading ? (
                <Spinner />
              ) : lowStockResource.error !== null ? (
                <EmptyState title={tr(lowStockResource.error.key)} icon="alert-circle" />
              ) : !lowStockItems || lowStockItems.length === 0 ? (
                <EmptyState title={tr('no_low_stock')} icon="check-circle" />
              ) : (
                <div className="low-stock-list">
                  {lowStockItems.map((product) => (
                    <LowStockRow key={product.id} product={product} symbol={symbol} />
                  ))}
                </div>
              )}
            </SectionCard>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function LowStockRow({ product, symbol }: { product: Product; symbol: string }) {
  const state = useAppState();
  const tr = state.tr;
  const tone = product.stock_qty <= 0 ? 'danger' : 'warning';
  const label = product.stock_qty <= 0 ? tr('out_of_stock') : tr('low_stock');
  let price = product.price_minor;
  if (product.discount_price_minor !== null) {
    price = product.discount_price_minor;
  }
  return (
    <div className="low-stock-row">
      <div>
        <strong>{product.name}</strong>
        <div className="muted small" dir="ltr">
          {product.sku}
        </div>
      </div>
      <div className="row gap-sm">
        <Badge label={label} tone={tone} />
        <span className="stock-pill" dir="ltr">
          {product.stock_qty}
        </span>
        <MoneyText minor={price} symbol={symbol} />
      </div>
    </div>
  );
}
