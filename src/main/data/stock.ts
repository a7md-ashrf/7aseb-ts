/**
 * Port of 7aseb-rs/src/data/stock.rs
 */
import { AppError } from '@shared/domain/errors';
import type { LedgerMismatch, MovementType, StockMovement } from '@shared/domain/stock';
import { parseMovementType } from '@shared/domain/stock';
import type { Db } from './db';

export type { MovementType, StockMovement, LedgerMismatch };

/**
 * Write exactly one movement and update the cached product balance.
 *
 * Must be called inside the caller's transaction. Returns the new balance.
 */
export function writeMovement(
  db: Db,
  productId: number,
  delta: number,
  movementType: MovementType,
  saleId: number | null,
  returnId: number | null,
  actorId: number,
  reason: string | null,
  now: number,
): number {
  if (delta === 0) {
    throw AppError.new('error.stock_no_change');
  }
  const currentRow = db.get<{ stock_qty: number | bigint }>(
    'SELECT stock_qty FROM products WHERE id = ?1',
    productId,
  );
  if (!currentRow) {
    throw AppError.new('error.product_missing');
  }
  const newBalanceBig = BigInt(currentRow.stock_qty) + BigInt(delta);
  if (newBalanceBig > 9223372036854775807n || newBalanceBig < -9223372036854775808n) {
    throw AppError.new('error.numeric_overflow');
  }
  const newBalance = Number(newBalanceBig);
  if (newBalance < 0) {
    throw AppError.new('error.insufficient_stock');
  }
  const changed = db.run(
    'UPDATE products SET stock_qty = ?1, updated_at = ?2 WHERE id = ?3',
    newBalance,
    now,
    productId,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.product_missing');
  }
  db.run(
    `INSERT INTO stock_movements(
        original_product_id, product_id, product_name_snapshot, product_sku_snapshot,
        delta, balance_after, movement_type, sale_id, return_id, actor_id, reason, created_at
     ) VALUES (?1, ?1,
         (SELECT name FROM products WHERE id = ?1),
         (SELECT sku FROM products WHERE id = ?1),
         ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    productId,
    delta,
    newBalance,
    movementType,
    saleId,
    returnId,
    actorId,
    reason,
    now,
  );
  return newBalance;
}

/**
 * Sync the cached stock balance to an authoritative value without writing a
 * ledger movement. Only for ledger repair.
 */
export function syncCachedStock(db: Db, productId: number, newStock: number, now: number): void {
  const changed = db.run(
    'UPDATE products SET stock_qty = ?1, updated_at = ?2 WHERE id = ?3',
    newStock,
    now,
    productId,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.product_missing');
  }
}

const MOVEMENT_COLUMNS = `m.id AS id, m.original_product_id AS original_product_id,
    m.product_id AS product_id, m.product_name_snapshot AS product_name,
    m.product_sku_snapshot AS sku, m.delta AS delta, m.balance_after AS balance_after,
    m.movement_type AS movement_type, m.sale_id AS sale_id, m.return_id AS return_id,
    m.actor_id AS actor_id, u.display_name AS actor_name, m.reason AS reason,
    m.created_at AS created_at`;

interface MovementRow {
  id: number;
  original_product_id: number;
  product_id: number | null;
  product_name: string;
  sku: string;
  delta: number;
  balance_after: number;
  movement_type: string;
  sale_id: number | null;
  return_id: number | null;
  actor_id: number;
  actor_name: string;
  reason: string | null;
  created_at: number;
}

function mapMovement(row: MovementRow): StockMovement {
  return {
    id: row.id,
    original_product_id: row.original_product_id,
    product_id: row.product_id,
    product_name: row.product_name,
    sku: row.sku,
    delta: row.delta,
    balance_after: row.balance_after,
    movement_type: parseMovementType(row.movement_type),
    sale_id: row.sale_id,
    return_id: row.return_id,
    actor_id: row.actor_id,
    actor_name: row.actor_name,
    reason: row.reason,
    created_at: row.created_at,
  };
}

export function listForProduct(db: Db, productId: number, limit: number): StockMovement[] {
  const sql = `SELECT ${MOVEMENT_COLUMNS} FROM stock_movements m
         JOIN users u ON u.id = m.actor_id
         WHERE m.original_product_id = ?1 ORDER BY m.created_at DESC, m.id DESC LIMIT ?2`;
  return db.all<MovementRow>(sql, productId, Math.min(Math.max(limit, 1), 1000)).map(mapMovement);
}

export function listRecent(db: Db, limit: number): StockMovement[] {
  const sql = `SELECT ${MOVEMENT_COLUMNS} FROM stock_movements m
         JOIN users u ON u.id = m.actor_id
         ORDER BY m.created_at DESC, m.id DESC LIMIT ?1`;
  return db.all<MovementRow>(sql, Math.min(Math.max(limit, 1), 2000)).map(mapMovement);
}

export function ledgerMismatches(db: Db): LedgerMismatch[] {
  return db.all<LedgerMismatch>(
    `SELECT p.id AS product_id, p.name AS product_name, p.stock_qty AS cached_stock,
            COALESCE((SELECT SUM(delta) FROM stock_movements m WHERE m.product_id = p.id), 0) AS ledger_sum
     FROM products p
     WHERE p.stock_qty <> COALESCE(
         (SELECT SUM(delta) FROM stock_movements m WHERE m.product_id = p.id), 0)
     ORDER BY p.id`,
  );
}
