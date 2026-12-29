/**
 * Port of 7aseb-rs/src/data/treasury.rs
 */
import { AppError } from '@shared/domain/errors';
import {
  parseTreasuryEntryType,
  type TreasuryEntry,
  type TreasuryEntryType,
} from '@shared/domain/treasury';
import type { Db } from './db';
import { invalidData } from './helpers';

export function balance(db: Db): number {
  const row = db.get<{ balance: number }>(
    `SELECT COALESCE(
        (SELECT balance_after_minor FROM treasury_ledger_entries ORDER BY id DESC LIMIT 1),
        0
     ) AS balance`,
  );
  return row?.balance ?? 0;
}

export function initialized(db: Db): boolean {
  const row = db.get<{ value: string }>(
    "SELECT value FROM app_meta WHERE key = 'treasury_initialized'",
  );
  return row?.value === '1';
}

export function markInitialized(db: Db): void {
  db.run(
    `INSERT INTO app_meta(key, value) VALUES ('treasury_initialized', '1')
     ON CONFLICT(key) DO UPDATE SET value = '1'`,
  );
}

export function post(
  db: Db,
  deltaMinor: number,
  entryType: TreasuryEntryType,
  shiftId: number | null,
  actorId: number | null,
  saleId: number | null,
  returnId: number | null,
  debtEntryId: number | null,
  purchaseId: number | null,
  reason: string | null,
  now: number,
): number {
  if (deltaMinor === 0) {
    throw AppError.new('error.treasury_no_change');
  }
  const current = balance(db);
  const afterBig = BigInt(current) + BigInt(deltaMinor);
  if (afterBig > 9223372036854775807n || afterBig < -9223372036854775808n) {
    throw AppError.new('error.numeric_overflow');
  }
  const after = Number(afterBig);
  if (after < 0) {
    throw AppError.new('error.insufficient_pos_funds');
  }
  const result = db.run(
    `INSERT INTO treasury_ledger_entries(
        delta_minor, balance_after_minor, entry_type, shift_id, actor_id,
        sale_id, return_id, debt_entry_id, purchase_id, reason, created_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
    deltaMinor,
    after,
    entryType,
    shiftId,
    actorId,
    saleId,
    returnId,
    debtEntryId,
    purchaseId,
    reason,
    now,
  );
  return Number(result.lastInsertRowid);
}

export function shiftCashDelta(db: Db, shiftId: number): number {
  const row = db.get<{ value: number }>(
    `SELECT COALESCE(CAST(SUM(delta_minor) AS INTEGER), 0) AS value
     FROM treasury_ledger_entries WHERE shift_id = ?1`,
    shiftId,
  );
  return row?.value ?? 0;
}

export function shiftPurchaseCash(db: Db, shiftId: number): number {
  const row = db.get<{ value: number }>(
    `SELECT COALESCE(CAST(SUM(-delta_minor) AS INTEGER), 0) AS value
     FROM treasury_ledger_entries
     WHERE shift_id = ?1 AND entry_type = 'stock_purchase'`,
    shiftId,
  );
  return row?.value ?? 0;
}

export function listEntries(db: Db, limit: number): TreasuryEntry[] {
  let sql = `SELECT id AS id, delta_minor AS delta_minor, balance_after_minor AS balance_after_minor,
                    entry_type AS entry_type, shift_id AS shift_id, actor_id AS actor_id,
                    reason AS reason, created_at AS created_at
             FROM treasury_ledger_entries ORDER BY created_at DESC, id DESC`;
  let rows: Array<{
    id: number;
    delta_minor: number;
    balance_after_minor: number;
    entry_type: string;
    shift_id: number | null;
    actor_id: number | null;
    reason: string | null;
    created_at: number;
  }>;
  if (limit > 0) {
    sql += ' LIMIT ?1';
    rows = db.all(sql, Math.min(Math.max(limit, 1), 5000));
  } else {
    rows = db.all(sql);
  }
  return rows.map((row) => {
    const entryType = parseTreasuryEntryType(row.entry_type);
    if (entryType === null) {
      invalidData('invalid treasury entry type');
    }
    return {
      id: row.id,
      delta_minor: row.delta_minor,
      balance_after_minor: row.balance_after_minor,
      entry_type: entryType,
      shift_id: row.shift_id,
      actor_id: row.actor_id,
      reason: row.reason,
      created_at: row.created_at,
    };
  });
}
