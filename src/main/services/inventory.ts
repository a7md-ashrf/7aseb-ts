/**
 * Port of 7aseb-rs/src/services/inventory.rs
 */
import { AppError } from '@shared/domain/errors';
import type { Product } from '@shared/domain/product';
import type { LedgerMismatch, MovementType, StockMovement } from '@shared/domain/stock';
import type { Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as products from '../data/products';
import * as stock from '../data/stock';
import { nowMs } from '../platform/clock';
import * as catalog from './catalog';
import { requireActiveUser, requireAdmin } from './users';

export function adjust(
  actor: Actor,
  db: Db,
  productId: number,
  delta: number,
  reasonInput: string,
  movementType: MovementType,
): Product {
  const reason = reasonInput.trim();
  if (reason === '') {
    throw AppError.new('error.reason_required');
  }
  if (delta === 0) {
    throw AppError.new('error.stock_no_change');
  }
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const product = products.find(tx, productId);
    if (!product) {
      throw AppError.new('error.product_missing');
    }
    const newBalance = stock.writeMovement(
      tx,
      productId,
      delta,
      movementType,
      null,
      null,
      actor.user_id,
      reason,
      now,
    );
    let action = 'stock_adjusted';
    if (movementType === 'stocktake') {
      action = 'stocktake';
    } else if (movementType === 'damage') {
      action = 'damage_writeoff';
    }
    audit.log(
      tx,
      actor.user_id,
      action,
      'product',
      String(productId),
      {
        sku: product.sku,
        name: product.name,
        old_stock: product.stock_qty,
        delta,
        new_stock: newBalance,
        reason,
        movement_type: movementType,
      },
      actor.shift_id,
      now,
    );
  });
  return catalog.findProduct(db, productId);
}

export function setStock(
  actor: Actor,
  db: Db,
  productId: number,
  newStock: number,
  reasonInput: string,
  stocktake: boolean,
): Product {
  if (newStock < 0) {
    throw AppError.new('error.negative_value');
  }
  const reason = reasonInput.trim();
  if (reason === '') {
    throw AppError.new('error.reason_required');
  }
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const product = products.find(tx, productId);
    if (!product) {
      throw AppError.new('error.product_missing');
    }
    const deltaBig = BigInt(newStock) - BigInt(product.stock_qty);
    if (deltaBig > 9223372036854775807n || deltaBig < -9223372036854775808n) {
      throw AppError.new('error.numeric_overflow');
    }
    const delta = Number(deltaBig);
    if (delta === 0) {
      throw AppError.new('error.stock_no_change');
    }
    const movementType: MovementType = stocktake ? 'stocktake' : 'adjustment';
    const newBalance = stock.writeMovement(
      tx,
      productId,
      delta,
      movementType,
      null,
      null,
      actor.user_id,
      reason,
      now,
    );
    audit.log(
      tx,
      actor.user_id,
      stocktake ? 'stocktake' : 'stock_set',
      'product',
      String(productId),
      {
        sku: product.sku,
        name: product.name,
        old_stock: product.stock_qty,
        counted: newStock,
        variance: delta,
        new_stock: newBalance,
        reason,
      },
      actor.shift_id,
      now,
    );
  });
  return catalog.findProduct(db, productId);
}

export function damage(
  actor: Actor,
  db: Db,
  productId: number,
  qty: number,
  reason: string,
): Product {
  if (qty <= 0) {
    throw AppError.new('error.quantity_positive');
  }
  return adjust(actor, db, productId, -qty, reason, 'damage');
}

export function historyForProduct(
  actor: Actor,
  db: Db,
  productId: number,
  limit: number,
): StockMovement[] {
  requireActiveUser(db, actor);
  return stock.listForProduct(db, productId, limit);
}

/** Read-only reconciliation for UI polling. */
export function reconciliation(actor: Actor, db: Db): LedgerMismatch[] {
  requireActiveUser(db, actor);
  return stock.ledgerMismatches(db);
}

export function repairReconciliation(actor: Actor, db: Db): number {
  const now = nowMs();
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    const mismatches = stock.ledgerMismatches(tx);
    for (const mismatch of mismatches) {
      if (mismatch.ledger_sum >= 0) {
        // The append-only ledger is authoritative: sync the cache to it
        // without inserting a new movement (which would shift the sum).
        stock.syncCachedStock(tx, mismatch.product_id, mismatch.ledger_sum, now);
      } else {
        // Negative ledger: clamp stock to zero and compensate the ledger back
        // to zero with a single balancing movement.
        if (mismatch.ledger_sum === -9223372036854775808) {
          throw AppError.new('error.numeric_overflow');
        }
        const balancingDelta = -mismatch.ledger_sum;
        stock.syncCachedStock(tx, mismatch.product_id, 0, now);
        tx.run(
          `INSERT INTO stock_movements(
              original_product_id, product_id, product_name_snapshot, product_sku_snapshot,
              delta, balance_after, movement_type, sale_id, return_id,
              actor_id, reason, created_at
           ) VALUES (?1, ?1,
              (SELECT name FROM products WHERE id = ?1),
              (SELECT sku FROM products WHERE id = ?1),
              ?2, 0, 'adjustment', NULL, NULL, ?3, ?4, ?5)`,
          mismatch.product_id,
          balancingDelta,
          actor.user_id,
          'تسوية تلقائية لمطابقة سجل المخزون',
          now,
        );
      }
      audit.log(
        tx,
        actor.user_id,
        'ledger_repaired',
        'product',
        String(mismatch.product_id),
        {
          cached_stock: mismatch.cached_stock,
          ledger_sum: mismatch.ledger_sum,
        },
        actor.shift_id,
        now,
      );
    }
    return mismatches.length;
  });
}
