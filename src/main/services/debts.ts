/**
 * Port of 7aseb-rs/src/services/debts.rs
 */
import { AppError } from '@shared/domain/errors';
import type {
  DebtCustomer,
  DebtDetail,
  DebtFilter,
  DebtLedgerEntry,
  DebtSummary,
} from '@shared/domain/debt';
import type { CreditSaleRequest, PaymentMethod } from '@shared/domain/sale';
import { actorRequireShift, type Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as debts from '../data/debts';
import * as returnsRepo from '../data/returns';
import * as shifts from '../data/shifts';
import * as treasury from '../data/treasury';
import * as users from '../data/users';
import { nowMs } from '../platform/clock';
import { requireActiveUser, requireAdmin } from './users';

export function customers(actor: Actor, db: Db, query: string): DebtCustomer[] {
  requireActiveUser(db, actor);
  return debts.listCustomers(db, query);
}

/**
 * Minimal active-user directory for debtor selection. Full user management
 * remains admin-only; both roles may select a debtor.
 */
export function debtorUsers(actor: Actor, db: Db): Array<[number, string]> {
  requireActiveUser(db, actor);
  return users.listActiveNames(db);
}

export function createCustomer(
  actor: Actor,
  db: Db,
  name: string,
  note: string | null,
): DebtCustomer {
  const now = nowMs();
  return db.txn((tx) => {
    users.verifyActor(tx, actor);
    const id = debts.createCustomer(tx, null, name, note, actor.user_id, now);
    const customer = debts.findCustomer(tx, id);
    if (!customer) {
      throw AppError.new('error.customer_missing');
    }
    return customer;
  });
}

export function customersWithBalance(
  actor: Actor,
  db: Db,
  query: string,
): Array<[DebtCustomer, number]> {
  requireActiveUser(db, actor);
  return debts.listCustomersWithBalance(db, query);
}

export function customerStatement(
  actor: Actor,
  db: Db,
  customerId: number,
): [DebtCustomer, DebtSummary[], DebtLedgerEntry[]] {
  requireActiveUser(db, actor);
  return debts.customerStatement(db, customerId);
}

export function renameCustomer(actor: Actor, db: Db, customerId: number, name: string): void {
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    debts.renameCustomer(tx, customerId, name);
    audit.log(
      tx,
      actor.user_id,
      'debt_customer_renamed',
      'debt_customer',
      String(customerId),
      { name },
      actor.shift_id,
      now,
    );
  });
}

export function mergeCustomers(actor: Actor, db: Db, sourceId: number, targetId: number): number {
  const now = nowMs();
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    const moved = debts.mergeCustomers(tx, sourceId, targetId);
    audit.log(
      tx,
      actor.user_id,
      'debt_customers_merged',
      'debt_customer',
      String(sourceId),
      { target_id: targetId, debts_moved: moved },
      actor.shift_id,
      now,
    );
    return moved;
  });
}

export function list(actor: Actor, db: Db, input: DebtFilter): DebtSummary[] {
  requireActiveUser(db, actor);
  const current = users.verifyActor(db, actor);
  const filter: DebtFilter = { ...input };
  if (current.role !== 'admin') {
    filter.created_by = current.id;
  }
  return debts.list(db, filter);
}

export function detail(actor: Actor, db: Db, debtId: number): DebtDetail {
  requireActiveUser(db, actor);
  const found = debts.detail(db, debtId);
  if (!found) {
    throw AppError.new('error.debt_missing');
  }
  return found;
}

function resolveCustomer(tx: Db, customerId: number): DebtCustomer {
  let customer = debts.findCustomer(tx, customerId);
  if (!customer) {
    throw AppError.new('error.customer_missing');
  }
  const seen = new Set<number>();
  while (customer.merged_into_id !== null) {
    if (seen.has(customer.id)) {
      throw AppError.new('error.customer_merge_invalid');
    }
    seen.add(customer.id);
    const next = debts.findCustomer(tx, customer.merged_into_id);
    if (!next) {
      throw AppError.new('error.customer_missing');
    }
    customer = next;
  }
  return customer;
}

