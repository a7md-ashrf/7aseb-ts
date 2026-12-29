/**
 * Port of 7aseb-rs/src/data/returns.rs
 */
import { AppError } from '@shared/domain/errors';
import {
  parseReturnDisposition,
  parseReturnSettlementKind,
  returnFilterDefault,
  type Return,
  type ReturnDetail,
  type ReturnDisposition,
  type ReturnFilter,
  type ReturnItem,
  type ReturnSettlement,
  type ReturnSettlementKind,
} from '@shared/domain/returns';
import { parsePaymentMethod } from '@shared/domain/sale';
import type { Db } from './db';
import { invalidData } from './helpers';

const RETURN_COLUMNS = `r.id AS id, r.return_no AS return_no, r.sale_id AS sale_id,
    s.receipt_no AS sale_receipt_no, r.shift_id AS shift_id,
    r.processed_by AS processed_by, u.display_name AS processed_by_name,
    r.reason AS reason, r.total_minor AS total_minor, r.payment_method AS payment_method,
    r.note AS note, r.created_at AS created_at`;

interface ReturnRow {
  id: number;
  return_no: string;
  sale_id: number;
  sale_receipt_no: string;
  shift_id: number;
  processed_by: number;
  processed_by_name: string;
  reason: string;
  total_minor: number;
  payment_method: string;
  note: string | null;
  created_at: number;
}

function mapReturn(row: ReturnRow): Return {
  const paymentMethod = parsePaymentMethod(row.payment_method);
  if (paymentMethod === null) {
    invalidData('invalid return payment method');
  }
  return {
    id: row.id,
    return_no: row.return_no,
    sale_id: row.sale_id,
    sale_receipt_no: row.sale_receipt_no,
    shift_id: row.shift_id,
    processed_by: row.processed_by,
    processed_by_name: row.processed_by_name,
    reason: row.reason,
    total_minor: row.total_minor,
    payment_method: paymentMethod,
    note: row.note,
    created_at: row.created_at,
  };
}

function baseSelect(): string {
  return `SELECT ${RETURN_COLUMNS} FROM returns r
         JOIN sales s ON s.id = r.sale_id
         JOIN users u ON u.id = r.processed_by`;
}

export interface ReturnInsert {
  return_no: string;
  sale_id: number;
  shift_id: number;
  processed_by: number;
  reason: string;
  total_minor: number;
  payment_method: Return['payment_method'];
  note: string | null;
  created_at: number;
}

