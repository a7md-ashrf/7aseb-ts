/**
 * Port of 7aseb-rs/src/views/shell.rs
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { detectSessionClockJump, nowMs } from '@shared/clock';
import { toAppError } from '@shared/domain/errors';
import { saturatingMulI64, saturatingSubI64, toBigInt } from '@shared/domain/money';
import { APP_VERSION } from '@shared/version';
import logoUrl from '../../../assets/7-logo.png';
import { invoke } from '../api';
import { useAppState } from '../app/state';
import { Sidebar } from '../components/Sidebar';
import { Icon, LanguageToggle, Modal } from '../components/ui';
import { ChangePasswordForm, LoginForm, SetupForm } from './auth';
import { RoleReviewPage } from './role_review';
import { TreasurySetupPage } from './treasury';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function BrandMark({ size, className }: { size: number; className?: string }) {
  const state = useAppState();
  return (
    <div className={`brand-mark large ${className ?? ''}`}>
      <img src={logoUrl} alt={state.tr('app_name')} width={size} height={size} />
    </div>
  );
}

/** Shared card used by the 403 and 404 pages. */
function CenteredEmptyState({
  icon,
  titleKey,
  hintKey,
}: {
  icon: string;
  titleKey: string;
  hintKey: string;
}) {
  const state = useAppState();
  const navigate = useNavigate();
  return (
    <div className="centered-page">
      <div className="empty-state card">
        <div className="empty-icon">
          <Icon name={icon} size={24} />
        </div>
        <h2>{state.tr(titleKey)}</h2>
        <p className="muted">{state.tr(hintKey)}</p>
        <button className="btn btn-primary" type="button" onClick={() => navigate('/')}>
          {state.tr('go_sell')}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Auth layout
// ---------------------------------------------------------------------------

export function AuthSplit({ titleKey, children }: { titleKey: string; children: ReactNode }) {
  const state = useAppState();
  const tr = state.tr;
  return (
    <div className="auth-page">
      <div className="auth-brand">
        <div className="auth-brand-top">
          <div className="brand-lockup">
            <BrandMark size={64} />
            <div>
              <strong>{tr('app_name')}</strong>
              <span>{tr('app_tagline')}</span>
            </div>
          </div>
        </div>
        <div className="auth-brand-body">
          <h1 data-testid="auth-split-title">{tr(titleKey)}</h1>
          <p>{tr('app_tagline')}</p>
          <ul className="auth-points">
            {['auth_point_sell', 'partial_refund', 'backups'].map((key) => (
              <li key={key}>
                <span className="auth-point-icon" aria-hidden="true">
                  <Icon name="check" size={14} />
                </span>
                <span>{tr(key)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="auth-brand-footer">
          <span className="muted small light">{tr('app_name')}</span>
        </div>
      </div>
      <div className="auth-form-side">
        <div className="auth-form-top">
          <LanguageToggle />
        </div>
        <div className="auth-form-wrap">{children}</div>
        <p className="auth-footnote muted small">
          {tr('app_name')} · v{APP_VERSION}
        </p>
      </div>
    </div>
  );
}

export function RestartGate({ children }: { children: ReactNode }) {
  const state = useAppState();
  if (state.restart_required) {
    return <RestartRequired />;
  }
  return <>{children}</>;
}

export function RestartRequired() {
  const state = useAppState();
  const tr = state.tr;
  const quitApp = () => {
    void invoke('system.quit', null).catch(() => undefined);
  };
  return (
    <div data-testid="restart-required">
      <Modal
        title={tr('restore_done')}
        onClose={quitApp}
        footer={
          <button className="btn btn-primary" type="button" onClick={quitApp}>
            {tr('restart_now')}
          </button>
        }
      >
        <p>{tr('restore_requires_restart')}</p>
      </Modal>
    </div>
  );
}

export type AuthRouteName = 'setup' | 'login' | 'forgot' | 'change-password' | 'dashboard';

const AUTH_ROUTE_PATHS: Record<AuthRouteName, string> = {
  setup: '/setup',
  login: '/login',
  forgot: '/forgot',
  'change-password': '/change-password',
  dashboard: '/dashboard',
};

export function authRoutePath(route: AuthRouteName): string {
  return AUTH_ROUTE_PATHS[route];
}

export function authRouteFromPath(pathname: string): AuthRouteName | null {
  for (const [name, path] of Object.entries(AUTH_ROUTE_PATHS) as Array<[AuthRouteName, string]>) {
    if (path === pathname && name !== 'dashboard') {
      return name;
    }
  }
  return null;
}

export function authRouteTarget(
  route: AuthRouteName,
  hasUsers: boolean,
  hasSession: boolean,
  hasPendingUser: boolean,
): AuthRouteName | null {
  if (hasPendingUser) {
    return route !== 'change-password' ? 'change-password' : null;
  }
  if (hasSession) {
    return 'dashboard';
  }
  if (!hasUsers) {
    return route !== 'setup' ? 'setup' : null;
  }
  if (route === 'setup' || route === 'change-password') {
    return 'login';
  }
  return null;
}

export function AuthLayout() {
  const state = useAppState();
  const location = useLocation();
  const navigate = useNavigate();
  const route = authRouteFromPath(location.pathname) ?? 'setup';
  const target = authRouteTarget(
    route,
    state.has_users,
    state.session !== null,
    state.pending_user !== null,
  );

  useEffect(() => {
    if (target) {
      navigate(authRoutePath(target), { replace: true });
    }
  }, [target, navigate]);

  let titleKey = 'setup_title';
  if (state.pending_user !== null || route === 'change-password') {
    titleKey = 'change_password_title';
  } else if (route === 'login' || route === 'forgot') {
    titleKey = 'login_title';
  }

  if (target) {
    return (
      <AuthSplit titleKey={titleKey}>
        <div className="auth-card" />
      </AuthSplit>
    );
  }
  return (
    <AuthSplit titleKey={titleKey}>
      <Outlet />
    </AuthSplit>
  );
}

// ---------------------------------------------------------------------------
// App layout
// ---------------------------------------------------------------------------

export function routeRequiresAdmin(pathname: string): boolean {
  if (
    pathname === '/products/new' ||
    pathname === '/users' ||
    pathname === '/settings' ||
    pathname === '/backups' ||
    pathname === '/treasury' ||
    pathname === '/diagnostics'
  ) {
    return true;
  }
  return /^\/products\/[^/]+$/.test(pathname);
}

/**
 * Auto-lock after inactivity + in-session clock jump auditing
 * (port of the `use_future` loop in shell.rs).
 */
function useAutoLock(): void {
  const state = useAppState();
  const stateRef = useRef(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    let loggedJump: string | null = null;
    const timer = setInterval(() => {
      const current = stateRef.current;
      const now = nowMs();
      const detail = detectSessionClockJump(now);
      if (detail !== null) {
        if (loggedJump !== detail) {
          loggedJump = detail;
          void invoke('system.logClockAnomaly', { detail, now }).catch(() => undefined);
        }
      } else {
        loggedJump = null;
      }
      const minutes = current.settings.auto_lock_minutes;
      const hasSession = current.session !== null;
      const locked = current.locked;
      if (minutes > 0 && hasSession && !locked) {
        // Saturating math: a backwards clock correction must not make idle
        // negative, and a huge restored setting must not overflow.
        const idle = Number(saturatingSubI64(toBigInt(now), toBigInt(current.lastActivity())));
        const limit = Number(saturatingMulI64(toBigInt(minutes), toBigInt(60_000)));
        if (idle >= limit) {
          current.lockScreen();
        }
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, []);
}

export function AppLayout() {
  const state = useAppState();
  const location = useLocation();
  useAutoLock();

  if (state.pending_user !== null) {
    return (
      <AuthSplit titleKey="change_password_title">
        <ChangePasswordForm />
      </AuthSplit>
    );
  }
  if (state.session === null) {
    if (state.has_users) {
      return (
        <AuthSplit titleKey="login_title">
          <LoginForm />
        </AuthSplit>
      );
    }
    return (
      <AuthSplit titleKey="setup_title">
        <SetupForm />
      </AuthSplit>
    );
  }

  if (state.role_review_pending) {
    if (state.isAdmin()) {
      return <RoleReviewPage />;
    }
    return (
      <CenteredEmptyState
        icon="lock"
        titleKey="role_review_title"
        hintKey="role_review_ask_admin"
      />
    );
  }
  if (!state.treasury_initialized) {
    if (state.isAdmin()) {
      return <TreasurySetupPage />;
    }
    return <CenteredEmptyState icon="wallet" titleKey="treasury" hintKey="treasury_ask_admin" />;
  }
  if (routeRequiresAdmin(location.pathname) && !state.isAdmin()) {
    return <CenteredEmptyState icon="lock" titleKey="access_denied" hintKey="access_denied" />;
  }

  const locked = state.locked;
  return (
    <>
      <div className="app-frame" data-testid="app-frame" inert={locked || undefined}>
        <Sidebar />
        <div className="app-main">
          <main className="page">
            <Outlet />
          </main>
        </div>
      </div>
      {locked ? <LockOverlay /> : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Lock screen
// ---------------------------------------------------------------------------

export function LockOverlay() {
  const state = useAppState();
  const tr = state.tr;
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const user = state.user();

  const submit = async () => {
    if (busy) {
      return;
    }
    if (!user) {
      return;
    }
    if (password === '') {
      setError(tr('required'));
      return;
    }
    setBusy(true);
    try {
      await invoke('auth.unlock', { user, password });
      setError(null);
      setPassword('');
      state.set_locked(false);
      state.touch();
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="lock-overlay"
      data-testid="lock-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-title"
    >
      <div className="lock-card">
        <BrandMark size={56} className="lock-mark" />
        <h2 id="lock-title">{tr('lock_title')}</h2>
        {user ? <p className="muted">{user.display_name}</p> : null}
        <p className="muted small">{tr('lock_hint')}</p>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label className="field">
            <span>{tr('password')}</span>
            <input
              type="password"
              dir="ltr"
              value={password}
              disabled={busy}
              autoFocus
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
          <button
            className="btn btn-primary btn-block"
            type="submit"
            data-testid="lock-unlock-btn"
            disabled={busy}
          >
            {tr('unlock')}
          </button>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Error pages
// ---------------------------------------------------------------------------

export function NotFoundPage() {
  return (
    <CenteredEmptyState icon="file-question" titleKey="not_found_title" hintKey="not_found_hint" />
  );
}
