/**
 * Port of 7aseb-rs/src/data/shifts.rs
 */
import { AppError } from '@shared/domain/errors';
import { END_REASON_APP_RESTARTED, type Shift, type ShiftSummary } from '@shared/domain/shift';
import * as auditRepo from './audit';
import { touchLastSeen, type Db } from './db';
import * as debtsRepo from './debts';
import { intToBool } from './helpers';
import * as treasury from './treasury';

const SHIFT_COLUMNS = `s.id AS id, s.user_id AS user_id, u.display_name AS user_name,
    u.username AS username, s.started_at AS started_at, s.ended_at AS ended_at,
    s.is_open AS is_open, s.opening_float_minor AS opening_float_minor,
    s.opening_cash_snapshot_minor AS opening_cash_snapshot_minor,
    s.counted_cash_minor AS counted_cash_minor, s.expected_cash_minor AS expected_cash_minor,
    s.variance_minor AS variance_minor, s.close_note AS close_note, s.end_reason AS end_reason,
    s.ended_by_user_id AS ended_by_user_id, s.last_activity_at AS last_activity_at`;

interface ShiftRow {
  id: number;
  user_id: number;
  user_name: string;
  username: string;
  started_at: number;
  ended_at: number | null;
  is_open: number;
  opening_float_minor: number;
  opening_cash_snapshot_minor: number;
  counted_cash_minor: number | null;
  expected_cash_minor: number | null;
  variance_minor: number | null;
  close_note: string | null;
  end_reason: string | null;
  ended_by_user_id: number | null;
  last_activity_at: number | null;
}

function mapShift(row: ShiftRow): Shift {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name,
    username: row.username,
    started_at: row.started_at,
    ended_at: row.ended_at,
    is_open: intToBool(row.is_open),
    opening_float_minor: row.opening_float_minor,
    opening_cash_snapshot_minor: row.opening_cash_snapshot_minor,
    counted_cash_minor: row.counted_cash_minor,
    expected_cash_minor: row.expected_cash_minor,
    variance_minor: row.variance_minor,
    close_note: row.close_note,
    end_reason: row.end_reason,
    ended_by_user_id: row.ended_by_user_id,
    last_activity_at: row.last_activity_at,
  };
}

export function currentOpen(db: Db): Shift | null {
  const sql = `SELECT ${SHIFT_COLUMNS} FROM shifts s JOIN users u ON u.id = s.user_id
         WHERE s.is_open = 1 LIMIT 1`;
  const row = db.get<ShiftRow>(sql);
  return row ? mapShift(row) : null;
}

export function find(db: Db, id: number): Shift | null {
  const sql = `SELECT ${SHIFT_COLUMNS} FROM shifts s JOIN users u ON u.id = s.user_id WHERE s.id = ?1`;
  const row = db.get<ShiftRow>(sql, id);
  return row ? mapShift(row) : null;
}

export function open(db: Db, userId: number, now: number): number {
  if (currentOpen(db) !== null) {
    throw AppError.new('auth.active_shift');
  }
  const cashSnapshot = treasury.balance(db);
  const result = db.run(
    `INSERT INTO shifts(user_id, started_at, is_open, opening_float_minor,
         opening_cash_snapshot_minor, last_activity_at)
     VALUES (?1, ?2, 1, 0, ?3, ?2)`,
    userId,
    now,
    cashSnapshot,
  );
  touchLastSeen(db, now);
  return Number(result.lastInsertRowid);
}

export function touch(db: Db, shiftId: number, now: number): void {
  db.run('UPDATE shifts SET last_activity_at = ?1 WHERE id = ?2 AND is_open = 1', now, shiftId);
}

export function computeExpectedCash(db: Db, shiftId: number): number {
  const row = db.get<{ opening_cash_snapshot_minor: number | bigint }>(
    'SELECT opening_cash_snapshot_minor FROM shifts WHERE id = ?1',
    shiftId,
  );
  if (!row) {
    throw AppError.withDetail('error.database', 'query returned no rows');
  }
  const movement = treasury.shiftCashDelta(db, shiftId);
  const sum = BigInt(row.opening_cash_snapshot_minor) + BigInt(movement);
  if (sum > 9223372036854775807n || sum < -9223372036854775808n) {
    throw AppError.new('error.numeric_overflow');
  }
  return Number(sum);
}

export function close(
  db: Db,
  shiftId: number,
  countedCashMinor: number | null,
  expectedCashMinor: number | null,
  varianceMinor: number | null,
  closeNote: string | null,
  endReason: string,
  endedByUserId: number | null,
  now: number,
): void {
  const changed = db.run(
    `UPDATE shifts SET is_open = 0, ended_at = ?1, counted_cash_minor = ?2,
     expected_cash_minor = ?3, variance_minor = ?4, close_note = ?5,
     end_reason = ?6, ended_by_user_id = ?7
     WHERE id = ?8 AND is_open = 1`,
    now,
    countedCashMinor,
    expectedCashMinor,
    varianceMinor,
    closeNote,
    endReason,
    endedByUserId,
    shiftId,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.shift_not_open');
  }
  touchLastSeen(db, now);
}

