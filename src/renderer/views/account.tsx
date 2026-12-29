/**
 * Port of 7aseb-rs/src/views/account.rs
 */
import { useState } from 'react';
import { formatDatetime } from '@shared/clock';
import { toAppError } from '@shared/domain/errors';
import { APP_VERSION } from '@shared/version';
import { invoke } from '../api';
import { useAppState } from '../app/state';
import { FieldError, PageHeader, SectionCard } from '../components/ui';

export function AccountPage() {
  const state = useAppState();
  const tr = state.tr;
  const user = state.user();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState(user ? user.username : '');
  const [newDisplayName, setNewDisplayName] = useState(user ? user.display_name : '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  if (!user) {
    return <p>{tr('login_required')}</p>;
  }
  const userId = user.id;

  const save = async () => {
    setError(null);
    try {
      const updated = await invoke('auth.changeCredentials', {
        user_id: userId,
        change: {
          current_password: currentPassword,
          new_username: newUsername,
          new_display_name: newDisplayName,
          new_password: newPassword === '' ? null : newPassword,
          confirm_password: confirmPassword,
        },
      });
      state.set_session((session) => (session ? { ...session, user: updated } : session));
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      state.ok('account_updated');
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const generate = async () => {
    if (recoveryBusy) {
      return;
    }
    setRecoveryError(null);
    setRecoveryBusy(true);
    try {
      const code = await invoke('auth.generateRecoveryCode', {
        user_id: userId,
        current_password: recoveryPassword,
      });
      setRecoveryPassword('');
      setRecoveryCode(code);
      state.ok('recovery_code_created');
    } catch (failure) {
      setRecoveryError(tr(toAppError(failure).key));
    } finally {
      setRecoveryBusy(false);
    }
  };

  return (
    <div className="page-stack">
      <PageHeader title={tr('account_settings')} subtitle={tr('credentials_hint')} />
      <div className="grid two-col">
        <SectionCard title={tr('nav.account')}>
          <div className="user-profile">
            <div className="avatar large">{user.display_name.charAt(0) || '7'}</div>
            <div>
              <h3>{user.display_name}</h3>
              <p className="muted" dir="ltr">
                @{user.username}
              </p>
            </div>
          </div>
          <dl className="detail-list">
            <div>
              <dt>{tr('created_at')}</dt>
              <dd dir="ltr">{formatDatetime(user.created_at)}</dd>
            </div>
            {user.last_login_at !== null ? (
              <div>
                <dt>{tr('last_login')}</dt>
                <dd dir="ltr">{formatDatetime(user.last_login_at)}</dd>
              </div>
            ) : null}
          </dl>
        </SectionCard>

        <SectionCard title={tr('change_password')}>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            {state.isAdmin() ? (
              <div className="grid two-col tight">
                <label className="field">
                  <span>{tr('username')}</span>
                  <input
                    type="text"
                    dir="ltr"
                    value={newUsername}
                    onChange={(event) => setNewUsername(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>{tr('display_name')}</span>
                  <input
                    type="text"
                    value={newDisplayName}
                    onChange={(event) => setNewDisplayName(event.target.value)}
                  />
                </label>
              </div>
            ) : null}
            <label className="field">
              <span>{tr('current_password')}</span>
              <input
                type="password"
                dir="ltr"
                value={currentPassword}
                autoComplete="current-password"
                onChange={(event) => setCurrentPassword(event.target.value)}
              />
            </label>
            <div className="grid two-col tight">
              <label className="field">
                <span>{tr('new_password')}</span>
                <input
                  type="password"
                  dir="ltr"
                  value={newPassword}
                  autoComplete="new-password"
                  onChange={(event) => setNewPassword(event.target.value)}
                />
              </label>
              <label className="field">
                <span>{tr('confirm_new_password')}</span>
                <input
                  type="password"
                  dir="ltr"
                  value={confirmPassword}
                  autoComplete="new-password"
                  onChange={(event) => setConfirmPassword(event.target.value)}
                />
              </label>
            </div>
            <FieldError message={error} />
            <div className="row end">
              <button className="btn btn-primary" type="submit">
                {tr('save_changes')}
              </button>
            </div>
          </form>
        </SectionCard>
      </div>

      <SectionCard title={tr('generate_recovery_code')} subtitle={tr('generate_recovery_desc')}>
        <div className="stack">
          {recoveryCode !== null ? (
            <>
              <div className="recovery-inline">
                <code dir="ltr">{recoveryCode}</code>
              </div>
              <p className="warning-note">{tr('recovery_code_warning')}</p>
            </>
          ) : null}
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              void generate();
            }}
          >
            <label className="field grow">
              <span>{tr('current_password')}</span>
              <input
                type="password"
                dir="ltr"
                value={recoveryPassword}
                onChange={(event) => setRecoveryPassword(event.target.value)}
              />
            </label>
            <button className="btn btn-secondary" type="submit" disabled={recoveryBusy}>
              {tr('generate_recovery')}
            </button>
          </form>
          <FieldError message={recoveryError} />
          <p className="muted small">{tr('security_hint')}</p>
        </div>
      </SectionCard>

      <p className="muted small">
        {tr('app_version')}: {APP_VERSION}
      </p>
    </div>
  );
}
