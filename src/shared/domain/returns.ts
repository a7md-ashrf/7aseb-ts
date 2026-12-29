/**
 * Port of 7aseb-rs/src/domain/returns.rs
 */
import { proportionalAmount } from './money';
import type { PaymentMethod } from './sale';

export interface Return {
  id: number;
  return_no: string;
  sale_id: number;
  sale_receipt_no: string;
  shift_id: number;
  processed_by: number;
  processed_by_name: string;
  reason: string;
  total_minor: number;
  payment_method: PaymentMethod;
  note: string | null;
  created_at: number;
}

export interface ReturnItem {
  id: number;
  return_id: number;
  sale_item_id: number;
  product_id: number;
  product_name: string;
  quantity: number;
  refund_amount_minor: number;
  disposition: ReturnDisposition;
}

export type ReturnSettlementKind = 'debt_reduction' | 'cash' | 'card';

export function returnSettlementKindAsStr(kind: ReturnSettlementKind): ReturnSettlementKind {
  return kind;
}

export function parseReturnSettlementKind(value: string): ReturnSettlementKind | null {
  return value === 'debt_reduction' || value === 'cash' || value === 'card' ? value : null;
}

export interface ReturnSettlement {
  id: number;
  return_id: number;
  kind: ReturnSettlementKind;
  amount_minor: number;
  debt_ledger_entry_id: number | null;
}

export interface ReturnDetail {
  ret: Return;
  items: ReturnItem[];
  settlements: ReturnSettlement[];
}

export type ReturnDisposition = 'sellable' | 'damaged' | 'write_off';

export function returnDispositionAsStr(disposition: ReturnDisposition): ReturnDisposition {
  return disposition;
}

export function parseReturnDisposition(value: string): ReturnDisposition | null {
  return value === 'sellable' || value === 'damaged' || value === 'write_off' ? value : null;
}

export interface ReturnSelection {
  sale_item_id: number;
  quantity: number;
  disposition: ReturnDisposition;
}

export interface ReturnRequest {
  sale_id: number;
  items: ReturnSelection[];
  reason: string;
  note: string | null;
  receiptless: boolean;
  /** Actual monetary refund tender for the already-paid excess of credit sales. */
  monetary_refund_method: PaymentMethod | null;
}

export interface ReturnEligibility {
  sale_id: number;
  receipt_no: string;
  deadline_at: number | null;
  is_late: boolean;
  is_receiptless: boolean;
  can_process: boolean;
  denial_key: string | null;
  lines: ReturnableLine[];
}

export interface ReturnableLine {
  sale_item_id: number;
  product_id: number;
  name: string;
  sold_quantity: number;
  remaining_quantity: number;
  final_amount_minor: number;
  remaining_amount_minor: number;
  /** Refund for taking the full remaining quantity. */
  max_refund_minor: number;
  /** False after the original product was hard-deleted. */
  product_available: boolean;
}

/** Refund for a quantity given the remaining quantity and remaining paid amount. */
export function calculateRefund(
  remainingAmountMinor: number,
  remainingQty: number,
  takeQty: number,
): number {
  return proportionalAmount(remainingAmountMinor, remainingQty, takeQty);
}

export interface ReturnFilter {
  from: number | null;
  to: number | null;
  shift_id: number | null;
  cashier_id: number | null;
  product_id: number | null;
  limit: number;
}

export function returnFilterDefault(): ReturnFilter {
  return {
    from: null,
    to: null,
    shift_id: null,
    cashier_id: null,
    product_id: null,
    limit: 0,
  };
}
