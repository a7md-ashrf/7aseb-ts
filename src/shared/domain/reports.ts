/**
 * Shared report DTOs (port of types from 7aseb-rs/src/services/reports.rs).
 */
import type { PaymentMethod, SaleStatus } from './sale';
import type { Shift } from './shift';
import type { LedgerMismatch } from './stock';

export interface DashboardStats {
  today_sales_count: number;
  today_gross_minor: number;
  /** Gross minus refunded amounts (reconciled with sale lines). */
  today_net_minor: number;
  today_net_tax_minor: number;
  today_tax_minor: number;
  today_discount_minor: number;
  today_refunds_count: number;
  today_refund_total_minor: number;
  today_debt_cash_collections_minor: number;
  today_debt_card_collections_minor: number;
  total_outstanding_debt_minor: number;
  active_shift: Shift | null;
  low_stock_count: number;
  total_products: number;
  users_count: number;
  ledger_mismatches: LedgerMismatch[];
}

export interface SalesReportFilter {
  from: number | null;
  to: number | null;
  cashier_id: number | null;
  shift_id: number | null;
  payment: PaymentMethod | null;
  status: SaleStatus | null;
  query: string | null;
  limit: number;
}

export function salesReportFilterDefault(): SalesReportFilter {
  return {
    from: null,
    to: null,
    cashier_id: null,
    shift_id: null,
    payment: null,
    status: null,
    query: null,
    limit: 0,
  };
}

export interface InventoryReport {
  total_products: number;
  total_units: number;
  cost_value_minor: number;
  retail_value_minor: number;
}

/** Summary cards on the reports page (SQL/BigInt-checked totals). */
export interface ReportSummary {
  profit_minor: number;
  gross_minor: number;
  refunds_minor: number;
  net_minor: number;
}
