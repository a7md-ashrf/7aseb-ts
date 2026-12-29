/**
 * Port of 7aseb-rs/src/app.rs (AppState)
 *
 * React context equivalent of the Dioxus signals. Fields mirror the Rust
 * struct names; `set_<field>` setters mirror `.set(...)` on signals.
 */
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { nowMs } from '@shared/clock';
import { toAppError, type AppError } from '@shared/domain/errors';
import type { Cart } from '@shared/domain/sale';
import { cartDefault } from '@shared/domain/sale';
import type { Settings } from '@shared/domain/settings';
import { END_REASON_LOGOUT } from '@shared/domain/shift';
import type { StartupInfo } from '@shared/domain/system';
import type { Actor, Session, User } from '@shared/domain/user';
import { languageFromCode, t, type Language } from '@shared/i18n';
import { invoke } from '../api';

export type ToastKind = 'success' | 'error';

export interface Toast {
  /** Monotonic id so a repeated identical toast gets its own dismiss timer. */
  id: number;
  kind: ToastKind;
  key: string;
  detail: string | null;
}

/** How long a toast stays visible before auto-dismissing (milliseconds). */
export const TOAST_TTL_MS = 4_000;

export interface AppStateProviderOverrides {
  has_users?: boolean;
  role_review_pending?: boolean;
  treasury_initialized?: boolean;
  settings?: Settings;
  session?: Session | null;
  pending_user?: User | null;
  locked?: boolean;
  restart_required?: boolean;
}

export interface AppState {
  has_users: boolean;
  set_has_users: Dispatch<SetStateAction<boolean>>;
  role_review_pending: boolean;
  set_role_review_pending: Dispatch<SetStateAction<boolean>>;
  treasury_initialized: boolean;
  set_treasury_initialized: Dispatch<SetStateAction<boolean>>;
  settings: Settings;
  set_settings: Dispatch<SetStateAction<Settings>>;
  language: Language;
  session: Session | null;
  set_session: Dispatch<SetStateAction<Session | null>>;
  pending_user: User | null;
  set_pending_user: Dispatch<SetStateAction<User | null>>;
  locked: boolean;
  set_locked: Dispatch<SetStateAction<boolean>>;
  restart_required: boolean;
  set_restart_required: Dispatch<SetStateAction<boolean>>;
  toast: Toast | null;
  set_toast: Dispatch<SetStateAction<Toast | null>>;
  cart: Cart;
  set_cart: Dispatch<SetStateAction<Cart>>;
  held_sales: Cart[];
  set_held_sales: Dispatch<SetStateAction<Cart[]>>;

  lang: () => Language;
  tr: (key: string) => string;
  user: () => User | null;
  isAdmin: () => boolean;
  actor: () => Actor | null;
  touch: () => void;
  lastActivity: () => number;
  /** Lock the screen and record a `"lock"` auth event for the signed-in user. */
  lockScreen: () => void;
  /** Clear in-memory session state without touching the database. */
  clearSession: () => void;
  ok: (key: string) => void;
  fail: (key: string) => void;
  failError: (error: AppError | unknown) => void;
  reloadSettings: () => Promise<void>;
  setLanguage: (language: Language) => Promise<void>;
  signOut: () => Promise<void>;
}

const AppStateContext = createContext<AppState | null>(null);

export interface AppStateProviderProps {
  startup: StartupInfo;
  overrides?: AppStateProviderOverrides;
  children: ReactNode;
}