function customerForCredit(
  tx: Db,
  actor: Actor,
  credit: CreditSaleRequest,
  now: number,
): DebtCustomer {
  const choices =
    (credit.customer_id !== null ? 1 : 0) +
    (credit.system_user_id !== null ? 1 : 0) +
    (credit.new_customer_name !== null && credit.new_customer_name.trim() !== '' ? 1 : 0);
  if (choices > 1) {
    throw AppError.new('error.debt_invalid');
  }
  if (credit.customer_id !== null) {
    return resolveCustomer(tx, credit.customer_id);
  }
  if (credit.system_user_id !== null) {
    const existing = debts.findCustomerForUser(tx, credit.system_user_id);
    if (existing) {
      return resolveCustomer(tx, existing.id);
    }
    const user = users.findById(tx, credit.system_user_id);
    if (!user) {
      throw AppError.new('error.user_missing');
    }
    if (!user.is_active) {
      throw AppError.new('auth.inactive');
    }
    const id = debts.createCustomer(tx, user.id, user.display_name, null, actor.user_id, now);
    const created = debts.findCustomer(tx, id);
    if (!created) {
      throw AppError.new('error.customer_missing');
    }
    return created;
  }
  const rawName = credit.new_customer_name;
  const name = rawName !== null ? rawName.trim() : '';
  if (name === '') {
    throw AppError.new('error.customer_name');
  }
  const id = debts.createCustomer(tx, null, name, credit.note, actor.user_id, now);
  const created = debts.findCustomer(tx, id);
  if (!created) {
    throw AppError.new('error.customer_missing');
  }
  return created;
}

export function createForSale(
  tx: Db,
  actor: Actor,
  saleId: number,
  totalMinor: number,
  credit: CreditSaleRequest,
): DebtSummary {
  if (credit.client_operation_id.trim() === '' || totalMinor <= 0) {
    throw AppError.new('error.debt_invalid');
  }
  const now = nowMs();
  const customer = customerForCredit(tx, actor, credit, now);
  const deposit = credit.deposit_amount_minor;
  if (deposit < 0 || deposit >= totalMinor) {
    throw AppError.new('error.debt_invalid');
  }
  const initialOutstandingBig = BigInt(totalMinor) - BigInt(deposit);
  if (
    initialOutstandingBig > 9223372036854775807n ||
    initialOutstandingBig < -9223372036854775808n
  ) {
    throw AppError.new('error.numeric_overflow');
  }
  const initialOutstanding = Number(initialOutstandingBig);
  if (initialOutstanding <= 0) {
    throw AppError.new('error.debt_invalid');
  }

  let method: PaymentMethod | null = null;
  let received: number | null = null;
  let change: number | null = null;
  if (deposit > 0) {
    if (credit.deposit_method !== 'cash' && credit.deposit_method !== 'card') {
      throw AppError.new('error.debt_invalid');
    }
    method = credit.deposit_method;
    if (method === 'cash') {
      const cashReceived = credit.cash_received_minor ?? 0;
      if (cashReceived < deposit) {
        throw AppError.new('error.cash_insufficient');
      }
      received = cashReceived;
      change = cashReceived - deposit;
    }
  }

  const shiftId = actorRequireShift(actor);
  const debtId = debts.insertDebt(
    tx,
    saleId,
    customer.id,
    customer.name,
    totalMinor,
    deposit,
    initialOutstanding,
    actor.user_id,
    shiftId,
    now,
    credit.due_at,
    credit.note,
    credit.client_operation_id.trim(),
  );
  debts.insertEntry(
    tx,
    debtId,
    'charge',
    totalMinor,
    totalMinor,
    null,
    null,
    null,
    null,
    actor.user_id,
    shiftId,
    now,
    null,
  );
  if (deposit > 0) {
    const paymentEntry = debts.insertEntry(
      tx,
      debtId,
      'payment',
      deposit,
      initialOutstanding,
      method,
      received,
      change,
      null,
      actor.user_id,
      shiftId,
      now,
      null,
    );
    if (method !== null) {
      treasury.post(
        tx,
        deposit,
        'debt_collection',
        shiftId,
        actor.user_id,
        null,
        null,
        paymentEntry,
        null,
        'Credit sale deposit',
        now,
      );
    }
    audit.log(
      tx,
      actor.user_id,
      'debt_payment_received',
      'debt',
      String(debtId),
      {
        amount_minor: deposit,
        payment_method: method,
        balance_after_minor: initialOutstanding,
        initial_payment: true,
      },
      actor.shift_id,
      now,
    );
  }
  audit.log(
    tx,
    actor.user_id,
    'debt_created',
    'debt',
    String(debtId),
    {
      sale_id: saleId,
      customer_id: customer.id,
      customer_name: customer.name,
      principal_minor: totalMinor,
      initial_payment_minor: deposit,
      initial_outstanding_minor: initialOutstanding,
    },
    actor.shift_id,
    now,
  );
  const created = debts.find(tx, debtId);
  if (!created) {
    throw AppError.new('error.debt_missing');
  }
  return created;
}

