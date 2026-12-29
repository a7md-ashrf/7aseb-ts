/**
 * Port of 7aseb-rs/src/services/backup.rs
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { formatBackupSize, type BackupInfo } from '@shared/domain/backup';
import { AppError, errDetail } from '@shared/domain/errors';
import type { Settings } from '@shared/domain/settings';
import { actorNew, type Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import { Db, validateBackupFile } from '../data/db';
import { businessDate, nowMs, timestampForFile } from '../platform/clock';
import { logWarn } from '../platform/logging';
import { createPrivateDir, type Paths } from '../platform/paths';
import { requireCurrentPassword } from './auth';
import { PEPPER_VERIFIER_TEXT, PasswordHasher, decodePepper } from './password';
import { requireAdminDb } from './users';

export type { BackupInfo };

export function backupDir(settings: Settings, paths: Paths): string {
  if (settings.backup_dir.trim() === '') {
    return paths.backupDir;
  }
  return settings.backup_dir.trim();
}

function ensureDir(dir: string): void {
  try {
    createPrivateDir(dir);
  } catch (error) {
    const message =
      error instanceof AppError ? (error.detail ?? error.message) : (error as Error).message;
    throw errDetail('error.backup_dir', message);
  }
}

function timestamp(): string {
  return timestampForFile(new Date());
}

/** Returns the backup path; creates an audit row for manual backups. */
export async function createBackup(
  db: Db,
  settings: Settings,
  paths: Paths,
  reason: string,
  actor: number | null,
  shiftId: number | null,
): Promise<string> {
  // Backups contain all user Argon2id hashes; a manual backup (`actor` set)
  // requires an active admin. Startup `autoDaily` passes null.
  if (actor !== null) {
    requireAdminDb(db, actorNew(actor, null));
  }
  const dir = backupDir(settings, paths);
  ensureDir(dir);
  const stamp = timestamp();
  const suffix = reason === '' ? '' : `-${reason}`;
  const destination = path.join(dir, `haseb-${stamp}${suffix}.sqlite3`);
  try {
    await db.backupTo(destination);
    validateBackupFile(destination);
  } catch (error) {
    // A partial/invalid file must not make auto_daily believe that today's
    // backup already succeeded.
    try {
      fs.rmSync(destination, { force: true });
    } catch {
      // Best effort cleanup.
    }
    throw error;
  }
  prune(dir, settings.backup_retention);

  audit.log(db, actor, 'backup_created', 'backup', destination, { reason }, shiftId, nowMs());
  return destination;
}

export async function autoDaily(db: Db, settings: Settings, paths: Paths): Promise<string | null> {
  if (!settings.auto_backup_daily) {
    return null;
  }
  const dir = backupDir(settings, paths);
  ensureDir(dir);
  const today = businessDate(nowMs());
  const prefix = `haseb-${today}-`;
  const already = fs
    .readdirSync(dir)
    .some((name) => name.startsWith(prefix) && name.endsWith('-daily.sqlite3'));
  if (already) {
    return null;
  }
  return createBackup(db, settings, paths, 'daily', null, null);
}

function isBackupFileName(name: string): boolean {
  return (
    (name.startsWith('haseb-') ||
      name.startsWith('safety-') ||
      name.startsWith('pre-migration-')) &&
    name.endsWith('.sqlite3')
  );
}

export function list(settings: Settings, paths: Paths): BackupInfo[] {
  const dir = backupDir(settings, paths);
  ensureDir(dir);
  const backups: BackupInfo[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!isBackupFileName(name)) {
      continue;
    }
    const fullPath = path.join(dir, name);
    const stat = fs.statSync(fullPath);
    backups.push({
      path: fullPath,
      file_name: name,
      size_bytes: stat.size,
      modified_ms: Math.trunc(stat.mtimeMs),
    });
  }
  backups.sort((a, b) => b.modified_ms - a.modified_ms);
  return backups;
}

function prune(dir: string, retention: number): void {
  const keep = Math.min(Math.max(retention, 1), 365);
  const files: Array<{ modified: number; filePath: string }> = [];
  for (const name of fs.readdirSync(dir)) {
    if (!isBackupFileName(name)) {
      continue;
    }
    const fullPath = path.join(dir, name);
    let modified: number;
    try {
      modified = Math.trunc(fs.statSync(fullPath).mtimeMs);
    } catch {
      modified = 0;
    }
    files.push({ modified, filePath: fullPath });
  }
  files.sort((a, b) => b.modified - a.modified);
  for (const entry of files.slice(keep)) {
    try {
      fs.rmSync(entry.filePath, { force: true });
    } catch {
      // Best effort, matching the Rust implementation.
    }
  }
}

export function validate(backupPath: string): void {
  validateBackupFile(backupPath);
}

