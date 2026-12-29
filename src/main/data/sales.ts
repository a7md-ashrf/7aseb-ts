/**
 * Port of 7aseb-rs/src/data/sales.rs
 */
import { AppError } from '@shared/domain/errors';
import { toBigInt } from '@shared/domain/money';
import type {
  PaymentMethod,
  PricedLine,
  Sale,
  SaleDetail,
  SaleFilter,
  SaleItem,
  SaleStatus,
} from '@shared/domain/sale';
import { parsePaymentMethod, parseSaleStatus, saleFilterDefault } from '@shared/domain/sale';
import { likeContains } from '@shared/domain/text';
import type { Db } from './db';
import { intToBool, invalidData, narrowI64 } from './helpers';
import * as debtsRepo from './debts';

const SALE_COLUMNS = `s.id AS id, s.receipt_no AS receipt_no, s.shift_id AS shift_id,
    s.cashier_id AS cashier_id, u.display_name AS cashier_name,
    s.subtotal_minor AS subtotal_minor, s.discount_total_minor AS discount_total_minor,
    s.tax_total_minor AS tax_total_minor, s.total_minor AS total_minor,
    s.payment_method AS payment_method, s.cash_received_minor AS cash_received_minor,
    s.change_minor AS change_minor, s.status AS status,
    s.return_window_days AS return_window_days, s.return_deadline_at AS return_deadline_at,
    s.tax_rate_bps AS tax_rate_bps, s.tax_inclusive AS tax_inclusive, s.created_at AS created_at,
    s.offer_discount_minor AS offer_discount_minor, s.offer_note AS offer_note,
    s.offered_by_user_id AS offered_by_user_id`;

interface SaleRow {
  id: number;
  receipt_no: string;
  shift_id: number;
  cashier_id: number;
  cashier_name: string;
  subtotal_minor: number;
  discount_total_minor: number;
  tax_total_minor: number;
  total_minor: number;
  payment_method: string;
  cash_received_minor: number | null;
  change_minor: number | null;
  status: string;
  return_window_days: number;
  return_deadline_at: number | null;
  tax_rate_bps: number;
  tax_inclusive: number;
  created_at: number;
  offer_discount_minor: number;
  offer_note: string | null;
  offered_by_user_id: number | null;
}

function mapSale(row: SaleRow): Sale {
  const paymentMethod = parsePaymentMethod(row.payment_method);
  if (paymentMethod === null) {
    invalidData('invalid sale payment method');
  }
  return {
    id: row.id,
    receipt_no: row.receipt_no,
    shift_id: row.shift_id,
    cashier_id: row.cashier_id,
    cashier_name: row.cashier_name,
    subtotal_minor: row.subtotal_minor,
    discount_total_minor: row.discount_total_minor,
    tax_total_minor: row.tax_total_minor,
    total_minor: row.total_minor,
    offer_discount_minor: row.offer_discount_minor,
    offer_note: row.offer_note,
    offered_by_user_id: row.offered_by_user_id,
    payment_method: paymentMethod,
    cash_received_minor: row.cash_received_minor,
    change_minor: row.change_minor,
    status: parseSaleStatus(row.status),
    return_window_days: row.return_window_days,
    return_deadline_at: row.return_deadline_at,
    tax_rate_bps: row.tax_rate_bps,
    tax_inclusive: intToBool(row.tax_inclusive),
    created_at: row.created_at,
  };
}

const ITEM_COLUMNS = `id AS id, sale_id AS sale_id, original_product_id AS original_product_id,
    product_id AS product_id, name_snapshot AS name_snapshot, sku_snapshot AS sku_snapshot,
    unit_snapshot AS unit_snapshot, unit_price_minor AS unit_price_minor,
    discount_minor AS discount_minor, quantity AS quantity, tax_minor AS tax_minor,
    final_amount_minor AS final_amount_minor, cost_snapshot_minor AS cost_snapshot_minor,
    refunded_quantity AS refunded_quantity, refunded_amount_minor AS refunded_amount_minor,
    offer_allocated_minor AS offer_allocated_minor`;

interface SaleItemRow {
  id: number;
  sale_id: number;
  original_product_id: number;
  product_id: number | null;
  name_snapshot: string;
  sku_snapshot: string;
  unit_snapshot: string;
  unit_price_minor: number;
  discount_minor: number;
  quantity: number;
  tax_minor: number;
  final_amount_minor: number;
  cost_snapshot_minor: number;
  refunded_quantity: number;
  refunded_amount_minor: number;
  offer_allocated_minor: number;
}

