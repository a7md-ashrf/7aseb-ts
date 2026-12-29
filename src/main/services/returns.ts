/**
 * Port of 7aseb-rs/src/services/returns.rs
 */
import { AppError } from '@shared/domain/errors';
import type {
  Return,
  ReturnDetail,
  ReturnEligibility,
  ReturnRequest,
  ReturnableLine,
} from '@shared/domain/returns';
import { calculateRefund } from '@shared/domain/returns';
import {
  saleItemRemainingAmountMinor,
  saleItemRemainingQuantity,
  saleStatusCanReturn,
  type Sale,
  type SaleDetail,
  type SaleStatus,
} from '@shared/domain/sale';
import { actorRequireShift, type Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import { touchLastSeen } from '../data/db';
import * as debtsRepo from '../data/debts';
import * as receipts from '../data/receipts';
import * as returnsRepo from '../data/returns';
import type { ReturnFilter } from '../data/returns';
import * as sales from '../data/sales';
import * as shifts from '../data/shifts';
import * as stock from '../data/stock';
import * as treasury from '../data/treasury';
import { verifyActor } from '../data/users';
import { businessDate, nowMs } from '../platform/clock';
import * as debtsService from './debts';
import { requireActiveUser, scopedReportUser } from './users';

function buildSaleDetail(db: Db, sale: Sale): SaleDetail {
  return {
    sale,
    items: sales.items(db, sale.id),
    debt: debtsRepo.findBySale(db, sale.id),
  };
}

export function lookupByReceipt(actor: Actor, db: Db, receiptNo: string): SaleDetail {
  requireActiveUser(db, actor);
  const sale = sales.findByReceipt(db, receiptNo);
  if (!sale) {
    throw AppError.new('error.sale_not_found');
  }
  return buildSaleDetail(db, sale);
}

export function searchSales(actor: Actor, db: Db, query: string): Sale[] {
  requireActiveUser(db, actor);
  // Blank query -> recent refundable sales; otherwise match receipt, cashier,
  // or product name/SKU. Fully-refunded sales are excluded.
  const trimmed = query.trim();
  return sales.list(db, {
    from: null,
    to: null,
    cashier_id: null,
    shift_id: null,
    payment: null,
    status: null,
    query: trimmed === '' ? null : trimmed,
    refundable_only: true,
    limit: 20,
  });
}

export function findSale(actor: Actor, db: Db, saleId: number): SaleDetail {
  requireActiveUser(db, actor);
  const sale = sales.findById(db, saleId);
  if (!sale) {
    throw AppError.new('error.sale_not_found');
  }
  return buildSaleDetail(db, sale);
}

export function eligibility(
  actor: Actor,
  db: Db,
  saleId: number,
  receiptless: boolean,
): ReturnEligibility {
  const currentUser = verifyActor(db, actor);
  const sale = sales.findById(db, saleId);
  if (!sale) {
    throw AppError.new('error.sale_not_found');
  }
  if (!saleStatusCanReturn(sale.status)) {
    throw AppError.new('error.sale_fully_refunded');
  }
  const items = sales.items(db, saleId);
  const now = nowMs();
  const isLate = sale.return_deadline_at !== null && now > sale.return_deadline_at;
  const lines: ReturnableLine[] = [];
  for (const item of items) {
    const remainingQuantity = saleItemRemainingQuantity(item);
    if (remainingQuantity <= 0) {
      continue;
    }
    const remainingAmount = saleItemRemainingAmountMinor(item);
    lines.push({
      sale_item_id: item.id,
      product_id: item.original_product_id,
      name: item.name_snapshot,
      sold_quantity: item.quantity,
      remaining_quantity: remainingQuantity,
      final_amount_minor: item.final_amount_minor,
      remaining_amount_minor: remainingAmount,
      max_refund_minor: remainingAmount,
      product_available: item.product_id !== null,
    });
  }
  if (lines.length === 0) {
    throw AppError.new('error.sale_fully_refunded');
  }
  const hasReturnableProduct = lines.some((line) => line.product_available);
  const canProcess =
    hasReturnableProduct &&
    (currentUser.role === 'admin' || (!isLate && sale.return_deadline_at !== null));
  let denialKey: string | null;
  if (!hasReturnableProduct) {
    denialKey = 'error.product_deleted';
  } else if (canProcess) {
    denialKey = null;
  } else if (isLate) {
    denialKey = 'error.return_late';
  } else {
    denialKey = 'error.return_deadline_missing';
  }
  return {
    sale_id: saleId,
    receipt_no: sale.receipt_no,
    deadline_at: sale.return_deadline_at,
    is_late: isLate,
    is_receiptless: receiptless,
    can_process: canProcess,
    denial_key: denialKey,
    lines,
  };
}

export function createReturn(actor: Actor, db: Db, request: ReturnRequest): ReturnDetail {
  const shiftId = actorRequireShift(actor);
  const reason = request.reason.trim();
  if (reason === '') {
    throw AppError.new('error.reason_required');
  }
  if (request.items.length === 0) {
    throw AppError.new('error.return_no_items');
  }

  const now = nowMs();
  const business = businessDate(now);

  return db.txn((tx) => {
    const currentUser = verifyActor(tx, actor);
    const open = shifts.currentOpen(tx);
    if (!open) {
      throw AppError.new('error.no_active_shift');
    }
    if (open.id !== shiftId || open.user_id !== actor.user_id) {
      throw AppError.new('error.shift_mismatch');
    }
    touchLastSeen(tx, now);
    shifts.touch(tx, shiftId, now);

    const sale = sales.findById(tx, request.sale_id);
    if (!sale) {
      throw AppError.new('error.sale_not_found');
    }
    if (!saleStatusCanReturn(sale.status)) {
      throw AppError.new('error.sale_fully_refunded');
    }
    const items = sales.items(tx, sale.id);
    const itemsById = new Map(items.map((item) => [item.id, item]));
    const isLate = sale.return_deadline_at !== null && now > sale.return_deadline_at;
    if (currentUser.role !== 'admin') {
      if (isLate) {
        throw AppError.new('error.return_late');
      }
      if (sale.return_deadline_at === null) {
        throw AppError.new('error.return_deadline_missing');
      }
    }

    const seen = new Set<number>();
    const selections: Array<{
      item: (typeof items)[number];
      quantity: number;
      refund: number;
      disposition: ReturnRequest['items'][number]['disposition'];
    }> = [];
    let totalMinorBig = 0n;
    for (const selection of request.items) {
      const saleItemId = selection.sale_item_id;
      const quantity = selection.quantity;
      if (quantity <= 0) {
        throw AppError.new('error.quantity_positive');
      }
      if (seen.has(saleItemId)) {
        throw AppError.new('error.return_duplicate_line');
      }
      seen.add(saleItemId);
      const item = itemsById.get(saleItemId);
      if (!item) {
        throw AppError.new('error.return_invalid_line');
      }
      if (item.product_id === null) {
        throw AppError.new('error.product_deleted');
      }
      if (quantity > saleItemRemainingQuantity(item)) {
        throw AppError.new('error.return_quantity');
      }
      const refund = calculateRefund(
        saleItemRemainingAmountMinor(item),
        saleItemRemainingQuantity(item),
        quantity,
      );
      if (refund <= 0) {
        throw AppError.new('error.refund_zero');
      }
      totalMinorBig += BigInt(refund);
      if (totalMinorBig > 9223372036854775807n) {
        throw AppError.new('error.numeric_overflow');
      }
      selections.push({ item, quantity, refund, disposition: selection.disposition });
    }

    const totalMinor = Number(totalMinorBig);
    if (totalMinor <= 0) {
      throw AppError.new('error.refund_zero');
    }

    const returnNo = receipts.nextNumber(tx, business, 'return', 'RET');
    const returnId = returnsRepo.insert(tx, {
      return_no: returnNo,
      sale_id: sale.id,
      shift_id: shiftId,
      processed_by: actor.user_id,
      reason,
      total_minor: totalMinor,
      payment_method: sale.payment_method,
      note: request.note,
      created_at: now,
    });

    for (const selection of selections) {
      const { item, quantity, refund, disposition } = selection;
      returnsRepo.insertItem(tx, returnId, item.id, quantity, refund, disposition);
      sales.applyRefund(tx, item.id, quantity, refund);
      if (disposition === 'sellable') {
        stock.writeMovement(
          tx,
          item.original_product_id,
          quantity,
          'return',
          null,
          returnId,
          actor.user_id,
          returnNo,
          now,
        );
      }
    }

    const refreshed = sales.items(tx, sale.id);
    const allRefunded = refreshed.every((item) => item.refunded_quantity >= item.quantity);
    const anyRefunded = refreshed.some((item) => item.refunded_quantity > 0);
    let status: SaleStatus = 'completed';
    if (allRefunded) {
      status = 'fully_refunded';
    } else if (anyRefunded) {
      status = 'partially_refunded';
    }
    sales.updateStatus(tx, sale.id, status);

    if (sale.payment_method === 'cash') {
      returnsRepo.insertSettlement(tx, returnId, 'cash', totalMinor, null);
      treasury.post(
        tx,
        -totalMinor,
        'refund',
        shiftId,
        actor.user_id,
        null,
        returnId,
        null,
        null,
        returnNo,
        now,
      );
    } else if (sale.payment_method === 'card') {
      returnsRepo.insertSettlement(tx, returnId, 'card', totalMinor, null);
      treasury.post(
        tx,
        -totalMinor,
        'refund',
        shiftId,
        actor.user_id,
        null,
        returnId,
        null,
        null,
        returnNo,
        now,
      );
    } else {
      const debt = debtsRepo.findBySale(tx, sale.id);
      if (!debt) {
        throw AppError.new('error.debt_missing');
      }
      debtsService.applyCreditReturn(
        tx,
        actor,
        debt.id,
        returnId,
        totalMinor,
        request.monetary_refund_method,
      );
    }

    audit.log(
      tx,
      actor.user_id,
      'return_created',
      'return',
      String(returnId),
      {
        return_no: returnNo,
        sale_id: sale.id,
        receipt_no: sale.receipt_no,
        total_minor: totalMinor,
        items: selections.length,
        late: isLate,
        receiptless: request.receiptless,
        reason,
      },
      shiftId,
      now,
    );

    const created = returnsRepo.detail(tx, returnId);
    if (!created) {
      throw AppError.new('error.return_missing');
    }
    return created;
  });
}

export function list(actor: Actor, db: Db, input: ReturnFilter): Return[] {
  requireActiveUser(db, actor);
  const filter: ReturnFilter = { ...input };
  filter.cashier_id = scopedReportUser(db, actor, filter.cashier_id);
  return returnsRepo.list(db, filter);
}

export function detail(actor: Actor, db: Db, returnId: number): ReturnDetail {
  requireActiveUser(db, actor);
  const found = returnsRepo.detail(db, returnId);
  if (!found) {
    throw AppError.new('error.return_missing');
  }
  return found;
}