function backupPepperInfo(backupPath: string): {
  requiresPepper: boolean;
  verifier: string | null;
} {
  let conn: DatabaseSync;
  try {
    conn = new DatabaseSync(backupPath, { readOnly: true });
  } catch (error) {
    throw errDetail('error.backup_invalid', (error as Error).message);
  }
  try {
    const db = Db.fromConnection(conn, backupPath);
    let marker: string | undefined;
    let verifier: string | undefined;
    try {
      const markerRow = db.get<{ value: string }>(
        "SELECT value FROM app_meta WHERE key = 'password_pepper_enabled'",
      );
      marker = markerRow?.value;
      const verifierRow = db.get<{ value: string }>(
        "SELECT value FROM app_meta WHERE key = 'pepper_verifier'",
      );
      verifier = verifierRow?.value;
    } catch (error) {
      throw errDetail('error.backup_invalid', (error as Error).message);
    }
    return { requiresPepper: marker === '1', verifier: verifier ?? null };
  } finally {
    try {
      conn.close();
    } catch {
      // Already closed.
    }
  }
}

const RESTORE_MARKER_PREFIX = 'pending-restore-';

/**
 * Persist the audit intent before replacing the database. The marker lives in
 * the default data dir (not the user-chosen backup dir), so it survives a
 * restore that also changes the backup-dir setting.
 */
function writeRestoreMarker(
  paths: Paths,
  actor: Actor,
  backupPath: string,
  safety: string,
): string {
  ensureDir(paths.backupDir);
  const marker = path.join(paths.backupDir, `${RESTORE_MARKER_PREFIX}${timestamp()}.json`);
  const payload = {
    actor_user_id: actor.user_id,
    backup_path: backupPath,
    detail: {
      safety_copy: safety,
      restored_from: backupPath,
    },
    at: nowMs(),
  };
  fs.writeFileSync(marker, JSON.stringify(payload));
  return marker;
}

/**
 * Flush markers created before a restore into the restored database. Called at
 * startup, after migrations, so the audit row is written against the restored
 * schema instead of the pre-restore one.
 */
export function flushPendingRestoreAudit(db: Db, paths: Paths): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(paths.backupDir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (!name.startsWith(RESTORE_MARKER_PREFIX) || !name.endsWith('.json')) {
      continue;
    }
    const markerPath = path.join(paths.backupDir, name);
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as Record<string, unknown>;
    } catch {
      logWarn('invalid pending restore marker; leaving it for inspection', {
        path: markerPath,
      });
      continue;
    }
    const actorId =
      typeof payload.actor_user_id === 'number' && Number.isSafeInteger(payload.actor_user_id)
        ? payload.actor_user_id
        : null;
    let actorExists = false;
    if (actorId !== null) {
      const row = db.get<{ count: number }>(
        'SELECT COUNT(*) AS count FROM users WHERE id = ?1',
        actorId,
      );
      actorExists = (row?.count ?? 0) > 0;
    }
    const backupPath = typeof payload.backup_path === 'string' ? payload.backup_path : null;
    const detail = payload.detail ?? {};
    const at = typeof payload.at === 'number' ? payload.at : nowMs();
    audit.log(
      db,
      actorExists ? actorId : null,
      'backup_restored',
      'backup',
      backupPath,
      detail,
      null,
      at,
    );
    fs.rmSync(markerPath, { force: true });
  }
}

export async function restore(
  actor: Actor,
  db: Db,
  hasher: PasswordHasher,
  settings: Settings,
  paths: Paths,
  backupPath: string,
  currentPassword: string,
): Promise<string> {
  requireAdminDb(db, actor);
  requireCurrentPassword(db, hasher, actor.user_id, currentPassword);
  validateBackupFile(backupPath);
  const { requiresPepper, verifier } = backupPepperInfo(backupPath);
  if (requiresPepper) {
    const envPepperRaw = process.env.HASEB_PASSWORD_PEPPER;
    const envPepper =
      envPepperRaw !== undefined && envPepperRaw.trim() !== '' ? envPepperRaw : null;
    let decoded: Uint8Array | null = null;
    if (envPepper !== null) {
      try {
        decoded = decodePepper(envPepper);
      } catch {
        decoded = null;
      }
    }
    if (decoded === null) {
      throw errDetail(
        'error.pepper_missing',
        'backup requires HASEB_PASSWORD_PEPPER; set it before restoring',
      );
    }
    if (verifier !== null) {
      const candidate = new PasswordHasher(decoded);
      if (!candidate.verify(PEPPER_VERIFIER_TEXT, verifier)) {
        throw AppError.new('error.pepper_mismatch');
      }
    } else {
      logWarn('backup has no pepper verifier; cannot prove the supplied pepper is correct');
    }
  }

  const dir = backupDir(settings, paths);
  ensureDir(dir);
  const safety = path.join(dir, `safety-before-restore-${timestamp()}.sqlite3`);
  await db.backupTo(safety);
  validateBackupFile(safety);
  // The restored DB replaces every row, so record the intent on disk first
  // and flush it into the restored DB at the next startup.
  const marker = writeRestoreMarker(paths, actor, backupPath, safety);

  try {
    db.restoreFrom(backupPath);
  } catch (error) {
    // No restore happened: don't leave a marker that would produce a false
    // audit row on the next startup.
    try {
      fs.rmSync(marker, { force: true });
    } catch {
      // Ignore cleanup failure.
    }
    throw error;
  }
  return safety;
}

export function formatSize(bytes: number): string {
  return formatBackupSize(bytes);
}