function mapItem(row: SaleItemRow): SaleItem {
  return {
    id: row.id,
    sale_id: row.sale_id,
    product_id: row.product_id,
    original_product_id: row.original_product_id,
    name_snapshot: row.name_snapshot,
    sku_snapshot: row.sku_snapshot,
    unit_snapshot: row.unit_snapshot,
    unit_price_minor: row.unit_price_minor,
    discount_minor: row.discount_minor,
    quantity: row.quantity,
    tax_minor: row.tax_minor,
    final_amount_minor: row.final_amount_minor,
    offer_allocated_minor: row.offer_allocated_minor,
    cost_snapshot_minor: row.cost_snapshot_minor,
    refunded_quantity: row.refunded_quantity,
    refunded_amount_minor: row.refunded_amount_minor,
  };
}

export interface SaleInsert {
  receipt_no: string;
  shift_id: number;
  cashier_id: number;
  subtotal_minor: number;
  discount_total_minor: number;
  tax_total_minor: number;
  total_minor: number;
  payment_method: PaymentMethod;
  cash_received_minor: number | null;
  change_minor: number | null;
  return_window_days: number;
  return_deadline_at: number | null;
  tax_rate_bps: number;
  tax_inclusive: boolean;
  created_at: number;
  offer_discount_minor: number;
  offer_note: string | null;
  offered_by_user_id: number | null;
}

export function insert(db: Db, sale: SaleInsert): number {
  const result = db.run(
    `INSERT INTO sales(
        receipt_no, shift_id, cashier_id, subtotal_minor, discount_total_minor,
        tax_total_minor, total_minor, payment_method, cash_received_minor, change_minor,
        status, return_window_days, return_deadline_at, tax_rate_bps, tax_inclusive, created_at,
        offer_discount_minor, offer_note, offered_by_user_id
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'completed', ?11, ?12, ?13, ?14, ?15,
               ?16, ?17, ?18)`,
    sale.receipt_no,
    sale.shift_id,
    sale.cashier_id,
    sale.subtotal_minor,
    sale.discount_total_minor,
    sale.tax_total_minor,
    sale.total_minor,
    sale.payment_method,
    sale.cash_received_minor,
    sale.change_minor,
    sale.return_window_days,
    sale.return_deadline_at,
    sale.tax_rate_bps,
    sale.tax_inclusive ? 1 : 0,
    sale.created_at,
    sale.offer_discount_minor,
    sale.offer_note,
    sale.offered_by_user_id,
  );
  return Number(result.lastInsertRowid);
}

export function insertItem(
  db: Db,
  saleId: number,
  line: PricedLine,
  offerAllocatedMinor: number,
): number {
  const result = db.run(
    `INSERT INTO sale_items(
        sale_id, original_product_id, product_id, name_snapshot, sku_snapshot, unit_snapshot,
        unit_price_minor, discount_minor, quantity, tax_minor, final_amount_minor,
        cost_snapshot_minor, refunded_quantity, refunded_amount_minor, offer_allocated_minor
     ) VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 0, 0, ?12)`,
    saleId,
    line.product_id,
    line.name,
    line.sku,
    '', // `unit_snapshot` is retained for old receipts; new sales have no unit.
    line.unit_price_minor,
    line.discount_minor,
    line.quantity,
    line.tax_minor,
    line.final_amount_minor,
    line.cost_minor,
    offerAllocatedMinor,
  );
  return Number(result.lastInsertRowid);
}

export function findById(db: Db, id: number): Sale | null {
  const row = db.get<SaleRow>(
    `SELECT ${SALE_COLUMNS} FROM sales s JOIN users u ON u.id = s.cashier_id WHERE s.id = ?1`,
    id,
  );
  return row ? mapSale(row) : null;
}

export function findByReceipt(db: Db, receiptNo: string): Sale | null {
  const row = db.get<SaleRow>(
    `SELECT ${SALE_COLUMNS} FROM sales s JOIN users u ON u.id = s.cashier_id
     WHERE s.receipt_no = ?1`,
    receiptNo.trim(),
  );
  return row ? mapSale(row) : null;
}

export function items(db: Db, saleId: number): SaleItem[] {
  return db
    .all<SaleItemRow>(
      `SELECT ${ITEM_COLUMNS} FROM sale_items WHERE sale_id = ?1 ORDER BY id`,
      saleId,
    )
    .map(mapItem);
}

export function detail(db: Db, saleId: number): SaleDetail | null {
  const sale = findById(db, saleId);
  if (!sale) {
    return null;
  }
  const saleItems = items(db, saleId);
  const debt = debtsRepo.findBySale(db, saleId);
  return { sale, items: saleItems, debt };
}

