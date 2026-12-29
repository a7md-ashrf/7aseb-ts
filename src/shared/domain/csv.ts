/**
 * CSV exports (port of the CSV functions in 7aseb-rs/src/services/reports.rs).
 *
 * Pure formatting lives in shared so the renderer can build the file contents
 * and hand them to the main-process save dialog.
 */
import { formatDatetime } from '../clock';
import type { DebtSummary } from './debt';
import { formatMinor } from './money';
import type { Product } from './product';
import type { Return } from './returns';
import type { Sale } from './sale';
import type { ShiftSummary } from './shift';

export function csvEscape(value: string): string {
  // Prevent user-controlled text from becoming a spreadsheet formula.
  let escaped = value;
  if (value.length > 0 && ['=', '+', '-', '@', '\t', '\r'].includes(value[0])) {
    escaped = `'${value}`;
  }
  if (
    escaped.includes(',') ||
    escaped.includes('"') ||
    escaped.includes('\n') ||
    escaped.includes('\r')
  ) {
    return `"${escaped.replaceAll('"', '""')}"`;
  }
  return escaped;
}

function csvRow(fields: string[]): string {
  return fields.map(csvEscape).join(',');
}

/**
 * Numeric fields still need quoting when they contain thousands separators,
 * but must NOT be prefixed with `'` (that would turn numbers into text).
 */
export function csvNumber(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n') || value.includes('\r')) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export function csvAmount(minor: number): string {
  return csvNumber(formatMinor(minor));
}

function csvJoined(fields: string[]): string {
  return fields.join(',');
}

function withBom(rows: string[]): string {
  return `\uFEFF${rows.join('\r\n')}\n`;
}

export function salesCsv(sales: Sale[]): string {
  const rows = [
    csvRow([
      'رقم الفاتورة',
      'التاريخ',
      'المستخدم',
      'الأساس بعد الخصم',
      'الخصم',
      'الضريبة',
      'الإجمالي',
      'طريقة الدفع',
      'الحالة',
    ]),
  ];
  for (const sale of sales) {
    rows.push(
      csvJoined([
        csvEscape(sale.receipt_no),
        csvEscape(formatDatetime(sale.created_at)),
        csvEscape(sale.cashier_name),
        csvAmount(sale.subtotal_minor),
        csvAmount(sale.discount_total_minor),
        csvAmount(sale.tax_total_minor),
        csvAmount(sale.total_minor),
        csvEscape(sale.payment_method),
        csvEscape(sale.status),
      ]),
    );
  }
  return withBom(rows);
}

export function returnsCsv(returns: Return[]): string {
  const rows = [
    csvRow([
      'رقم المرتجع',
      'الفاتورة الأصلية',
      'التاريخ',
      'المستخدم',
      'المبلغ',
      'طريقة الاسترداد',
      'السبب',
    ]),
  ];
  for (const ret of returns) {
    rows.push(
      csvJoined([
        csvEscape(ret.return_no),
        csvEscape(ret.sale_receipt_no),
        csvEscape(formatDatetime(ret.created_at)),
        csvEscape(ret.processed_by_name),
        csvAmount(ret.total_minor),
        csvEscape(ret.payment_method),
        csvEscape(ret.reason),
      ]),
    );
  }
  return withBom(rows);
}

export function inventoryCsv(productsList: Product[]): string {
  const rows = [
    csvRow([
      'SKU',
      'الباركود',
      'الاسم',
      'التصنيف',
      'سعر البيع',
      'سعر الخصم',
      'التكلفة',
      'المخزون',
      'حد الطلب',
      'نشط',
    ]),
  ];
  for (const product of productsList) {
    rows.push(
      csvJoined([
        csvEscape(product.sku),
        csvEscape(product.barcode ?? ''),
        csvEscape(product.name),
        csvEscape(product.category_name ?? ''),
        csvAmount(product.price_minor),
        product.discount_price_minor !== null ? csvAmount(product.discount_price_minor) : '',
        csvAmount(product.cost_minor),
        csvNumber(String(product.stock_qty)),
        csvNumber(String(product.reorder_level)),
        csvNumber(product.is_active ? '1' : '0'),
      ]),
    );
  }
  return withBom(rows);
}

export function shiftsCsv(summaries: ShiftSummary[]): string {
  const rows = [
    csvRow([
      'الوردية',
      'المستخدم',
      'البداية',
      'النهاية',
      'النقد الافتتاحي',
      'مبيعات نقدية',
      'مبيعات بطاقة',
      'مبيعات آجلة',
      'تحصيل ديون نقدي',
      'تحصيل ديون ببطاقة',
      'تخفيض الدين',
      'مرتجعات نقدية',
      'المعدود',
      'الحالة',
    ]),
  ];
  for (const summary of summaries) {
    const shift = summary.shift;
    rows.push(
      csvJoined([
        csvNumber(String(shift.id)),
        csvEscape(shift.user_name),
        csvEscape(formatDatetime(shift.started_at)),
        csvEscape(shift.ended_at !== null ? formatDatetime(shift.ended_at) : ''),
        csvAmount(shift.opening_cash_snapshot_minor),
        csvAmount(summary.cash_sales_minor),
        csvAmount(summary.card_sales_minor),
        csvAmount(summary.credit_sales_minor),
        csvAmount(summary.debt_cash_collections_minor),
        csvAmount(summary.debt_card_collections_minor),
        csvAmount(summary.debt_return_reductions_minor),
        csvAmount(summary.cash_refunds_minor),
        summary.counted_cash_minor !== null ? csvAmount(summary.counted_cash_minor) : '',
        csvEscape(shift.is_open ? 'مفتوحة' : 'مغلقة'),
      ]),
    );
  }
  return withBom(rows);
}

export function debtsCsv(debts: DebtSummary[]): string {
  const rows = [
    csvRow([
      'الفاتورة',
      'العميل',
      'أصل الدين',
      'الدفعة الابتدائية',
      'الرصيد الابتدائي',
      'الرصيد الحالي',
      'الحالة',
      'تاريخ الاستحقاق',
    ]),
  ];
  for (const debt of debts) {
    rows.push(
      csvJoined([
        csvNumber(String(debt.sale_id)),
        csvEscape(debt.customer_name),
        csvAmount(debt.principal_minor),
        csvAmount(debt.initial_payment_minor),
        csvAmount(debt.initial_outstanding_minor),
        csvAmount(debt.outstanding_minor),
        csvEscape(debt.status),
        csvEscape(debt.due_at !== null ? formatDatetime(debt.due_at) : ''),
      ]),
    );
  }
  return withBom(rows);
}
