/**
 * Port of 7aseb-rs/src/data/db.rs
 *
 * SQLite access via Node's built-in `node:sqlite` (DatabaseSync). Migrations
 * are the exact SQL files from the Rust implementation and are applied by the
 * same version names into `schema_migrations`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { AppError, appErrorFromSqliteMessage, errDetail, toAppError } from '@shared/domain/errors';
import { nowMs, timestampForFile } from '../platform/clock';
import { logInfo, logWarn } from '../platform/logging';
import { createPrivateDir } from '../platform/paths';

import m0001 from './migrations/0001_init.sql?raw';
import m0002 from './migrations/0002_seed_settings.sql?raw';
import m0003 from './migrations/0003_hardening_triggers.sql?raw';
import m0004 from './migrations/0004_drop_product_unit.sql?raw';
import m0005 from './migrations/0005_cleanup_and_invariants.sql?raw';
import m0006 from './migrations/0006_schema_invariants.sql?raw';
import m0007 from './migrations/0007_rbac_stock_and_receivables.sql?raw';
import m0008 from './migrations/0008_return_disposition_and_hardening.sql?raw';
import m0009 from './migrations/0009_versatile_stock_keys_and_category_delete.sql?raw';
import m0010 from './migrations/0010_unified_treasury_and_purchases.sql?raw';
import m0011 from './migrations/0011_stock_key_usage_limits.sql?raw';
import m0012 from './migrations/0012_single_treasury_balance.sql?raw';
import m0013 from './migrations/0013_stock_key_usage_guard.sql?raw';
import m0014 from './migrations/0014_drop_treasury_projection.sql?raw';
import m0015 from './migrations/0015_sale_offer_discounts.sql?raw';

export const MIGRATIONS: ReadonlyArray<readonly [string, string]> = [
  ['0001_init', m0001],
  ['0002_seed_settings', m0002],
  ['0003_hardening_triggers', m0003],
  ['0004_drop_product_unit', m0004],
  ['0005_cleanup_and_invariants', m0005],
  ['0006_schema_invariants', m0006],
  ['0007_rbac_stock_and_receivables', m0007],
  ['0008_return_disposition_and_hardening', m0008],
  ['0009_versatile_stock_keys_and_category_delete', m0009],
  ['0010_unified_treasury_and_purchases', m0010],
  ['0011_stock_key_usage_limits', m0011],
  ['0012_single_treasury_balance', m0012],
  ['0013_stock_key_usage_guard', m0013],
  ['0014_drop_treasury_projection', m0014],
  ['0015_sale_offer_discounts', m0015],
];

export type SqlValue = null | number | bigint | string | Uint8Array;
export type SqlParam = SqlValue | boolean | undefined;

export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

function bindValue(value: SqlParam): SqlValue {
  if (value === undefined) {
    return null;
  }
  if (typeof value === 'boolean') {
    return value ? 1n : 0n;
  }
  // node:sqlite binds JS numbers as REAL; rusqlite binds i64 as INTEGER.
  // Bind safe integers as BigInt so TEXT affinity and typeof() match Rust.
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return BigInt(value);
  }
  return value;
}

function normalizeValue(value: unknown): unknown {
  if (typeof value === 'bigint') {
    if (value >= MIN_SAFE && value <= MAX_SAFE) {
      return Number(value);
    }
    return value;
  }
  return value;
}

function normalizeRow<T>(row: Record<string, unknown>): T {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(row)) {
    out[key] = normalizeValue(row[key]);
  }
  return out as T;
}

function mapSqliteError(error: unknown): never {
  if (error instanceof AppError) {
    throw error;
  }
  const message = error instanceof Error ? error.message : String(error);
  throw appErrorFromSqliteMessage(message);
}

function rawMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class Db {
  private conn: DatabaseSync;
  readonly path: string;

  private constructor(conn: DatabaseSync, dbPath: string) {
    this.conn = conn;
    this.path = dbPath;
  }

  /** Wrap an already-opened connection (used by read-only backup validation). */
  static fromConnection(conn: DatabaseSync, dbPath: string): Db {
    return new Db(conn, dbPath);
  }

  // -------------------------------------------------------------------------
  // Opening and lifecycle
  // -------------------------------------------------------------------------

  static async open(dbPath: string, preMigrationBackupDir: string): Promise<Db> {
    const parent = path.dirname(dbPath);
    if (parent && parent !== '.') {
      try {
        fs.mkdirSync(parent, { recursive: true });
      } catch (error) {
        throw errDetail(
          'error.create_data_dir',
          `could not create ${parent}: ${rawMessage(error)}`,
        );
      }
    }
    let conn: DatabaseSync;
    try {
      conn = new DatabaseSync(dbPath);
    } catch (error) {
      throw errDetail('error.database_open', `could not open ${dbPath}: ${rawMessage(error)}`);
    }
    const db = new Db(conn, dbPath);
    try {
      prepareConnection(conn);
      ensureFts5(db);

      const hasExistingSchema = tableExists(db, 'users');
      if (hasExistingSchema) {
        const pending = pendingMigrations(db);
        if (pending.length > 0) {
          await createPreMigrationBackup(conn, preMigrationBackupDir);
        }
      }

      migrate(db);
      quickCheck(db);
      for (const issue of checkAppInvariants(db)) {
        logWarn('application invariant violation', { issue });
      }
    } catch (error) {
      try {
        conn.close();
      } catch {
        // Already closed.
      }
      throw toAppError(error);
    }
    return db;
  }

  /** In-memory database used by tests (mirrors `Db::open_in_memory`). */
  static openInMemory(): Db {
    const conn = new DatabaseSync(':memory:');
    const db = new Db(conn, ':memory:');
    try {
      prepareConnection(conn);
      ensureFts5(db);
      migrate(db);
    } catch (error) {
      try {
        conn.close();
      } catch {
        // Already closed.
      }
      throw toAppError(error);
    }
    return db;
  }

  close(): void {
    this.conn.close();
  }

  // -------------------------------------------------------------------------
  // Query helpers (mirror rusqlite's Connection surface used by the port)
  // -------------------------------------------------------------------------

  exec(sql: string): void {
    try {
      this.conn.exec(sql);
    } catch (error) {
      mapSqliteError(error);
    }
  }

  run(sql: string, ...params: SqlParam[]): RunResult {
    try {
      const stmt = this.conn.prepare(sql);
      const result = stmt.run(...params.map(bindValue));
      const changes = typeof result.changes === 'bigint' ? Number(result.changes) : result.changes;
      return { changes, lastInsertRowid: result.lastInsertRowid };
    } catch (error) {
      return mapSqliteError(error);
    }
  }

  get<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): T | undefined {
    try {
      const stmt = this.conn.prepare(sql);
      stmt.setReadBigInts(true);
      const row = stmt.get(...params.map(bindValue));
      return row ? normalizeRow<T>(row) : undefined;
    } catch (error) {
      return mapSqliteError(error);
    }
  }

  all<T = Record<string, unknown>>(sql: string, ...params: SqlParam[]): T[] {
    try {
      const stmt = this.conn.prepare(sql);
      stmt.setReadBigInts(true);
      return stmt.all(...params.map(bindValue)).map((row) => normalizeRow<T>(row));
    } catch (error) {
      return mapSqliteError(error);
    }
  }

  /**
   * Run a synchronous callback inside a single immediate transaction.
   * The callback must not return a Promise.
   */
  txn<T>(fn: (db: Db) => T): T {
    this.exec('BEGIN IMMEDIATE;');
    try {
      const value = fn(this);
      if (
        value !== null &&
        (typeof value === 'object' || typeof value === 'function') &&
        typeof (value as { then?: unknown }).then === 'function'
      ) {
        throw new Error('db.txn callbacks must be synchronous');
      }
      this.exec('COMMIT;');
      return value;
    } catch (error) {
      try {
        this.exec('ROLLBACK;');
      } catch {
        // Transaction may already have been rolled back by SQLite.
      }
      throw toAppError(error);
    }
  }

  // -------------------------------------------------------------------------
  // app_meta helpers
  // -------------------------------------------------------------------------

  metaGet(key: string): string | null {
    const row = this.get<{ value: string }>('SELECT value FROM app_meta WHERE key = ?1', key);
    return row ? row.value : null;
  }

  metaSet(key: string, value: string): void {
    this.run(
      `INSERT INTO app_meta(key, value) VALUES (?1, ?2)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }

  schemaVersion(): string {
    const row = this.get<{ version: string | null }>(
      "SELECT COALESCE(MAX(version), '0') AS version FROM schema_migrations",
    );
    return row?.version ?? '0';
  }

  // -------------------------------------------------------------------------
  // Backups
  // -------------------------------------------------------------------------

  /** Copy the live database into `destination` using the SQLite backup API. */
  async backupTo(destination: string): Promise<void> {
    const parent = path.dirname(destination);
    if (parent && parent !== '.') {
      createPrivateDir(parent);
    }
    try {
      fs.rmSync(destination, { force: true });
    } catch {
      // Best effort; backup overwrites the destination.
    }
    try {
      await backup(this.conn, destination);
    } catch (error) {
      throw appErrorFromSqliteMessage(rawMessage(error));
    }
    // Backups contain password hashes and all sales data; never leave a
    // user-chosen backup folder's files readable by other local users.
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(destination, 0o600);
      } catch {
        // Best effort.
      }
    }
    const target = new DatabaseSync(destination);
    try {
      target.exec('PRAGMA journal_mode=DELETE;');
    } catch (error) {
      throw appErrorFromSqliteMessage(rawMessage(error));
    } finally {
      target.close();
    }
  }

  /**
   * Replace the live database with a validated backup file.
   *
   * File-backed DBs only: the live connection is closed, the backup file is
   * atomically moved over the DB path (WAL/SHM sidecars removed), and the
   * connection is reopened. The app forces a restart after a restore, exactly
   * like the Rust implementation.
   */
  restoreFrom(backupPath: string): void {
    validateBackupFile(backupPath);
    if (this.path === ':memory:') {
      throw errDetail(
        'error.backup_invalid',
        'cannot restore a file backup into an in-memory database',
      );
    }
    const temp = `${this.path}.restore-${process.pid}-${Date.now()}.tmp`;
    try {
      fs.copyFileSync(backupPath, temp);
      if (process.platform !== 'win32') {
        try {
          fs.chmodSync(temp, 0o600);
        } catch {
          // Best effort.
        }
      }
    } catch (error) {
      try {
        fs.rmSync(temp, { force: true });
      } catch {
        // Ignore cleanup failure.
      }
      throw errDetail('error.backup_invalid', rawMessage(error));
    }

    try {
      this.conn.close();
    } catch {
      // Already closed.
    }

    try {
      for (const suffix of ['-wal', '-shm', '-journal']) {
        try {
          fs.rmSync(`${this.path}${suffix}`, { force: true });
        } catch {
          // Ignore missing sidecars.
        }
      }
      if (process.platform === 'win32') {
        fs.rmSync(this.path, { force: true });
      }
      fs.renameSync(temp, this.path);
    } catch (error) {
      try {
        fs.rmSync(temp, { force: true });
      } catch {
        // Ignore cleanup failure.
      }
      throw errDetail('error.backup_invalid', rawMessage(error));
    }

    try {
      const conn = new DatabaseSync(this.path);
      prepareConnection(conn);
      this.conn = conn;
    } catch (error) {
      throw errDetail('error.database_open', `could not open ${this.path}: ${rawMessage(error)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Connection setup and migrations
// ---------------------------------------------------------------------------

/** Monotonically advance the `last_seen_at` activity marker. */
export function touchLastSeen(db: Db, now: number): void {
  db.run(
    `INSERT INTO app_meta(key, value) VALUES ('last_seen_at', ?1)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value
     WHERE CAST(app_meta.value AS INTEGER) < CAST(excluded.value AS INTEGER)`,
    now,
  );
}

function prepareConnection(conn: DatabaseSync): void {
  try {
    conn.exec(
      `PRAGMA busy_timeout = 5000;
       PRAGMA foreign_keys = ON;
       PRAGMA synchronous = FULL;`,
    );
  } catch (error) {
    throw appErrorFromSqliteMessage(rawMessage(error));
  }
  // WAL is unsupported for :memory: databases; ignore that specific failure.
  try {
    conn.exec('PRAGMA journal_mode = WAL;');
  } catch {
    // Ignore: in-memory databases report "memory".
  }
}

export function ensureFts5(db: Db): void {
  try {
    db.exec(
      `CREATE VIRTUAL TABLE IF NOT EXISTS temp.fts5_probe USING fts5(x);
       DROP TABLE IF EXISTS temp.fts5_probe;`,
    );
  } catch (error) {
    const message = error instanceof AppError ? (error.detail ?? error.key) : rawMessage(error);
    throw errDetail('error.fts5_missing', `SQLite build does not provide FTS5: ${message}`);
  }
}

export function tableExists(db: Db, table: string): boolean {
  const row = db.get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name=?1",
    table,
  );
  return (row?.count ?? 0) > 0;
}

function appliedSchemaVersions(db: Db): Set<string> {
  const rows = db.all<{ version: string }>('SELECT version FROM schema_migrations');
  return new Set(rows.map((row) => row.version));
}

function ensureSupportedSchemaVersions(applied: Set<string>): void {
  const unknown = [...applied]
    .sort()
    .find((version) => !MIGRATIONS.some(([known]) => known === version));
  if (unknown !== undefined) {
    throw errDetail('error.schema_unsupported', `unsupported schema migration ${unknown}`);
  }
  // Applied versions must be a prefix of MIGRATIONS. A gap (or an empty
  // table alongside existing tables) would make `migrate` re-apply a
  // migration to an already-migrated schema after a restore.
  const expected = MIGRATIONS.slice(0, applied.size).map(([version]) => version);
  if (
    applied.size !== expected.length ||
    [...applied].some((version) => !expected.includes(version))
  ) {
    throw errDetail('error.schema_unsupported', 'non-contiguous schema migrations');
  }
}

/**
 * An empty `schema_migrations` table alongside an existing schema (e.g.
 * `users`) would make `migrate` re-apply `0001_init.sql`. Reject it.
 */
function rejectEmptyAppliedOnExistingSchema(db: Db, applied: Set<string>): void {
  if (applied.size === 0 && tableExists(db, 'users')) {
    throw errDetail('error.schema_unsupported', 'empty schema_migrations on existing schema');
  }
}

function pendingMigrations(db: Db): string[] {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at INTEGER NOT NULL
    );`,
  );
  const applied = appliedSchemaVersions(db);
  ensureSupportedSchemaVersions(applied);
  rejectEmptyAppliedOnExistingSchema(db, applied);
  return MIGRATIONS.filter(([version]) => !applied.has(version)).map(([version]) => version);
}

function migrate(db: Db): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at INTEGER NOT NULL
    );`,
  );

  const applied = appliedSchemaVersions(db);
  ensureSupportedSchemaVersions(applied);
  rejectEmptyAppliedOnExistingSchema(db, applied);

  for (const [version, sql] of MIGRATIONS) {
    if (applied.has(version)) {
      continue;
    }
    const rebuildsForeignKeys = version === '0007_rbac_stock_and_receivables';
    if (rebuildsForeignKeys) {
      // SQLite ignores this pragma while a transaction is active.
      db.exec('PRAGMA foreign_keys=OFF;');
    }
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(sql);
      db.run(
        'INSERT INTO schema_migrations(version, applied_at) VALUES (?1, ?2)',
        version,
        nowMs(),
      );
      if (rebuildsForeignKeys) {
        const violation = db.get<Record<string, unknown>>('PRAGMA foreign_key_check');
        if (violation) {
          const tableName = Object.values(violation)[0];
          throw errDetail(
            'error.database',
            `foreign key violation after ${version}: ${String(tableName)}`,
          );
        }
      }
      db.exec('COMMIT;');
      if (rebuildsForeignKeys) {
        db.exec('PRAGMA foreign_keys=ON;');
      }
      logInfo('applied migration', { migration: version });
    } catch (error) {
      try {
        db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure.
      }
      if (rebuildsForeignKeys) {
        try {
          db.exec('PRAGMA foreign_keys=ON;');
        } catch {
          // Ignore pragma failure.
        }
      }
      throw toAppError(error);
    }
  }
}