export function AppStateProvider({ startup, overrides, children }: AppStateProviderProps) {
  const initialSettings = overrides?.settings ?? startup.settings;
  const [hasUsers, setHasUsers] = useState(overrides?.has_users ?? startup.has_users);
  const [roleReviewPending, setRoleReviewPending] = useState(
    overrides?.role_review_pending ?? startup.role_review_pending,
  );
  const [treasuryInitialized, setTreasuryInitialized] = useState(
    overrides?.treasury_initialized ?? startup.treasury_initialized,
  );
  const [settings, setSettings] = useState<Settings>(initialSettings);
  const [language, setLanguageState] = useState<Language>(
    languageFromCode(initialSettings.language),
  );
  const [session, setSession] = useState<Session | null>(overrides?.session ?? null);
  const [pendingUser, setPendingUser] = useState<User | null>(overrides?.pending_user ?? null);
  const [locked, setLocked] = useState(overrides?.locked ?? false);
  const [restartRequired, setRestartRequired] = useState(overrides?.restart_required ?? false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [cart, setCart] = useState<Cart>(() => cartDefault());
  const [heldSales, setHeldSales] = useState<Cart[]>([]);
  const toastSeq = useRef(0);
  const lastActivity = useRef(nowMs());

  // Auto-dismiss: a timer starts whenever a new toast appears and restarts
  // whenever the toast changes. Identity is the monotonic id, not the content.
  useEffect(() => {
    if (!toast) {
      return;
    }
    const id = toast.id;
    const timer = setTimeout(() => {
      setToast((current) => (current && current.id === id ? null : current));
    }, TOAST_TTL_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const touch = () => {
    lastActivity.current = nowMs();
  };

  const pushToast = (kind: ToastKind, key: string, detail: string | null) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, kind, key, detail });
  };

  const ok = (key: string) => pushToast('success', key, null);
  const fail = (key: string) => pushToast('error', key, null);
  const failError = (error: AppError | unknown) => {
    const failure = toAppError(error);
    pushToast('error', failure.key, failure.detail);
  };

  const user = (): User | null => (session ? session.user : null);
  const isAdmin = (): boolean => {
    const current = user();
    return current !== null && current.role === 'admin';
  };
  const actor = (): Actor | null =>
    session
      ? { user_id: session.user.id, shift_id: session.shift ? session.shift.id : null }
      : null;

  const clearSession = () => {
    setSession(null);
    setPendingUser(null);
    setLocked(false);
    setCart(cartDefault());
    setHeldSales([]);
  };

  const lockScreen = () => {
    setLocked(true);
    touch();
    if (session) {
      void invoke('auth.lock', { user_id: session.user.id }).catch(() => undefined);
    }
  };

  const reloadSettings = async (): Promise<void> => {
    try {
      const fresh = await invoke('system.settings', null);
      setSettings(fresh);
      setLanguageState(languageFromCode(fresh.language));
    } catch {
      // Mirrors Rust: reload_settings ignores load failures.
    }
  };

  const setLanguage = async (next: Language): Promise<void> => {
    try {
      const currentActor = actor();
      await invoke('settings.setLanguage', { actor: currentActor, language: next });
      setLanguageState(next);
      setSettings((previous) => ({ ...previous, language: next }));
    } catch (error) {
      failError(error);
    }
  };

  const signOut = async (): Promise<void> => {
    if (session && session.shift) {
      await invoke('auth.closeCurrentShift', {
        user: session.user,
        shift_id: session.shift.id,
        counted_cash_minor: null,
        note: null,
        reason: END_REASON_LOGOUT,
      });
    }
    clearSession();
  };

  const value: AppState = {
    has_users: hasUsers,
    set_has_users: setHasUsers,
    role_review_pending: roleReviewPending,
    set_role_review_pending: setRoleReviewPending,
    treasury_initialized: treasuryInitialized,
    set_treasury_initialized: setTreasuryInitialized,
    settings,
    set_settings: setSettings,
    language,
    session,
    set_session: setSession,
    pending_user: pendingUser,
    set_pending_user: setPendingUser,
    locked,
    set_locked: setLocked,
    restart_required: restartRequired,
    set_restart_required: setRestartRequired,
    toast,
    set_toast: setToast,
    cart,
    set_cart: setCart,
    held_sales: heldSales,
    set_held_sales: setHeldSales,
    lang: () => language,
    tr: (key: string) => t(language, key),
    user,
    isAdmin,
    actor,
    touch,
    lastActivity: () => lastActivity.current,
    lockScreen,
    clearSession,
    ok,
    fail,
    failError,
    reloadSettings,
    setLanguage,
    signOut,
  };

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppState {
  const state = useContext(AppStateContext);
  if (!state) {
    throw new Error('useAppState must be used inside <AppStateProvider>');
  }
  return state;
}
