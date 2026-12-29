/**
 * Port of 7aseb-rs/src/services/auth.rs
 */
import type { CredentialChange, LoginOutcome, SetupResult } from '@shared/domain/auth';
import { AppError } from '@shared/domain/errors';
import { END_REASON_PASSWORD_RESET, type Shift, type ShiftSummary } from '@shared/domain/shift';
import { asciiLowercase } from '@shared/domain/text';
import {
  actorNew,
  validateDisplayName,
  validatePassword,
  validateUsername,
  type Actor,
  type User,
} from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as shifts from '../data/shifts';
import * as users from '../data/users';
import { nowMs } from '../platform/clock';
import {
  normalizeRecoveryCode,
  recoveryCode,
  temporaryPassword,
  type PasswordHasher,
} from './password';
import { requireAdmin, replaceUserPassword } from './users';

export type { CredentialChange, LoginOutcome, SetupResult };

export function setupFirstUser(
  db: Db,
  hasher: PasswordHasher,
  usernameInput: string,
  displayNameInput: string,
  password: string,
  confirm: string,
  withRecovery: boolean,
): SetupResult {
  const username = validateUsername(usernameInput);
  const displayName = validateDisplayName(displayNameInput);
  validatePassword(password);
  if (password !== confirm) {
    throw AppError.new('error.password_mismatch');
  }
  const hash = hasher.hash(password);
  const rawCode = withRecovery ? recoveryCode() : null;
  const codeHash = rawCode !== null ? hasher.hash(normalizeRecoveryCode(rawCode)) : null;
  const now = nowMs();

  const userId = db.txn((tx) => {
    if (users.countUsers(tx) > 0) {
      throw AppError.new('error.setup_completed');
    }
    const id = users.insert(
      tx,
      {
        username,
        display_name: displayName,
        role: 'admin',
        password_hash: hash,
        must_change_password: false,
        created_by: null,
      },
      now,
    );
    if (codeHash !== null) {
      users.replaceRecoveryCode(tx, id, codeHash, now);
    }
    audit.authEvent(tx, id, username, 'setup_completed', null, now);
    audit.log(tx, id, 'setup_completed', 'user', String(id), { username }, null, now);
    if (codeHash !== null) {
      audit.authEvent(tx, id, username, 'recovery_code_generated', null, now);
    }
    return id;
  });

  const user = users.findById(db, userId);
  if (!user) {
    throw AppError.new('error.user_missing');
  }
  return { user, recovery_code: rawCode };
}

export function login(
  db: Db,
  hasher: PasswordHasher,
  usernameInput: string,
  password: string,
  _openingFloatMinor: number,
): LoginOutcome {
  const username = asciiLowercase(usernameInput.trim());
  const now = nowMs();
  const scope = `login:${username}`;

  if (users.isLocked(db, scope, now)) {
    throw AppError.new('auth.locked');
  }
  const user = users.findByUsername(db, username);
  const hash = user ? users.passwordHash(db, user.id) : null;

  const valid = hash !== null && hasher.verify(password, hash);

  if (!valid) {
    const lockedUntil = users.recordThrottleFailure(db, scope, now, 5, 60);
    audit.authEvent(
      db,
      user ? user.id : null,
      username,
      'login_failed',
      { locked: lockedUntil !== null },
      now,
    );
    throw AppError.new('auth.invalid_credentials');
  }

  if (!user) {
    throw AppError.new('auth.invalid_credentials');
  }
  if (!user.is_active) {
    audit.authEvent(db, user.id, username, 'login_failed', { reason: 'inactive' }, now);
    throw AppError.new('auth.inactive');
  }

  if (user.must_change_password) {
    users.resetAllThrottles(db, user.id, username);
    users.recordLogin(db, user.id, now);
    audit.authEvent(db, user.id, username, 'login_success', { must_change_password: true }, now);
    return { type: 'MustChangePassword', user };
  }

  users.resetAllThrottles(db, user.id, username);
  const openShift = shifts.currentOpen(db);
  if (openShift) {
    audit.authEvent(
      db,
      user.id,
      username,
      'login_success',
      { blocked_by_active_shift: openShift.id },
      now,
    );
    return { type: 'ActiveShift', shift: openShift };
  }

  const session = db.txn((tx) => {
    const refreshed = users.findById(tx, user.id);
    if (!refreshed) {
      throw AppError.new('error.user_missing');
    }
    if (!refreshed.is_active) {
      throw AppError.new('auth.inactive');
    }
    if (refreshed.must_change_password) {
      throw AppError.new('must_change_password');
    }
    if (shifts.currentOpen(tx) !== null) {
      throw AppError.new('auth.active_shift');
    }
    const shiftId = shifts.open(tx, user.id, now);
    users.recordLogin(tx, user.id, now);
    audit.authEvent(tx, user.id, username, 'login_success', { shift_id: shiftId }, now);
    const shift = shifts.find(tx, shiftId);
    return { user: refreshed, shift };
  });

  return { type: 'LoggedIn', session };
}

