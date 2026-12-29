/**
 * Port of 7aseb-rs/src/views/auth.rs
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDatetime } from '@shared/clock';
import { toAppError } from '@shared/domain/errors';
import type { LoginOutcome } from '@shared/domain/auth';
import type { Shift } from '@shared/domain/shift';
import { invoke } from '../api';
import { useAppState } from '../app/state';
import { FieldError, Icon, Modal } from '../components/ui';

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
  }
}

export function SetupForm() {
  const state = useAppState();
  const navigate = useNavigate();
  const tr = state.tr;
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [withRecovery, setWithRecovery] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const alreadySetup = state.has_users;

  if (alreadySetup && recoveryCode === null) {
    return (
      <div className="auth-card">
        <h2>{tr('setup')}</h2>
        <p className="muted">{tr('error.setup_completed')}</p>
        <button
          className="btn btn-primary btn-block"
          type="button"
          onClick={() => navigate('/login')}
        >
          {tr('login_button')}
        </button>
      </div>
    );
  }

  if (recoveryCode !== null) {
    return (
      <RecoveryCodeCard
        code={recoveryCode}
        onContinue={() => {
          state.set_has_users(true);
          navigate('/login');
        }}
      />
    );
  }

  const submit = async () => {
    setError(null);
    try {
      const result = await invoke('auth.setupFirstUser', {
        username,
        display_name: displayName,
        password,
        confirm,
        with_recovery: withRecovery,
      });
      await state.reloadSettings();
      state.ok('setup_completed');
      if (result.recovery_code !== null) {
        // Keep `has_users` false while the one-time recovery code is shown;
        // flipping it would unmount this form before the user can copy it.
        setRecoveryCode(result.recovery_code);
      } else {
        state.set_has_users(true);
        navigate('/login');
      }
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="auth-card">
      <div className="auth-card-head">
        <span className="eyebrow">{tr('app_name')}</span>
        <h2>{tr('setup_title')}</h2>
        <p className="muted">{tr('setup_subtitle')}</p>
      </div>
      <form
        className="stack"
        data-testid="setup-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{tr('display_name')}</span>
          <input
            type="text"
            value={displayName}
            autoComplete="name"
            placeholder="أحمد أشرف"
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{tr('username')}</span>
          <input
            type="text"
            dir="ltr"
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            placeholder="ahmed"
            onChange={(event) => setUsername(event.target.value)}
          />
          <small className="field-hint">{tr('error.username_chars')}</small>
        </label>
        <label className="field">
          <span>{tr('password')}</span>
          <div className="input-with-action">
            <input
              type={showPassword ? 'text' : 'password'}
              dir="ltr"
              value={password}
              autoComplete="new-password"
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              className="input-action"
              type="button"
              onClick={() => setShowPassword((value) => !value)}
            >
              {showPassword ? tr('hide_password') : tr('show_password')}
            </button>
          </div>
          <small className="field-hint">{tr('error.password_short')}</small>
        </label>
        <label className="field">
          <span>{tr('confirm_password')}</span>
          <input
            type={showPassword ? 'text' : 'password'}
            dir="ltr"
            value={confirm}
            autoComplete="new-password"
            onChange={(event) => setConfirm(event.target.value)}
          />
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={withRecovery}
            onChange={(event) => setWithRecovery(event.target.checked)}
          />
          <span>{tr('generate_recovery_code')}</span>
        </label>
        <FieldError message={error} />
        <button className="btn btn-primary btn-block btn-lg" type="submit">
          {tr('setup')}
        </button>
      </form>
    </div>
  );
}

export function RecoveryCodeCard({ code, onContinue }: { code: string; onContinue: () => void }) {
  const state = useAppState();
  const tr = state.tr;
  const [copied, setCopied] = useState(false);
  return (
    <div className="auth-card recovery-card">
      <div className="recovery-icon">
        <Icon name="key-round" size={28} />
      </div>
      <h2>{tr('recovery_code')}</h2>
      <p className="muted">{tr('recovery_code_warning')}</p>
      <code className="recovery-code" dir="ltr">
        {code}
      </code>
      <div className="row gap-sm">
        <button
          className="btn btn-secondary"
          type="button"
          onClick={() => {
            void copyText(code).then(() => setCopied(true));
          }}
        >
          {copied ? tr('code_copied') : tr('copy_code')}
        </button>
        <button className="btn btn-primary" type="button" onClick={() => onContinue()}>
          {tr('continue_label')}
        </button>
      </div>
      <p className="warning-note">{tr('recovery_code_warning')}</p>
    </div>
  );
}

function applyLoginResult(
  state: ReturnType<typeof useAppState>,
  navigate: ReturnType<typeof useNavigate>,
  outcome: LoginOutcome,
  setError: (value: string | null) => void,
  setActiveShift: (value: Shift | null) => void,
): void {
  switch (outcome.type) {
    case 'LoggedIn':
      state.clearSession();
      state.set_session(outcome.session);
      state.touch();
      navigate('/dashboard');
      break;
    case 'MustChangePassword':
      state.clearSession();
      state.set_pending_user(outcome.user);
      navigate('/change-password');
      break;
    case 'ActiveShift':
      setActiveShift(outcome.shift);
      break;
    default:
      setError(state.tr('unexpected_error'));
  }
}

export function LoginForm() {
  const state = useAppState();
  const navigate = useNavigate();
  const tr = state.tr;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeShift, setActiveShift] = useState<Shift | null>(null);
  const [approvalError, setApprovalError] = useState<string | null>(null);

  const doLogin = async () => {
    setError(null);
    setApprovalError(null);
    try {
      const outcome = await invoke('auth.login', {
        username,
        password,
        opening_float_minor: 0,
      });
      applyLoginResult(state, navigate, outcome, setError, setActiveShift);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const forceEnd = async () => {
    setApprovalError(null);
    try {
      await invoke('auth.forceEndActiveShift', { username, password });
      const outcome = await invoke('auth.login', {
        username,
        password,
        opening_float_minor: 0,
      });
      setActiveShift(null);
      applyLoginResult(state, navigate, outcome, setError, setActiveShift);
    } catch (failure) {
      setApprovalError(tr(toAppError(failure).key));
    }
  };

  return (
    <>
      <div className="auth-card">
        <div className="auth-card-head">
          <span className="eyebrow">{tr('app_name')}</span>
          <h2>{tr('login')}</h2>
          <p className="muted">{tr('login_subtitle')}</p>
        </div>
        <form
          className="stack"
          data-testid="login-form"
          onSubmit={(event) => {
            event.preventDefault();
            void doLogin();
          }}
        >
          <label className="field">
            <span>{tr('username')}</span>
            <input
              type="text"
              dir="ltr"
              value={username}
              autoComplete="username"
              autoCapitalize="none"
              autoFocus
              placeholder="ahmed"
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label className="field">
            <span>{tr('password')}</span>
            <div className="input-with-action">
              <input
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                value={password}
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                className="input-action"
                type="button"
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? tr('hide_password') : tr('show_password')}
              </button>
            </div>
          </label>
          <FieldError message={error} />
          <button className="btn btn-primary btn-block btn-lg" type="submit">
            {tr('login_button')}
          </button>
        </form>
        <div className="auth-links">
          <button className="link-btn" type="button" onClick={() => navigate('/forgot')}>
            {tr('forgot_password')}
          </button>
        </div>
      </div>
      {activeShift !== null ? (
        <Modal
          title={tr('auth.active_shift')}
          onClose={() => setActiveShift(null)}
          footer={
            <>
              <button className="btn btn-ghost" type="button" onClick={() => setActiveShift(null)}>
                {tr('cancel')}
              </button>
              <button className="btn btn-danger" type="button" onClick={() => void forceEnd()}>
                {tr('force_end_shift')}
              </button>
            </>
          }
        >
          <div className="stack">
            <p className="muted">{tr('auth.active_shift_desc')}</p>
            <div className="info-grid">
              <div>
                <span className="muted small">{tr('user')}</span>
                <strong>{activeShift.user_name}</strong>
              </div>
              <div>
                <span className="muted small">{tr('opened_at')}</span>
                <strong dir="ltr">{formatDatetime(activeShift.started_at)}</strong>
              </div>
            </div>
            <p className="muted small">{tr('force_end_shift_desc')}</p>
            <FieldError message={approvalError} />
          </div>
        </Modal>
      ) : null}
    </>
  );
}

export function ForgotForm() {
  const state = useAppState();
  const navigate = useNavigate();
  const tr = state.tr;
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    try {
      await invoke('auth.resetWithRecovery', {
        username,
        code,
        new_password: password,
        confirm,
      });
      state.ok('password_changed');
      navigate('/login');
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="auth-card">
      <div className="auth-card-head">
        <span className="eyebrow">{tr('app_name')}</span>
        <h2>{tr('forgot_password')}</h2>
        <p className="muted">{tr('forgot_password_desc')}</p>
      </div>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{tr('username')}</span>
          <input
            type="text"
            dir="ltr"
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            onChange={(event) => setUsername(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{tr('recovery_code')}</span>
          <input
            type="text"
            dir="ltr"
            value={code}
            placeholder={tr('recovery_code_hint')}
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{tr('new_password')}</span>
          <input
            type="password"
            dir="ltr"
            value={password}
            autoComplete="new-password"
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{tr('confirm_new_password')}</span>
          <input
            type="password"
            dir="ltr"
            value={confirm}
            autoComplete="new-password"
            onChange={(event) => setConfirm(event.target.value)}
          />
        </label>
        <FieldError message={error} />
        <button className="btn btn-primary btn-block btn-lg" type="submit">
          {tr('reset_password')}
        </button>
      </form>
      <div className="auth-links">
        <button className="link-btn" type="button" onClick={() => navigate('/login')}>
          {tr('back')}
        </button>
      </div>
    </div>
  );
}

export function ChangePasswordForm() {
  const state = useAppState();
  const navigate = useNavigate();
  const tr = state.tr;
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  const pending = state.pending_user;
  if (!pending) {
    return (
      <div className="auth-card">
        <h2>{tr('change_password')}</h2>
        <p className="muted">{tr('login_required')}</p>
        <button
          className="btn btn-primary btn-block"
          type="button"
          onClick={() => navigate('/login')}
        >
          {tr('login_button')}
        </button>
      </div>
    );
  }

  const submit = async () => {
    setError(null);
    try {
      await invoke('auth.completeForcedChange', {
        user_id: pending.id,
        new_password: password,
        confirm,
        username: pending.username,
      });
      state.set_pending_user(null);
      state.ok('password_changed');
      navigate('/login');
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="auth-card">
      <div className="auth-card-head">
        <span className="eyebrow">{tr('app_name')}</span>
        <h2>{tr('must_change_password')}</h2>
        <p className="muted">{tr('must_change_password_desc')}</p>
      </div>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="user-strip">
          <div className="avatar">{pending.display_name.charAt(0) || '7'}</div>
          <div>
            <strong>{pending.display_name}</strong>
            <span className="muted small" dir="ltr">
              @{pending.username}
            </span>
          </div>
        </div>
        <label className="field">
          <span>{tr('new_password')}</span>
          <input
            type="password"
            dir="ltr"
            value={password}
            autoComplete="new-password"
            autoFocus
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{tr('confirm_new_password')}</span>
          <input
            type="password"
            dir="ltr"
            value={confirm}
            autoComplete="new-password"
            onChange={(event) => setConfirm(event.target.value)}
          />
        </label>
        <FieldError message={error} />
        <button className="btn btn-primary btn-block btn-lg" type="submit">
          {tr('save')}
        </button>
      </form>
    </div>
  );
}
