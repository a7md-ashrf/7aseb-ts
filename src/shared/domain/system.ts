/**
 * Shared startup/diagnostics DTOs (port of types from
 * 7aseb-rs/src/services/mod.rs).
 */
import type { Settings } from './settings';
import type { LedgerMismatch } from './stock';

export interface StartupInfo {
  has_users: boolean;
  role_review_pending: boolean;
  treasury_initialized: boolean;
  settings: Settings;
  clock_anomaly: string | null;
  ledger_mismatches: LedgerMismatch[];
}

export interface Diagnostics {
  app_version: string;
  schema_version: string;
  db_path: string;
  data_dir: string;
  backup_dir: string;
  integrity: string;
  fts_ok: boolean;
  pepper_enabled: boolean;
  ledger_mismatches: LedgerMismatch[];
  /** Cross-table invariant violations found on startup. */
  invariant_violations: string[];
  clock_anomaly: string | null;
  has_users: boolean;
}
