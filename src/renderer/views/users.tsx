/**
 * Port of 7aseb-rs/src/views/users.rs
 */
import { useState } from 'react';
import { formatDatetime } from '@shared/clock';
import { toAppError } from '@shared/domain/errors';
import type { Role, User } from '@shared/domain/user';
import { t, type Language } from '@shared/i18n';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  FieldError,
  Modal,
  PageHeader,
  SectionCard,
  Spinner,
} from '../components/ui';

export type UserAction = 'toggle_active' | 'reset_password' | 'change_role';

export function userActionTitle(
  action: UserAction,
  lang: Language,
  targetIsActive: boolean,
): string {
  if (action === 'toggle_active') {
    return t(lang, targetIsActive ? 'deactivate' : 'activate');
  }
  if (action === 'reset_password') {
    return t(lang, 'reset_user_password');
  }
  return t(lang, 'change_role');
}

export function userActionDanger(action: UserAction, targetIsActive: boolean): boolean {
  return action === 'toggle_active' && targetIsActive;
}

export function UsersPage() {
  const state = useAppState();
  const tr = state.tr;
  const lang = state.lang();
  const currentUserId = state.user()?.id ?? null;

  const [tick, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<Role>('cashier');
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tempPassword, setTempPassword] = useState<[string, string] | null>(null);
  const [actionTarget, setActionTarget] = useState<{ target: User; action: UserAction } | null>(
    null,
  );

  const listResource = useAsyncResource(async () => {
    const actor = state.actor();
    if (!actor) {
      return [];
    }
    return invoke('users.list', { actor });
  }, [tick, state.session]);

  const create = async () => {
    if (busy) {
      return;
    }
    const actor = state.actor();
    if (!actor) {
      return;
    }
    setBusy(true);
    try {
      const [user, temporary] = await invoke('users.create', {
        actor,
        username: newUsername,
        display_name: newName,
        role: newRole,
      });
      setBusy(false);
      setShowNew(false);
      setNewUsername('');
      setNewName('');
      setNewRole('cashier');
      setModalError(null);
      setTempPassword([user.username, temporary]);
      state.ok('user_created');
      setTick((value) => value + 1);
    } catch (failure) {
      setBusy(false);
      setModalError(tr(toAppError(failure).key));
    }
  };

  const runAction = async () => {
    if (busy || !actionTarget) {
      return;
    }
    const { target, action } = actionTarget;
    const actor = state.actor();
    if (!actor) {
      return;
    }
    setBusy(true);
    if (action === 'toggle_active') {
      try {
        await invoke('users.setActive', {
          actor,
          user_id: target.id,
          active: !target.is_active,
        });
        setActionTarget(null);
        state.ok(target.is_active ? 'user_deactivated' : 'user_activated');
        setTick((value) => value + 1);
      } catch (failure) {
        setActionTarget(null);
        setError(tr(toAppError(failure).key));
      }
      setBusy(false);
      return;
    }
    if (action === 'change_role') {
      const nextRole: Role = target.role === 'admin' ? 'cashier' : 'admin';
      try {
        await invoke('users.updateUser', {
          actor,
          user_id: target.id,
          username: target.username,
          display_name: target.display_name,
          role: nextRole,
        });
        setActionTarget(null);
        state.ok('role_changed');
        setTick((value) => value + 1);
      } catch (failure) {
        setActionTarget(null);
        setError(tr(toAppError(failure).key));
      }
      setBusy(false);
      return;
    }
    // reset_password
    try {
      const password = await invoke('users.resetPassword', { actor, user_id: target.id });
      setActionTarget(null);
      setTempPassword([target.username, password]);
      state.ok('password_reset_done');
      setTick((value) => value + 1);
    } catch (failure) {
      setActionTarget(null);
      setError(tr(toAppError(failure).key));
    }
    setBusy(false);
  };

  const items = listResource.data;

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('user_management')}
          subtitle={tr('nav.users')}
          actions={
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => {
                setModalError(null);
                setShowNew(true);
              }}
            >
              {tr('new_user')}
            </button>
          }
        />

        <FieldError message={error} />

        {listResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : listResource.error !== null ? (
          <EmptyState
            title={tr(listResource.error.key)}
            hint={listResource.error.detail}
            icon="alert-circle"
          />
        ) : !items || items.length === 0 ? (
          <EmptyState title={tr('no_data')} icon="users" />
        ) : (
          <SectionCard title={`${items.length} ${tr('users_count')}`}>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr('display_name')}</th>
                    <th>{tr('username')}</th>
                    <th>{tr('role')}</th>
                    <th>{tr('status')}</th>
                    <th>{tr('last_login')}</th>
                    <th>{tr('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((user) => (
                    <UserRow
                      key={user.id}
                      user={user}
                      currentUserId={currentUserId}
                      lang={lang}
                      onAction={(target, action) => setActionTarget({ target, action })}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        )}
      </div>

      {showNew ? (
        <Modal
          title={tr('new_user')}
          onClose={() => setShowNew(false)}
          footer={
            <>
              <button className="btn btn-ghost" type="button" onClick={() => setShowNew(false)}>
                {tr('cancel')}
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={busy}
                onClick={() => void create()}
              >
                {tr('create')}
              </button>
            </>
          }
        >
          <div className="form-grid">
            <label className="field">
              <span>{tr('display_name')}</span>
              <input
                type="text"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('username')}</span>
              <input
                type="text"
                dir="ltr"
                autoComplete="off"
                value={newUsername}
                onChange={(event) => setNewUsername(event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('role')}</span>
              <select
                value={newRole}
                onChange={(event) =>
                  setNewRole(event.target.value === 'admin' ? 'admin' : 'cashier')
                }
              >
                <option value="cashier">{tr('role.cashier')}</option>
                <option value="admin">{tr('role.admin')}</option>
              </select>
            </label>
          </div>
          <p className="muted small">{tr('temp_password_warning')}</p>
          <FieldError message={modalError} />
        </Modal>
      ) : null}

      {tempPassword !== null ? (
        <Modal
          title={tr('temp_password')}
          onClose={() => setTempPassword(null)}
          footer={
            <button className="btn btn-primary" type="button" onClick={() => setTempPassword(null)}>
              {tr('close')}
            </button>
          }
        >
          <p className="muted">{tr('temp_password_warning')}</p>
          <div className="secret-box">
            <div>
              <span className="muted small">{tr('username')}</span>
              <strong dir="ltr">{tempPassword[0]}</strong>
            </div>
            <div>
              <span className="muted small">{tr('temp_password')}</span>
              <strong dir="ltr">{tempPassword[1]}</strong>
            </div>
          </div>
        </Modal>
      ) : null}

      {actionTarget !== null ? (
        <ConfirmDialog
          title={userActionTitle(actionTarget.action, lang, actionTarget.target.is_active)}
          message={
            actionTarget.action === 'toggle_active'
              ? actionTarget.target.is_active
                ? tr('are_you_sure')
                : tr('activate')
              : actionTarget.action === 'reset_password'
                ? tr('reset_password_warning')
                : tr('change_role_warning')
          }
          confirmLabel={tr('confirm')}
          danger={userActionDanger(actionTarget.action, actionTarget.target.is_active)}
          onConfirm={() => void runAction()}
          onCancel={() => setActionTarget(null)}
        />
      ) : null}
    </>
  );
}

