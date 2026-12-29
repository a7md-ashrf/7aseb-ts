/**
 * Port of 7aseb-rs/src/data/purchases.rs
 */
import { AppError } from '@shared/domain/errors';
import type { Product } from '@shared/domain/product';
import type {
  PurchaseReceipt,
  PurchaseReceiptLine,
  PurchaseReceiptPayment,
  PurchaseSourceKind,
} from '@shared/domain/treasury';
import { parsePurchaseSourceKind } from '@shared/domain/treasury';
import type { Db } from './db';
import { invalidData } from './helpers';

export function insertPurchase(
  db: Db,
  totalCostMinor: number,
  supplierReference: string | null,
  note: string | null,
  actorId: number,
  shiftId: number | null,
  keyId: number | null,
  useBatch: string | null,
  now: number,
): number {
  if (totalCostMinor <= 0) {
    throw AppError.new('error.invalid_amount');
  }
  const result = db.run(
    `INSERT INTO stock_purchases(
        total_cost_minor, supplier_reference, note, actor_id, shift_id, key_id,
        use_batch, created_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    totalCostMinor,
    supplierReference,
    note,
    actorId,
    shiftId,
    keyId,
    useBatch,
    now,
  );
  return Number(result.lastInsertRowid);
}

export function insertLine(
  db: Db,
  purchaseId: number,
  product: Product,
  quantity: number,
  unitCostMinor: number,
  totalCostMinor: number,
  stockMovementId: number,
): void {
  db.run(
    `INSERT INTO stock_purchase_lines(
        purchase_id, product_id, original_product_id, product_name_snapshot,
        product_sku_snapshot, quantity, unit_cost_minor, total_cost_minor,
        stock_movement_id
     ) VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    purchaseId,
    product.id,
    product.name,
    product.sku,
    quantity,
    unitCostMinor,
    totalCostMinor,
    stockMovementId,
  );
}

export function insertPayment(
  db: Db,
  purchaseId: number,
  sourceKind: PurchaseSourceKind,
  amountMinor: number,
  treasuryEntryId: number | null,
): void {
  db.run(
    `INSERT INTO stock_purchase_payments(
        purchase_id, source_kind, amount_minor, treasury_entry_id
     ) VALUES (?1, ?2, ?3, ?4)`,
    purchaseId,
    sourceKind,
    amountMinor,
    treasuryEntryId,
  );
}

export function detail(db: Db, purchaseId: number): PurchaseReceipt {
  const header = db.get<{
    total_cost_minor: number;
    supplier_reference: string | null;
    note: string | null;
    created_at: number;
  }>(
    `SELECT total_cost_minor AS total_cost_minor, supplier_reference AS supplier_reference,
            note AS note, created_at AS created_at
     FROM stock_purchases WHERE id = ?1`,
    purchaseId,
  );
  if (!header) {
    throw AppError.withDetail('error.database', 'query returned no rows');
  }

  const lines: PurchaseReceiptLine[] = db
    .all<{
      product_name: string;
      product_sku: string;
      quantity: number;
      unit_cost_minor: number;
      total_cost_minor: number;
    }>(
      `SELECT product_name_snapshot AS product_name, product_sku_snapshot AS product_sku,
              quantity AS quantity, unit_cost_minor AS unit_cost_minor,
              total_cost_minor AS total_cost_minor
       FROM stock_purchase_lines WHERE purchase_id = ?1 ORDER BY id`,
      purchaseId,
    )
    .map((row) => ({
      product_name: row.product_name,
      product_sku: row.product_sku,
      quantity: row.quantity,
      unit_cost_minor: row.unit_cost_minor,
      total_cost_minor: row.total_cost_minor,
    }));

  const payments: PurchaseReceiptPayment[] = db
    .all<{ source_kind: string; amount_minor: number }>(
      `SELECT source_kind AS source_kind, amount_minor AS amount_minor
       FROM stock_purchase_payments WHERE purchase_id = ?1 ORDER BY id`,
      purchaseId,
    )
    .map((row) => {
      const sourceKind = parsePurchaseSourceKind(row.source_kind);
      if (sourceKind === null) {
        invalidData(`invalid purchase source kind: ${row.source_kind}`);
      }
      return { source_kind: sourceKind, amount_minor: row.amount_minor };
    });

  return {
    id: purchaseId,
    total_cost_minor: header.total_cost_minor,
    supplier_reference: header.supplier_reference,
    note: header.note,
    created_at: header.created_at,
    lines,
    payments,
  };
}

export function paymentTotal(db: Db, purchaseId: number): number {
  const row = db.get<{ value: number }>(
    `SELECT COALESCE(CAST(SUM(amount_minor) AS INTEGER), 0) AS value
     FROM stock_purchase_payments WHERE purchase_id = ?1`,
    purchaseId,
  );
  return row?.value ?? 0;
}