export function requireCurrentPassword(
  db: Db,
  hasher: PasswordHasher,
  userId: number,
  password: string,
): void {
  const now = nowMs();
  const scope = `reauth:${userId}`;
  const current = users.findById(db, userId);
  if (!current) {
    throw AppError.new('error.user_missing');
  }
  if (!current.is_active) {
    throw AppError.new('auth.inactive');
  }
  if (users.isLocked(db, scope, now)) {
    throw AppError.new('auth.locked');
  }
  const hash = users.passwordHash(db, userId);
  const ok = hash !== null && hasher.verify(password, hash);
  if (ok) {
    users.resetThrottle(db, scope);
    return;
  }
  const lockedUntil = users.recordThrottleFailure(db, scope, now, 5, 60);
  audit.authEvent(db, userId, null, 'reauth_failed', { locked: lockedUntil !== null }, now);
  throw AppError.new('auth.wrong_password');
}

/** Complete a forced password change after an admin reset. */
export function completeForcedChange(
  db: Db,
  hasher: PasswordHasher,
  userId: number,
  newPassword: string,
  confirm: string,
  username: string,
): User {
  validatePassword(newPassword);
  if (newPassword !== confirm) {
    throw AppError.new('error.password_mismatch');
  }
  const hash = hasher.hash(newPassword);
  const now = nowMs();
  return db.txn((tx) => {
    const user = users.findById(tx, userId);
    if (!user) {
      throw AppError.new('error.user_missing');
    }
    if (!user.is_active) {
      throw AppError.new('auth.inactive');
    }
    if (!user.must_change_password) {
      throw AppError.new('error.password_change_not_required');
    }
    const currentHash = users.passwordHash(tx, userId);
    if (currentHash === null) {
      throw AppError.new('error.user_missing');
    }
    if (hasher.verify(newPassword, currentHash)) {
      throw AppError.new('error.password_same_as_old');
    }
    users.updatePassword(tx, userId, hash, false, now);
    audit.authEvent(tx, userId, username, 'password_changed', { forced: true }, now);
    audit.log(tx, userId, 'password_changed', 'user', String(userId), { forced: true }, null, now);
    const updated = users.findById(tx, userId);
    if (!updated) {
      throw AppError.new('error.user_missing');
    }
    return updated;
  });
}

