/**
 * Port of 7aseb-rs/src/domain/debt.rs
 */
import type { PaymentMethod } from './sale';

export type DebtStatus = 'open' | 'partial' | 'settled';

export function debtStatusAsStr(status: DebtStatus): DebtStatus {
  return status;
}

export function parseDebtStatus(value: string): DebtStatus | null {
  return value === 'open' || value === 'partial' || value === 'settled' ? value : null;
}

export function debtStatusForBalance(principalMinor: number, outstandingMinor: number): DebtStatus {
  if (outstandingMinor === 0) {
    return 'settled';
  }
  if (outstandingMinor === principalMinor) {
    return 'open';
  }
  return 'partial';
}

export interface DebtCustomer {
  id: number;
  linked_user_id: number | null;
  name: string;
  normalized_name: string;
  note: string | null;
  merged_into_id: number | null;
}

export interface DebtSummary {
  id: number;
  sale_id: number;
  customer_id: number;
  customer_name: string;
  principal_minor: number;
  initial_payment_minor: number;
  initial_outstanding_minor: number;
  outstanding_minor: number;
  status: DebtStatus;
  created_by: number;
  shift_id: number;
  created_at: number;
  due_at: number | null;
  note: string | null;
}

export type DebtEntryType = 'charge' | 'payment' | 'return_reduction';

export function debtEntryTypeAsStr(entryType: DebtEntryType): DebtEntryType {
  return entryType;
}

export function parseDebtEntryType(value: string): DebtEntryType | null {
  return value === 'charge' || value === 'payment' || value === 'return_reduction' ? value : null;
}

export interface DebtLedgerEntry {
  id: number;
  debt_id: number;
  entry_type: DebtEntryType;
  amount_minor: number;
  balance_after_minor: number;
  payment_method: PaymentMethod | null;
  cash_received_minor: number | null;
  change_minor: number | null;
  return_id: number | null;
  actor_id: number;
  shift_id: number;
  created_at: number;
}

export interface DebtDetail {
  debt: DebtSummary;
  entries: DebtLedgerEntry[];
}

export interface DebtFilter {
  customer_id: number | null;
  created_by: number | null;
  status: DebtStatus | null;
  from: number | null;
  to: number | null;
  limit: number;
}
