/**
 * Port of 7aseb-rs/src/services/reports.rs
 *
 * DTOs and CSV formatting live in `src/shared/domain/{reports,csv}.ts` and are
 * re-exported here so existing imports keep working.
 */
import fs from 'node:fs';
import { AppError } from '@shared/domain/errors';
import type { AuditEvent, AuditFilter, AuthEventFilter, AuthEventRow } from '@shared/domain/audit';
import type { InventoryReport, ReportSummary, SalesReportFilter } from '@shared/domain/reports';
import type { DashboardStats } from '@shared/domain/reports';
import type { Return, ReturnFilter } from '@shared/domain/returns';
import type { Sale, SaleDetail } from '@shared/domain/sale';
import type { ShiftSummary } from '@shared/domain/shift';
import type { StockMovement } from '@shared/domain/stock';
import type { Actor, User } from '@shared/domain/user';
import * as audit from '../data/audit';
import type { Db } from '../data/db';
import * as debtsRepo from '../data/debts';
import * as products from '../data/products';
import * as returnsRepo from '../data/returns';
import * as salesRepo from '../data/sales';
import * as shifts from '../data/shifts';
import * as stockRepo from '../data/stock';
import * as users from '../data/users';
import { dayRangeUtc, nowMs } from '../platform/clock';
import * as shiftsService from './shifts';
import { requireActiveUser, scopedReportUser } from './users';

export type { DashboardStats, InventoryReport, SalesReportFilter };
export {
  csvAmount,
  csvEscape,
  csvNumber,
  debtsCsv,
  inventoryCsv,
  returnsCsv,
  salesCsv,
  shiftsCsv,
} from '@shared/domain/csv';
export { salesReportFilterDefault } from '@shared/domain/reports';

export function dashboard(actor: Actor, db: Db): DashboardStats {
  requireActiveUser(db, actor);
  const now = nowMs();
  const [from, to] = dayRangeUtc(now);
  const cashier = scopedReportUser(db, actor, null);
  const [todaySalesCount, todayGrossMinor, todayTaxMinor, todayDiscountMinor] =
    salesRepo.rangeTotals(db, from, to, cashier);
  const [todayNetMinor, todayNetTaxMinor] = salesRepo.netTotals(db, from, to, cashier);
  const [todayRefundsCount, todayRefundTotalMinor] = returnsRepo.rangeTotal(db, from, to, cashier);
  const [todayDebtCash, todayDebtCard] = debtsRepo.collectionsRange(db, from, to, cashier);
  let totalOutstanding: number;
  if (cashier !== null) {
    const row = db.get<{ value: number }>(
      `SELECT COALESCE(CAST(SUM(outstanding_minor) AS INTEGER), 0) AS value
       FROM debts WHERE created_by = ?1`,
      cashier,
    );
    totalOutstanding = row?.value ?? 0;
  } else {
    totalOutstanding = debtsRepo.totalOutstanding(db, null);
  }
  const activeShift = shifts.currentOpen(db);
  return {
    today_sales_count: todaySalesCount,
    today_gross_minor: todayGrossMinor,
    today_net_minor: todayNetMinor,
    today_net_tax_minor: todayNetTaxMinor,
    today_tax_minor: todayTaxMinor,
    today_discount_minor: todayDiscountMinor,
    today_refunds_count: todayRefundsCount,
    today_refund_total_minor: todayRefundTotalMinor,
    today_debt_cash_collections_minor: todayDebtCash,
    today_debt_card_collections_minor: todayDebtCard,
    total_outstanding_debt_minor: totalOutstanding,
    active_shift: activeShift,
    low_stock_count: products.lowStockCount(db),
    total_products: products.count(db, false),
    users_count: users.countUsers(db),
    ledger_mismatches: stockRepo.ledgerMismatches(db),
  };
}

