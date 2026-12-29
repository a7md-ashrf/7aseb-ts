/**
 * Port of 7aseb-rs/src/data/debts.rs
 */
import { AppError } from '@shared/domain/errors';
import type {
  DebtCustomer,
  DebtDetail,
  DebtEntryType,
  DebtFilter,
  DebtLedgerEntry,
  DebtSummary,
} from '@shared/domain/debt';
import { debtStatusForBalance, parseDebtEntryType, parseDebtStatus } from '@shared/domain/debt';
import { parsePaymentMethod, type PaymentMethod } from '@shared/domain/sale';
import { likeContains, normalizeSearch } from '@shared/domain/text';
import type { Db } from './db';
import { invalidData, narrowI64 } from './helpers';

function mapCustomer(row: {
  id: number;
  linked_user_id: number | null;
  name: string;
  normalized_name: string;
  note: string | null;
  merged_into_id: number | null;
}): DebtCustomer {
  return {
    id: row.id,
    linked_user_id: row.linked_user_id,
    name: row.name,
    normalized_name: row.normalized_name,
    note: row.note,
    merged_into_id: row.merged_into_id,
  };
}

const CUSTOMER_COLUMNS = `id AS id, linked_user_id AS linked_user_id, name AS name,
    normalized_name AS normalized_name, note AS note, merged_into_id AS merged_into_id`;

export function findCustomer(db: Db, id: number): DebtCustomer | null {
  const row = db.get<Parameters<typeof mapCustomer>[0]>(
    `SELECT ${CUSTOMER_COLUMNS} FROM debt_customers WHERE id = ?1`,
    id,
  );
  return row ? mapCustomer(row) : null;
}

export function findCustomerForUser(db: Db, userId: number): DebtCustomer | null {
  const row = db.get<Parameters<typeof mapCustomer>[0]>(
    `SELECT ${CUSTOMER_COLUMNS}
     FROM debt_customers WHERE linked_user_id = ?1`,
    userId,
  );
  return row ? mapCustomer(row) : null;
}

export function listCustomers(db: Db, query: string): DebtCustomer[] {
  const normalized = normalizeSearch(query);
  const rows = db.all<Parameters<typeof mapCustomer>[0]>(
    `SELECT ${CUSTOMER_COLUMNS}
     FROM debt_customers
     WHERE merged_into_id IS NULL
       AND (?1 = '' OR normalized_name LIKE ?2 ESCAPE '\\')
     ORDER BY name LIMIT 500`,
    normalized,
    likeContains(normalized),
  );
  return rows.map(mapCustomer);
}