// ---------------------------------------------------------------------------
// Invariants
// ---------------------------------------------------------------------------

/**
 * Cross-table invariants that SQLite cannot express with a simple CHECK.
 * Returns human-readable violation summaries instead of failing startup.
 */
export function checkAppInvariants(db: Db): string[] {
  const checks: ReadonlyArray<readonly [string, string]> = [
    [
      'refund_exceeds_sale_line',
      `SELECT COUNT(*) FROM sale_items
       WHERE refunded_quantity > quantity OR refunded_amount_minor > final_amount_minor`,
    ],
    [
      'refunded_quantity_mismatch',
      `SELECT COUNT(*) FROM sale_items si WHERE si.refunded_quantity <>
       COALESCE((SELECT SUM(quantity) FROM return_items ri WHERE ri.sale_item_id = si.id), 0)`,
    ],
    [
      'refunded_amount_mismatch',
      `SELECT COUNT(*) FROM sale_items si WHERE si.refunded_amount_minor <>
       COALESCE((SELECT SUM(refund_amount_minor) FROM return_items ri WHERE ri.sale_item_id = si.id), 0)`,
    ],
    [
      'closed_shift_without_end',
      'SELECT COUNT(*) FROM shifts WHERE is_open = 0 AND ended_at IS NULL',
    ],
    [
      'shift_end_before_start',
      'SELECT COUNT(*) FROM shifts WHERE ended_at IS NOT NULL AND ended_at < started_at',
    ],
    [
      'return_total_mismatch',
      `SELECT COUNT(*) FROM returns r WHERE r.total_minor <>
       COALESCE((SELECT SUM(refund_amount_minor) FROM return_items ri WHERE ri.return_id = r.id), 0)`,
    ],
    [
      'sale_offer_allocation_mismatch',
      `SELECT COUNT(*) FROM sales s WHERE s.offer_discount_minor <>
       COALESCE((SELECT SUM(offer_allocated_minor) FROM sale_items si
                 WHERE si.sale_id = s.id), 0)`,
    ],
    [
      'sale_total_mismatch',
      `SELECT COUNT(*) FROM sales s WHERE s.total_minor <>
       COALESCE((SELECT SUM(final_amount_minor) FROM sale_items si WHERE si.sale_id = s.id), 0)
       - s.offer_discount_minor`,
    ],
    [
      'open_shift_with_end_time',
      'SELECT COUNT(*) FROM shifts WHERE is_open = 1 AND ended_at IS NOT NULL',
    ],
    ['invalid_receipt_sequence', 'SELECT COUNT(*) FROM receipt_counters WHERE next_sequence < 1'],
    [
      'credit_sale_without_debt',
      `SELECT COUNT(*) FROM sales s WHERE s.payment_method = 'credit'
       AND NOT EXISTS (SELECT 1 FROM debts d WHERE d.sale_id = s.id)`,
    ],
    [
      'noncredit_sale_with_debt',
      `SELECT COUNT(*) FROM sales s WHERE s.payment_method <> 'credit'
       AND EXISTS (SELECT 1 FROM debts d WHERE d.sale_id = s.id)`,
    ],
    [
      'debt_charge_mismatch',
      `SELECT COUNT(*) FROM debts d WHERE
       (SELECT COALESCE(SUM(amount_minor), 0) FROM debt_ledger_entries e
        WHERE e.debt_id = d.id AND e.entry_type = 'charge') <> d.principal_minor`,
    ],
    [
      'debt_cached_balance_mismatch',
      `SELECT COUNT(*) FROM debts d WHERE d.outstanding_minor <>
       COALESCE((SELECT e.balance_after_minor FROM debt_ledger_entries e
                 WHERE e.debt_id = d.id ORDER BY e.id DESC LIMIT 1), -1)`,
    ],
    [
      'debt_entry_balance_invalid',
      `SELECT COUNT(*) FROM debt_ledger_entries e JOIN debts d ON d.id = e.debt_id
       WHERE e.balance_after_minor < 0 OR e.balance_after_minor > d.principal_minor`,
    ],
    [
      'sub_egp_money_amount',
      `SELECT COUNT(*) FROM (
         SELECT id FROM products WHERE price_minor % 100 <> 0
           OR COALESCE(discount_price_minor, 0) % 100 <> 0 OR cost_minor % 100 <> 0
         UNION ALL SELECT id FROM sales WHERE subtotal_minor % 100 <> 0
           OR discount_total_minor % 100 <> 0 OR tax_total_minor % 100 <> 0
           OR total_minor % 100 <> 0 OR COALESCE(cash_received_minor, 0) % 100 <> 0
           OR COALESCE(change_minor, 0) % 100 <> 0
         UNION ALL SELECT id FROM sale_items WHERE unit_price_minor % 100 <> 0
           OR discount_minor % 100 <> 0 OR tax_minor % 100 <> 0
           OR final_amount_minor % 100 <> 0 OR cost_snapshot_minor % 100 <> 0
           OR refunded_amount_minor % 100 <> 0
         UNION ALL SELECT id FROM shifts WHERE opening_float_minor % 100 <> 0
           OR COALESCE(counted_cash_minor, 0) % 100 <> 0
           OR COALESCE(expected_cash_minor, 0) % 100 <> 0
           OR COALESCE(variance_minor, 0) % 100 <> 0
         UNION ALL SELECT id FROM returns WHERE total_minor % 100 <> 0
         UNION ALL SELECT id FROM debts WHERE principal_minor % 100 <> 0
           OR initial_payment_minor % 100 <> 0 OR initial_outstanding_minor % 100 <> 0
           OR outstanding_minor % 100 <> 0
         UNION ALL SELECT id FROM debt_ledger_entries WHERE amount_minor % 100 <> 0
           OR balance_after_minor % 100 <> 0 OR COALESCE(cash_received_minor, 0) % 100 <> 0
           OR COALESCE(change_minor, 0) % 100 <> 0
         UNION ALL SELECT id FROM return_settlements WHERE amount_minor % 100 <> 0
       )`,
    ],
    [
      'tax_rate_not_whole_percent',
      `SELECT COUNT(*) FROM settings
       WHERE key = 'tax_rate_bps' AND CAST(value AS INTEGER) % 100 <> 0`,
    ],
    [
      'return_settlement_total_mismatch',
      `SELECT COUNT(*) FROM returns r WHERE r.total_minor <>
       COALESCE((SELECT SUM(rs.amount_minor) FROM return_settlements rs
                 WHERE rs.return_id = r.id), 0)`,
    ],
    [
      'purchase_payment_mismatch',
      `SELECT COUNT(*) FROM stock_purchases p WHERE p.total_cost_minor <>
       COALESCE((SELECT SUM(pp.amount_minor) FROM stock_purchase_payments pp
                 WHERE pp.purchase_id = p.id), 0)`,
    ],
    [
      'purchase_line_total_mismatch',
      `SELECT COUNT(*) FROM stock_purchases p WHERE p.total_cost_minor <>
       COALESCE((SELECT SUM(pl.total_cost_minor) FROM stock_purchase_lines pl
                 WHERE pl.purchase_id = p.id), 0)`,
    ],
    [
      'stock_key_usage_mismatch',
      `SELECT COUNT(*) FROM stock_authorization_keys k WHERE k.used_count <>
       COALESCE((SELECT COUNT(DISTINCT u.use_batch) FROM stock_key_usage_lines u
                 WHERE u.key_id = k.id), 0)`,
    ],
  ];

  const issues: string[] = [];
  for (const [name, sql] of checks) {
    const row = db.get<Record<string, unknown>>(sql);
    const count = Number(row ? Object.values(row)[0] : 0);
    if (count > 0) {
      issues.push(`${name}: ${count}`);
    }
  }
  return issues;
}

