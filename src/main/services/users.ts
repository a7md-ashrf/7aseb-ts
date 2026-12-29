/**
 * Port of 7aseb-rs/src/services/users.ts
 * (7aseb-rs/src/services/users.rs)
 */
import { AppError } from '@shared/domain/errors';
import { END_REASON_FORCED } from '@shared/domain/shift';
import {
  validateDisplayName,
  validateUsername,
  type Actor,
  type Role,
  type User,
} from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as users from '../data/users';
import { nowMs } from '../platform/clock';
import { closeUserShift, resetPasswordForUser } from './auth';
import { temporaryPassword, type PasswordHasher } from './password';

export function replaceUserPassword(
  conn: Db,
  userId: number,
  hash: string,
  mustChange: boolean,
  now: number,
): void {
  users.updatePassword(conn, userId, hash, mustChange, now);
}

/** DB-verified active-user gate for read paths and internal callers. */
export function requireActiveUser(db: Db, actor: Actor): void {
  users.verifyActor(db, actor);
}

/** Authorize using the current database role, never a stale session role. */
export function requireRole(conn: Db, actor: Actor, role: Role): User {
  const user = users.verifyActor(conn, actor);
  if (user.role !== role) {
    throw AppError.new(role === 'admin' ? 'error.admin_required' : 'error.cashier_required');
  }
  return user;
}

export function requireAdmin(conn: Db, actor: Actor): User {
  return requireRole(conn, actor, 'admin');
}

export function requireAdminDb(db: Db, actor: Actor): User {
  return requireAdmin(db, actor);
}

/**
 * Cashiers may only report on their own financial activity; admins may request
 * any (or no) cashier filter.
 */
export function scopedReportUser(conn: Db, actor: Actor, requested: number | null): number | null {
  const user = users.verifyActor(conn, actor);
  if (user.role === 'admin') {
    return requested;
  }
  return user.id;
}

function ensureNotLastAdmin(conn: Db, target: User, nextRole: Role, nextActive: boolean): void {
  const removesAdmin =
    target.is_active && target.role === 'admin' && (nextRole !== 'admin' || !nextActive);
  if (removesAdmin && users.countActiveAdmins(conn) <= 1) {
    throw AppError.new('error.last_admin');
  }
}

export function list(actor: Actor, db: Db): User[] {
  requireAdminDb(db, actor);
  return users.list(db);
}

export function create(
  actor: Actor,
  db: Db,
  hasher: PasswordHasher,
  usernameInput: string,
  displayNameInput: string,
  role: Role,
): [User, string] {
  const username = validateUsername(usernameInput);
  const displayName = validateDisplayName(displayNameInput);
  const temporary = temporaryPassword();
  const hash = hasher.hash(temporary);
  const now = nowMs();

  const userId = db.txn((tx) => {
    requireAdmin(tx, actor);
    if (users.findByUsername(tx, username) !== null) {
      throw AppError.new('error.username_taken');
    }
    const id = users.insert(
      tx,
      {
        username,
        display_name: displayName,
        role,
        password_hash: hash,
        must_change_password: true,
        created_by: actor.user_id,
      },
      now,
    );
    audit.log(
      tx,
      actor.user_id,
      'user_created',
      'user',
      String(id),
      {
        username,
        display_name: displayName,
        role,
      },
      actor.shift_id,
      now,
    );
    return id;
  });

  const user = users.findById(db, userId);
  if (!user) {
    throw AppError.new('error.user_missing');
  }
  return [user, temporary];
}

