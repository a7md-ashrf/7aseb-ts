/**
 * Port of 7aseb-rs/src/services/mod.rs
 *
 * Services container and the full startup sequence.
 */
import { DatabaseSync } from 'node:sqlite';
import { errDetail, AppError } from '@shared/domain/errors';
import type { Settings } from '@shared/domain/settings';
import type { Diagnostics, StartupInfo } from '@shared/domain/system';
import { APP_VERSION } from '@shared/version';
import * as auditRepo from '../data/audit';
import { Db, checkAppInvariants, ensureFts5, touchLastSeen } from '../data/db';
import * as shiftsRepo from '../data/shifts';
import * as stockRepo from '../data/stock';
import * as treasuryRepo from '../data/treasury';
import * as usersRepo from '../data/users';
import { detectClockAnomaly, detectSessionClockJump, nowMs } from '../platform/clock';
import { logInfo, logWarn } from '../platform/logging';
import type { Paths } from '../platform/paths';
import * as backupService from './backup';
import { PEPPER_VERIFIER_TEXT, PasswordHasher, decodePepper } from './password';
import * as seedService from './seed';
import * as settingsService from './settings';
import * as usersService from './users';

export type { Diagnostics, StartupInfo };

export interface Services {
  db: Db;
  paths: Paths;
  hasher: PasswordHasher;
  startup: StartupInfo;
  sqliteVersion: string;
  settings(): Settings;
  hasUsers(): boolean;
  diagnostics(): Diagnostics;
}

export interface InitOptions {
  /** Equivalent of Rust's `cfg!(debug_assertions)` for HASEB_DEV_SEED. */
  devBuild?: boolean;
}

/** Full startup sequence (port of `Services::init`). */
export async function initServices(paths: Paths, options: InitOptions = {}): Promise<Services> {
  const devBuild = options.devBuild ?? process.env.NODE_ENV !== 'production';

  logInfo('starting 7aseb', { version: APP_VERSION, db: paths.dbPath });

  const db = await Db.open(paths.dbPath, paths.backupDir);
  try {
    settingsService.ensureDefaultBackupDir(db, paths.backupDir);
    // Migrations have run in Db::open, so it is safe to write the audit row
    // for a restore whose marker was left before the last exit.
    backupService.flushPendingRestoreAudit(db, paths);

    const hasher = buildHasher(db);

    const now = nowMs();
    // Anchor the steady clock at startup so jumps are noticed from the first
    // UI tick rather than after the first auto-lock poll.
    detectSessionClockJump(now);
    if (db.metaGet('installed_at') === null) {
      db.metaSet('installed_at', String(now));
    }
    db.metaSet('app_version', APP_VERSION);
    db.metaSet('schema_version', db.schemaVersion());

    const lastSeenRaw = db.metaGet('last_seen_at');
    let lastSeen: number | null = null;
    if (lastSeenRaw !== null && /^[+-]?\d+$/.test(lastSeenRaw.trim())) {
      const parsed = Number(lastSeenRaw.trim());
      if (Number.isFinite(parsed)) {
        lastSeen = parsed;
      }
    }
    const clockAnomaly = detectClockAnomaly(lastSeen, now);
    touchLastSeen(db, now);
    if (clockAnomaly !== null) {
      auditRepo.log(
        db,
        null,
        'clock_anomaly',
        'system',
        null,
        { detail: clockAnomaly, last_seen_at: lastSeen },
        null,
        now,
      );
      logWarn('clock anomaly detected', { detail: clockAnomaly });
    }

    // close_stale writes `shift_auto_closed` audit rows inside its txn.
    const closed = db.txn((tx) => shiftsRepo.closeStale(tx, now));
    if (closed.length > 0) {
      logWarn('closed stale shifts', { count: closed.length });
    }

    const ledgerMismatches = db.txn((tx) => {
      const mismatches = stockRepo.ledgerMismatches(tx);
      for (const mismatch of mismatches) {
        auditRepo.log(
          tx,
          null,
          'ledger_mismatch',
          'product',
          String(mismatch.product_id),
          {
            name: mismatch.product_name,
            cached_stock: mismatch.cached_stock,
            ledger_sum: mismatch.ledger_sum,
          },
          null,
          now,
        );
      }
      return mismatches;
    });

    const devSeedEnv = process.env.HASEB_DEV_SEED;
    const devSeed =
      devSeedEnv !== undefined && (devSeedEnv === '1' || devSeedEnv.toLowerCase() === 'true');
    if (devSeed && devBuild) {
      seedService.seedDev(db, hasher);
    } else if (devSeed) {
      logWarn('HASEB_DEV_SEED ignored in release build');
    }

    const settings = settingsService.load(db);
    try {
      const dailyPath = await backupService.autoDaily(db, settings, paths);
      if (dailyPath !== null) {
        logInfo('daily backup created', { path: dailyPath });
      }
    } catch (error) {
      const failure =
        error instanceof AppError ? error : AppError.withDetail('error.database', String(error));
      logWarn('daily backup failed', { error: failure.logDetail() });
    }

    const hasUsers = usersRepo.countUsers(db) > 0;
    const roleReviewPending = usersService.roleReviewPending(db);
    const treasuryInitialized = treasuryRepo.initialized(db);

    logInfo('startup complete', {
      schema: db.schemaVersion(),
      users: hasUsers,
      pepper: hasher.pepperEnabled(),
    });

    const startup: StartupInfo = {
      has_users: hasUsers,
      role_review_pending: roleReviewPending,
      treasury_initialized: treasuryInitialized,
      settings,
      clock_anomaly: clockAnomaly,
      ledger_mismatches: ledgerMismatches,
    };

    return {
      db,
      paths,
      hasher,
      startup,
      sqliteVersion: sqliteVersion(),
      settings(): Settings {
        return settingsService.load(db);
      },
      hasUsers(): boolean {
        return usersRepo.countUsers(db) > 0;
      },
      diagnostics(): Diagnostics {
        const mismatches = stockRepo.ledgerMismatches(db);
        const integrityRow = db.get<{ quick_check: string }>('PRAGMA quick_check');
        const schemaRow = db.get<{ version: string }>(
          "SELECT COALESCE(MAX(version), '0') AS version FROM schema_migrations",
        );
        let ftsOk = true;
        try {
          ensureFts5(db);
        } catch {
          ftsOk = false;
        }
        return {
          app_version: APP_VERSION,
          schema_version: schemaRow?.version ?? '0',
          db_path: paths.dbPath,
          data_dir: paths.dataDir,
          backup_dir: paths.backupDir,
          integrity: integrityRow?.quick_check ?? '',
          fts_ok: ftsOk,
          pepper_enabled: hasher.pepperEnabled(),
          ledger_mismatches: mismatches,
          invariant_violations: checkAppInvariants(db),
          clock_anomaly: clockAnomaly,
          has_users: usersRepo.countUsers(db) > 0,
        };
      },
    };
  } catch (error) {
    try {
      db.close();
    } catch {
      // Already closed.
    }
    throw error;
  }
}

