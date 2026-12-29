/**
 * Port of 7aseb-rs/src/data/users.rs
 */
import { AppError } from '@shared/domain/errors';
import { saturatingSubI64, toBigInt } from '@shared/domain/money';
import { parseRole, type Actor, type Role, type User } from '@shared/domain/user';
import type { Db } from './db';
import { intToBool, invalidData } from './helpers';

const USER_COLUMNS = `id, username, display_name, role, is_active, must_change_password,
     created_at, last_login_at`;

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: string;
  is_active: number;
  must_change_password: number;
  created_at: number;
  last_login_at: number | null;
}

function mapUser(row: UserRow): User {
  const role = parseRole(row.role);
  if (role === null) {
    invalidData(`invalid user role: ${row.role}`);
  }
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    role,
    is_active: intToBool(row.is_active),
    must_change_password: intToBool(row.must_change_password),
    created_at: row.created_at,
    last_login_at: row.last_login_at,
  };
}

export function findById(db: Db, id: number): User | null {
  const row = db.get<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?1`, id);
  return row ? mapUser(row) : null;
}

export function findByUsername(db: Db, username: string): User | null {
  const row = db.get<UserRow>(`SELECT ${USER_COLUMNS} FROM users WHERE username = ?1`, username);
  return row ? mapUser(row) : null;
}

export function list(db: Db): User[] {
  return db.all<UserRow>(`SELECT ${USER_COLUMNS} FROM users ORDER BY username`).map(mapUser);
}

export function countUsers(db: Db): number {
  const row = db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users');
  return row?.count ?? 0;
}

/**
 * Verify an in-memory Actor against the database: the user must exist and be
 * active. Rejects stale actors whose user was deactivated after the session
 * started.
 */
export function verifyActor(db: Db, actor: Actor): User {
  const user = findById(db, actor.user_id);
  if (!user) {
    throw AppError.new('error.user_missing');
  }
  if (!user.is_active) {
    throw AppError.new('auth.inactive');
  }
  return user;
}

export function listActiveNames(db: Db): Array<[number, string]> {
  const rows = db.all<{ id: number; display_name: string }>(
    'SELECT id, display_name FROM users WHERE is_active = 1 ORDER BY display_name',
  );
  return rows.map((row) => [row.id, row.display_name]);
}

export function countActiveAdmins(db: Db): number {
  const row = db.get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM users WHERE is_active = 1 AND role = 'admin'",
  );
  return row?.count ?? 0;
}

export interface NewUser {
  username: string;
  display_name: string;
  role: Role;
  password_hash: string;
  must_change_password: boolean;
  created_by: number | null;
}

export function insert(db: Db, user: NewUser, now: number): number {
  const result = db.run(
    `INSERT INTO users(
        username, display_name, password_hash, role, is_active, must_change_password,
        created_at, updated_at, password_changed_at, created_by
     ) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?6, ?6, ?7)`,
    user.username,
    user.display_name,
    user.password_hash,
    user.role,
    user.must_change_password ? 1 : 0,
    now,
    user.created_by,
  );
  return Number(result.lastInsertRowid);
}

export function passwordHash(db: Db, id: number): string | null {
  const row = db.get<{ password_hash: string }>(
    'SELECT password_hash FROM users WHERE id = ?1',
    id,
  );
  return row ? row.password_hash : null;
}

export function updatePassword(
  db: Db,
  id: number,
  hash: string,
  mustChange: boolean,
  now: number,
): void {
  const row = db.get<{ username: string }>('SELECT username FROM users WHERE id = ?1', id);
  db.run(
    `UPDATE users SET password_hash = ?1, must_change_password = ?2,
     password_changed_at = ?3, updated_at = ?3
     WHERE id = ?4`,
    hash,
    mustChange ? 1 : 0,
    now,
    id,
  );
  // `login_throttle` is the single source of truth for lockouts: a password
  // change must clear every scope for that user.
  if (row) {
    resetAllThrottles(db, id, row.username);
  }
}

export function updateUsername(db: Db, id: number, username: string, now: number): void {
  db.run('UPDATE users SET username = ?1, updated_at = ?2 WHERE id = ?3', username, now, id);
}

export function updateDisplayName(db: Db, id: number, displayName: string, now: number): void {
  db.run('UPDATE users SET display_name = ?1, updated_at = ?2 WHERE id = ?3', displayName, now, id);
}

export function setActive(db: Db, id: number, active: boolean, now: number): void {
  db.run('UPDATE users SET is_active = ?1, updated_at = ?2 WHERE id = ?3', active ? 1 : 0, now, id);
}

export function updateRole(db: Db, id: number, role: Role, now: number): void {
  db.run('UPDATE users SET role = ?1, updated_at = ?2 WHERE id = ?3', role, now, id);
}

export function recordLogin(db: Db, id: number, now: number): void {
  db.run('UPDATE users SET last_login_at = ?1, updated_at = ?1 WHERE id = ?2', now, id);
}

/**
 * Clear every brute-force throttle scope belonging to a user (or username).
 * Called after password/username changes and successful login.
 */
export function resetAllThrottles(db: Db, userId: number, username: string): void {
  for (const scope of [
    `login:${username}`,
    `reauth:${userId}`,
    `unlock:${username}`,
    `recovery:${username}`,
    `override:${username}`,
  ]) {
    resetThrottle(db, scope);
  }
}

export function replaceRecoveryCode(db: Db, userId: number, codeHash: string, now: number): void {
  db.run('DELETE FROM admin_recovery_codes WHERE user_id = ?1 AND used_at IS NULL', userId);
  db.run(
    'INSERT INTO admin_recovery_codes(user_id, code_hash, created_at) VALUES (?1, ?2, ?3)',
    userId,
    codeHash,
    now,
  );
}

export function activeRecoveryCode(db: Db, userId: number): [number, string] | null {
  const row = db.get<{ id: number; code_hash: string }>(
    `SELECT id, code_hash FROM admin_recovery_codes
     WHERE user_id = ?1 AND used_at IS NULL ORDER BY id DESC LIMIT 1`,
    userId,
  );
  return row ? [row.id, row.code_hash] : null;
}

export function consumeRecoveryCode(db: Db, codeId: number, now: number): boolean {
  const changed = db.run(
    'UPDATE admin_recovery_codes SET used_at = ?1 WHERE id = ?2 AND used_at IS NULL',
    now,
    codeId,
  ).changes;
  return changed === 1;
}

// ---------------------------------------------------------------------------
// Login throttling
// ---------------------------------------------------------------------------

export interface Throttle {
  failed_count: number;
  locked_until: number | null;
  last_attempt_at: number;
}

/** Failed attempts older than this (while not locked) decay to zero. */
export const THROTTLE_DECAY_MS = 15 * 60 * 1000;

export function throttle(db: Db, scope: string): Throttle | null {
  const row = db.get<Throttle>(
    'SELECT failed_count, locked_until, last_attempt_at FROM login_throttle WHERE username = ?1',
    scope,
  );
  return row ?? null;
}

function saturatingSub(a: number, b: number): number {
  return Number(saturatingSubI64(toBigInt(a), toBigInt(b)));
}

/** Returns true when the scope is currently locked. */
export function isLocked(db: Db, scope: string, now: number): boolean {
  const state = throttle(db, scope);
  if (!state) {
    return false;
  }
  if (state.locked_until !== null) {
    if (state.locked_until > now) {
      return true;
    }
    // Lockout expired: reset the consecutive counter.
    resetThrottle(db, scope);
  } else if (
    state.failed_count > 0 &&
    saturatingSub(now, state.last_attempt_at) > THROTTLE_DECAY_MS
  ) {
    // Stale partial failures decay; `last_attempt_at` is read.
    resetThrottle(db, scope);
  }
  return false;
}

/** Record a failure and return the lockout timestamp when the threshold is reached. */
export function recordThrottleFailure(
  db: Db,
  scope: string,
  now: number,
  maxFailures: number,
  lockSeconds: number,
): number | null {
  const existing = throttle(db, scope);
  // A stale partial count (not locked, older than the decay window) restarts from zero.
  let prior: number;
  if (existing) {
    if (
      existing.locked_until === null &&
      saturatingSub(now, existing.last_attempt_at) > THROTTLE_DECAY_MS
    ) {
      prior = 0;
    } else {
      prior = existing.failed_count;
    }
  } else {
    prior = 0;
  }
  const failed = prior + 1;
  const lockedUntil = failed >= maxFailures ? now + lockSeconds * 1000 : null;
  db.run(
    `INSERT INTO login_throttle(username, failed_count, locked_until, last_attempt_at)
     VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(username) DO UPDATE SET
         failed_count = excluded.failed_count,
         locked_until = excluded.locked_until,
         last_attempt_at = excluded.last_attempt_at`,
    scope,
    failed,
    lockedUntil,
    now,
  );
  return lockedUntil;
}

export function resetThrottle(db: Db, scope: string): void {
  db.run('DELETE FROM login_throttle WHERE username = ?1', scope);
}
