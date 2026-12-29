/**
 * Port of 7aseb-rs/src/domain/treasury.rs
 */
export interface TreasurySummary {
  total_minor: number;
}

export function treasurySummaryDefault(): TreasurySummary {
  return { total_minor: 0 };
}

export function treasurySummaryTotal(summary: TreasurySummary): number {
  return summary.total_minor;
}

export type TreasuryEntryType =
  | 'initial'
  | 'admin_deposit'
  | 'admin_withdrawal'
  | 'sale'
  | 'refund'
  | 'debt_collection'
  | 'stock_purchase';

export const TREASURY_ENTRY_TYPES: readonly TreasuryEntryType[] = [
  'initial',
  'admin_deposit',
  'admin_withdrawal',
  'sale',
  'refund',
  'debt_collection',
  'stock_purchase',
];

export function treasuryEntryTypeAsStr(entryType: TreasuryEntryType): TreasuryEntryType {
  return entryType;
}

export function parseTreasuryEntryType(value: string): TreasuryEntryType | null {
  return (TREASURY_ENTRY_TYPES as readonly string[]).includes(value)
    ? (value as TreasuryEntryType)
    : null;
}

export interface TreasuryEntry {
  id: number;
  delta_minor: number;
  balance_after_minor: number;
  entry_type: TreasuryEntryType;
  shift_id: number | null;
  actor_id: number | null;
  reason: string | null;
  created_at: number;
}

export type PurchaseSourceKind = 'pos_cash' | 'external';

export function purchaseSourceKindAsStr(kind: PurchaseSourceKind): PurchaseSourceKind {
  return kind;
}

export function parsePurchaseSourceKind(value: string): PurchaseSourceKind | null {
  return value === 'pos_cash' || value === 'external' ? value : null;
}

export interface PurchasePayment {
  source_kind: PurchaseSourceKind;
  amount_minor: number;
}

export interface PurchaseLineInput {
  product_id: number;
  quantity: number;
  unit_cost_minor: number;
}

export interface PurchaseReceiptLine {
  product_name: string;
  product_sku: string;
  quantity: number;
  unit_cost_minor: number;
  total_cost_minor: number;
}

export interface PurchaseReceiptPayment {
  source_kind: PurchaseSourceKind;
  amount_minor: number;
}

export interface PurchaseReceipt {
  id: number;
  total_cost_minor: number;
  supplier_reference: string | null;
  note: string | null;
  created_at: number;
  lines: PurchaseReceiptLine[];
  payments: PurchaseReceiptPayment[];
}