export function salesReport(actor: Actor, db: Db, filter: SalesReportFilter): Sale[] {
  requireActiveUser(db, actor);
  const cashierId = scopedReportUser(db, actor, filter.cashier_id);
  return salesRepo.list(db, {
    from: filter.from,
    to: filter.to,
    cashier_id: cashierId,
    shift_id: filter.shift_id,
    payment: filter.payment,
    status: filter.status,
    query: filter.query,
    refundable_only: false,
    limit: filter.limit,
  });
}

export function saleDetail(actor: Actor, db: Db, saleId: number): SaleDetail {
  requireActiveUser(db, actor);
  const current = users.verifyActor(db, actor);
  const detail = salesRepo.detail(db, saleId);
  if (!detail) {
    throw AppError.new('error.sale_missing');
  }
  if (current.role !== 'admin' && detail.sale.cashier_id !== current.id) {
    throw AppError.new('error.access_denied');
  }
  return detail;
}

export function returnsReport(actor: Actor, db: Db, filter: ReturnFilter): Return[] {
  requireActiveUser(db, actor);
  const cashierId = scopedReportUser(db, actor, filter.cashier_id);
  return returnsRepo.list(db, { ...filter, cashier_id: cashierId });
}

export function shiftSummaries(
  actor: Actor,
  db: Db,
  userId: number | null,
  from: number,
  to: number,
  limit: number,
): ShiftSummary[] {
  return shiftsService.summaries(db, actor, userId, from, to, limit);
}

export function inventoryReport(actor: Actor, db: Db): InventoryReport {
  requireActiveUser(db, actor);
  const [costValueMinor, retailValueMinor, totalUnits] = products.valuation(db);
  return {
    total_products: products.count(db, true),
    total_units: totalUnits,
    cost_value_minor: costValueMinor,
    retail_value_minor: retailValueMinor,
  };
}

/**
 * Summary totals for the reports page: SQL/i128-checked totals (not sums over
 * truncated lists), honoring the cashier filter like the Rust view.
 */
export function reportSummary(
  actor: Actor,
  db: Db,
  from: number,
  to: number,
  cashierId: number | null,
): ReportSummary {
  requireActiveUser(db, actor);
  const profitMinor = profit(actor, db, from, to, cashierId);
  const grossMinor = salesRepo.rangeTotals(db, from, to, cashierId)[1];
  const refundsMinor = returnsRepo.rangeTotal(db, from, to, cashierId)[1];
  const netMinor = salesRepo.netTotals(db, from, to, cashierId)[0];
  return {
    profit_minor: profitMinor,
    gross_minor: grossMinor,
    refunds_minor: refundsMinor,
    net_minor: netMinor,
  };
}

export function profit(
  actor: Actor,
  db: Db,
  from: number,
  to: number,
  cashierId: number | null,
): number {
  requireActiveUser(db, actor);
  const scopedCashier = scopedReportUser(db, actor, cashierId);
  return salesRepo.profitRange(db, from, to, scopedCashier);
}

export function movements(actor: Actor, db: Db, limit: number): StockMovement[] {
  requireActiveUser(db, actor);
  return stockRepo.listRecent(db, limit);
}

export function auditEvents(actor: Actor, db: Db, filter: AuditFilter): AuditEvent[] {
  requireActiveUser(db, actor);
  const actorId = scopedReportUser(db, actor, filter.actor_id);
  return audit.list(db, { ...filter, actor_id: actorId });
}

export function authEvents(actor: Actor, db: Db, filter: AuthEventFilter): AuthEventRow[] {
  requireActiveUser(db, actor);
  const actorId = scopedReportUser(db, actor, filter.actor_id);
  return audit.listAuthEvents(db, { ...filter, actor_id: actorId });
}

export function usersForFilter(actor: Actor, db: Db): User[] {
  requireActiveUser(db, actor);
  const current = users.verifyActor(db, actor);
  if (current.role !== 'admin') {
    return [];
  }
  return users.list(db);
}

export function writeExport(filePath: string, contents: string): void {
  try {
    fs.writeFileSync(filePath, contents);
  } catch (error) {
    throw AppError.withDetail('error.export_failed', (error as Error).message);
  }
}