function quickCheck(db: Db): void {
  const row = db.get<Record<string, unknown>>('PRAGMA quick_check');
  const result = row ? String(Object.values(row)[0]) : '';
  if (result.toLowerCase() !== 'ok') {
    throw errDetail('error.database_corrupt', result);
  }
}

async function createPreMigrationBackup(conn: DatabaseSync, dir: string): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  // Millisecond timestamp avoids 1-second collisions.
  const stamp = timestampForFile();
  const dest = path.join(dir, `pre-migration-${stamp}.sqlite3`);
  try {
    await backup(conn, dest);
  } catch (error) {
    throw appErrorFromSqliteMessage(rawMessage(error));
  }
  // Backups contain password hashes; never leave readable by other local users.
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(dest, 0o600);
    } catch {
      // Best effort.
    }
  }
  logInfo('created pre-migration backup', { path: dest });
}

// ---------------------------------------------------------------------------
// Backup validation and restore
// ---------------------------------------------------------------------------

/** Validate a candidate backup without modifying it. */
export function validateBackupFile(backupPath: string): void {
  if (!fs.existsSync(backupPath)) {
    throw AppError.new('error.backup_not_found');
  }
  let conn: DatabaseSync;
  try {
    conn = new DatabaseSync(backupPath, { readOnly: true });
  } catch (error) {
    throw errDetail('error.backup_invalid', rawMessage(error));
  }
  const db = Db.fromConnection(conn, backupPath);
  try {
    let check: string;
    try {
      const row = db.get<Record<string, unknown>>('PRAGMA integrity_check');
      check = row ? String(Object.values(row)[0]) : '';
    } catch (error) {
      const message = error instanceof AppError ? (error.detail ?? error.key) : rawMessage(error);
      throw errDetail('error.backup_invalid', message);
    }
    if (check.toLowerCase() !== 'ok') {
      throw errDetail('error.backup_invalid', check);
    }

    let violations: Array<Record<string, unknown>>;
    try {
      violations = db.all<Record<string, unknown>>('PRAGMA foreign_key_check');
    } catch (error) {
      const message = error instanceof AppError ? (error.detail ?? error.key) : rawMessage(error);
      throw errDetail('error.backup_invalid', message);
    }
    if (violations.length > 0) {
      throw errDetail(
        'error.backup_invalid',
        `foreign key violation in ${String(violations[0].table)}`,
      );
    }

    const applied = appliedSchemaVersions(db);
    // Reject empty `schema_migrations` alongside existing tables.
    if (applied.size === 0) {
      throw errDetail('error.schema_unsupported', 'empty schema_migrations on existing schema');
    }
    ensureSupportedSchemaVersions(applied);

    const requiredTables: string[] = [
      'users',
      'admin_recovery_codes',
      'shifts',
      'auth_events',
      'categories',
      'products',
      'product_images',
      'sales',
      'sale_items',
      'returns',
      'return_items',
      'stock_movements',
      'settings',
      'audit_events',
      'receipt_counters',
      'app_meta',
      'login_throttle',
      'schema_migrations',
      'product_fts',
    ];
    if (applied.has('0007_rbac_stock_and_receivables')) {
      requiredTables.push(
        'product_identity_sequence',
        'product_tombstones',
        'stock_authorization_keys',
        'debt_customers',
        'debts',
        'debt_ledger_entries',
        'return_settlements',
      );
    }
    if (applied.has('0009_versatile_stock_keys_and_category_delete')) {
      requiredTables.push('stock_key_usage_lines');
    }
    if (applied.has('0010_unified_treasury_and_purchases')) {
      requiredTables.push(
        'treasury_ledger_entries',
        'stock_purchases',
        'stock_purchase_lines',
        'stock_purchase_payments',
      );
      if (
        applied.has('0012_single_treasury_balance') &&
        !applied.has('0014_drop_treasury_projection')
      ) {
        requiredTables.push('treasury_balance');
      } else if (!applied.has('0012_single_treasury_balance')) {
        requiredTables.push('treasury_accounts');
      }
    }
    if (applied.has('0007_rbac_stock_and_receivables')) {
      const userCountRow = db.get<{ count: number }>('SELECT COUNT(*) AS count FROM users');
      const adminCountRow = db.get<{ count: number }>(
        "SELECT COUNT(*) AS count FROM users WHERE is_active = 1 AND role = 'admin'",
      );
      if ((userCountRow?.count ?? 0) > 0 && (adminCountRow?.count ?? 0) === 0) {
        throw errDetail(
          'error.no_active_admin',
          'backup contains users but no active administrator',
        );
      }
    }

    for (const table of requiredTables) {
      if (!tableExists(db, table)) {
        throw errDetail('error.backup_invalid', `missing table ${table}`);
      }
    }
  } finally {
    try {
      conn.close();
    } catch {
      // Already closed.
    }
  }
}
