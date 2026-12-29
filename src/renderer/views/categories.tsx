/**
 * Port of 7aseb-rs/src/views/categories.rs
 */
import { useState } from 'react';
import { toAppError } from '@shared/domain/errors';
import type { Category } from '@shared/domain/product';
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
  PageHeader,
  Spinner,
} from '../components/ui';

export function CategoriesPage() {
  const state = useAppState();
  const tr = state.tr;
  const isAdmin = state.isAdmin();

  const [refresh, setRefresh] = useState(0);
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [renameTarget, setRenameTarget] = useState<Category | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [toggleTarget, setToggleTarget] = useState<Category | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const categoriesResource = useAsyncResource(
    () => invoke('catalog.listCategories', { include_inactive: true }),
    [refresh],
  );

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
      await invoke('catalog.createCategory', { actor, name: newName });
      setBusy(false);
      setShowNew(false);
      setNewName('');
      setModalError(null);
      state.ok('category_saved');
      setRefresh((value) => value + 1);
    } catch (failure) {
      setBusy(false);
      setModalError(tr(toAppError(failure).key));
    }
  };

  const rename = async () => {
    const actor = state.actor();
    if (!actor || !renameTarget) {
      return;
    }
    try {
      await invoke('catalog.renameCategory', {
        actor,
        id: renameTarget.id,
        name: renameValue,
      });
      setRenameTarget(null);
      setModalError(null);
      state.ok('category_saved');
      setRefresh((value) => value + 1);
    } catch (failure) {
      setModalError(tr(toAppError(failure).key));
    }
  };

  const toggleActive = async () => {
    const actor = state.actor();
    if (!actor || !toggleTarget) {
      return;
    }
    const target = toggleTarget;
    try {
      await invoke('catalog.setCategoryActive', {
        actor,
        id: target.id,
        active: !target.is_active,
      });
      setToggleTarget(null);
      setError(null);
      state.ok(target.is_active ? 'category_deactivated' : 'category_activated');
      setRefresh((value) => value + 1);
    } catch (failure) {
      setToggleTarget(null);
      setError(tr(toAppError(failure).key));
    }
  };

  const deleteCategory = async () => {
    const actor = state.actor();
    if (!actor || !deleteTarget) {
      return;
    }
    try {
      await invoke('catalog.deleteCategory', {
        actor,
        current_password: deletePassword,
        category_id: deleteTarget.id,
        reason: 'Deleted by administrator',
      });
      setDeleteTarget(null);
      setDeletePassword('');
      setDeleteError(null);
      state.ok('category_deleted');
      setRefresh((value) => value + 1);
    } catch (failure) {
      setDeleteError(tr(toAppError(failure).key));
    }
  };

  const list = categoriesResource.data;
  let toggleMessage = tr('are_you_sure');
  if (toggleTarget && toggleTarget.is_active && toggleTarget.product_count > 0) {
    toggleMessage = tr('confirm_category_deactivate');
  }

  return (
    <>
      <div className="page-stack">
        <PageHeader
          title={tr('nav.categories')}
          subtitle={tr('category_name')}
          actions={
            isAdmin ? (
              <button
                className="btn btn-primary"
                type="button"
                onClick={() => {
                  setNewName('');
                  setModalError(null);
                  setShowNew(true);
                }}
              >
                {tr('new_category')}
              </button>
            ) : undefined
          }
        />

        <FieldError message={error} />

        {categoriesResource.loading ? (
          <Spinner label={tr('loading')} />
        ) : categoriesResource.error !== null ? (
          <EmptyState
            title={tr(categoriesResource.error.key)}
            hint={categoriesResource.error.detail}
            icon="alert-circle"
          />
        ) : !list || list.length === 0 ? (
          <EmptyState title={tr('no_data')} hint={tr('new_category')} icon="tags" />
        ) : (
          <div className="category-grid">
            {list.map((category) => (
              <div
                key={category.id}
                className={category.is_active ? 'category-card' : 'category-card inactive'}
              >
                <div className="category-card-head">
                  <span className="category-bubble">{category.name.charAt(0) || '7'}</span>
                  <div className="grow">
                    <strong>{category.name}</strong>
                    <div className="muted small">
                      {category.product_count} {tr('products_in_category')}
                    </div>
                  </div>
                  {category.is_active ? (
                    <Badge label={tr('active')} tone="success" />
                  ) : (
                    <Badge label={tr('inactive')} tone="neutral" />
                  )}
                </div>
                {isAdmin ? (
                  <div className="category-card-foot">
                    <button
                      className="btn btn-ghost btn-sm"
                      type="button"
                      onClick={() => {
                        setRenameValue(category.name);
                        setRenameTarget(category);
                        setModalError(null);
                      }}
                    >
                      <Icon name="pencil" size={14} />
                      {tr('rename')}
                    </button>
                    <button
                      className={
                        category.is_active
                          ? 'btn btn-ghost btn-sm danger-text'
                          : 'btn btn-ghost btn-sm'
                      }
                      type="button"
                      onClick={() => setToggleTarget(category)}
                    >
                      {category.is_active ? tr('deactivate') : tr('activate')}
                    </button>
                    <button
                      className="btn btn-ghost btn-sm danger-text"
                      type="button"
                      onClick={() => {
                        setDeletePassword('');
                        setDeleteError(null);
                        setDeleteTarget(category);
                      }}
                    >
                      {tr('delete')}
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      {showNew ? (
        <Modal
          title={tr('new_category')}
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
                {tr('save')}
              </button>
            </>
          }
        >
          <label className="field">
            <span>{tr('category_name')}</span>
            <input
              type="text"
              value={newName}
              autoFocus
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void create();
                }
              }}
            />
          </label>
          <FieldError message={modalError} />
        </Modal>
      ) : null}

      {renameTarget !== null ? (
        <Modal
          title={tr('rename')}
          onClose={() => setRenameTarget(null)}
          footer={
            <>
              <button className="btn btn-ghost" type="button" onClick={() => setRenameTarget(null)}>
                {tr('cancel')}
              </button>
              <button className="btn btn-primary" type="button" onClick={() => void rename()}>
                {tr('save_changes')}
              </button>
            </>
          }
        >
          <label className="field">
            <span>{tr('category_name')}</span>
            <input
              type="text"
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
            />
          </label>
          <FieldError message={modalError} />
          <p className="muted small">
            {renameTarget.product_count} {tr('products_in_category')}
          </p>
        </Modal>
      ) : null}

      {toggleTarget !== null ? (
        <ConfirmDialog
          title={toggleTarget.is_active ? tr('deactivate') : tr('activate')}
          message={toggleMessage}
          confirmLabel={toggleTarget.is_active ? tr('deactivate') : tr('activate')}
          danger={toggleTarget.is_active}
          onConfirm={() => void toggleActive()}
          onCancel={() => setToggleTarget(null)}
        />
      ) : null}

      {deleteTarget !== null ? (
        <Modal title={tr('delete_category')} onClose={() => setDeleteTarget(null)}>
          <div className="stack">
            <div className="callout danger">
              <p>{tr('delete_category_warning')}</p>
              <p>
                <strong>{deleteTarget.total_product_count}</strong> {tr('products_in_category')}
              </p>
            </div>
            <label className="field">
              <span>{tr('current_password')}</span>
              <input
                type="password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
              />
            </label>
            <FieldError message={deleteError} />
            <div className="row end gap-sm">
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => setDeleteTarget(null)}
              >
                {tr('cancel')}
              </button>
              <button
                className="btn btn-danger"
                type="button"
                onClick={() => void deleteCategory()}
              >
                {tr('delete')}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