export function changeCredentials(
  db: Db,
  hasher: PasswordHasher,
  userId: number,
  change: CredentialChange,
): User {
  requireCurrentPassword(db, hasher, userId, change.current_password);

  const trimmedUsername = change.new_username !== null ? change.new_username.trim() : null;
  const newUsername =
    trimmedUsername !== null && trimmedUsername !== '' ? validateUsername(trimmedUsername) : null;
  const trimmedDisplayName =
    change.new_display_name !== null ? change.new_display_name.trim() : null;
  const newDisplayName =
    trimmedDisplayName !== null && trimmedDisplayName !== ''
      ? validateDisplayName(trimmedDisplayName)
      : null;
  let newHash: string | null = null;
  if (change.new_password !== null && change.new_password !== '') {
    validatePassword(change.new_password);
    if (change.confirm_password !== change.new_password) {
      throw AppError.new('error.password_mismatch');
    }
    newHash = hasher.hash(change.new_password);
  }

  if (newUsername === null && newDisplayName === null && newHash === null) {
    throw AppError.new('error.no_changes');
  }

  const now = nowMs();
  let changed = false;
  return db.txn((tx) => {
    const actor: Actor = actorNew(userId, null);
    const existing = users.verifyActor(tx, actor);
    const changesIdentity =
      (newUsername !== null && newUsername !== existing.username) ||
      (newDisplayName !== null && newDisplayName !== existing.display_name);
    if (changesIdentity && existing.role !== 'admin') {
      throw AppError.new('error.admin_required');
    }
    if (newUsername !== null && newUsername !== existing.username) {
      if (users.findByUsername(tx, newUsername) !== null) {
        throw AppError.new('error.username_taken');
      }
      users.updateUsername(tx, userId, newUsername, now);
      changed = true;
      // Throttle scopes are keyed by username: clear old and new scopes.
      users.resetAllThrottles(tx, userId, existing.username);
      users.resetAllThrottles(tx, userId, newUsername);
      audit.authEvent(tx, userId, newUsername, 'username_changed', { old: existing.username }, now);
      audit.log(
        tx,
        userId,
        'username_changed',
        'user',
        String(userId),
        { old: existing.username, new: newUsername },
        null,
        now,
      );
    }
    if (newDisplayName !== null) {
      const old = existing.display_name;
      if (newDisplayName !== old) {
        users.updateDisplayName(tx, userId, newDisplayName, now);
        changed = true;
        audit.log(
          tx,
          userId,
          'display_name_changed',
          'user',
          String(userId),
          { old, new: newDisplayName },
          null,
          now,
        );
      }
    }
    if (newHash !== null) {
      if (change.new_password !== null) {
        const currentHash = users.passwordHash(tx, userId);
        if (currentHash === null) {
          throw AppError.new('error.user_missing');
        }
        if (hasher.verify(change.new_password, currentHash)) {
          throw AppError.new('error.password_same_as_old');
        }
      }
      users.updatePassword(tx, userId, newHash, false, now);
      changed = true;
      audit.authEvent(tx, userId, existing.username, 'password_changed', null, now);
      audit.log(tx, userId, 'password_changed', 'user', String(userId), null, null, now);
    }
    if (!changed) {
      throw AppError.new('error.no_changes');
    }
    const updated = users.findById(tx, userId);
    if (!updated) {
      throw AppError.new('error.user_missing');
    }
    return updated;
  });
}

/** Generate or rotate the one-time recovery code for a user. */
export function generateRecoveryCode(
  db: Db,
  hasher: PasswordHasher,
  userId: number,
  currentPassword: string,
): string {
  requireCurrentPassword(db, hasher, userId, currentPassword);
  const user = users.findById(db, userId);
  if (!user) {
    throw AppError.new('error.user_missing');
  }
  const code = recoveryCode();
  const hash = hasher.hash(normalizeRecoveryCode(code));
  const now = nowMs();
  db.txn((tx) => {
    users.replaceRecoveryCode(tx, userId, hash, now);
    audit.authEvent(tx, userId, user.username, 'recovery_code_generated', null, now);
    audit.log(tx, userId, 'recovery_code_generated', 'user', String(userId), null, null, now);
  });
  return code;
}

