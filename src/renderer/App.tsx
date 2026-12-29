/**
 * Port of 7aseb-rs/src/main.rs (App root) + 7aseb-rs/src/routes.rs
 */
import { useEffect, useState, type ReactNode } from 'react';
import { HashRouter, Route, Routes, useParams } from 'react-router-dom';
import { toAppError } from '@shared/domain/errors';
import type { StartupInfo } from '@shared/domain/system';
import { languageCode, languageDirection, t } from '@shared/i18n';
import { invoke } from './api';
import { AppStateProvider, useAppState } from './app/state';
import { ToastHost } from './components/ui';
import { AccountPage } from './views/account';
import { AuditPage } from './views/audit';
import { ChangePasswordForm, ForgotForm, LoginForm, SetupForm } from './views/auth';
import { BackupsPage } from './views/backups';
import { CategoriesPage } from './views/categories';
import { CustomerDetailPage, CustomersPage } from './views/customers';
import { DashboardPage } from './views/dashboard';
import { DebtDetailPage, DebtsPage } from './views/debts';
import { DiagnosticsPage } from './views/diagnostics';
import { InventoryPage } from './views/inventory';
import { ProductFormPage, ProductsPage } from './views/products';
import { ReportsPage } from './views/reports';
import { ReturnsPage } from './views/returns';
import { RoleReviewPage } from './views/role_review';
import { SaleDetailPage, SalesPage } from './views/sales';
import { SellPage } from './views/sell';
import { SettingsPage } from './views/settings';
import { ShiftPage } from './views/shift';
import { AppLayout, AuthLayout, NotFoundPage, RestartGate } from './views/shell';
import { StockAuthorizationPage } from './views/stock_authorization';
import { TreasuryPage } from './views/treasury';
import { UsersPage } from './views/users';

function ProductEditRoute() {
  const params = useParams();
  const id = Number(params.id ?? 0);
  return <ProductFormPage key={params.id} productId={id} />;
}

/** Remount detail pages when the id changes, mirroring Dioxus `key: "{id}"`. */
function KeyedRoute({ children }: { children: (id: string) => ReactNode }) {
  const params = useParams();
  const id = params.id ?? '';
  return <>{children(id)}</>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AuthLayout />}>
        <Route path="/setup" element={<SetupForm />} />
        <Route path="/login" element={<LoginForm />} />
        <Route path="/forgot" element={<ForgotForm />} />
        <Route path="/change-password" element={<ChangePasswordForm />} />
      </Route>
      <Route element={<AppLayout />}>
        <Route path="/" element={<SellPage />} />
        <Route path="/returns" element={<ReturnsPage />} />
        <Route path="/shift" element={<ShiftPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/products/new" element={<ProductFormPage />} />
        <Route path="/products/:id" element={<ProductEditRoute />} />
        <Route path="/categories" element={<CategoriesPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/stock-authorizations" element={<StockAuthorizationPage />} />
        <Route path="/treasury" element={<TreasuryPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route
          path="/sales/:id"
          element={<KeyedRoute>{(id) => <SaleDetailPage key={id} />}</KeyedRoute>}
        />
        <Route path="/customers" element={<CustomersPage />} />
        <Route
          path="/customers/:id"
          element={<KeyedRoute>{(id) => <CustomerDetailPage key={id} />}</KeyedRoute>}
        />
        <Route path="/debts" element={<DebtsPage />} />
        <Route
          path="/debts/:id"
          element={<KeyedRoute>{(id) => <DebtDetailPage key={id} />}</KeyedRoute>}
        />
        <Route path="/users" element={<UsersPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/audit" element={<AuditPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/backups" element={<BackupsPage />} />
        <Route path="/diagnostics" element={<DiagnosticsPage />} />
        <Route path="/role-review" element={<RoleReviewPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

function AppShell() {
  const state = useAppState();
  const lang = state.lang();
  return (
    <div
      className="app-root"
      dir={languageDirection(lang)}
      lang={languageCode(lang)}
      onPointerDown={() => state.touch()}
      onKeyDown={() => state.touch()}
    >
      <RestartGate>
        <HashRouter>
          <AppRoutes />
        </HashRouter>
      </RestartGate>
      <ToastHost />
    </div>
  );
}

export function App() {
  const [startup, setStartup] = useState<StartupInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke('system.startup', null)
      .then((info) => {
        if (!cancelled) {
          setStartup(info);
        }
      })
      .catch((failure) => {
        if (!cancelled) {
          setError(t('ar', toAppError(failure).key));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (error !== null) {
    return (
      <div className="app-root" dir="rtl" lang="ar" data-testid="app-shell">
        <main className="centered-page">
          <section className="empty-state card">
            <p className="field-error" role="alert">
              {error}
            </p>
          </section>
        </main>
      </div>
    );
  }

  if (!startup) {
    return (
      <div className="app-root" dir="rtl" lang="ar" data-testid="app-shell">
        <main className="centered-page">
          <div className="spinner-wrap">
            <span className="spinner" aria-hidden="true" />
            <span className="muted">{t('ar', 'loading')}</span>
          </div>
        </main>
      </div>
    );
  }

  return (
    <AppStateProvider startup={startup}>
      <AppShell />
    </AppStateProvider>
  );
}