function UserRow({
  user,
  currentUserId,
  lang,
  onAction,
}: {
  user: User;
  currentUserId: number | null;
  lang: Language;
  onAction: (target: User, action: UserAction) => void;
}) {
  const tr = (key: string) => t(lang, key);
  const isSelf = currentUserId === user.id;
  return (
    <tr>
      <td>
        <strong>{user.display_name}</strong>
        {user.must_change_password ? <div className="muted small">{tr('must_change')}</div> : null}
      </td>
      <td dir="ltr">{user.username}</td>
      <td>
        <Badge
          label={tr(user.role === 'admin' ? 'role.admin' : 'role.cashier')}
          tone={user.role === 'admin' ? 'info' : 'neutral'}
        />
      </td>
      <td>
        {user.is_active ? (
          <Badge label={tr('active')} tone="success" />
        ) : (
          <Badge label={tr('inactive')} tone="neutral" />
        )}
      </td>
      <td>
        {user.last_login_at !== null ? (
          <span dir="ltr">{formatDatetime(user.last_login_at)}</span>
        ) : (
          <span className="muted">—</span>
        )}
      </td>
      <td>
        {isSelf ? (
          <span className="muted">—</span>
        ) : (
          <div className="row gap-xs wrap">
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => onAction(user, 'toggle_active')}
            >
              {user.is_active ? tr('deactivate') : tr('activate')}
            </button>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => onAction(user, 'change_role')}
            >
              {tr('change_role')}
            </button>
            <button
              className="btn btn-ghost btn-sm"
              type="button"
              onClick={() => onAction(user, 'reset_password')}
            >
              {tr('reset_password')}
            </button>
          </div>
        )}
      </td>
    </tr>
  );
}