/** Forgot-password flow: consume a recovery code and set a new password. */
export function resetWithRecovery(
  db: Db,
  hasher: PasswordHasher,
  usernameInput: string,
  codeInput: string,
  newPassword: string,
  confirm: string,
): void {
  validatePassword(newPassword);
  if (newPassword !== confirm) {
    throw AppError.new('error.password_mismatch');
  }
  const username = asciiLowercase(usernameInput.trim());
  const now = nowMs();
  const scope = `recovery:${username}`;

  if (users.isLocked(db, scope, now)) {
    throw AppError.new('auth.locked');
  }
  const user = users.findByUsername(db, username);
  if (!user || !user.is_active) {
    users.recordThrottleFailure(db, scope, now, 5, 60);
    throw AppError.new('auth.invalid_recovery');
  }
  const activeCode = users.activeRecoveryCode(db, user.id);
  if (!activeCode) {
    users.recordThrottleFailure(db, scope, now, 5, 60);
    throw AppError.new('auth.invalid_recovery');
  }
  const [codeId, codeHash] = activeCode;

  if (!hasher.verify(normalizeRecoveryCode(codeInput), codeHash)) {
    const lockedUntil = users.recordThrottleFailure(db, scope, now, 5, 60);
    audit.authEvent(
      db,
      user.id,
      username,
      'recovery_code_used',
      { success: false, locked: lockedUntil !== null },
      now,
    );
    throw AppError.new('auth.invalid_recovery');
  }

  const currentHash = users.passwordHash(db, user.id);
  if (currentHash === null) {
    throw AppError.new('error.user_missing');
  }
  if (hasher.verify(newPassword, currentHash)) {
    throw AppError.new('error.password_same_as_old');
  }

  const newHash = hasher.hash(newPassword);
  db.txn((tx) => {
    const current = users.findById(tx, user.id);
    if (!current) {
      throw AppError.new('error.user_missing');
    }
    if (!current.is_active) {
      throw AppError.new('auth.invalid_recovery');
    }
    if (!users.consumeRecoveryCode(tx, codeId, now)) {
      throw AppError.new('auth.invalid_recovery');
    }
    users.updatePassword(tx, user.id, newHash, false, now);
    users.resetThrottle(tx, scope);
    closeUserShift(
      tx,
      user.id,
      user.id,
      END_REASON_PASSWORD_RESET,
      'أُغلقت الوردية بعد استعادة كلمة المرور',
      now,
    );
    audit.authEvent(tx, user.id, username, 'recovery_code_used', { success: true }, now);
    audit.log(tx, user.id, 'password_reset_recovery', 'user', String(user.id), null, null, now);
  });
}

/** Force-end the open shift after authenticating an active user. */
export function forceEndActiveShift(
  db: Db,
  hasher: PasswordHasher,
  username: string,
  password: string,
): Shift {
  const now = nowMs();
  const normalized = asciiLowercase(username.trim());
  const scope = `override:${normalized}`;

  if (users.isLocked(db, scope, now)) {
    throw AppError.new('auth.locked');
  }
  const user = users.findByUsername(db, normalized);
  let valid = false;
  if (user && user.is_active) {
    const hash = users.passwordHash(db, user.id);
    valid = hash !== null && hasher.verify(password, hash);
  }
  if (!valid) {
    const lockedUntil = users.recordThrottleFailure(db, scope, now, 5, 60);
    audit.authEvent(
      db,
      user ? user.id : null,
      normalized,
      'approval_failed',
      { reason: 'force_end_shift', locked: lockedUntil !== null },
      now,
    );
    throw AppError.new('auth.invalid_credentials');
  }
  const approval = user as User;
  users.resetThrottle(db, scope);

  if (approval.must_change_password) {
    throw AppError.new('must_change_password');
  }
  return db.txn((tx) => {
    const currentApproval = requireAdmin(tx, actorNew(approval.id, null));
    if (currentApproval.must_change_password) {
      throw AppError.new('must_change_password');
    }
    const open = shifts.currentOpen(tx);
    if (!open) {
      throw AppError.new('error.no_active_shift');
    }
    shifts.close(
      tx,
      open.id,
      null,
      null,
      null,
      'أُنهيت الوردية لبدء وردية جديدة',
      'forced',
      approval.id,
      now,
    );
    audit.log(
      tx,
      approval.id,
      'shift_forced_end',
      'shift',
      String(open.id),
      { previous_user_id: open.user_id },
      null,
      now,
    );
    const closed = shifts.find(tx, open.id);
    if (!closed) {
      throw AppError.new('error.shift_not_open');
    }
    return closed;
  });
}

