/**
 * Port of 7aseb-rs/src/data/stock_keys.rs
 */
import { AppError } from '@shared/domain/errors';
import type { StockAuthorizationKey } from '@shared/domain/stock_keys';
import type { Db } from './db';

export type { StockAuthorizationKey };

const COLUMNS = `k.id AS id, k.public_selector AS public_selector, k.code_hash AS code_hash,
    k.cashier_id AS cashier_id, k.issued_by_user_id AS issued_by_user_id,
    k.created_at AS created_at, k.expires_at AS expires_at, k.used_at AS used_at,
    k.used_shift_id AS used_shift_id, k.revoked_at AS revoked_at, k.revoked_by AS revoked_by,
    k.revoke_reason AS revoke_reason,
    (SELECT COUNT(*) FROM stock_key_usage_lines u WHERE u.key_id = k.id) AS used_lines,
    (SELECT COALESCE(SUM(u.quantity), 0) FROM stock_key_usage_lines u WHERE u.key_id = k.id) AS used_quantity,
    (SELECT GROUP_CONCAT(u.product_name_snapshot, ', ')
     FROM stock_key_usage_lines u WHERE u.key_id = k.id) AS used_products,
    k.max_uses AS max_uses, k.used_count AS used_count`;

export function findBySelector(db: Db, selector: string): StockAuthorizationKey | null {
  const row = db.get<StockAuthorizationKey>(
    `SELECT ${COLUMNS} FROM stock_authorization_keys k WHERE k.public_selector = ?1`,
    selector,
  );
  return row ?? null;
}

export function findById(db: Db, id: number): StockAuthorizationKey | null {
  const row = db.get<StockAuthorizationKey>(
    `SELECT ${COLUMNS} FROM stock_authorization_keys k WHERE k.id = ?1`,
    id,
  );
  return row ?? null;
}

export function insert(
  db: Db,
  selector: string,
  codeHash: string,
  cashierId: number,
  issuedByUserId: number,
  now: number,
  expiresAt: number,
  maxUses: number,
): number {
  if (expiresAt <= now || maxUses <= 0) {
    throw AppError.new('error.stock_key_invalid');
  }
  const result = db.run(
    `INSERT INTO stock_authorization_keys(
        public_selector, code_hash, cashier_id, issued_by_user_id, created_at, expires_at,
        max_uses
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    selector,
    codeHash,
    cashierId,
    issuedByUserId,
    now,
    expiresAt,
    maxUses,
  );
  return Number(result.lastInsertRowid);
}

export function consume(db: Db, keyId: number, now: number, shiftId: number): void {
  const changed = db.run(
    `UPDATE stock_authorization_keys
     SET used_count = used_count + 1,
         used_at = CASE WHEN used_count + 1 >= max_uses THEN ?1 ELSE used_at END,
         used_shift_id = CASE WHEN used_count + 1 >= max_uses THEN ?2 ELSE used_shift_id END
     WHERE id = ?3 AND used_at IS NULL AND revoked_at IS NULL
       AND (SELECT COUNT(DISTINCT use_batch) FROM stock_key_usage_lines u
            WHERE u.key_id = stock_authorization_keys.id) <= max_uses`,
    now,
    shiftId,
    keyId,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.stock_key_used');
  }
}

export function revoke(db: Db, keyId: number, actorId: number, now: number): void {
  const changed = db.run(
    `UPDATE stock_authorization_keys SET revoked_at = ?1, revoked_by = ?2,
     revoke_reason = 'Revoked by administrator'
     WHERE id = ?3 AND used_at IS NULL AND revoked_at IS NULL`,
    now,
    actorId,
    keyId,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.stock_key_revoked');
  }
}

export function list(db: Db, limit: number): StockAuthorizationKey[] {
  let sql = `SELECT ${COLUMNS} FROM stock_authorization_keys k
         ORDER BY k.created_at DESC, k.id DESC`;
  if (limit > 0) {
    sql += ' LIMIT ?1';
    return db.all<StockAuthorizationKey>(sql, Math.min(Math.max(limit, 1), 2000));
  }
  return db.all<StockAuthorizationKey>(sql);
}

export function insertUsageLine(
  db: Db,
  keyId: number,
  stockMovementId: number,
  productId: number,
  productName: string,
  productSku: string,
  quantity: number,
  balanceBefore: number,
  balanceAfter: number,
  useBatch: string,
  now: number,
): void {
  db.run(
    `INSERT INTO stock_key_usage_lines(
        key_id, stock_movement_id, product_id, original_product_id,
        product_name_snapshot, product_sku_snapshot, quantity,
        balance_before, balance_after, created_at, use_batch
     ) VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    keyId,
    stockMovementId,
    productId,
    productName,
    productSku,
    quantity,
    balanceBefore,
    balanceAfter,
    now,
    useBatch,
  );
}
