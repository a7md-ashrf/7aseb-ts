/**
 * Port of 7aseb-rs/src/views/backups.rs
 */
import { useState } from 'react';
import { formatDatetime } from '@shared/clock';
import { formatBackupSize } from '@shared/domain/backup';
import { toAppError } from '@shared/domain/errors';
import { invoke } from '../api';
import { useAsyncResource } from '../app/hooks';
import { useAppState } from '../app/state';
import {
  Badge,
  EmptyState,
  FieldError,
  Modal,
  PageHeader,
  SectionCard,
  Spinner,
} from '../components/ui';

function baseName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

export function BackupsPage() {
  const state = useAppState();
  const tr = state.tr;
  const settings = state.settings;

  const [tick, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<{ name: string; path: string } | null>(null);
  const [password, setPassword] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const dirResource = useAsyncResource(() => invoke('backup.backupDir', { settings }), [settings]);
  const backupsResource = useAsyncResource(() => invoke('backup.list', null), [tick, settings]);
  const dir = dirResource.data ?? '';

  const create = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    const actor = state.actor();
    try {
      await invoke('backup.createBackup', {
        reason: 'manual',
        actor_id: actor ? actor.user_id : null,
        shift_id: actor ? actor.shift_id : null,
      });
      setBusy(false);
      state.ok('backup_created');
      setError(null);
      setTick((value) => value + 1);
    } catch (failure) {
      setBusy(false);
      setError(tr(toAppError(failure).key));
    }
  };

  const chooseExternal = async () => {
    const filePath = await invoke('dialog.pickBackupFile', null);
    if (filePath === null) {
      return;
    }
    try {
      await invoke('backup.validate', { path: filePath });
      setRestoreError(null);
      setPassword('');
      setRestoreTarget({ name: baseName(filePath), path: filePath });
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    }
  };

  const confirmRestore = async () => {
    if (busy || !restoreTarget) {
      return;
    }
    const actor = state.actor();
    if (!actor) {
      return;
    }
    if (password === '') {
      setRestoreError(tr('required'));
      return;
    }
    setBusy(true);
    setRestoreError(null);
    try {
      await invoke('backup.restore', {
        actor,
        backup_path: restoreTarget.path,
        current_password: password,
      });
      setBusy(false);
      setRestoreTarget(null);
      setPassword('');
      // The live DB was just replaced: invalidate the stale in-memory session
      // and reload state from the restored DB.
      state.set_restart_required(true);
      state.clearSession();
      await state.reloadSettings();
      try {
        const hasUsers = await invoke('system.hasUsers', null);
        state.set_has_users(hasUsers);
      } catch (failure) {
        setError(tr(toAppError(failure).key));
      }
    } catch (failure) {
      setBusy(false);
      setRestoreError(tr(toAppError(failure).key));
    }
  };

  const items = backupsResource.data;

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('nav.backups')}
          subtitle={tr('backup_dir_warning')}
          actions={
            <>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => void chooseExternal()}
              >
                {tr('choose_file')}
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={busy}
                onClick={() => void create()}
              >
                {tr('backup_now')}
              </button>
            </>
          }
        />

        <section className="card backup-dir-card">
          <div>
            <span className="muted small">{tr('backup_dir')}</span>
            <strong dir="ltr">{dir}</strong>
          </div>
          {settings.backup_dir.trim() === '' ? (
            <Badge label={tr('warning')} tone="warning" />
          ) : null}
          <p className="muted small">{tr('backup_dir_warning')}</p>
        </section>

        <FieldError message={error} />

        <SectionCard
          title={tr('backups')}
          subtitle={`${tr('backup_retention')} — ${settings.backup_retention}`}
        >
          {backupsResource.loading ? (
            <Spinner label={tr('loading')} />
          ) : backupsResource.error !== null ? (
            <EmptyState
              title={tr(backupsResource.error.key)}
              hint={backupsResource.error.detail}
              icon="alert-circle"
            />
          ) : !items || items.length === 0 ? (
            <EmptyState title={tr('no_backups')} hint={tr('backup_now')} icon="database-backup" />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{tr('backup_dir')}</th>
                    <th>{tr('date_time')}</th>
                    <th>{tr('size')}</th>
                    <th>{tr('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.file_name}>
                      <td dir="ltr">{item.file_name}</td>
                      <td dir="ltr">{formatDatetime(item.modified_ms)}</td>
                      <td dir="ltr">{formatBackupSize(item.size_bytes)}</td>
                      <td>
                        <button
                          className="btn btn-danger btn-sm"
                          type="button"
                          onClick={() => {
                            setRestoreError(null);
                            setPassword('');
                            setRestoreTarget({ name: item.file_name, path: item.path });
                          }}
                        >
                          {tr('restore_backup')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <div className="callout warning">
          <strong>{tr('restore_warning')}</strong>
          <p className="muted small">{tr('safety_copy')}</p>
        </div>
      </div>

      {restoreTarget !== null ? (
        <Modal
          title={tr('restore_backup')}
          onClose={() => setRestoreTarget(null)}
          footer={
            <>
              <button
                className="btn btn-ghost"
                type="button"
                onClick={() => setRestoreTarget(null)}
              >
                {tr('cancel')}
              </button>
              <button
                className="btn btn-danger"
                type="button"
                disabled={busy}
                onClick={() => void confirmRestore()}
              >
                {busy ? tr('loading') : tr('restore_backup')}
              </button>
            </>
          }
        >
          <div className="callout danger">
            <strong>{tr('restore_warning')}</strong>
            <p dir="ltr">{restoreTarget.name}</p>
          </div>
          <label className="field">
            <span>{tr('current_password')}</span>
            <input
              type="password"
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <FieldError message={restoreError} />
        </Modal>
      ) : null}
    </>
  );
}