export function lock(db: Db, userId: number): void {
  audit.authEvent(db, userId, null, 'lock', null, nowMs());
}

export function unlock(db: Db, hasher: PasswordHasher, user: User, password: string): void {
  const now = nowMs();
  const current = users.findById(db, user.id);
  if (!current) {
    throw AppError.new('error.user_missing');
  }
  if (!current.is_active) {
    throw AppError.new('auth.inactive');
  }
  if (current.must_change_password) {
    throw AppError.new('must_change_password');
  }
  const scope = `unlock:${current.username}`;
  if (users.isLocked(db, scope, now)) {
    throw AppError.new('auth.locked');
  }
  const hash = users.passwordHash(db, user.id);
  const ok = hash !== null && hasher.verify(password, hash);
  if (!ok) {
    const lockedUntil = users.recordThrottleFailure(db, scope, now, 5, 60);
    audit.authEvent(
      db,
      user.id,
      current.username,
      'unlock_failed',
      { locked: lockedUntil !== null },
      now,
    );
    throw AppError.new('auth.wrong_password');
  }
  users.resetThrottle(db, scope);
  audit.authEvent(db, user.id, current.username, 'unlock', null, now);
}

/** End the current shift and audit the logout. Used by the logout button. */
export function closeCurrentShift(
  db: Db,
  user: User,
  shiftId: number,
  countedCashMinor: number | null,
  note: string | null,
  reason: string,
): ShiftSummary {
  const now = nowMs();
  return db.txn((tx) => {
    const open = shifts.currentOpen(tx);
    if (!open) {
      throw AppError.new('error.no_active_shift');
    }
    if (open.id !== shiftId || open.user_id !== user.id) {
      throw AppError.new('error.shift_mismatch');
    }
    shifts.close(tx, open.id, countedCashMinor, null, null, note, reason, user.id, now);
    audit.authEvent(tx, user.id, user.username, 'logout', { shift_id: open.id, reason }, now);
    audit.log(
      tx,
      user.id,
      'shift_closed',
      'shift',
      String(open.id),
      { counted_cash_minor: countedCashMinor, reason },
      open.id,
      now,
    );
    const closed = shifts.find(tx, open.id);
    if (!closed) {
      throw AppError.new('error.shift_not_open');
    }
    return shifts.summary(tx, closed);
  });
}

/** Used by admin flows that force another user's session to end. */
export function closeUserShift(
  conn: Db,
  userId: number,
  actorId: number,
  reason: string,
  note: string,
  now: number,
): number | null {
  const open = shifts.currentOpen(conn);
  if (!open) {
    return null;
  }
  if (open.user_id !== userId) {
    return null;
  }
  shifts.close(conn, open.id, null, null, null, note, reason, actorId, now);
  audit.log(
    conn,
    actorId,
    'shift_forced_end',
    'shift',
    String(open.id),
    { user_id: userId, reason },
    null,
    now,
  );
  return open.id;
}

/** Called by admin password reset; must run inside a transaction. */
export function resetPasswordForUser(
  conn: Db,
  hasher: PasswordHasher,
  target: User,
  actorId: number,
  now: number,
): string {
  const temporary = temporaryPassword();
  const hash = hasher.hash(temporary);
  replaceUserPassword(conn, target.id, hash, true, now);
  closeUserShift(
    conn,
    target.id,
    actorId,
    END_REASON_PASSWORD_RESET,
    'أُنهيت الوردية بعد إعادة تعيين كلمة المرور',
    now,
  );
  audit.authEvent(conn, target.id, target.username, 'password_reset', { by: actorId }, now);
  audit.log(
    conn,
    actorId,
    'password_reset',
    'user',
    String(target.id),
    { username: target.username },
    null,
    now,
  );
  return temporary;
}