export function pay(
  actor: Actor,
  db: Db,
  debtId: number,
  amountMinor: number,
  method: PaymentMethod,
  cashReceivedMinor: number | null,
  clientOperationId: string,
): DebtDetail {
  if (amountMinor <= 0 || clientOperationId.trim() === '') {
    throw AppError.new('error.debt_invalid');
  }
  if (method !== 'cash' && method !== 'card') {
    throw AppError.new('error.debt_invalid');
  }
  const now = nowMs();
  const shiftId = actorRequireShift(actor);
  return db.txn((tx) => {
    users.verifyActor(tx, actor);
    const open = shifts.currentOpen(tx);
    if (!open) {
      throw AppError.new('error.no_active_shift');
    }
    if (open.id !== shiftId || open.user_id !== actor.user_id) {
      throw AppError.new('error.shift_mismatch');
    }
    const existing = debts.findPaymentByOperation(tx, actor.user_id, clientOperationId);
    if (existing) {
      const existingDetail = debts.detail(tx, existing.debt_id);
      if (!existingDetail) {
        throw AppError.new('error.debt_missing');
      }
      return existingDetail;
    }
    const debt = debts.find(tx, debtId);
    if (!debt) {
      throw AppError.new('error.debt_missing');
    }
    const outstanding = debts.currentOutstanding(tx, debtId);
    if (amountMinor > outstanding) {
      throw AppError.new('error.debt_overpayment');
    }
    let received: number | null = null;
    let change: number | null = null;
    if (method === 'cash') {
      const cashReceived = cashReceivedMinor ?? 0;
      if (cashReceived < amountMinor) {
        throw AppError.new('error.cash_insufficient');
      }
      received = cashReceived;
      change = cashReceived - amountMinor;
    }
    const balanceBig = BigInt(outstanding) - BigInt(amountMinor);
    if (balanceBig < 0n || balanceBig > 9223372036854775807n) {
      throw AppError.new('error.debt_overpayment');
    }
    const balance = Number(balanceBig);
    const paymentEntry = debts.insertEntry(
      tx,
      debtId,
      'payment',
      amountMinor,
      balance,
      method,
      received,
      change,
      null,
      actor.user_id,
      shiftId,
      now,
      clientOperationId.trim(),
    );
    treasury.post(
      tx,
      amountMinor,
      'debt_collection',
      shiftId,
      actor.user_id,
      null,
      null,
      paymentEntry,
      null,
      'Debt payment',
      now,
    );
    debts.setOutstanding(tx, debtId, debt.principal_minor, balance);
    audit.log(
      tx,
      actor.user_id,
      'debt_payment_received',
      'debt',
      String(debtId),
      {
        amount_minor: amountMinor,
        payment_method: method,
        balance_after_minor: balance,
      },
      actor.shift_id,
      now,
    );
    const updated = debts.detail(tx, debtId);
    if (!updated) {
      throw AppError.new('error.debt_missing');
    }
    return updated;
  });
}

/** Returns [debt_reduction, monetary_refund]. */
export function applyCreditReturn(
  tx: Db,
  actor: Actor,
  debtId: number,
  returnId: number,
  totalMinor: number,
  monetaryMethod: PaymentMethod | null,
): [number, number] {
  const now = nowMs();
  const debt = debts.find(tx, debtId);
  if (!debt) {
    throw AppError.new('error.debt_missing');
  }
  const outstanding = debts.currentOutstanding(tx, debtId);
  const reduction = Math.min(totalMinor, outstanding);
  const monetary = totalMinor - reduction;
  if (reduction > 0) {
    const balanceBig = BigInt(outstanding) - BigInt(reduction);
    if (balanceBig < 0n || balanceBig > 9223372036854775807n) {
      throw AppError.new('error.numeric_overflow');
    }
    const balance = Number(balanceBig);
    const entryId = debts.insertEntry(
      tx,
      debtId,
      'return_reduction',
      reduction,
      balance,
      null,
      null,
      null,
      returnId,
      actor.user_id,
      actorRequireShift(actor),
      now,
      null,
    );
    debts.setOutstanding(tx, debtId, debt.principal_minor, balance);
    returnsRepo.insertSettlement(tx, returnId, 'debt_reduction', reduction, entryId);
  }
  if (monetary > 0) {
    if (monetaryMethod !== 'cash' && monetaryMethod !== 'card') {
      throw AppError.new('error.refund_method_required');
    }
    returnsRepo.insertSettlement(
      tx,
      returnId,
      monetaryMethod === 'cash' ? 'cash' : 'card',
      monetary,
      null,
    );
    treasury.post(
      tx,
      -monetary,
      'refund',
      actorRequireShift(actor),
      actor.user_id,
      null,
      returnId,
      null,
      null,
      'Credit return monetary refund',
      now,
    );
  }
  return [reduction, monetary];
}