export type { SaleFilter };
export { saleFilterDefault };

export function list(db: Db, filter: SaleFilter): Sale[] {
  let sql = `SELECT ${SALE_COLUMNS} FROM sales s JOIN users u ON u.id = s.cashier_id WHERE 1=1`;
  const args: Array<number | string> = [];
  if (filter.from !== null) {
    args.push(filter.from);
    sql += ` AND s.created_at >= ?${args.length}`;
  }
  if (filter.to !== null) {
    args.push(filter.to);
    sql += ` AND s.created_at < ?${args.length}`;
  }
  if (filter.cashier_id !== null) {
    args.push(filter.cashier_id);
    sql += ` AND s.cashier_id = ?${args.length}`;
  }
  if (filter.shift_id !== null) {
    args.push(filter.shift_id);
    sql += ` AND s.shift_id = ?${args.length}`;
  }
  if (filter.payment !== null) {
    args.push(filter.payment);
    sql += ` AND s.payment_method = ?${args.length}`;
  }
  if (filter.status !== null) {
    args.push(filter.status);
    sql += ` AND s.status = ?${args.length}`;
  }
  if (filter.query !== null && filter.query.trim() !== '') {
    // Match receipt number, cashier name, or product name/SKU.
    const like = likeContains(filter.query.trim());
    args.push(like);
    args.push(like);
    args.push(like);
    args.push(like);
    const n = args.length;
    sql += ` AND (s.receipt_no LIKE ?${n - 3} ESCAPE '\\'
                   OR u.display_name LIKE ?${n - 2} ESCAPE '\\'
                   OR EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id
                              AND (si.name_snapshot LIKE ?${n - 1} ESCAPE '\\'
                                   OR si.sku_snapshot LIKE ?${n} ESCAPE '\\')))`;
  }
  if (filter.refundable_only) {
    sql += " AND s.status <> 'fully_refunded'";
  }
  sql += ' ORDER BY s.created_at DESC, s.id DESC';
  if (filter.limit > 0) {
    args.push(Math.min(Math.max(filter.limit, 1), 2000));
    sql += ` LIMIT ?${args.length}`;
  }
  return db.all<SaleRow>(sql, ...args).map(mapSale);
}

export function updateStatus(db: Db, saleId: number, status: SaleStatus): void {
  db.run('UPDATE sales SET status = ?1 WHERE id = ?2', status, saleId);
}

export function applyRefund(
  db: Db,
  saleItemId: number,
  quantity: number,
  amountMinor: number,
): void {
  const changed = db.run(
    `UPDATE sale_items SET refunded_quantity = refunded_quantity + ?1,
     refunded_amount_minor = refunded_amount_minor + ?2
     WHERE id = ?3 AND refunded_quantity + ?1 <= quantity
       AND refunded_amount_minor + ?2 <= final_amount_minor - offer_allocated_minor`,
    quantity,
    amountMinor,
    saleItemId,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.return_quantity');
  }
}

/** Returns [count, total_minor, tax_total_minor, discount_total_minor]. */
export function rangeTotals(
  db: Db,
  from: number,
  to: number,
  cashierId: number | null,
): [number, number, number, number] {
  // `SUM` overflows i64 -> SQLite "integer overflow" -> error.numeric_overflow.
  const cashierClause = cashierId !== null ? ' AND s.cashier_id = ?3' : '';
  const args = cashierId !== null ? [from, to, cashierId] : [from, to];
  const row = db.get<{
    count: number;
    total_minor: number;
    tax_total_minor: number;
    discount_total_minor: number;
  }>(
    `SELECT COUNT(*) AS count, COALESCE(CAST(SUM(total_minor) AS INTEGER), 0) AS total_minor,
            COALESCE(CAST(SUM(tax_total_minor) AS INTEGER), 0) AS tax_total_minor,
            COALESCE(CAST(SUM(discount_total_minor) AS INTEGER), 0) AS discount_total_minor
     FROM sales s WHERE s.created_at >= ?1 AND s.created_at < ?2${cashierClause}`,
    ...args,
  );
  return [
    row?.count ?? 0,
    row?.total_minor ?? 0,
    row?.tax_total_minor ?? 0,
    row?.discount_total_minor ?? 0,
  ];
}

/**
 * Net sales and net tax for a date range: sale lines minus everything already
 * refunded. Aggregated with checked BigInt math (AUD-05).
 */