export function insert(db: Db, ret: ReturnInsert): number {
  const result = db.run(
    `INSERT INTO returns(
        return_no, sale_id, shift_id, processed_by,
        reason, total_minor, payment_method, note, created_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    ret.return_no,
    ret.sale_id,
    ret.shift_id,
    ret.processed_by,
    ret.reason,
    ret.total_minor,
    ret.payment_method,
    ret.note,
    ret.created_at,
  );
  return Number(result.lastInsertRowid);
}

export function insertItem(
  db: Db,
  returnId: number,
  saleItemId: number,
  quantity: number,
  refundAmountMinor: number,
  disposition: ReturnDisposition,
): void {
  db.run(
    `INSERT INTO return_items(return_id, sale_item_id, quantity, refund_amount_minor, disposition)
     VALUES (?1, ?2, ?3, ?4, ?5)`,
    returnId,
    saleItemId,
    quantity,
    refundAmountMinor,
    disposition,
  );
}

export function findById(db: Db, id: number): Return | null {
  const row = db.get<ReturnRow>(`${baseSelect()} WHERE r.id = ?1`, id);
  return row ? mapReturn(row) : null;
}

export function items(db: Db, returnId: number): ReturnItem[] {
  const rows = db.all<{
    id: number;
    return_id: number;
    sale_item_id: number;
    product_id: number;
    product_name: string;
    quantity: number;
    refund_amount_minor: number;
    disposition: string;
  }>(
    `SELECT ri.id AS id, ri.return_id AS return_id, ri.sale_item_id AS sale_item_id,
            si.original_product_id AS product_id, si.name_snapshot AS product_name,
            ri.quantity AS quantity, ri.refund_amount_minor AS refund_amount_minor,
            ri.disposition AS disposition
     FROM return_items ri JOIN sale_items si ON si.id = ri.sale_item_id
     WHERE ri.return_id = ?1 ORDER BY ri.id`,
    returnId,
  );
  return rows.map((row) => {
    const disposition = parseReturnDisposition(row.disposition);
    if (disposition === null) {
      invalidData('invalid return disposition');
    }
    return {
      id: row.id,
      return_id: row.return_id,
      sale_item_id: row.sale_item_id,
      product_id: row.product_id,
      product_name: row.product_name,
      quantity: row.quantity,
      refund_amount_minor: row.refund_amount_minor,
      disposition,
    };
  });
}

export function detail(db: Db, id: number): ReturnDetail | null {
  const ret = findById(db, id);
  if (!ret) {
    return null;
  }
  return { ret, items: items(db, id), settlements: settlements(db, id) };
}

export function insertSettlement(
  db: Db,
  returnId: number,
  kind: ReturnSettlementKind,
  amountMinor: number,
  debtLedgerEntryId: number | null,
): void {
  if (amountMinor <= 0) {
    throw AppError.new('error.refund_zero');
  }
  db.run(
    `INSERT INTO return_settlements(return_id, kind, amount_minor, debt_ledger_entry_id)
     VALUES (?1, ?2, ?3, ?4)`,
    returnId,
    kind,
    amountMinor,
    debtLedgerEntryId,
  );
}

export function settlements(db: Db, returnId: number): ReturnSettlement[] {
  const rows = db.all<{
    id: number;
    return_id: number;
    kind: string;
    amount_minor: number;
    debt_ledger_entry_id: number | null;
  }>(
    `SELECT id AS id, return_id AS return_id, kind AS kind, amount_minor AS amount_minor,
            debt_ledger_entry_id AS debt_ledger_entry_id
     FROM return_settlements WHERE return_id = ?1 ORDER BY id`,
    returnId,
  );
  return rows.map((row) => {
    const kind = parseReturnSettlementKind(row.kind);
    if (kind === null) {
      invalidData('invalid return settlement kind');
    }
    return {
      id: row.id,
      return_id: row.return_id,
      kind,
      amount_minor: row.amount_minor,
      debt_ledger_entry_id: row.debt_ledger_entry_id,
    };
  });
}

export type { ReturnFilter };
export { returnFilterDefault };

export function list(db: Db, filter: ReturnFilter): Return[] {
  let sql = `${baseSelect()} WHERE 1=1`;
  const args: Array<number | string> = [];
  if (filter.from !== null) {
    args.push(filter.from);
    sql += ` AND r.created_at >= ?${args.length}`;
  }
  if (filter.to !== null) {
    args.push(filter.to);
    sql += ` AND r.created_at < ?${args.length}`;
  }
  if (filter.shift_id !== null) {
    args.push(filter.shift_id);
    sql += ` AND r.shift_id = ?${args.length}`;
  }
  if (filter.cashier_id !== null) {
    args.push(filter.cashier_id);
    sql += ` AND r.processed_by = ?${args.length}`;
  }
  if (filter.product_id !== null) {
    args.push(filter.product_id);
    sql += ` AND r.id IN (SELECT ri.return_id FROM return_items ri
              JOIN sale_items si ON si.id = ri.sale_item_id WHERE si.original_product_id = ?${args.length})`;
  }
  sql += ' ORDER BY r.created_at DESC, r.id DESC';
  if (filter.limit > 0) {
    args.push(Math.min(Math.max(filter.limit, 1), 2000));
    sql += ` LIMIT ?${args.length}`;
  }
  return db.all<ReturnRow>(sql, ...args).map(mapReturn);
}

/** Returns [count, total_minor, cash_minor]. Filters cashier by r.processed_by. */
export function rangeTotal(
  db: Db,
  from: number,
  to: number,
  cashierId: number | null,
): [number, number, number] {
  const cashierClause = cashierId !== null ? ' AND r.processed_by = ?3' : '';
  const args = cashierId !== null ? [from, to, cashierId] : [from, to];
  const row = db.get<{ count: number; total_minor: number }>(
    `SELECT COUNT(*) AS count, COALESCE(CAST(SUM(r.total_minor) AS INTEGER), 0) AS total_minor
     FROM returns r WHERE r.created_at >= ?1 AND r.created_at < ?2${cashierClause}`,
    ...args,
  );
  const cashRow = db.get<{ cash_minor: number }>(
    `SELECT COALESCE(CAST(SUM(rs.amount_minor) AS INTEGER), 0) AS cash_minor
     FROM return_settlements rs JOIN returns r ON r.id = rs.return_id
     WHERE rs.kind = 'cash' AND r.created_at >= ?1 AND r.created_at < ?2${cashierClause}`,
    ...args,
  );
  return [row?.count ?? 0, row?.total_minor ?? 0, cashRow?.cash_minor ?? 0];
}
