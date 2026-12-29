/**
 * Port of 7aseb-rs/src/services/stock_authorization.rs
 */
import { AppError } from '@shared/domain/errors';
import { I64_MAX } from '@shared/domain/money';
import type { GeneratedStockKey, StockKeyConsumption } from '@shared/domain/stock_keys';
import type { PurchaseLineInput, PurchasePayment } from '@shared/domain/treasury';
import { actorRequireShift, type Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as shifts from '../data/shifts';
import * as stockKeys from '../data/stock_keys';
import type { StockAuthorizationKey } from '../data/stock_keys';
import * as users from '../data/users';
import { nowMs } from '../platform/clock';
import { requireCurrentPassword } from './auth';
import { normalizeRecoveryCode, recoveryCode, type PasswordHasher } from './password';
import * as purchasesService from './purchases';
import { requireAdmin, requireAdminDb, requireRole } from './users';

export type { GeneratedStockKey, StockKeyConsumption };

function selectorFor(code: string): string {
  return normalizeRecoveryCode(code).slice(0, 12);
}

export function generate(
  actor: Actor,
  db: Db,
  hasher: PasswordHasher,
  currentPassword: string,
  cashierId: number,
  expiresAt: number,
  maxUses: number,
  batchCount: number,
): GeneratedStockKey[] {
  if (batchCount === 0 || batchCount > 50 || expiresAt <= nowMs() || maxUses <= 0) {
    throw AppError.new('error.stock_key_invalid');
  }
  requireCurrentPassword(db, hasher, actor.user_id, currentPassword);
  const now = nowMs();
  const candidates: Array<{ code: string; selector: string; hash: string }> = [];
  for (let index = 0; index < batchCount; index += 1) {
    const code = `STK-${recoveryCode()}`;
    const selector = selectorFor(code);
    const hash = hasher.hash(normalizeRecoveryCode(code));
    candidates.push({ code, selector, hash });
  }
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    const cashier = users.findById(tx, cashierId);
    if (!cashier) {
      throw AppError.new('error.user_missing');
    }
    if (!cashier.is_active || cashier.role !== 'cashier') {
      throw AppError.new('error.stock_key_wrong_user');
    }
    const generated: GeneratedStockKey[] = [];
    for (const candidate of candidates) {
      if (stockKeys.findBySelector(tx, candidate.selector) !== null) {
        throw AppError.new('error.stock_key_invalid');
      }
      const id = stockKeys.insert(
        tx,
        candidate.selector,
        candidate.hash,
        cashierId,
        actor.user_id,
        now,
        expiresAt,
        maxUses,
      );
      audit.log(
        tx,
        actor.user_id,
        'stock_key_generated',
        'stock_authorization_key',
        String(id),
        {
          cashier_id: cashierId,
          cashier: cashier.display_name,
          expires_at: expiresAt,
          max_uses: maxUses,
        },
        actor.shift_id,
        now,
      );
      generated.push({ id, code: candidate.code });
    }
    return generated;
  });
}

export function consume(
  actor: Actor,
  db: Db,
  hasher: PasswordHasher,
  code: string,
  _reason: string,
  lines: PurchaseLineInput[],
  payments: PurchasePayment[],
): StockKeyConsumption {
  if (lines.length === 0 || payments.length === 0) {
    throw AppError.new('error.purchase_invalid');
  }
  const now = nowMs();
  const selector = selectorFor(code);
  const scope = `stock_key:${actor.user_id}`;
  if (users.isLocked(db, scope, now)) {
    throw AppError.new('auth.locked');
  }
  const candidate = stockKeys.findBySelector(db, selector);
  const canonical = normalizeRecoveryCode(code);
  const valid = candidate !== null && hasher.verify(canonical, candidate.code_hash);
  if (!valid || candidate === null) {
    users.recordThrottleFailure(db, scope, now, 5, 60);
    throw AppError.new('error.stock_key_invalid');
  }

  return db.txn((tx) => {
    requireRole(tx, actor, 'cashier');
    const open = shifts.currentOpen(tx);
    if (!open) {
      throw AppError.new('error.no_active_shift');
    }
    const shiftId = actorRequireShift(actor);
    if (open.id !== shiftId || open.user_id !== actor.user_id) {
      throw AppError.new('error.shift_mismatch');
    }
    const key = stockKeys.findById(tx, candidate.id);
    if (!key) {
      throw AppError.new('error.stock_key_invalid');
    }
    if (key.code_hash !== candidate.code_hash || key.cashier_id !== actor.user_id) {
      throw AppError.new('error.stock_key_wrong_user');
    }
    if (key.used_at !== null) {
      throw AppError.new('error.stock_key_used');
    }
    if (key.revoked_at !== null) {
      throw AppError.new('error.stock_key_revoked');
    }
    if (now >= key.expires_at) {
      throw AppError.new('error.stock_key_expired');
    }
    const useBatch = `key-${key.id}-use-${key.used_count + 1}`;
    const recorded = purchasesService.recordPurchase(
      tx,
      actor,
      shiftId,
      lines,
      payments,
      null,
      null,
      key.id,
      useBatch,
      true,
      now,
    );
    const summaryLines: Array<[string, number]> = [];
    let totalQuantityBig = 0n;
    for (const line of recorded.lines) {
      stockKeys.insertUsageLine(
        tx,
        key.id,
        line.stock_movement_id,
        line.product_id,
        line.product_name,
        line.product_sku,
        line.quantity,
        line.balance_before,
        line.balance_after,
        useBatch,
        now,
      );
      totalQuantityBig += BigInt(line.quantity);
      if (totalQuantityBig > I64_MAX || totalQuantityBig < -9223372036854775808n) {
        throw AppError.new('error.numeric_overflow');
      }
      summaryLines.push([line.product_name, line.quantity]);
    }
    const totalQuantity = Number(totalQuantityBig);
    stockKeys.consume(tx, key.id, now, shiftId);
    users.resetThrottle(tx, `stock_key:${actor.user_id}`);
    audit.log(
      tx,
      actor.user_id,
      'stock_key_used',
      'stock_authorization_key',
      String(key.id),
      {
        lines: summaryLines,
        total_quantity: totalQuantity,
        shift_id: shiftId,
      },
      actor.shift_id,
      now,
    );
    return {
      key_id: key.id,
      purchase_id: recorded.purchase_id,
      total_quantity: totalQuantity,
      lines: summaryLines,
    };
  });
}

export function list(actor: Actor, db: Db, limit: number): StockAuthorizationKey[] {
  requireAdminDb(db, actor);
  return stockKeys.list(db, limit);
}

export function revoke(actor: Actor, db: Db, keyId: number): void {
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    stockKeys.revoke(tx, keyId, actor.user_id, now);
    audit.log(
      tx,
      actor.user_id,
      'stock_key_revoked',
      'stock_authorization_key',
      String(keyId),
      null,
      actor.shift_id,
      now,
    );
  });
}