export function netTotals(
  db: Db,
  from: number,
  to: number,
  cashierId: number | null,
): [number, number] {
  const cashierClause = cashierId !== null ? ' AND s.cashier_id = ?3' : '';
  const args = cashierId !== null ? [from, to, cashierId] : [from, to];
  const rows = db.all<{
    final_amount_minor: number | bigint;
    refunded_amount_minor: number | bigint;
    offer_allocated_minor: number | bigint;
    tax_minor: number | bigint;
    quantity: number | bigint;
    refunded_quantity: number | bigint;
  }>(
    `SELECT si.final_amount_minor AS final_amount_minor,
            si.refunded_amount_minor AS refunded_amount_minor,
            si.offer_allocated_minor AS offer_allocated_minor,
            si.tax_minor AS tax_minor, si.quantity AS quantity,
            si.refunded_quantity AS refunded_quantity
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     WHERE s.created_at >= ?1 AND s.created_at < ?2${cashierClause}`,
    ...args,
  );

  let net = 0n;
  let netTax = 0n;
  for (const row of rows) {
    const finalAmount = toBigInt(row.final_amount_minor);
    const refundedAmount = toBigInt(row.refunded_amount_minor);
    const offer = toBigInt(row.offer_allocated_minor);
    const tax = toBigInt(row.tax_minor);
    const quantity = toBigInt(row.quantity);
    const refundedQuantity = toBigInt(row.refunded_quantity);
    net += finalAmount - refundedAmount - offer;
    if (refundedQuantity < quantity && quantity > 0n) {
      const kept = quantity - refundedQuantity;
      // Original SQL rounding: (tax * kept + quantity / 2) / quantity.
      const keptTax = (tax * kept + quantity / 2n) / quantity;
      netTax += keptTax;
    }
  }
  return [i128ToI64(net), i128ToI64(netTax)];
}

/** Profit for a date range, aggregated with checked BigInt math (AUD-05). */
export function profitRange(db: Db, from: number, to: number, cashierId: number | null): number {
  const cashierClause = cashierId !== null ? ' AND s.cashier_id = ?3' : '';
  const args = cashierId !== null ? [from, to, cashierId] : [from, to];
  const rows = db.all<{
    final_amount_minor: number | bigint;
    refunded_amount_minor: number | bigint;
    offer_allocated_minor: number | bigint;
    tax_minor: number | bigint;
    quantity: number | bigint;
    refunded_quantity: number | bigint;
    cost_snapshot_minor: number | bigint;
    non_sellable: number | bigint;
  }>(
    `SELECT si.final_amount_minor AS final_amount_minor,
            si.refunded_amount_minor AS refunded_amount_minor,
            si.offer_allocated_minor AS offer_allocated_minor,
            si.tax_minor AS tax_minor, si.quantity AS quantity,
            si.refunded_quantity AS refunded_quantity,
            si.cost_snapshot_minor AS cost_snapshot_minor,
            (SELECT COALESCE(SUM(ri.quantity), 0) FROM return_items ri
             WHERE ri.sale_item_id = si.id AND ri.disposition <> 'sellable') AS non_sellable
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     WHERE s.created_at >= ?1 AND s.created_at < ?2${cashierClause}`,
    ...args,
  );

  let profit = 0n;
  for (const row of rows) {
    const finalAmount = toBigInt(row.final_amount_minor);
    const refundedAmount = toBigInt(row.refunded_amount_minor);
    const offer = toBigInt(row.offer_allocated_minor);
    const tax = toBigInt(row.tax_minor);
    const quantity = toBigInt(row.quantity);
    const refundedQuantity = toBigInt(row.refunded_quantity);
    const cost = toBigInt(row.cost_snapshot_minor);
    const nonSellable = toBigInt(row.non_sellable);

    let contribution = 0n;
    if (refundedQuantity < quantity) {
      const kept = quantity - refundedQuantity;
      const keptTax = quantity > 0n ? (tax * kept + quantity / 2n) / quantity : 0n;
      contribution = finalAmount - refundedAmount - offer - keptTax - kept * cost;
    }
    // Damaged/write-off units left the sellable ledger, so their cost is a
    // loss rather than inventory that came back.
    const disposalLoss = nonSellable * cost;
    contribution -= disposalLoss;
    profit += contribution;
  }
  return i128ToI64(profit);
}

/** Checked i128 -> i64 narrowing; overflow -> error.numeric_overflow. */
export function i128ToI64(value: bigint): number {
  if (value < -9223372036854775808n || value > 9223372036854775807n) {
    throw AppError.new('error.numeric_overflow');
  }
  return narrowI64(value);
}
