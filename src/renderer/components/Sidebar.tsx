/**
 * Port of 7aseb-rs/src/components/nav.rs
 */
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import logoUrl from '../../../assets/7-logo.png';
import { useAppState } from '../app/state';
import { Icon } from './Icon';
import { ConfirmDialog, LanguageToggle, PosWatermark } from './ui';

function NavItem({
  route,
  label,
  icon,
  active,
}: {
  route: string;
  label: string;
  icon: string;
  active: boolean;
}) {
  const navigate = useNavigate();
  return (
    <button
      className={active ? 'nav-item active' : 'nav-item'}
      type="button"
      aria-current={active ? 'page' : 'false'}
      onClick={() => navigate(route)}
    >
      <span className="nav-icon" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <span>{label}</span>
    </button>
  );
}

export function Sidebar() {
  const state = useAppState();
  const location = useLocation();
  const navigate = useNavigate();
  const tr = state.tr;
  const user = state.user();
  const isAdmin = state.isAdmin();
  const [showEndShift, setShowEndShift] = useState(false);
  const pathname = location.pathname;

  const productsActive =
    pathname === '/products' ||
    pathname === '/products/new' ||
    /^\/products\/[^/]+$/.test(pathname);
  const salesActive = pathname === '/sales' || /^\/sales\/[^/]+$/.test(pathname);
  const debtsActive = pathname === '/debts' || /^\/debts\/[^/]+$/.test(pathname);
  const customersActive = pathname === '/customers' || /^\/customers\/[^/]+$/.test(pathname);

  const handleLogout = async () => {
    const hasOpenShift = state.session?.shift != null;
    if (hasOpenShift) {
      setShowEndShift(true);
      return;
    }
    try {
      await state.signOut();
      navigate('/login');
    } catch (error) {
      state.failError(error);
    }
  };

  const confirmEndShift = async () => {
    setShowEndShift(false);
    try {
      await state.signOut();
      state.ok('shift_ended');
      navigate('/login');
    } catch (error) {
      state.failError(error);
    }
  };

  return (
    <>
      <aside className="sidebar" aria-label="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark">
            <img src={logoUrl} alt="7aseb" width={40} height={40} />
          </div>
          <div>
            <strong>{tr('app_name')}</strong>
            <span>{state.settings.store_name}</span>
          </div>
        </div>
        <PosWatermark />
        <nav className="sidebar-nav">
          <p className="nav-group-label">{tr('nav.selling')}</p>
          <NavItem
            route="/"
            label={tr('nav.sell')}
            icon="shopping-cart"
            active={pathname === '/'}
          />
          <NavItem
            route="/returns"
            label={tr('nav.returns')}
            icon="rotate-ccw"
            active={pathname === '/returns'}
          />
          <NavItem
            route="/shift"
            label={tr('nav.shift')}
            icon="clock"
            active={pathname === '/shift'}
          />

          <p className="nav-group-label">{tr('nav.catalog')}</p>
          <NavItem
            route="/products"
            label={tr('nav.products')}
            icon="package"
            active={productsActive}
          />
          <NavItem
            route="/categories"
            label={tr('nav.categories')}
            icon="tags"
            active={pathname === '/categories'}
          />
          <NavItem
            route="/inventory"
            label={tr('nav.inventory')}
            icon="boxes"
            active={pathname === '/inventory'}
          />
          <NavItem
            route="/stock-authorizations"
            label={tr('stock_authorizations')}
            icon="key-round"
            active={pathname === '/stock-authorizations'}
          />

          <p className="nav-group-label">{tr('nav.inventory_group')}</p>
          <NavItem route="/sales" label={tr('nav.sales')} icon="receipt" active={salesActive} />
          <NavItem route="/debts" label={tr('debts')} icon="wallet" active={debtsActive} />
          <NavItem
            route="/customers"
            label={tr('debt_customers')}
            icon="users"
            active={customersActive}
          />
          <NavItem
            route="/reports"
            label={tr('nav.reports')}
            icon="bar-chart-3"
            active={pathname === '/reports'}
          />

          <p className="nav-group-label">{tr('nav.administration')}</p>
          <NavItem
            route="/dashboard"
            label={tr('nav.dashboard')}
            icon="layout-dashboard"
            active={pathname === '/dashboard'}
          />
          {isAdmin ? (
            <>
              <NavItem
                route="/users"
                label={tr('nav.users')}
                icon="users"
                active={pathname === '/users'}
              />
              <NavItem
                route="/treasury"
                label={tr('treasury')}
                icon="wallet"
                active={pathname === '/treasury'}
              />
              <NavItem
                route="/settings"
                label={tr('nav.settings')}
                icon="settings"
                active={pathname === '/settings'}
              />
              <NavItem
                route="/backups"
                label={tr('nav.backups')}
                icon="database-backup"
                active={pathname === '/backups'}
              />
              <NavItem
                route="/diagnostics"
                label={tr('nav.diagnostics')}
                icon="activity"
                active={pathname === '/diagnostics'}
              />
            </>
          ) : null}
          <NavItem
            route="/audit"
            label={tr('nav.audit')}
            icon="clipboard-list"
            active={pathname === '/audit'}
          />
          <NavItem
            route="/account"
            label={tr('nav.account')}
            icon="user-cog"
            active={pathname === '/account'}
          />
        </nav>
        <div className="sidebar-footer">
          {user ? (
            <div className="sidebar-user">
              <div className="avatar">{user.display_name.charAt(0) || '7'}</div>
              <div>
                <strong>{user.display_name}</strong>
                <span className="muted small" dir="ltr">
                  @{user.username}
                </span>
              </div>
            </div>
          ) : null}
          <div className="sidebar-actions">
            <LanguageToggle compact />
            <button
              className="icon-btn light"
              type="button"
              aria-label={tr('lock')}
              onClick={() => state.lockScreen()}
            >
              <Icon name="lock" size={16} />
            </button>
            <button
              className="icon-btn light"
              type="button"
              aria-label={tr('logout')}
              onClick={() => void handleLogout()}
            >
              <Icon name="log-out" size={16} />
            </button>
          </div>
        </div>
      </aside>

      {showEndShift ? (
        <ConfirmDialog
          title={tr('end_shift')}
          message={tr('close_shift_confirm')}
          confirmLabel={tr('end_shift')}
          danger
          onConfirm={() => void confirmEndShift()}
          onCancel={() => setShowEndShift(false)}
        />
      ) : null}
    </>
  );
}
