/**
 * Port of 7aseb-rs/src/services/settings.rs
 */
import { AppError } from '@shared/domain/errors';
import { settingsAsMap, type Settings } from '@shared/domain/settings';
import type { Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as settingsRepo from '../data/settings';
import * as users from '../data/users';
import { nowMs } from '../platform/clock';
import { requireAdmin } from './users';

export function load(db: Db): Settings {
  return settingsRepo.load(db);
}

export function ensureDefaultBackupDir(db: Db, defaultDir: string): Settings {
  const settings = load(db);
  if (settings.backup_dir.trim() === '') {
    settings.backup_dir = defaultDir;
    settingsRepo.upsert(db, 'backup_dir', settings.backup_dir, null, nowMs());
  }
  return settings;
}

export function validate(settings: Settings): void {
  if (settings.language !== 'ar' && settings.language !== 'en') {
    throw AppError.new('error.language_invalid');
  }
  if (settings.return_window_days < 0 || settings.return_window_days > 3650) {
    throw AppError.new('error.return_window');
  }
  if (settings.auto_lock_minutes < 0 || settings.auto_lock_minutes > 240) {
    throw AppError.new('error.auto_lock');
  }
  if (
    settings.tax_rate_bps < 0 ||
    settings.tax_rate_bps > 10_000 ||
    settings.tax_rate_bps % 100 !== 0
  ) {
    throw AppError.new('error.tax_rate');
  }
  if (settings.tax_enabled && settings.tax_rate_bps <= 0) {
    throw AppError.new('error.tax_rate');
  }
  if (settings.backup_retention < 1 || settings.backup_retention > 365) {
    throw AppError.new('error.backup_retention');
  }
  const receiptPrefix = settings.receipt_prefix.trim();
  if (receiptPrefix === '') {
    throw AppError.new('error.receipt_prefix');
  }
  // Returns use the hardcoded prefix "RET"; a sale prefix of "RET" collides visually.
  if (receiptPrefix.toLowerCase() === 'ret') {
    throw AppError.new('error.receipt_prefix');
  }
  // Reject prefix characters that would break `PREFIX-YYYYMMDD-NNNN`.
  if (!/^[A-Za-z0-9_]*$/.test(receiptPrefix)) {
    throw AppError.new('error.receipt_prefix');
  }
  if (settings.receipt_width_mm < 58 || settings.receipt_width_mm > 120) {
    throw AppError.new('error.receipt_width');
  }
}

export function update(actor: Actor, db: Db, newSettings: Settings): Settings {
  validate(newSettings);
  const now = nowMs();
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    const oldMap = settingsAsMap(settingsRepo.load(tx));
    const newMap = settingsAsMap(newSettings);
    for (const [key, newValue] of newMap) {
      const oldValue = oldMap.get(key) ?? '';
      if (oldValue !== newValue) {
        settingsRepo.upsert(tx, key, newValue, actor.user_id, now);
        audit.log(
          tx,
          actor.user_id,
          'setting_changed',
          'setting',
          key,
          { old: oldValue, new: newValue },
          actor.shift_id,
          now,
        );
      }
    }
    return { ...newSettings };
  });
}

/** Language is a per-device preference and can be changed by any signed-in user. */
export function setLanguage(db: Db, actor: Actor | null, language: string): void {
  if (language !== 'ar' && language !== 'en') {
    throw AppError.new('error.language_invalid');
  }
  const now = nowMs();
  db.txn((tx) => {
    if (actor) {
      users.verifyActor(tx, actor);
    }
    const row = tx.get<{ value: string }>("SELECT value FROM settings WHERE key = 'language'");
    const old = row?.value ?? '';
    settingsRepo.upsert(tx, 'language', language, actor ? actor.user_id : null, now);
    if (old !== language) {
      audit.log(
        tx,
        actor ? actor.user_id : null,
        'language_changed',
        'setting',
        'language',
        { old, new: language },
        actor ? actor.shift_id : null,
        now,
      );
    }
  });
}
