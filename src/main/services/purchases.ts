/**
 * Port of 7aseb-rs/src/services/purchases.rs
 */
import { AppError } from '@shared/domain/errors';
import type {
  PurchaseLineInput,
  PurchasePayment,
  PurchaseReceipt,
  PurchaseSourceKind,
} from '@shared/domain/treasury';
import type { Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as products from '../data/products';
import * as purchases from '../data/purchases';
import * as stock from '../data/stock';
import * as treasury from '../data/treasury';
import { nowMs } from '../platform/clock';
import { requireActiveUser, requireAdmin } from './users';

export interface RecordedPurchaseLine {
  stock_movement_id: number;
  product_id: number;
  product_name: string;
  product_sku: string;
  quantity: number;
  balance_before: number;
  balance_after: number;
}

export interface RecordedPurchase {
  purchase_id: number;
  lines: RecordedPurchaseLine[];
}

function narrow(value: bigint): number {
  if (value > 9223372036854775807n || value < -9223372036854775808n) {
    throw AppError.new('error.numeric_overflow');
  }
  return Number(value);
}

function roundToEgp(value: bigint): number {
  const whole = ((value + 50n) / 100n) * 100n;
  return narrow(whole);
}

function weightedCost(
  oldStock: number,
  oldCost: number,
  quantity: number,
  purchaseTotal: bigint,
): number {
  const newStockBig = BigInt(oldStock) + BigInt(quantity);
  if (newStockBig > 9223372036854775807n || newStockBig < -9223372036854775808n) {
    throw AppError.new('error.numeric_overflow');
  }
  if (newStockBig <= 0n) {
    throw AppError.new('error.quantity_positive');
  }
  const oldValue = BigInt(oldStock) * BigInt(oldCost);
  const numerator = oldValue + purchaseTotal;
  const denominator = newStockBig;
  const average = (numerator + denominator / 2n) / denominator;
  return roundToEgp(average);
}

export function recordPurchase(
  tx: Db,
  actor: Actor,
  shiftId: number | null,
  lines: PurchaseLineInput[],
  payments: PurchasePayment[],
  supplierReference: string | null,
  note: string | null,
  keyId: number | null,
  useBatch: string | null,
  requireActiveProducts: boolean,
  now: number,
): RecordedPurchase {
  if (lines.length === 0 || payments.length === 0) {
    throw AppError.new('error.purchase_invalid');
  }

  const order: number[] = [];
  const aggregated = new Map<number, { quantity: bigint; costTotal: bigint }>();
  for (const line of lines) {
    if (line.quantity <= 0 || line.unit_cost_minor < 0) {
      throw AppError.new('error.purchase_invalid');
    }
    const total = BigInt(line.quantity) * BigInt(line.unit_cost_minor);
    let entry = aggregated.get(line.product_id);
    if (!entry) {
      entry = { quantity: 0n, costTotal: 0n };
      aggregated.set(line.product_id, entry);
      order.push(line.product_id);
    }
    entry.quantity += BigInt(line.quantity);
    entry.costTotal += total;
    if (entry.quantity > 9223372036854775807n || entry.costTotal > (1n << 127n) - 1n) {
      throw AppError.new('error.numeric_overflow');
    }
  }

  let totalCostBig = 0n;
  for (const productId of order) {
    totalCostBig += (aggregated.get(productId) as { quantity: bigint; costTotal: bigint })
      .costTotal;
  }
  const totalCost = narrow(totalCostBig);

  let paidBig = 0n;
  let hasPos = false;
  for (const payment of payments) {
    if (payment.amount_minor <= 0) {
      throw AppError.new('error.purchase_invalid');
    }
    if (payment.source_kind === 'pos_cash') {
      hasPos = true;
    }
    paidBig += BigInt(payment.amount_minor);
    if (paidBig > 9223372036854775807n) {
      throw AppError.new('error.numeric_overflow');
    }
  }
  if (Number(paidBig) !== totalCost) {
    throw AppError.new('error.purchase_payment_mismatch');
  }
  if (hasPos && shiftId === null) {
    throw AppError.new('error.no_active_shift');
  }

  const purchaseId = purchases.insertPurchase(
    tx,
    totalCost,
    supplierReference,
    note,
    actor.user_id,
    shiftId,
    keyId,
    useBatch,
    now,
  );

  const recorded: RecordedPurchaseLine[] = [];
  for (const productId of order) {
    const { quantity, costTotal } = aggregated.get(productId) as {
      quantity: bigint;
      costTotal: bigint;
    };
    const product = products.find(tx, productId);
    if (!product) {
      throw AppError.new('error.product_missing');
    }
    if (requireActiveProducts && !product.is_active) {
      throw AppError.new('error.product_inactive');
    }
    const unitCost = narrow((costTotal + quantity / 2n) / quantity);
    const newBalance = stock.writeMovement(
      tx,
      product.id,
      Number(quantity),
      'adjustment',
      null,
      null,
      actor.user_id,
      'Stock purchase',
      now,
    );
    const movementRow = tx.get<{ id: number }>('SELECT last_insert_rowid() AS id');
    if (!movementRow) {
      throw AppError.new('error.database');
    }
    const movementId = movementRow.id;
    purchases.insertLine(
      tx,
      purchaseId,
      product,
      Number(quantity),
      unitCost,
      narrow(costTotal),
      movementId,
    );
    products.setCost(
      tx,
      product.id,
      weightedCost(product.stock_qty, product.cost_minor, Number(quantity), costTotal),
      now,
    );
    recorded.push({
      stock_movement_id: movementId,
      product_id: product.id,
      product_name: product.name,
      product_sku: product.sku,
      quantity: Number(quantity),
      balance_before: product.stock_qty,
      balance_after: newBalance,
    });
  }

  for (const payment of payments) {
    let entryId: number | null = null;
    if (payment.source_kind === 'pos_cash') {
      entryId = treasury.post(
        tx,
        -payment.amount_minor,
        'stock_purchase',
        shiftId,
        actor.user_id,
        null,
        null,
        null,
        purchaseId,
        supplierReference,
        now,
      );
    }
    purchases.insertPayment(tx, purchaseId, payment.source_kind, payment.amount_minor, entryId);
  }

  audit.log(
    tx,
    actor.user_id,
    'stock_purchased',
    'stock_purchase',
    String(purchaseId),
    {
      total_cost_minor: totalCost,
      lines: recorded.length,
      payments: payments.length,
      supplier_reference: supplierReference,
      key_id: keyId,
    },
    shiftId ?? actor.shift_id,
    now,
  );

  if (purchases.paymentTotal(tx, purchaseId) !== totalCost) {
    throw AppError.new('error.purchase_payment_mismatch');
  }

  return { purchase_id: purchaseId, lines: recorded };
}

export function detail(actor: Actor, db: Db, purchaseId: number): PurchaseReceipt {
  requireActiveUser(db, actor);
  return purchases.detail(db, purchaseId);
}

export function restock(
  actor: Actor,
  db: Db,
  lines: PurchaseLineInput[],
  payments: PurchasePayment[],
  supplierReference: string | null,
  note: string | null,
): number {
  const now = nowMs();
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    const recorded = recordPurchase(
      tx,
      actor,
      actor.shift_id,
      lines,
      payments,
      supplierReference,
      note,
      null,
      null,
      false,
      now,
    );
    return recorded.purchase_id;
  });
}

export type { PurchaseSourceKind };
