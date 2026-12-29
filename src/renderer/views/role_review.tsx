/**
 * Port of 7aseb-rs/src/views/role_review.rs
 */
import { useEffect, useState } from 'react';
import { toAppError } from '@shared/domain/errors';
import type { Role, User } from '@shared/domain/user';
import { invoke } from '../api';
import { useAppState } from '../app/state';
import { FieldError, PageHeader, SectionCard } from '../components/ui';

export function RoleReviewPage() {
  const state = useAppState();
  const tr = state.tr;
  const [initial, setInitial] = useState<User[]>([]);
  const [assignments, setAssignments] = useState<Array<[number, Role]>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const actor = state.actor();
    if (!actor) {
      return;
    }
    let cancelled = false;
    invoke('users.list', { actor })
      .then((users) => {
        if (cancelled) {
          return;
        }
        setInitial(users);
        setAssignments(users.map((user) => [user.id, user.role]));
      })
      .catch(() => {
        if (!cancelled) {
          setInitial([]);
          setAssignments([]);
        }
      });
    return () => {
      cancelled = true;
    };
    // Load once on mount, mirroring Rust's use_hook.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    if (busy) {
      return;
    }
    const actor = state.actor();
    if (!actor) {
      return;
    }
    setBusy(true);
    try {
      await invoke('users.reviewRoles', { actor, assignments });
      state.set_role_review_pending(false);
      setError(null);
    } catch (failure) {
      setError(tr(toAppError(failure).key));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page-stack">
      <PageHeader title={tr('role_review_title')} subtitle={tr('role_review_confirm')} />
      <SectionCard title={tr('role_review_title')}>
        {initial.map((user, index) => (
          <div className="form-grid" key={user.id}>
            <div>
              <strong>{user.display_name}</strong>
              <div className="muted small" dir="ltr">
                @{user.username}
              </div>
            </div>
            <select
              value={assignments[index] ? assignments[index][1] : user.role}
              onChange={(event) => {
                const value = event.target.value;
                if (value === 'admin' || value === 'cashier') {
                  setAssignments((items) =>
                    items.map((entry, entryIndex) =>
                      entryIndex === index ? [entry[0], value] : entry,
                    ),
                  );
                }
              }}
            >
              <option value="admin">{tr('role.admin')}</option>
              <option value="cashier">{tr('role.cashier')}</option>
            </select>
          </div>
        ))}
        <FieldError message={error} />
        <button
          className="btn btn-primary"
          type="button"
          disabled={busy}
          onClick={() => void save()}
        >
          {tr('role_review_confirm')}
        </button>
      </SectionCard>
    </div>
  );
}
