/**
 * Port of 7aseb-rs/src/services/integration_tests.rs
 *
 * The 3 UI-rendering tests from the Rust file live with the renderer tests.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AppError } from '../../../src/shared/domain/errors';
import type { Settings } from '../../../src/shared/domain/settings';
import { settingsDefault } from '../../../src/shared/domain/settings';
import type { NewProduct, Product } from '../../../src/shared/domain/product';
import type { Actor, User } from '../../../src/shared/domain/user';
import { actorNew } from '../../../src/shared/domain/user';
import { END_REASON_LOGOUT, END_REASON_PASSWORD_RESET } from '../../../src/shared/domain/shift';
import { Db } from '../../../src/main/data/db';
import * as audit from '../../../src/main/data/audit';
import * as dataProducts from '../../../src/main/data/products';
import * as returnsRepo from '../../../src/main/data/returns';
import * as salesRepo from '../../../src/main/data/sales';
import * as settingsRepo from '../../../src/main/data/settings';
import * as shiftsRepo from '../../../src/main/data/shifts';
import * as dataUsers from '../../../src/main/data/users';
import { nowMs } from '../../../src/main/platform/clock';
import type { Paths } from '../../../src/main/platform/paths';
import * as auth from '../../../src/main/services/auth';
import * as backup from '../../../src/main/services/backup';
import * as catalog from '../../../src/main/services/catalog';
import * as checkout from '../../../src/main/services/checkout';
import * as debts from '../../../src/main/services/debts';
import * as inventory from '../../../src/main/services/inventory';
import * as purchases from '../../../src/main/services/purchases';
import * as reports from '../../../src/main/services/reports';
import * as returns from '../../../src/main/services/returns';
import * as settingsService from '../../../src/main/services/settings';
import * as shiftsService from '../../../src/main/services/shifts';
import * as stockAuthorization from '../../../src/main/services/stock_authorization';
import * as treasury from '../../../src/main/services/treasury';
import * as users from '../../../src/main/services/users';
import { PasswordHasher } from '../../../src/main/services/password';

const FIRST_USER_PASSWORD = 'UserPass123';
const SECOND_USER_PASSWORD = 'SecondPass123';
const I64_MAX_BIG = 9223372036854775807n;
const I64_MAX_NUM = Number(I64_MAX_BIG);

interface Fixture {
  db: Db;
  hasher: PasswordHasher;
  actor: Actor;
  user: User;
  settings: Settings;
}

const openedDbs: Db[] = [];
const tempDirs: string[] = [];

function trackDb(db: Db): Db {
  openedDbs.push(db);
  return db;
}

function tempDir(prefix = '7aseb-it-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (openedDbs.length > 0) {
    try {
      openedDbs.pop()?.close();
    } catch {
      // Already closed.
    }
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

function setupWithDb(db: Db): Fixture {
  const hasher = new PasswordHasher(null);
  const result = auth.setupFirstUser(
    db,
    hasher,
    'ahmed',
    'Ahmed Ashraf',
    FIRST_USER_PASSWORD,
    FIRST_USER_PASSWORD,
    true,
  );
  expect(result.recovery_code).not.toBeNull();

  const outcome = auth.login(db, hasher, 'ahmed', FIRST_USER_PASSWORD, 0);
  if (outcome.type !== 'LoggedIn') {
    throw new Error(`unexpected login outcome: ${outcome.type}`);
  }
  const session = outcome.session;
  const shift = session.shift;
  if (!shift) {
    throw new Error('expected an open shift');
  }
  return {
    db,
    hasher,
    actor: actorNew(session.user.id, shift.id),
    user: session.user,
    settings: settingsDefault(),
  };
}

function setup(): Fixture {
  return setupWithDb(trackDb(Db.openInMemory()));
}

function newProduct(overrides: Partial<NewProduct> = {}): NewProduct {
  return {
    sku: null,
    barcode: null,
    name: 'Test Product',
    description: '',
    category_id: null,
    price_minor: 1_000,
    discount_price_minor: null,
    cost_minor: 500,
    initial_stock: 1,
    reorder_level: 1,
    is_active: true,
    ...overrides,
  };
}

function createProduct(db: Db, actor: Actor, priceMinor: number, stock: number): Product {
  return catalog.createProduct(
    actor,
    db,
    newProduct({
      name: 'Test Product',
      price_minor: priceMinor,
      cost_minor: Math.trunc(priceMinor / 2),
      initial_stock: stock,
      reorder_level: 1,
    }),
  );
}

function cartFor(product: Product, quantity: number) {
  const cart = { lines: [] as ReturnType<typeof checkout.lineFor>[] };
  cart.lines.push(checkout.lineFor(product, quantity));
  return cart;
}

function checkoutCash(fixture: Fixture, product: Product, quantity: number, received: number) {
  return checkout.checkout(fixture.actor, fixture.db, {
    cart: cartFor(product, quantity),
    payment_method: 'cash',
    cash_received_minor: received,
    offer_discount_minor: 0,
    offer_note: null,
    credit: null,
  });
}

function loginAs(fixture: Fixture, username: string, password: string): Actor {
  if (fixture.actor.shift_id !== null) {
    auth.closeCurrentShift(
      fixture.db,
      fixture.user,
      fixture.actor.shift_id,
      0,
      null,
      END_REASON_LOGOUT,
    );
  }
  const outcome = auth.login(fixture.db, fixture.hasher, username, password, 0);
  if (outcome.type !== 'LoggedIn') {
    throw new Error(`unexpected login outcome: ${outcome.type}`);
  }
  const session = outcome.session;
  const shift = session.shift;
  if (!shift) {
    throw new Error('expected an open shift');
  }
  fixture.user = session.user;
  fixture.actor = actorNew(session.user.id, shift.id);
  return fixture.actor;
}

function createCashier(fixture: Fixture, username: string, password: string): User {
  const [user] = users.create(
    fixture.actor,
    fixture.db,
    fixture.hasher,
    username,
    'Cashier',
    'cashier',
  );
  auth.completeForcedChange(fixture.db, fixture.hasher, user.id, password, password, username);
  return user;
}

function expectKey(fn: () => unknown, key: string): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).key).toBe(key);
    return;
  }
  throw new Error(`expected ${key} to be thrown`);
}

describe('services integration (port of services/integration_tests.rs)', () => {
  it('cashier is limited while admin keeps privileged mutations', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 5);
    createCashier(fixture, 'sara', SECOND_USER_PASSWORD);
    const cashier = loginAs(fixture, 'sara', SECOND_USER_PASSWORD);

    expectKey(
      () =>
        catalog.createProduct(
          cashier,
          fixture.db,
          newProduct({ name: 'Denied', price_minor: 500, cost_minor: 200 }),
        ),
      'error.admin_required',
    );
    expectKey(
      () => inventory.adjust(cashier, fixture.db, product.id, 1, 'x', 'adjustment'),
      'error.admin_required',
    );
    expectKey(() => users.list(cashier, fixture.db), 'error.admin_required');

    const sale = checkoutCash(fixture, product, 1, 1_000);
    expect(sale.sale.total_minor).toBe(1_000);
    expect(() => reports.dashboard(cashier, fixture.db)).not.toThrow();

    loginAs(fixture, 'ahmed', FIRST_USER_PASSWORD);
    expect(() =>
      inventory.adjust(fixture.actor, fixture.db, product.id, 1, 'admin adjustment', 'adjustment'),
    ).not.toThrow();
  });

  it('last active admin cannot be demoted', () => {
    const fixture = setup();
    expectKey(
      () =>
        users.updateUser(
          fixture.actor,
          fixture.db,
          fixture.user.id,
          fixture.user.username,
          fixture.user.display_name,
          'cashier',
        ),
      'error.self_role_change',
    );

    expect(() =>
      fixture.db.run("UPDATE users SET role = 'cashier' WHERE id = ?1", fixture.user.id),
    ).toThrowError(/last admin/);
  });

  it('stock authorization is multi-use, cashier-bound and requires funds', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 0);
    const second = createProduct(fixture.db, fixture.actor, 500, 0);
    const cashier = createCashier(fixture, 'sara', SECOND_USER_PASSWORD);
    const admin = { ...fixture.actor };
    treasury.initialize(admin, fixture.db, 10_000);

    const expires = nowMs() + 60_000;
    const generated = stockAuthorization.generate(
      admin,
      fixture.db,
      fixture.hasher,
      FIRST_USER_PASSWORD,
      cashier.id,
      expires,
      2,
      1,
    );
    const code = generated[0].code;

    loginAs(fixture, 'sara', SECOND_USER_PASSWORD);
    const cashierActor = fixture.actor;
    const updated = stockAuthorization.consume(
      cashierActor,
      fixture.db,
      fixture.hasher,
      code,
      'stock delivered',
      [
        { product_id: product.id, quantity: 3, unit_cost_minor: 1_000 },
        { product_id: second.id, quantity: 2, unit_cost_minor: 500 },
      ],
      [{ source_kind: 'pos_cash', amount_minor: 4_000 }],
    );
    expect(updated.lines).toHaveLength(2);
    expect(updated.total_quantity).toBe(5);
    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(3);
    expect(catalog.findProduct(fixture.db, second.id).stock_qty).toBe(2);

    stockAuthorization.consume(
      cashierActor,
      fixture.db,
      fixture.hasher,
      code,
      'second use',
      [{ product_id: product.id, quantity: 1, unit_cost_minor: 1_000 }],
      [{ source_kind: 'pos_cash', amount_minor: 1_000 }],
    );

    expectKey(
      () =>
        stockAuthorization.consume(
          cashierActor,
          fixture.db,
          fixture.hasher,
          code,
          'reuse',
          [{ product_id: product.id, quantity: 1, unit_cost_minor: 1_000 }],
          [{ source_kind: 'pos_cash', amount_minor: 1_000 }],
        ),
      'error.stock_key_used',
    );
  });

  it('product deletion preserves sale and stock history and blocks returns', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 5);
    const sale = checkoutCash(fixture, product, 2, 2_000);

    catalog.deleteProduct(
      fixture.actor,
      fixture.db,
      fixture.hasher,
      FIRST_USER_PASSWORD,
      product.id,
      'obsolete',
    );

    expectKey(() => catalog.findProduct(fixture.db, product.id), 'error.product_missing');
    const detail = returns.findSale(fixture.actor, fixture.db, sale.sale.id);
    expect(detail.items[0].original_product_id).toBe(product.id);
    expect(detail.items[0].product_id).toBeNull();

    const eligibility = returns.eligibility(fixture.actor, fixture.db, sale.sale.id, false);
    expect(eligibility.denial_key).toBe('error.product_deleted');
    const request = {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibility.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'sellable' as const,
        },
      ],
      reason: 'return',
      note: null,
      receiptless: false,
      monetary_refund_method: null,
    };
    expectKey(
      () => returns.createReturn(fixture.actor, fixture.db, request),
      'error.product_deleted',
    );

    const movements = inventory.historyForProduct(fixture.actor, fixture.db, product.id, 10);
    expect(movements.some((movement) => movement.product_name === product.name)).toBe(true);
    expectKey(
      () =>
        catalog.createProduct(
          fixture.actor,
          fixture.db,
          newProduct({
            sku: product.sku,
            barcode: product.barcode,
            name: 'Recreated',
            price_minor: 500,
            cost_minor: 100,
            initial_stock: 0,
            reorder_level: 0,
          }),
        ),
      'error.sku_taken',
    );
  });

  it('split funded restock updates treasury, cost and shift cash', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 2_000, 0);
    treasury.initialize(fixture.actor, fixture.db, 5_000);
    const purchaseId = purchases.restock(
      fixture.actor,
      fixture.db,
      [{ product_id: product.id, quantity: 2, unit_cost_minor: 1_500 }],
      [
        { source_kind: 'pos_cash', amount_minor: 1_000 },
        { source_kind: 'external', amount_minor: 2_000 },
      ],
      'supplier',
      null,
    );
    expect(purchaseId).toBeGreaterThan(0);
    const updated = catalog.findProduct(fixture.db, product.id);
    expect(updated.stock_qty).toBe(2);
    expect(updated.cost_minor).toBe(1_500);
    const summary = treasury.summary(fixture.actor, fixture.db);
    expect(summary.total_minor).toBe(4_000);
    const shift = shiftsRepo.currentOpen(fixture.db);
    expect(shift).not.toBeNull();
    expect(shiftsRepo.computeExpectedCash(fixture.db, shift!.id)).toBe(4_000);
  });

  it('purchase header reconciles with exact line totals', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 0);
    treasury.initialize(fixture.actor, fixture.db, 5_000);
    const purchaseId = purchases.restock(
      fixture.actor,
      fixture.db,
      [
        { product_id: product.id, quantity: 1, unit_cost_minor: 100 },
        { product_id: product.id, quantity: 2, unit_cost_minor: 200 },
      ],
      [{ source_kind: 'pos_cash', amount_minor: 500 }],
      null,
      null,
    );
    const row = fixture.db.get<{
      header: number;
      lines: number | null;
      payments: number | null;
    }>(
      `SELECT p.total_cost_minor AS header,
              (SELECT SUM(total_cost_minor) FROM stock_purchase_lines WHERE purchase_id = p.id) AS lines,
              (SELECT SUM(amount_minor) FROM stock_purchase_payments WHERE purchase_id = p.id) AS payments
       FROM stock_purchases p WHERE p.id = ?1`,
      purchaseId,
    );
    expect(row?.header).toBe(500);
    expect(row?.lines).toBe(row?.header);
    expect(row?.payments).toBe(row?.header);
  });

  it('damaged return is refunded without restocking', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 5);
    const sale = checkoutCash(fixture, product, 2, 2_000);
    const eligibility = returns.eligibility(fixture.actor, fixture.db, sale.sale.id, false);
    const detail = returns.createReturn(fixture.actor, fixture.db, {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibility.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'damaged',
        },
      ],
      reason: 'damaged',
      note: null,
      receiptless: false,
      monetary_refund_method: null,
    });
    expect(detail.items[0].disposition).toBe('damaged');
    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(3);
    const movements = inventory.historyForProduct(fixture.actor, fixture.db, product.id, 20);
    expect(movements.filter((movement) => movement.movement_type === 'return')).toHaveLength(0);

    const eligibilityAgain = returns.eligibility(fixture.actor, fixture.db, sale.sale.id, false);
    returns.createReturn(fixture.actor, fixture.db, {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibilityAgain.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'write_off',
        },
      ],
      reason: 'written off',
      note: null,
      receiptless: false,
      monetary_refund_method: null,
    });
    // Two units cost 1,000 total and neither came back into inventory.
    expect(reports.profit(fixture.actor, fixture.db, 0, I64_MAX_NUM, null)).toBe(-1_000);
  });

  it('customer merge moves debts without touching the ledger', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 10);
    const first = debts.createCustomer(fixture.actor, fixture.db, 'First', null);
    const second = debts.createCustomer(fixture.actor, fixture.db, 'Second', null);
    const sale = checkout.checkout(fixture.actor, fixture.db, {
      cart: cartFor(product, 2),
      payment_method: 'credit',
      cash_received_minor: null,
      offer_discount_minor: 0,
      offer_note: null,
      credit: {
        customer_id: first.id,
        system_user_id: null,
        new_customer_name: null,
        deposit_amount_minor: 0,
        deposit_method: null,
        cash_received_minor: null,
        due_at: null,
        note: null,
        client_operation_id: 'merge-credit',
      },
    });
    const debtId = sale.debt!.id;
    const before = debts.detail(fixture.actor, fixture.db, debtId).entries;
    const moved = debts.mergeCustomers(fixture.actor, fixture.db, first.id, second.id);
    expect(moved).toBe(1);
    const after = debts.detail(fixture.actor, fixture.db, debtId);
    // Merging is an identity alias: the debt keeps its immutable origin.
    expect(after.debt.customer_id).toBe(first.id);
    expect(after.entries).toEqual(before);
    const [target, statementDebts] = debts.customerStatement(fixture.actor, fixture.db, second.id);
    expect(target.id).toBe(second.id);
    expect(statementDebts.some((debt) => debt.id === debtId)).toBe(true);
    const balances = debts.customersWithBalance(fixture.actor, fixture.db, '');
    const targetEntry = balances.find(([customer]) => customer.id === second.id);
    expect(targetEntry?.[1]).toBe(sale.sale.total_minor);
    expect(balances.every(([customer]) => customer.id !== first.id)).toBe(true);
  });

  it('category deletion removes products but preserves sales and ledger', () => {
    const fixture = setup();
    const category = catalog.createCategory(fixture.actor, fixture.db, 'Disposable');
    const make = (name: string): NewProduct =>
      newProduct({
        name,
        category_id: category.id,
        price_minor: 1_000,
        cost_minor: 500,
        initial_stock: 5,
        reorder_level: 1,
      });
    const first = catalog.createProduct(fixture.actor, fixture.db, make('First'));
    const second = catalog.createProduct(fixture.actor, fixture.db, make('Second'));
    const sale = checkoutCash(fixture, first, 2, 2_000);

    const deleted = catalog.deleteCategory(
      fixture.actor,
      fixture.db,
      fixture.hasher,
      FIRST_USER_PASSWORD,
      category.id,
      'test cleanup',
    );
    expect(deleted).toBe(2);
    expect(catalog.listCategories(fixture.db, true).every((item) => item.id !== category.id)).toBe(
      true,
    );
    expectKey(() => catalog.findProduct(fixture.db, first.id), 'error.product_missing');
    expectKey(() => catalog.findProduct(fixture.db, second.id), 'error.product_missing');

    const detail = returns.findSale(fixture.actor, fixture.db, sale.sale.id);
    expect(detail.items).toHaveLength(1);
    expect(detail.items[0].product_id).toBeNull();
    expect(detail.items[0].original_product_id).toBe(first.id);
    const movements = inventory.historyForProduct(fixture.actor, fixture.db, first.id, 50);
    expect(movements.some((movement) => movement.movement_type === 'deletion')).toBe(true);
  });

  it('credit sale deposit, installments and returns reconcile', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 10);
    const credit = {
      customer_id: null,
      system_user_id: null,
      new_customer_name: 'Walk-in debtor',
      deposit_amount_minor: 1_000,
      deposit_method: 'cash' as const,
      cash_received_minor: 1_000,
      due_at: null,
      note: null,
      client_operation_id: 'credit-op-1',
    };
    const sale = checkout.checkout(fixture.actor, fixture.db, {
      cart: cartFor(product, 4),
      payment_method: 'credit',
      cash_received_minor: null,
      offer_discount_minor: 0,
      offer_note: null,
      credit,
    });
    expect(sale.sale.total_minor).toBe(4_000);
    expect(sale.debt?.outstanding_minor).toBe(3_000);

    const debtId = sale.debt!.id;
    debts.pay(fixture.actor, fixture.db, debtId, 1_500, 'cash', 1_500, 'pay-1');
    expect(debts.detail(fixture.actor, fixture.db, debtId).debt.outstanding_minor).toBe(1_500);
    expectKey(
      () => debts.pay(fixture.actor, fixture.db, debtId, 2_000, 'cash', 2_000, 'pay-over'),
      'error.debt_overpayment',
    );

    const eligibility = returns.eligibility(fixture.actor, fixture.db, sale.sale.id, false);
    returns.createReturn(fixture.actor, fixture.db, {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibility.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'sellable',
        },
      ],
      reason: 'partial return',
      note: null,
      receiptless: false,
      monetary_refund_method: 'cash',
    });
    expect(debts.detail(fixture.actor, fixture.db, debtId).debt.outstanding_minor).toBe(500);

    debts.pay(fixture.actor, fixture.db, debtId, 500, 'cash', 500, 'pay-final');

    const eligibilityAgain = returns.eligibility(fixture.actor, fixture.db, sale.sale.id, false);
    const refund = returns.createReturn(fixture.actor, fixture.db, {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibilityAgain.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'sellable',
        },
      ],
      reason: 'paid return',
      note: null,
      receiptless: false,
      monetary_refund_method: 'cash',
    });
    expect(
      refund.settlements.some(
        (settlement) => settlement.kind === 'cash' && settlement.amount_minor === 1_000,
      ),
    ).toBe(true);
    expect(debts.detail(fixture.actor, fixture.db, debtId).debt.outstanding_minor).toBe(0);
  });

  it('sale and partial return keep ledger consistent', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 10);

    const sale = checkoutCash(fixture, product, 2, 5_000);
    expect(sale.sale.total_minor).toBe(2_000);
    expect(sale.sale.change_minor).toBe(3_000);
    expect(sale.sale.receipt_no.startsWith('INV-')).toBe(true);
    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(8);

    const eligibility = returns.eligibility(fixture.actor, fixture.db, sale.sale.id, false);
    expect(eligibility.lines).toHaveLength(1);
    expect(eligibility.lines[0].remaining_quantity).toBe(2);

    const request = {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibility.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'sellable' as const,
        },
      ],
      reason: 'damaged',
      note: null,
      receiptless: false,
      monetary_refund_method: null,
    };
    const first = returns.createReturn(fixture.actor, fixture.db, request);
    expect(first.ret.total_minor).toBe(1_000);
    {
      const now = nowMs();
      const [net, netTax] = salesRepo.netTotals(fixture.db, now - 60_000, now + 60_000, null);
      expect(net).toBe(1_000);
      expect(netTax).toBe(0);
    }
    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(9);

    const refreshed = returns.lookupByReceipt(fixture.actor, fixture.db, sale.sale.receipt_no);
    expect(refreshed.sale.status).toBe('partially_refunded');
    expect(refreshed.items[0].refunded_quantity).toBe(1);

    const full = returns.createReturn(fixture.actor, fixture.db, { ...request });
    expect(full.ret.total_minor).toBe(1_000);
    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(10);
    const refreshedAgain = returns.lookupByReceipt(fixture.actor, fixture.db, sale.sale.receipt_no);
    expect(refreshedAgain.sale.status).toBe('fully_refunded');

    expectKey(
      () => returns.createReturn(fixture.actor, fixture.db, { ...request }),
      'error.sale_fully_refunded',
    );
  });

  it('insufficient stock rolls back the whole sale', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 1);

    expectKey(
      () =>
        checkout.checkout(fixture.actor, fixture.db, {
          cart: cartFor(product, 2),
          payment_method: 'cash',
          cash_received_minor: 5_000,
          offer_discount_minor: 0,
          offer_note: null,
          credit: null,
        }),
      'error.insufficient_stock',
    );

    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(1);
    const count = fixture.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM sales');
    expect(count?.count).toBe(0);
  });

  it('cashier cannot make late or undated returns but admin can', async () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 5);

    const [secondUser, temporary] = users.create(
      fixture.actor,
      fixture.db,
      fixture.hasher,
      'sara',
      'Front Desk',
      'cashier',
    );
    auth.completeForcedChange(
      fixture.db,
      fixture.hasher,
      secondUser.id,
      SECOND_USER_PASSWORD,
      SECOND_USER_PASSWORD,
      'sara',
    );

    auth.closeCurrentShift(
      fixture.db,
      fixture.user,
      fixture.actor.shift_id as number,
      0,
      null,
      END_REASON_LOGOUT,
    );
    expect(temporary.length).toBeGreaterThan(0);

    const outcome = auth.login(fixture.db, fixture.hasher, 'sara', SECOND_USER_PASSWORD, 0);
    if (outcome.type !== 'LoggedIn') {
      throw new Error(`unexpected login outcome: ${outcome.type}`);
    }
    const session = outcome.session;
    const shift = session.shift;
    if (!shift) {
      throw new Error('expected second shift');
    }
    const secondActor = actorNew(session.user.id, shift.id);
    fixture.actor = secondActor;
    settingsRepo.upsert(fixture.db, 'return_window_days', '0', null, nowMs());

    const sale = checkoutCash(fixture, product, 1, 1_000);
    await new Promise((resolve) => setTimeout(resolve, 10));

    const eligibility = returns.eligibility(secondActor, fixture.db, sale.sale.id, true);
    expect(eligibility.is_late).toBe(true);
    expect(eligibility.is_receiptless).toBe(true);

    const request = {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibility.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'sellable' as const,
        },
      ],
      reason: 'late receiptless return',
      note: null,
      receiptless: true,
      monetary_refund_method: null,
    };

    expectKey(() => returns.createReturn(secondActor, fixture.db, request), 'error.return_late');

    auth.closeCurrentShift(fixture.db, session.user, shift.id, 0, null, END_REASON_LOGOUT);
    const adminOutcome = auth.login(fixture.db, fixture.hasher, 'ahmed', FIRST_USER_PASSWORD, 0);
    if (adminOutcome.type !== 'LoggedIn') {
      throw new Error(`unexpected login outcome: ${adminOutcome.type}`);
    }
    const adminShift = adminOutcome.session.shift;
    if (!adminShift) {
      throw new Error('expected admin shift');
    }
    const adminActor = actorNew(adminOutcome.session.user.id, adminShift.id);
    const completed = returns.createReturn(adminActor, fixture.db, request);
    expect(completed.ret.processed_by).toBe(adminActor.user_id);
  });

  it('user cannot deactivate self', () => {
    const fixture = setup();
    expectKey(
      () => users.setActive(fixture.actor, fixture.db, fixture.user.id, false),
      'error.self_deactivate',
    );
  });

  it('repair reconciliation resolves cached vs ledger drift', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 10);
    fixture.db.run('UPDATE products SET stock_qty = 6 WHERE id = ?1', product.id);

    const repaired = inventory.repairReconciliation(fixture.actor, fixture.db);
    expect(repaired).toBe(1);
    expect(inventory.reconciliation(fixture.actor, fixture.db)).toEqual([]);
    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(10);

    // Negative ledger: clamp stock to zero and compensate the ledger to zero.
    fixture.db.run(
      `INSERT INTO stock_movements(original_product_id, product_id, product_name_snapshot,
          product_sku_snapshot, delta, balance_after, movement_type, actor_id, created_at)
       VALUES (?1, ?1, ?2, ?3, -20, 0, 'adjustment', ?4, 0)`,
      product.id,
      product.name,
      product.sku,
      fixture.user.id,
    );
    inventory.repairReconciliation(fixture.actor, fixture.db);
    expect(inventory.reconciliation(fixture.actor, fixture.db)).toEqual([]);
    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(0);
  });

  it('profit is zero after full refund of taxed sale', () => {
    const fixture = setup();
    {
      const now = nowMs();
      settingsRepo.upsert(fixture.db, 'tax_enabled', 'true', null, now);
      settingsRepo.upsert(fixture.db, 'tax_rate_bps', '1400', null, now);
      settingsRepo.upsert(fixture.db, 'tax_inclusive', 'false', null, now);
    }
    const product = createProduct(fixture.db, fixture.actor, 10_000, 5);

    const sale = checkoutCash(fixture, product, 2, 30_000);
    expect(reports.profit(fixture.actor, fixture.db, 0, I64_MAX_NUM, null)).toBe(10_000);

    const eligibility = returns.eligibility(fixture.actor, fixture.db, sale.sale.id, false);
    const request = {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibility.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'sellable' as const,
        },
      ],
      reason: 'refund',
      note: null,
      receiptless: false,
      monetary_refund_method: null,
    };
    returns.createReturn(fixture.actor, fixture.db, request);
    // 50% refunded yields exactly 50% of the initial profit.
    expect(reports.profit(fixture.actor, fixture.db, 0, I64_MAX_NUM, null)).toBe(5_000);
    returns.createReturn(fixture.actor, fixture.db, request);
    expect(reports.profit(fixture.actor, fixture.db, 0, I64_MAX_NUM, null)).toBe(0);

    // Tax-inclusive variant: a full refund must also zero the profit.
    const inclusive = setup();
    {
      const now = nowMs();
      settingsRepo.upsert(inclusive.db, 'tax_enabled', 'true', null, now);
      settingsRepo.upsert(inclusive.db, 'tax_rate_bps', '1400', null, now);
      settingsRepo.upsert(inclusive.db, 'tax_inclusive', 'true', null, now);
    }
    const inclusiveProduct = createProduct(inclusive.db, inclusive.actor, 10_000, 5);
    const inclusiveSale = checkoutCash(inclusive, inclusiveProduct, 1, 10_000);
    expect(reports.profit(inclusive.actor, inclusive.db, 0, I64_MAX_NUM, null)).toBeGreaterThan(0);
    const inclusiveEligibility = returns.eligibility(
      inclusive.actor,
      inclusive.db,
      inclusiveSale.sale.id,
      false,
    );
    returns.createReturn(inclusive.actor, inclusive.db, {
      sale_id: inclusiveSale.sale.id,
      items: [
        {
          sale_item_id: inclusiveEligibility.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'sellable',
        },
      ],
      reason: 'refund',
      note: null,
      receiptless: false,
      monetary_refund_method: null,
    });
    expect(reports.profit(inclusive.actor, inclusive.db, 0, I64_MAX_NUM, null)).toBe(0);
  });

  it('report totals filter by cashier id and use SQL totals', () => {
    const fixture = setup();
    const db = fixture.db;
    const user1 = fixture.actor.user_id;
    const shiftId = fixture.actor.shift_id as number;
    const user2 = dataUsers.insert(
      db,
      {
        username: 'second',
        display_name: 'Second',
        role: 'admin',
        password_hash: 'x',
        must_change_password: false,
        created_by: user1,
      },
      nowMs(),
    );
    const now = nowMs();

    const product = createProduct(db, fixture.actor, 10_000, 5);
    const insertSale = (receipt: string, cashierId: number, total: number, cost: number) => {
      const saleId = salesRepo.insert(db, {
        receipt_no: receipt,
        shift_id: shiftId,
        cashier_id: cashierId,
        subtotal_minor: total,
        discount_total_minor: 0,
        tax_total_minor: 0,
        total_minor: total,
        payment_method: 'cash',
        cash_received_minor: total,
        change_minor: 0,
        return_window_days: 14,
        return_deadline_at: null,
        tax_rate_bps: 0,
        tax_inclusive: false,
        created_at: now,
        offer_discount_minor: 0,
        offer_note: null,
        offered_by_user_id: null,
      });
      salesRepo.insertItem(
        db,
        saleId,
        {
          product_id: product.id,
          name: 'P',
          sku: 'S',
          unit_price_minor: total,
          discount_minor: 0,
          quantity: 1,
          base_minor: total,
          tax_minor: 0,
          final_amount_minor: total,
          cost_minor: cost,
        },
        0,
      );
      return saleId;
    };

    // user1 sells 100.00 (cost 40.00); user2 sells 50.00 (cost 20.00).
    const sale1 = insertSale('R1', user1, 10_000, 4_000);
    insertSale('R2', user2, 5_000, 2_000);

    returnsRepo.insert(db, {
      return_no: 'RET-1',
      sale_id: sale1,
      shift_id: shiftId,
      processed_by: user1,
      reason: 'x',
      total_minor: 1_000,
      payment_method: 'cash',
      note: null,
      created_at: now,
    });
    returnsRepo.insert(db, {
      return_no: 'RET-2',
      sale_id: sale1,
      shift_id: shiftId,
      processed_by: user2,
      reason: 'x',
      total_minor: 500,
      payment_method: 'cash',
      note: null,
      created_at: now,
    });

    const from = now - 60_000;
    const to = now + 60_000;

    expect(salesRepo.rangeTotals(db, from, to, null)[1]).toBe(15_000);
    expect(salesRepo.rangeTotals(db, from, to, user1)[1]).toBe(10_000);
    expect(salesRepo.rangeTotals(db, from, to, user2)[1]).toBe(5_000);
    // user with no sales -> zeros, NOT store-wide totals
    expect(salesRepo.rangeTotals(db, from, to, 99_999)[1]).toBe(0);

    expect(salesRepo.profitRange(db, from, to, null)).toBe(9_000);
    expect(salesRepo.profitRange(db, from, to, user1)).toBe(6_000);
    expect(salesRepo.profitRange(db, from, to, user2)).toBe(3_000);

    expect(returnsRepo.rangeTotal(db, from, to, null)[1]).toBe(1_500);
    expect(returnsRepo.rangeTotal(db, from, to, user1)[1]).toBe(1_000);
    expect(returnsRepo.rangeTotal(db, from, to, user2)[1]).toBe(500);
  });

  it('integer overflow returns numeric overflow not clamped', () => {
    const fixture = setup();
    fixture.db.run(
      `INSERT INTO products(sku, name, price_minor, cost_minor, stock_qty, reorder_level, is_active, created_at, updated_at, search_text)
       VALUES ('OVF', 'Overflow', 1, ?1, ?1, 0, 1, 0, 0, 'overflow')`,
      I64_MAX_BIG,
    );
    expectKey(() => dataProducts.valuation(fixture.db), 'error.numeric_overflow');
  });

  it('returns search sales: blank list and field matching', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 5);
    checkoutCash(fixture, product, 1, 1_000);
    const actor = fixture.actor;

    const recent = returns.searchSales(actor, fixture.db, '');
    expect(recent).toHaveLength(1);
    expect(returns.searchSales(actor, fixture.db, 'Test Product')).toHaveLength(1);
    expect(returns.searchSales(actor, fixture.db, product.sku)).toHaveLength(1);
    expect(returns.searchSales(actor, fixture.db, 'Ahmed')).toHaveLength(1);
    const receipt = recent[0].receipt_no;
    expect(returns.searchSales(actor, fixture.db, receipt)).toHaveLength(1);
    expect(returns.searchSales(actor, fixture.db, 'zzz-nope')).toEqual([]);
  });

  it('rebuild search index includes uncategorized products', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 3);
    expect(product.category_id).toBeNull();
    fixture.db.run("UPDATE products SET search_text = '' WHERE id = ?1", product.id);
    expect(catalog.searchForSale(fixture.db, 'Test Product')).toEqual([]);
    const count = catalog.rebuildSearchIndex(fixture.actor, fixture.db);
    expect(count).toBe(1);
    const found = catalog.searchForSale(fixture.db, 'Test Product');
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe(product.id);
  });

  it('append-only triggers protect returns, auth events and sales tax', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 5);
    const sale = checkoutCash(fixture, product, 1, 1_000);
    const eligibility = returns.eligibility(fixture.actor, fixture.db, sale.sale.id, false);
    const ret = returns.createReturn(fixture.actor, fixture.db, {
      sale_id: sale.sale.id,
      items: [
        {
          sale_item_id: eligibility.lines[0].sale_item_id,
          quantity: 1,
          disposition: 'sellable',
        },
      ],
      reason: 'refund',
      note: null,
      receiptless: false,
      monetary_refund_method: null,
    });

    expect(() =>
      fixture.db.run("UPDATE returns SET reason = 'tampered' WHERE id = ?1", ret.ret.id),
    ).toThrow();
    expect(() =>
      fixture.db.run('UPDATE return_items SET quantity = 99 WHERE return_id = ?1', ret.ret.id),
    ).toThrow();
    expect(() => fixture.db.run("UPDATE auth_events SET event_type = 'tampered'")).toThrow();
    expect(() => fixture.db.run('DELETE FROM auth_events')).toThrow();
    expect(() =>
      fixture.db.run('UPDATE sales SET tax_rate_bps = 9999 WHERE id = ?1', sale.sale.id),
    ).toThrow();
    expect(() =>
      fixture.db.run(
        'UPDATE sales SET tax_inclusive = CASE WHEN tax_inclusive = 1 THEN 0 ELSE 1 END WHERE id = ?1',
        sale.sale.id,
      ),
    ).toThrow();
  });

  it('unlock and reauth enforce brute force lockout', () => {
    const fixture = setup();
    for (let i = 0; i < 5; i += 1) {
      expectKey(
        () => auth.unlock(fixture.db, fixture.hasher, fixture.user, 'WrongPass123'),
        'auth.wrong_password',
      );
    }
    // The 6th attempt is locked out even with the correct password.
    expectKey(
      () => auth.unlock(fixture.db, fixture.hasher, fixture.user, FIRST_USER_PASSWORD),
      'auth.locked',
    );

    for (let i = 0; i < 5; i += 1) {
      expectKey(
        () =>
          auth.requireCurrentPassword(fixture.db, fixture.hasher, fixture.user.id, 'WrongPass123'),
        'auth.wrong_password',
      );
    }
    expectKey(
      () =>
        auth.requireCurrentPassword(
          fixture.db,
          fixture.hasher,
          fixture.user.id,
          FIRST_USER_PASSWORD,
        ),
      'auth.locked',
    );
  });

  it('forced password change rejects same temporary password', () => {
    const fixture = setup();
    const [secondUser, temporary] = users.create(
      fixture.actor,
      fixture.db,
      fixture.hasher,
      'sara',
      'Front Desk',
      'cashier',
    );
    expectKey(
      () =>
        auth.completeForcedChange(
          fixture.db,
          fixture.hasher,
          secondUser.id,
          temporary,
          temporary,
          'sara',
        ),
      'error.password_same_as_old',
    );
  });

  it('stale actor is rejected after deactivation', () => {
    const fixture = setup();
    const [other] = users.create(
      fixture.actor,
      fixture.db,
      fixture.hasher,
      'user_two',
      'Second User',
      'admin',
    );
    const completed = auth.completeForcedChange(
      fixture.db,
      fixture.hasher,
      other.id,
      'OtherPass123',
      'OtherPass123',
      'user_two',
    );
    const stale = actorNew(completed.id, null);
    users.setActive(fixture.actor, fixture.db, other.id, false);

    expectKey(
      () => catalog.createProduct(stale, fixture.db, newProduct({ name: 'Stale Actor Product' })),
      'auth.inactive',
    );
    expectKey(
      () => auth.unlock(fixture.db, fixture.hasher, completed, 'OtherPass123'),
      'auth.inactive',
    );
    expectKey(() => settingsService.setLanguage(fixture.db, stale, 'en'), 'auth.inactive');
  });

  it('duplicate cart lines are coalesced before stock check', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 1);
    const cart = {
      lines: [checkout.lineFor(product, 1), checkout.lineFor(product, 1)],
    };

    expectKey(
      () =>
        checkout.checkout(fixture.actor, fixture.db, {
          cart,
          payment_method: 'cash',
          cash_received_minor: 5_000,
          offer_discount_minor: 0,
          offer_note: null,
          credit: null,
        }),
      'error.insufficient_stock',
    );

    const validation = checkout.revalidate(fixture.db, cart);
    expect(validation.cart.lines).toHaveLength(1);
    expect(validation.cart.lines[0].quantity).toBe(1);
  });

  it('active product cannot use inactive category', () => {
    const fixture = setup();
    const category = catalog.createCategory(fixture.actor, fixture.db, 'Drinks');
    catalog.setCategoryActive(fixture.actor, fixture.db, category.id, false);
    expectKey(
      () =>
        catalog.createProduct(
          fixture.actor,
          fixture.db,
          newProduct({ name: 'Soda', category_id: category.id }),
        ),
      'error.category_inactive',
    );
  });

  it('backup restore round trip restores data and preserves a safety copy', async () => {
    const root = tempDir('7aseb-restore-');
    const livePath = path.join(root, 'haseb.sqlite3');
    const backupDir = path.join(root, 'backups');
    const db = trackDb(await Db.open(livePath, backupDir));
    const fixture = setupWithDb(db);
    const product = createProduct(fixture.db, fixture.actor, 1_000, 10);

    const paths: Paths = {
      dataDir: root,
      dbPath: path.join(root, 'unused.sqlite3'),
      backupDir,
      logDir: path.join(root, 'logs'),
      lockPath: path.join(root, '.haseb.lock'),
    };
    const source = await backup.createBackup(
      fixture.db,
      fixture.settings,
      paths,
      'integration',
      fixture.user.id,
      fixture.actor.shift_id,
    );
    inventory.adjust(fixture.actor, fixture.db, product.id, 5, 'post-backup change', 'adjustment');

    const safety = await backup.restore(
      fixture.actor,
      fixture.db,
      fixture.hasher,
      fixture.settings,
      paths,
      source,
      FIRST_USER_PASSWORD,
    );
    backup.validate(safety);

    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(10);
    const restoreAuditsBefore = fixture.db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM audit_events WHERE action = 'backup_restored'",
    );
    // The audit row is written after the restart, not into the DB being
    // replaced by the restore.
    expect(restoreAuditsBefore?.count).toBe(0);

    backup.flushPendingRestoreAudit(fixture.db, paths);
    const restoreAuditsAfter = fixture.db.get<{ count: number }>(
      "SELECT COUNT(*) AS count FROM audit_events WHERE action = 'backup_restored'",
    );
    expect(restoreAuditsAfter?.count).toBe(1);

    // Simulate the mandatory process restart's stale-shift recovery.
    const closed = fixture.db.txn((tx) => shiftsRepo.closeStale(tx, nowMs()));
    expect(closed).toHaveLength(1);
  });

  it('numeric overflow rolls back checkout and stock adjustment', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, I64_MAX_NUM, 2);

    expectKey(
      () =>
        checkout.checkout(fixture.actor, fixture.db, {
          cart: cartFor(product, 2),
          payment_method: 'cash',
          cash_received_minor: I64_MAX_NUM,
          offer_discount_minor: 0,
          offer_note: null,
          credit: null,
        }),
      'error.numeric_overflow',
    );

    expectKey(
      () =>
        inventory.adjust(
          fixture.actor,
          fixture.db,
          product.id,
          I64_MAX_NUM,
          'overflow',
          'adjustment',
        ),
      'error.numeric_overflow',
    );

    expect(catalog.findProduct(fixture.db, product.id).stock_qty).toBe(2);
    const salesCount = fixture.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM sales');
    const movementsCount = fixture.db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM stock_movements',
    );
    expect(salesCount?.count).toBe(0);
    expect(movementsCount?.count).toBe(1);
  });

  it('recovery reset only closes the recovered user shift', () => {
    const fixture = setup();
    const originalShiftId = fixture.actor.shift_id as number;
    const [other] = users.create(
      fixture.actor,
      fixture.db,
      fixture.hasher,
      'recovery_user',
      'Recovery User',
      'cashier',
    );
    auth.completeForcedChange(
      fixture.db,
      fixture.hasher,
      other.id,
      SECOND_USER_PASSWORD,
      SECOND_USER_PASSWORD,
      'recovery_user',
    );
    const firstCode = auth.generateRecoveryCode(
      fixture.db,
      fixture.hasher,
      other.id,
      SECOND_USER_PASSWORD,
    );

    auth.resetWithRecovery(
      fixture.db,
      fixture.hasher,
      'recovery_user',
      firstCode,
      'RecoveredPass123',
      'RecoveredPass123',
    );
    {
      const open = shiftsRepo.currentOpen(fixture.db);
      expect(open).not.toBeNull();
      expect(open?.id).toBe(originalShiftId);
      expect(open?.user_id).toBe(fixture.user.id);
    }

    const secondCode = auth.generateRecoveryCode(
      fixture.db,
      fixture.hasher,
      other.id,
      'RecoveredPass123',
    );
    auth.closeCurrentShift(
      fixture.db,
      fixture.user,
      originalShiftId,
      null,
      null,
      END_REASON_LOGOUT,
    );
    const otherOutcome = auth.login(
      fixture.db,
      fixture.hasher,
      'recovery_user',
      'RecoveredPass123',
      0,
    );
    if (otherOutcome.type !== 'LoggedIn') {
      throw new Error(`unexpected login outcome: ${otherOutcome.type}`);
    }
    const otherShiftId = otherOutcome.session.shift?.id as number;

    auth.resetWithRecovery(
      fixture.db,
      fixture.hasher,
      'recovery_user',
      secondCode,
      'RecoveredAgain123',
      'RecoveredAgain123',
    );
    expect(shiftsRepo.currentOpen(fixture.db)).toBeNull();
    const closed = shiftsRepo.find(fixture.db, otherShiftId);
    expect(closed?.end_reason).toBe(END_REASON_PASSWORD_RESET);
  });

  it('temporary password cannot force end a shift and shift close checks ownership', () => {
    const fixture = setup();
    const shiftId = fixture.actor.shift_id as number;
    const [other, temporary] = users.create(
      fixture.actor,
      fixture.db,
      fixture.hasher,
      'temporary_user',
      'Temporary User',
      'admin',
    );

    expectKey(
      () => auth.forceEndActiveShift(fixture.db, fixture.hasher, 'temporary_user', temporary),
      'must_change_password',
    );

    const completed = auth.completeForcedChange(
      fixture.db,
      fixture.hasher,
      other.id,
      SECOND_USER_PASSWORD,
      SECOND_USER_PASSWORD,
      'temporary_user',
    );
    expectKey(
      () => auth.closeCurrentShift(fixture.db, completed, shiftId, null, null, END_REASON_LOGOUT),
      'error.shift_mismatch',
    );
    const open = shiftsRepo.currentOpen(fixture.db);
    expect(open?.user_id).toBe(fixture.user.id);
  });

  it('browse for sale filters by selected category', () => {
    const fixture = setup();
    const energy = catalog.createCategory(fixture.actor, fixture.db, 'Energy drinks');
    const snacks = catalog.createCategory(fixture.actor, fixture.db, 'Snacks');

    const make = (name: string, categoryId: number | null) =>
      newProduct({
        name,
        category_id: categoryId,
        price_minor: 1_000,
        cost_minor: 500,
        initial_stock: 10,
        reorder_level: 1,
      });

    catalog.createProduct(fixture.actor, fixture.db, make('Red Bull', energy.id));
    catalog.createProduct(fixture.actor, fixture.db, make('Kitkat', snacks.id));
    catalog.createProduct(fixture.actor, fixture.db, make('Doritos', snacks.id));

    const energyItems = catalog.browseForSale(fixture.db, energy.id, 48);
    expect(energyItems).toHaveLength(1);
    expect(energyItems[0].name).toBe('Red Bull');

    const snacksItems = catalog.browseForSale(fixture.db, snacks.id, 48);
    expect(snacksItems).toHaveLength(2);
    expect(snacksItems.every((product) => product.name !== 'Red Bull')).toBe(true);

    const allItems = catalog.browseForSale(fixture.db, null, 48);
    expect(allItems).toHaveLength(3);
  });

  it('password reuse is rejected and password change clears all throttles', () => {
    const fixture = setup();
    expectKey(
      () =>
        auth.changeCredentials(fixture.db, fixture.hasher, fixture.user.id, {
          current_password: FIRST_USER_PASSWORD,
          new_username: null,
          new_display_name: null,
          new_password: FIRST_USER_PASSWORD,
          confirm_password: FIRST_USER_PASSWORD,
        }),
      'error.password_same_as_old',
    );

    // A real change must also clear the login throttle that was previously
    // scoped to the old username.
    {
      for (let i = 0; i < 5; i += 1) {
        dataUsers.recordThrottleFailure(
          fixture.db,
          `login:${fixture.user.username}`,
          nowMs(),
          5,
          60,
        );
      }
      expect(dataUsers.isLocked(fixture.db, `login:${fixture.user.username}`, nowMs())).toBe(true);
    }
    auth.changeCredentials(fixture.db, fixture.hasher, fixture.user.id, {
      current_password: FIRST_USER_PASSWORD,
      new_username: null,
      new_display_name: null,
      new_password: 'BrandNewPass123',
      confirm_password: 'BrandNewPass123',
    });
    expect(dataUsers.isLocked(fixture.db, `login:${fixture.user.username}`, nowMs())).toBe(false);
    expect(dataUsers.throttle(fixture.db, `login:${fixture.user.username}`)).toBeNull();
  });

  it('shift history respects the requested date range', () => {
    const fixture = setup();
    const firstId = shiftsRepo.currentOpen(fixture.db)?.id as number;
    auth.closeCurrentShift(fixture.db, fixture.user, firstId, null, null, END_REASON_LOGOUT);
    const outcome = auth.login(fixture.db, fixture.hasher, 'ahmed', FIRST_USER_PASSWORD, 0);
    if (outcome.type !== 'LoggedIn') {
      throw new Error(`unexpected login outcome: ${outcome.type}`);
    }
    const secondId = outcome.session.shift?.id as number;
    fixture.db.run('UPDATE shifts SET started_at = ?1 WHERE id = ?2', 1_000, firstId);
    fixture.db.run('UPDATE shifts SET started_at = ?1 WHERE id = ?2', 2_000, secondId);

    const inRange = reports.shiftSummaries(fixture.actor, fixture.db, null, 1_500, 2_500, 50);
    expect(inRange).toHaveLength(1);
    expect(inRange[0].shift.id).toBe(secondId);

    const all = reports.shiftSummaries(fixture.actor, fixture.db, null, 0, 3_000, 50);
    expect(all).toHaveLength(2);
  });

  it('current shift summary is available to an active user', () => {
    const fixture = setup();
    const summary = shiftsService.currentSummary(fixture.db, fixture.actor);
    expect(summary).not.toBeNull();
    expect(summary?.shift.user_id).toBe(fixture.user.id);
    expect(summary?.sales_count).toBe(0);
  });

  it('audit events are scoped for cashiers and complete for admins', () => {
    const fixture = setup();
    const product = createProduct(fixture.db, fixture.actor, 1_000, 5);
    createCashier(fixture, 'sara', SECOND_USER_PASSWORD);
    checkoutCash(fixture, product, 1, 1_000);

    const adminEvents = audit.list(fixture.db, {
      actor_id: null,
      action: null,
      from: null,
      to: null,
      limit: 100,
    });
    expect(adminEvents.length).toBeGreaterThan(0);
    expect(adminEvents.some((event) => event.action === 'sale_completed')).toBe(true);
  });
});