/** Close every shift left open by a crash or forced quit. */
export function closeStale(db: Db, now: number): Shift[] {
  const ids = db
    .all<{ id: number }>('SELECT id FROM shifts WHERE is_open = 1')
    .map((row) => row.id);
  const closed: Shift[] = [];
  for (const id of ids) {
    const shift = find(db, id);
    // End a stale shift at its last activity, not "now".
    let endedAt = now;
    if (shift && shift.last_activity_at !== null && shift.last_activity_at >= shift.started_at) {
      endedAt = shift.last_activity_at;
    }
    close(
      db,
      id,
      null,
      null,
      null,
      'أُغلقت تلقائياً عند إعادة تشغيل التطبيق',
      END_REASON_APP_RESTARTED,
      shift ? shift.user_id : null,
      endedAt,
    );
    const updated = find(db, id);
    if (updated) {
      auditRepo.log(
        db,
        updated.user_id,
        'shift_auto_closed',
        'shift',
        String(updated.id),
        { reason: 'app_restarted' },
        updated.id,
        now,
      );
      closed.push(updated);
    }
  }
  return closed;
}

export function listAll(db: Db, from: number, to: number, limit: number): Shift[] {
  let sql = `SELECT ${SHIFT_COLUMNS} FROM shifts s JOIN users u ON u.id = s.user_id
         WHERE s.started_at >= ?1 AND s.started_at < ?2
         ORDER BY s.started_at DESC`;
  if (limit > 0) {
    sql += ' LIMIT ?3';
    return db.all<ShiftRow>(sql, from, to, Math.min(Math.max(limit, 1), 5000)).map(mapShift);
  }
  return db.all<ShiftRow>(sql, from, to).map(mapShift);
}

export function listForUser(
  db: Db,
  userId: number,
  from: number,
  to: number,
  limit: number,
): Shift[] {
  let sql = `SELECT ${SHIFT_COLUMNS} FROM shifts s JOIN users u ON u.id = s.user_id
         WHERE s.user_id = ?1 AND s.started_at >= ?2 AND s.started_at < ?3
         ORDER BY s.started_at DESC`;
  if (limit > 0) {
    sql += ' LIMIT ?4';
    return db
      .all<ShiftRow>(sql, userId, from, to, Math.min(Math.max(limit, 1), 5000))
      .map(mapShift);
  }
  return db.all<ShiftRow>(sql, userId, from, to).map(mapShift);
}

export function summary(db: Db, shift: Shift): ShiftSummary {
  const salesRow = db.get<{
    count: number;
    gross: number;
    cash_sales: number;
    card_sales: number;
    credit_sales: number;
  }>(
    `SELECT COUNT(*) AS count, COALESCE(CAST(SUM(total_minor) AS INTEGER), 0) AS gross,
            COALESCE(CAST(SUM(CASE WHEN payment_method='cash' THEN total_minor ELSE 0 END) AS INTEGER), 0) AS cash_sales,
            COALESCE(CAST(SUM(CASE WHEN payment_method='card' THEN total_minor ELSE 0 END) AS INTEGER), 0) AS card_sales,
            COALESCE(CAST(SUM(CASE WHEN payment_method='credit' THEN total_minor ELSE 0 END) AS INTEGER), 0) AS credit_sales
     FROM sales WHERE shift_id = ?1`,
    shift.id,
  );
  const refundsRow = db.get<{ count: number; total: number }>(
    `SELECT COUNT(*) AS count, COALESCE(CAST(SUM(total_minor) AS INTEGER), 0) AS total
     FROM returns WHERE shift_id = ?1`,
    shift.id,
  );
  const cashRefunds =
    db.get<{ value: number }>(
      `SELECT COALESCE(CAST(SUM(rs.amount_minor) AS INTEGER), 0) AS value
     FROM return_settlements rs JOIN returns r ON r.id = rs.return_id
     WHERE r.shift_id = ?1 AND rs.kind = 'cash'`,
      shift.id,
    )?.value ?? 0;
  const debtReturnReductions =
    db.get<{ value: number }>(
      `SELECT COALESCE(CAST(SUM(rs.amount_minor) AS INTEGER), 0) AS value
     FROM return_settlements rs JOIN returns r ON r.id = rs.return_id
     WHERE r.shift_id = ?1 AND rs.kind = 'debt_reduction'`,
      shift.id,
    )?.value ?? 0;
  const [debtCashCollections, debtCardCollections] = debtsRepo.collectionsForShift(db, shift.id);
  const recomputedExpected = computeExpectedCash(db, shift.id);
  // Closed shifts keep the values recorded at close time. Recomputing them
  // could silently change history if later returns reference this shift in a
  // restored/edited database.
  const expected = !shift.is_open
    ? (shift.expected_cash_minor ?? recomputedExpected)
    : recomputedExpected;
  const countedCashMinor = shift.counted_cash_minor;
  let variance: number | null;
  if (!shift.is_open && shift.variance_minor !== null) {
    variance = shift.variance_minor;
  } else if (countedCashMinor !== null) {
    const diff = BigInt(countedCashMinor) - BigInt(expected);
    if (diff > 9223372036854775807n || diff < -9223372036854775808n) {
      throw AppError.new('error.numeric_overflow');
    }
    variance = Number(diff);
  } else {
    variance = null;
  }
  const purchaseCashMinor = treasury.shiftPurchaseCash(db, shift.id);

  return {
    shift,
    sales_count: salesRow?.count ?? 0,
    sales_gross_minor: salesRow?.gross ?? 0,
    cash_sales_minor: salesRow?.cash_sales ?? 0,
    card_sales_minor: salesRow?.card_sales ?? 0,
    credit_sales_minor: salesRow?.credit_sales ?? 0,
    debt_cash_collections_minor: debtCashCollections,
    debt_card_collections_minor: debtCardCollections,
    debt_return_reductions_minor: debtReturnReductions,
    purchase_cash_minor: purchaseCashMinor,
    refunds_count: refundsRow?.count ?? 0,
    refunds_total_minor: refundsRow?.total ?? 0,
    cash_refunds_minor: cashRefunds,
    expected_cash_minor: expected,
    counted_cash_minor: countedCashMinor,
    variance_minor: variance,
  };
}