function ensurePepperVerifier(db: Db, hasher: PasswordHasher): void {
  if (hasher.pepperEnabled() && db.metaGet('pepper_verifier') === null) {
    const verifier = hasher.hash(PEPPER_VERIFIER_TEXT);
    db.metaSet('pepper_verifier', verifier);
  }
}

function buildHasher(db: Db): PasswordHasher {
  const raw = process.env.HASEB_PASSWORD_PEPPER;
  const envPepper = raw !== undefined && raw.trim() !== '' ? raw : null;
  const marker = db.metaGet('password_pepper_enabled');

  if (marker === null) {
    // A restored DB missing `app_meta.password_pepper_enabled` must not
    // silently rebind peppered hashing onto un-peppered existing password
    // hashes. Only a fresh (empty-`users`) DB may adopt HASEB_PASSWORD_PEPPER.
    const hasExistingUsers = usersRepo.countUsers(db) > 0;
    if (envPepper !== null && hasExistingUsers) {
      logWarn(
        'HASEB_PASSWORD_PEPPER is set but this database has no pepper marker and existing users; not rebinding to peppered hashing',
      );
      db.metaSet('password_pepper_enabled', '0');
      return new PasswordHasher(null);
    }
    const pepper = envPepper !== null ? decodePepper(envPepper) : null;
    db.metaSet('password_pepper_enabled', pepper !== null ? '1' : '0');
    const hasher = new PasswordHasher(pepper);
    ensurePepperVerifier(db, hasher);
    return hasher;
  }
  if (marker === '1') {
    if (envPepper === null) {
      throw errDetail(
        'error.pepper_missing',
        'password_pepper_enabled=1 but HASEB_PASSWORD_PEPPER is empty',
      );
    }
    const pepper = decodePepper(envPepper);
    if (pepper === null) {
      throw errDetail('error.pepper_missing', 'pepper could not be decoded');
    }
    const hasher = new PasswordHasher(pepper);
    ensurePepperVerifier(db, hasher);
    return hasher;
  }
  if (envPepper !== null) {
    logWarn(
      'HASEB_PASSWORD_PEPPER is set but this database was created without a pepper; ignoring it',
    );
  }
  return new PasswordHasher(null);
}

/** Small helper used by tests to probe the SQLite engine version. */
export function sqliteVersion(): string {
  const probe = new DatabaseSync(':memory:');
  try {
    const row = probe.prepare('SELECT sqlite_version() AS version').get() as
      { version: string } | undefined;
    return row ? row.version : 'unknown';
  } finally {
    probe.close();
  }
}