export function createCustomer(
  db: Db,
  linkedUserId: number | null,
  nameInput: string,
  note: string | null,
  actorId: number,
  now: number,
): number {
  const name = nameInput.trim();
  const count = [...name].length;
  if (count === 0 || count > 80) {
    throw AppError.new('error.customer_name');
  }
  const normalizedName = normalizeSearch(name);
  if (normalizedName === '') {
    throw AppError.new('error.customer_name');
  }
  const result = db.run(
    `INSERT INTO debt_customers(linked_user_id, name, normalized_name, note, created_by, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    linkedUserId,
    name,
    normalizedName,
    note,
    actorId,
    now,
  );
  return Number(result.lastInsertRowid);
}

export function listCustomersWithBalance(db: Db, query: string): Array<[DebtCustomer, number]> {
  const normalized = normalizeSearch(query);
  const rows = db.all<{
    id: number;
    linked_user_id: number | null;
    name: string;
    normalized_name: string;
    note: string | null;
    merged_into_id: number | null;
    balance: number;
  }>(
    `WITH RECURSIVE members(root, id) AS (
         SELECT id, id FROM debt_customers WHERE merged_into_id IS NULL
         UNION ALL
         SELECT m.root, c.id
         FROM debt_customers c JOIN members m ON c.merged_into_id = m.id
     )
     SELECT c.id AS id, c.linked_user_id AS linked_user_id, c.name AS name,
            c.normalized_name AS normalized_name, c.note AS note,
            c.merged_into_id AS merged_into_id, COALESCE(SUM(d.outstanding_minor), 0) AS balance
     FROM debt_customers c
     LEFT JOIN members m ON m.root = c.id
     LEFT JOIN debts d ON d.customer_id = m.id
     WHERE c.merged_into_id IS NULL
     GROUP BY c.id ORDER BY c.name LIMIT 500`,
  );
  const result: Array<[DebtCustomer, number]> = [];
  for (const row of rows) {
    const customer: DebtCustomer = {
      id: row.id,
      linked_user_id: row.linked_user_id,
      name: row.name,
      normalized_name: row.normalized_name,
      note: row.note,
      merged_into_id: row.merged_into_id,
    };
    if (normalized === '' || customer.normalized_name.includes(normalized)) {
      result.push([customer, row.balance]);
    }
  }
  return result;
}

export function renameCustomer(db: Db, id: number, nameInput: string): void {
  const name = nameInput.trim();
  const count = [...name].length;
  if (count === 0 || count > 80) {
    throw AppError.new('error.customer_name');
  }
  const normalized = normalizeSearch(name);
  if (normalized === '') {
    throw AppError.new('error.customer_name');
  }
  const changed = db.run(
    `UPDATE debt_customers SET name = ?1, normalized_name = ?2
     WHERE id = ?3 AND merged_into_id IS NULL`,
    name,
    normalized,
    id,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.customer_missing');
  }
}

export function mergeCustomers(db: Db, sourceId: number, targetId: number): number {
  if (sourceId === targetId) {
    throw AppError.new('error.customer_merge_invalid');
  }
  const source = findCustomer(db, sourceId);
  if (!source) {
    throw AppError.new('error.customer_missing');
  }
  const target = findCustomer(db, targetId);
  if (!target) {
    throw AppError.new('error.customer_missing');
  }
  if (source.merged_into_id !== null || target.merged_into_id !== null) {
    throw AppError.new('error.customer_merge_invalid');
  }
  const affectedRow = db.get<{ count: number }>(
    `WITH RECURSIVE members(id) AS (
         SELECT ?1
         UNION ALL
         SELECT c.id FROM debt_customers c JOIN members m ON c.merged_into_id = m.id
     )
     SELECT COUNT(*) AS count FROM debts WHERE customer_id IN (SELECT id FROM members)`,
    sourceId,
  );
  // Identity alias only: debts and ledger entries keep their original origin.
  db.run('UPDATE debt_customers SET merged_into_id = ?1 WHERE id = ?2', targetId, sourceId);
  return affectedRow?.count ?? 0;
}

export function customerStatement(
  db: Db,
  customerId: number,
): [DebtCustomer, DebtSummary[], DebtLedgerEntry[]] {
  let customer = findCustomer(db, customerId);
  if (!customer) {
    throw AppError.new('error.customer_missing');
  }
  while (customer.merged_into_id !== null) {
    const target = customer.merged_into_id;
    const next = findCustomer(db, target);
    if (!next) {
      throw AppError.new('error.customer_missing');
    }
    customer = next;
  }
  const ids = db
    .all<{ id: number }>(
      `WITH RECURSIVE members(id) AS (
           SELECT ?1
           UNION ALL
           SELECT c.id FROM debt_customers c JOIN members m ON c.merged_into_id = m.id
       )
       SELECT id FROM members`,
      customer.id,
    )
    .map((row) => row.id);
  const debtRows: DebtSummary[] = [];
  const ledgerEntries: DebtLedgerEntry[] = [];
  for (const id of ids) {
    const filter: DebtFilter = {
      customer_id: id,
      created_by: null,
      status: null,
      from: null,
      to: null,
      limit: 0,
    };
    for (const debt of list(db, filter)) {
      ledgerEntries.push(...ledgerEntriesForDebt(db, debt.id));
      debtRows.push(debt);
    }
  }
  debtRows.sort((a, b) => b.created_at - a.created_at || a.id - b.id);
  ledgerEntries.sort((a, b) => a.created_at - b.created_at || a.id - b.id);
  return [customer, debtRows, ledgerEntries];
}

const DEBT_COLUMNS = `id AS id, sale_id AS sale_id, customer_id AS customer_id,
    customer_name_snapshot AS customer_name, principal_minor AS principal_minor,
    initial_payment_minor AS initial_payment_minor,
    initial_outstanding_minor AS initial_outstanding_minor,
    outstanding_minor AS outstanding_minor, status AS status,
    created_by AS created_by, shift_id AS shift_id, created_at AS created_at,
    due_at AS due_at, note AS note`;

interface DebtRow {
  id: number;
  sale_id: number;
  customer_id: number;
  customer_name: string;
  principal_minor: number;
  initial_payment_minor: number;
  initial_outstanding_minor: number;
  outstanding_minor: number;
  status: string;
  created_by: number;
  shift_id: number;
  created_at: number;
  due_at: number | null;
  note: string | null;
}

function mapDebt(row: DebtRow): DebtSummary {
  const status = parseDebtStatus(row.status);
  if (status === null) {
    invalidData('invalid debt status');
  }
  return {
    id: row.id,
    sale_id: row.sale_id,
    customer_id: row.customer_id,
    customer_name: row.customer_name,
    principal_minor: row.principal_minor,
    initial_payment_minor: row.initial_payment_minor,
    initial_outstanding_minor: row.initial_outstanding_minor,
    outstanding_minor: row.outstanding_minor,
    status,
    created_by: row.created_by,
    shift_id: row.shift_id,
    created_at: row.created_at,
    due_at: row.due_at,
    note: row.note,
  };
}

export function findBySale(db: Db, saleId: number): DebtSummary | null {
  const row = db.get<DebtRow>(`SELECT ${DEBT_COLUMNS} FROM debts WHERE sale_id = ?1`, saleId);
  return row ? mapDebt(row) : null;
}

export function findByOperation(db: Db, actorId: number, operationId: string): DebtSummary | null {
  const row = db.get<DebtRow>(
    `SELECT ${DEBT_COLUMNS} FROM debts
         WHERE created_by = ?1 AND client_operation_id = ?2`,
    actorId,
    operationId,
  );
  return row ? mapDebt(row) : null;
}

export function find(db: Db, id: number): DebtSummary | null {
  const row = db.get<DebtRow>(`SELECT ${DEBT_COLUMNS} FROM debts WHERE id = ?1`, id);
  return row ? mapDebt(row) : null;
}

export function insertDebt(
  db: Db,
  saleId: number,
  customerId: number,
  customerName: string,
  principalMinor: number,
  initialPaymentMinor: number,
  initialOutstandingMinor: number,
  actorId: number,
  shiftId: number,
  now: number,
  dueAt: number | null,
  note: string | null,
  clientOperationId: string,
): number {
  if (
    principalMinor <= 0 ||
    initialPaymentMinor < 0 ||
    initialPaymentMinor >= principalMinor ||
    initialOutstandingMinor !== principalMinor - initialPaymentMinor
  ) {
    throw AppError.new('error.debt_invalid');
  }
  const status = debtStatusForBalance(principalMinor, initialOutstandingMinor);
  const result = db.run(
    `INSERT INTO debts(
        sale_id, customer_id, customer_name_snapshot, principal_minor,
        initial_payment_minor, initial_outstanding_minor, outstanding_minor, status,
        created_by, shift_id, created_at, due_at, note, client_operation_id
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
    saleId,
    customerId,
    customerName,
    principalMinor,
    initialPaymentMinor,
    initialOutstandingMinor,
    status,
    actorId,
    shiftId,
    now,
    dueAt,
    note,
    clientOperationId,
  );
  return Number(result.lastInsertRowid);
}

export function insertEntry(
  db: Db,
  debtId: number,
  entryType: DebtEntryType,
  amountMinor: number,
  balanceAfterMinor: number,
  paymentMethod: PaymentMethod | null,
  cashReceivedMinor: number | null,
  changeMinor: number | null,
  returnId: number | null,
  actorId: number,
  shiftId: number,
  now: number,
  clientOperationId: string | null,
): number {
  if (amountMinor <= 0 || balanceAfterMinor < 0) {
    throw AppError.new('error.debt_invalid');
  }
  const result = db.run(
    `INSERT INTO debt_ledger_entries(
        debt_id, entry_type, amount_minor, balance_after_minor, payment_method,
        cash_received_minor, change_minor, return_id, actor_id, shift_id, created_at,
        client_operation_id
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
    debtId,
    entryType,
    amountMinor,
    balanceAfterMinor,
    paymentMethod,
    cashReceivedMinor,
    changeMinor,
    returnId,
    actorId,
    shiftId,
    now,
    clientOperationId,
  );
  return Number(result.lastInsertRowid);
}

export function setOutstanding(
  db: Db,
  debtId: number,
  principalMinor: number,
  outstandingMinor: number,
): void {
  if (outstandingMinor < 0 || outstandingMinor > principalMinor) {
    throw AppError.new('error.debt_overpayment');
  }
  const status = debtStatusForBalance(principalMinor, outstandingMinor);
  const changed = db.run(
    'UPDATE debts SET outstanding_minor = ?1, status = ?2 WHERE id = ?3',
    outstandingMinor,
    status,
    debtId,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.debt_missing');
  }
}

export function currentOutstanding(db: Db, debtId: number): number {
  const row = db.get<{ balance_after_minor: number }>(
    `SELECT balance_after_minor AS balance_after_minor FROM debt_ledger_entries
     WHERE debt_id = ?1 ORDER BY id DESC LIMIT 1`,
    debtId,
  );
  if (!row) {
    throw AppError.new('error.debt_missing');
  }
  return row.balance_after_minor;
}

const ENTRY_COLUMNS = `id AS id, debt_id AS debt_id, entry_type AS entry_type,
    amount_minor AS amount_minor, balance_after_minor AS balance_after_minor,
    payment_method AS payment_method, cash_received_minor AS cash_received_minor,
    change_minor AS change_minor, return_id AS return_id, actor_id AS actor_id,
    shift_id AS shift_id, created_at AS created_at`;

interface EntryRow {
  id: number;
  debt_id: number;
  entry_type: string;
  amount_minor: number;
  balance_after_minor: number;
  payment_method: string | null;
  cash_received_minor: number | null;
  change_minor: number | null;
  return_id: number | null;
  actor_id: number;
  shift_id: number;
  created_at: number;
}

function mapEntry(row: EntryRow): DebtLedgerEntry {
  const entryType = parseDebtEntryType(row.entry_type);
  if (entryType === null) {
    invalidData('invalid debt entry type');
  }
  let paymentMethod: PaymentMethod | null = null;
  if (row.payment_method !== null) {
    const parsed = parsePaymentMethod(row.payment_method);
    if (parsed === null) {
      invalidData('invalid debt payment method');
    }
    paymentMethod = parsed;
  }
  return {
    id: row.id,
    debt_id: row.debt_id,
    entry_type: entryType,
    amount_minor: row.amount_minor,
    balance_after_minor: row.balance_after_minor,
    payment_method: paymentMethod,
    cash_received_minor: row.cash_received_minor,
    change_minor: row.change_minor,
    return_id: row.return_id,
    actor_id: row.actor_id,
    shift_id: row.shift_id,
    created_at: row.created_at,
  };
}

export function findPaymentByOperation(
  db: Db,
  actorId: number,
  operationId: string,
): DebtLedgerEntry | null {
  const row = db.get<EntryRow>(
    `SELECT ${ENTRY_COLUMNS} FROM debt_ledger_entries
         WHERE actor_id = ?1 AND client_operation_id = ?2 AND entry_type = 'payment'`,
    actorId,
    operationId,
  );
  return row ? mapEntry(row) : null;
}

export function ledgerEntriesForDebt(db: Db, debtId: number): DebtLedgerEntry[] {
  return db
    .all<EntryRow>(
      `SELECT ${ENTRY_COLUMNS} FROM debt_ledger_entries WHERE debt_id = ?1 ORDER BY id`,
      debtId,
    )
    .map(mapEntry);
}

export function detail(db: Db, debtId: number): DebtDetail | null {
  const debt = find(db, debtId);
  if (!debt) {
    return null;
  }
  return { debt, entries: ledgerEntriesForDebt(db, debtId) };
}

export function list(db: Db, filter: DebtFilter): DebtSummary[] {
  let sql = `SELECT ${DEBT_COLUMNS} FROM debts WHERE 1=1`;
  const args: Array<number | string> = [];
  if (filter.customer_id !== null) {
    args.push(filter.customer_id);
    sql += ` AND customer_id = ?${args.length}`;
  }
  if (filter.created_by !== null) {
    args.push(filter.created_by);
    sql += ` AND created_by = ?${args.length}`;
  }
  if (filter.status !== null) {
    args.push(filter.status);
    sql += ` AND status = ?${args.length}`;
  }
  if (filter.from !== null) {
    args.push(filter.from);
    sql += ` AND created_at >= ?${args.length}`;
  }
  if (filter.to !== null) {
    args.push(filter.to);
    sql += ` AND created_at < ?${args.length}`;
  }
  sql += ' ORDER BY created_at DESC, id DESC';
  if (filter.limit > 0) {
    args.push(Math.min(Math.max(filter.limit, 1), 2000));
    sql += ` LIMIT ?${args.length}`;
  }
  return db.all<DebtRow>(sql, ...args).map(mapDebt);
}

export function totalOutstanding(db: Db, customerId: number | null): number {
  const rows =
    customerId !== null
      ? db.all<{ outstanding_minor: number | bigint }>(
          'SELECT outstanding_minor FROM debts WHERE customer_id = ?1',
          customerId,
        )
      : db.all<{ outstanding_minor: number | bigint }>('SELECT outstanding_minor FROM debts');
  let total = 0n;
  for (const row of rows) {
    total += BigInt(row.outstanding_minor);
  }
  return narrowI64(total);
}

export function collectionsRange(
  db: Db,
  from: number,
  to: number,
  collectorId: number | null,
): [number, number] {
  const clause = collectorId !== null ? ' AND actor_id = ?3' : '';
  const args = collectorId !== null ? [from, to, collectorId] : [from, to];
  const sql = `SELECT amount_minor AS amount_minor, payment_method AS payment_method
         FROM debt_ledger_entries
         WHERE entry_type = 'payment' AND created_at >= ?1 AND created_at < ?2${clause}`;
  const rows = db.all<{ amount_minor: number | bigint; payment_method: string }>(sql, ...args);
  let cash = 0n;
  let card = 0n;
  for (const row of rows) {
    const amount = BigInt(row.amount_minor);
    if (row.payment_method === 'cash') {
      cash += amount;
    } else if (row.payment_method === 'card') {
      card += amount;
    } else {
      throw AppError.new('error.database');
    }
  }
  return [narrowI64(cash), narrowI64(card)];
}

export function collectionsForShift(db: Db, shiftId: number): [number, number] {
  const rows = db.all<{ amount_minor: number | bigint; payment_method: string }>(
    `SELECT amount_minor AS amount_minor, payment_method AS payment_method
     FROM debt_ledger_entries
     WHERE entry_type = 'payment' AND shift_id = ?1`,
    shiftId,
  );
  let cash = 0n;
  let card = 0n;
  for (const row of rows) {
    const amount = BigInt(row.amount_minor);
    if (row.payment_method === 'cash') {
      cash += amount;
    } else if (row.payment_method === 'card') {
      card += amount;
    } else {
      throw AppError.new('error.database');
    }
  }
  return [narrowI64(cash), narrowI64(card)];
}