export function updateUser(
  actor: Actor,
  db: Db,
  userId: number,
  usernameInput: string,
  displayNameInput: string,
  role: Role,
): User {
  const username = validateUsername(usernameInput);
  const displayName = validateDisplayName(displayNameInput);
  const now = nowMs();
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    const target = users.findById(tx, userId);
    if (!target) {
      throw AppError.new('error.user_missing');
    }
    if (target.id === actor.user_id && role !== 'admin') {
      throw AppError.new('error.self_role_change');
    }
    ensureNotLastAdmin(tx, target, role, target.is_active);
    const existing = users.findByUsername(tx, username);
    if (existing !== null && existing.id !== userId) {
      throw AppError.new('error.username_taken');
    }
    if (target.username !== username) {
      users.updateUsername(tx, userId, username, now);
      users.resetAllThrottles(tx, userId, target.username);
      users.resetAllThrottles(tx, userId, username);
    }
    if (target.display_name !== displayName) {
      users.updateDisplayName(tx, userId, displayName, now);
    }
    if (target.role !== role) {
      users.updateRole(tx, userId, role, now);
    }
    audit.log(
      tx,
      actor.user_id,
      'user_updated',
      'user',
      String(userId),
      {
        old_username: target.username,
        new_username: username,
        old_display_name: target.display_name,
        new_display_name: displayName,
        old_role: target.role,
        new_role: role,
      },
      actor.shift_id,
      now,
    );
    const updated = users.findById(tx, userId);
    if (!updated) {
      throw AppError.new('error.user_missing');
    }
    return updated;
  });
}

export function reviewRoles(
  actor: Actor,
  db: Db,
  assignments: ReadonlyArray<readonly [number, Role]>,
): void {
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const existing = users.list(tx);
    const expected = new Set(existing.map((u) => u.id));
    const seen = new Set<number>();
    const roles = new Map<number, Role>();
    for (const [userId, role] of assignments) {
      if (!expected.has(userId) || seen.has(userId)) {
        throw AppError.new('error.role_review_invalid');
      }
      seen.add(userId);
      roles.set(userId, role);
    }
    if (seen.size !== existing.length) {
      throw AppError.new('error.role_review_invalid');
    }
    if (existing.length > 0 && !existing.some((u) => u.is_active && roles.get(u.id) === 'admin')) {
      throw AppError.new('error.last_admin');
    }
    for (const user of existing) {
      const role = roles.get(user.id) as Role;
      if (user.id === actor.user_id && role !== 'admin') {
        throw AppError.new('error.self_role_change');
      }
      ensureNotLastAdmin(tx, user, role, user.is_active);
      if (user.role !== role) {
        users.updateRole(tx, user.id, role, now);
        audit.log(
          tx,
          actor.user_id,
          'user_role_changed',
          'user',
          String(user.id),
          {
            username: user.username,
            old_role: user.role,
            new_role: role,
          },
          actor.shift_id,
          now,
        );
      }
    }
    tx.run(
      `INSERT INTO app_meta(key, value) VALUES ('rbac_role_review_pending', '0')
       ON CONFLICT(key) DO UPDATE SET value = '0'`,
    );
    audit.log(
      tx,
      actor.user_id,
      'rbac_role_review_completed',
      'system',
      null,
      null,
      actor.shift_id,
      now,
    );
  });
}

export function roleReviewPending(db: Db): boolean {
  return db.metaGet('rbac_role_review_pending') === '1';
}

export function resetPassword(
  actor: Actor,
  db: Db,
  hasher: PasswordHasher,
  userId: number,
): string {
  if (actor.user_id === userId) {
    throw AppError.new('error.use_account_page');
  }
  const now = nowMs();
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    const target = users.findById(tx, userId);
    if (!target) {
      throw AppError.new('error.user_missing');
    }
    return resetPasswordForUser(tx, hasher, target, actor.user_id, now);
  });
}

export function setActive(actor: Actor, db: Db, userId: number, active: boolean): void {
  if (!active && actor.user_id === userId) {
    throw AppError.new('error.self_deactivate');
  }
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const target = users.findById(tx, userId);
    if (!target) {
      throw AppError.new('error.user_missing');
    }
    ensureNotLastAdmin(tx, target, target.role, active);
    users.setActive(tx, userId, active, now);
    if (!active) {
      closeUserShift(
        tx,
        userId,
        actor.user_id,
        END_REASON_FORCED,
        'أُنهيت الوردية لأن الحساب تم تعطيله',
        now,
      );
      audit.authEvent(
        tx,
        userId,
        target.username,
        'account_deactivated',
        { by: actor.user_id },
        now,
      );
    }
    audit.log(
      tx,
      actor.user_id,
      active ? 'user_activated' : 'user_deactivated',
      'user',
      String(userId),
      { username: target.username },
      actor.shift_id,
      now,
    );
  });
}
