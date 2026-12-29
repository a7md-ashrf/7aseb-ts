/**
 * Port of 7aseb-rs/src/services/checkout.rs
 */
import { AppError, errDetail } from '@shared/domain/errors';
import { effectivePriceMinor, type Product } from '@shared/domain/product';
import {
  allocateOffer,
  cartCoalesceDuplicates,
  changeFor as sharedChangeFor,
  cloneCart,
  lineFor as sharedLineFor,
  quote,
  type Cart,
  type CartLine,
  type CartNotice,
  type CartNoticeKind,
  type CartValidation,
  type CheckoutRequest,
  type SaleDetail,
} from '@shared/domain/sale';
import { settingsTaxConfig } from '@shared/domain/settings';
import { actorRequireShift, type Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import * as debtsRepo from '../data/debts';
import type { Db } from '../data/db';
import * as products from '../data/products';
import * as receipts from '../data/receipts';
import * as sales from '../data/sales';
import * as settingsRepo from '../data/settings';
import * as shifts from '../data/shifts';
import { touchLastSeen } from '../data/db';
import * as stock from '../data/stock';
import * as treasury from '../data/treasury';
import { businessDate, nowMs, returnDeadline } from '../platform/clock';
import * as debtsService from './debts';
import { verifyActor } from '../data/users';

export type { CartNotice, CartNoticeKind, CartValidation };

export function lineFor(product: Product, quantity: number): CartLine {
  return sharedLineFor(product, quantity);
}

/**
 * Re-read every cart line before payment. Returns the corrected cart and a
 * list of changes the cashier must acknowledge.
 */
export function revalidate(db: Db, cart: Cart): CartValidation {
  const source = cloneCart(cart);
  cartCoalesceDuplicates(source);
  const corrected: Cart = { lines: [] };
  const notices: CartNotice[] = [];
  for (const line of source.lines) {
    const product = products.find(db, line.product_id);
    if (!product) {
      notices.push({
        product_name: line.name,
        kind: 'removed',
        old_value: line.quantity,
        new_value: 0,
      });
      continue;
    }
    if (!product.is_active) {
      notices.push({
        product_name: product.name,
        kind: 'removed',
        old_value: line.quantity,
        new_value: 0,
      });
      continue;
    }
    const available = Math.max(product.stock_qty, 0);
    const quantity = Math.min(line.quantity, available);
    if (quantity <= 0) {
      notices.push({
        product_name: product.name,
        kind: 'removed',
        old_value: line.quantity,
        new_value: 0,
      });
      continue;
    }
    if (quantity !== line.quantity) {
      notices.push({
        product_name: product.name,
        kind: 'quantity_reduced',
        old_value: line.quantity,
        new_value: quantity,
      });
    }
    const fresh = lineFor(product, quantity);
    if (fresh.unit_price_minor !== line.unit_price_minor) {
      notices.push({
        product_name: product.name,
        kind: 'price_changed',
        old_value: line.unit_price_minor,
        new_value: fresh.unit_price_minor,
      });
    }
    corrected.lines.push(fresh);
  }
  return { cart: corrected, notices };
}

export function checkout(actor: Actor, db: Db, request: CheckoutRequest): SaleDetail {
  const shiftId = actorRequireShift(actor);
  if (request.cart.lines.length === 0) {
    throw AppError.new('error.cart_empty');
  }
  const now = nowMs();
  const business = businessDate(now);
  const cart = cloneCart(request.cart);
  cartCoalesceDuplicates(cart);

  return db.txn((tx) => {
    verifyActor(tx, actor);
    if (request.payment_method === 'credit') {
      const credit = request.credit;
      if (!credit) {
        throw AppError.new('error.debt_invalid');
      }
      const existing = debtsRepo.findByOperation(tx, actor.user_id, credit.client_operation_id);
      if (existing) {
        const detail = sales.detail(tx, existing.sale_id);
        if (!detail) {
          throw AppError.new('error.sale_missing');
        }
        return detail;
      }
    }
    // Read authoritative settings inside the transaction rather than trusting
    // settings captured from UI state outside it.
    const settings = settingsRepo.load(tx);
    const prefix = settings.receipt_prefix.trim() === '' ? 'INV' : settings.receipt_prefix.trim();
    const open = shifts.currentOpen(tx);
    if (!open) {
      throw AppError.new('error.no_active_shift');
    }
    if (open.id !== shiftId || open.user_id !== actor.user_id) {
      throw AppError.new('error.shift_mismatch');
    }
    touchLastSeen(tx, now);
    shifts.touch(tx, shiftId, now);

    const authoritative: Cart = { lines: [] };
    const checked: Array<{ product: Product; quantity: number }> = [];
    for (const line of cart.lines) {
      if (line.quantity <= 0) {
        throw AppError.new('error.quantity_positive');
      }
      const product = products.find(tx, line.product_id);
      if (!product) {
        throw AppError.new('error.product_missing');
      }
      if (!product.is_active) {
        throw AppError.withDetail('error.product_inactive', product.name);
      }
      if (product.stock_qty < line.quantity) {
        throw errDetail(
          'error.insufficient_stock',
          `${product.name} (${product.stock_qty} <= ${line.quantity})`,
        );
      }
      if (effectivePriceMinor(product) !== line.unit_price_minor) {
        throw AppError.new('error.cart_changed');
      }
      checked.push({ product, quantity: line.quantity });
      authoritative.lines.push(lineFor(product, line.quantity));
    }

    const priced = quote(authoritative, settingsTaxConfig(settings));
    if (priced.has_overflow) {
      throw AppError.new('error.numeric_overflow');
    }
    if (priced.total_minor <= 0) {
      throw AppError.new('error.total_positive');
    }
    if (request.offer_discount_minor < 0) {
      throw AppError.new('error.invalid_amount');
    }
    const offerAllocations = allocateOffer(priced.lines, request.offer_discount_minor);
    const payableBig = BigInt(priced.total_minor) - BigInt(request.offer_discount_minor);
    if (payableBig > 9223372036854775807n || payableBig < -9223372036854775808n) {
      throw AppError.new('error.numeric_overflow');
    }
    const payableTotal = Number(payableBig);
    if (payableTotal <= 0) {
      throw AppError.new('error.total_positive');
    }
    const offerNoteRaw = request.offer_note !== null ? request.offer_note.trim() : '';
    const offerNote = offerNoteRaw === '' ? null : offerNoteRaw;

    let cashReceived: number | null = null;
    let change: number | null = null;
    if (request.payment_method === 'cash') {
      const received = request.cash_received_minor ?? 0;
      if (received < payableTotal) {
        throw AppError.new('error.cash_insufficient');
      }
      cashReceived = received;
      change = received - payableTotal;
    } else if (request.payment_method === 'credit') {
      if (!request.credit) {
        throw AppError.new('error.debt_invalid');
      }
    }

    const receiptNo = receipts.nextNumber(tx, business, 'sale', prefix);

    const saleId = sales.insert(tx, {
      receipt_no: receiptNo,
      shift_id: shiftId,
      cashier_id: actor.user_id,
      subtotal_minor: priced.subtotal_minor,
      discount_total_minor: priced.discount_total_minor,
      tax_total_minor: priced.tax_total_minor,
      total_minor: payableTotal,
      payment_method: request.payment_method,
      cash_received_minor: cashReceived,
      change_minor: change,
      return_window_days: settings.return_window_days,
      return_deadline_at: returnDeadline(now, settings.return_window_days),
      tax_rate_bps: settings.tax_enabled ? settings.tax_rate_bps : 0,
      tax_inclusive: settings.tax_inclusive,
      created_at: now,
      offer_discount_minor: request.offer_discount_minor,
      offer_note: offerNote,
      offered_by_user_id: request.offer_discount_minor > 0 ? actor.user_id : null,
    });

    if (request.payment_method !== 'credit') {
      treasury.post(
        tx,
        payableTotal,
        'sale',
        shiftId,
        actor.user_id,
        saleId,
        null,
        null,
        null,
        receiptNo,
        now,
      );
    }

    for (let index = 0; index < priced.lines.length; index += 1) {
      const line = priced.lines[index];
      const { product, quantity } = checked[index];
      sales.insertItem(tx, saleId, line, offerAllocations[index]);
      stock.writeMovement(
        tx,
        product.id,
        -quantity,
        'sale',
        saleId,
        null,
        actor.user_id,
        receiptNo,
        now,
      );
    }

    if (request.payment_method === 'credit') {
      const credit = request.credit;
      if (!credit) {
        throw AppError.new('error.debt_invalid');
      }
      debtsService.createForSale(tx, actor, saleId, payableTotal, credit);
    }

    audit.log(
      tx,
      actor.user_id,
      'sale_completed',
      'sale',
      String(saleId),
      {
        receipt_no: receiptNo,
        total_minor: payableTotal,
        products_total_minor: priced.total_minor,
        offer_discount_minor: request.offer_discount_minor,
        offer_note: offerNote,
        payment_method: request.payment_method,
        items: priced.lines.length,
      },
      shiftId,
      now,
    );

    const detail = sales.detail(tx, saleId);
    if (!detail) {
      throw AppError.new('error.sale_missing');
    }
    return detail;
  });
}

/** Cash amount due/change helpers used by the payment modal. */
export function changeFor(totalMinor: number, receivedMinor: number): number {
  return sharedChangeFor(totalMinor, receivedMinor);
}
