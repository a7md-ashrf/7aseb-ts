/**
 * Port of 7aseb-rs/src/domain/shift.rs
 */
export interface Shift {
  id: number;
  user_id: number;
  user_name: string;
  username: string;
  started_at: number;
  ended_at: number | null;
  is_open: boolean;
  opening_float_minor: number;
  opening_cash_snapshot_minor: number;
  counted_cash_minor: number | null;
  expected_cash_minor: number | null;
  variance_minor: number | null;
  close_note: string | null;
  end_reason: string | null;
  ended_by_user_id: number | null;
  last_activity_at: number | null;
}

export interface ShiftSummary {
  shift: Shift;
  sales_count: number;
  sales_gross_minor: number;
  cash_sales_minor: number;
  card_sales_minor: number;
  credit_sales_minor: number;
  debt_cash_collections_minor: number;
  debt_card_collections_minor: number;
  debt_return_reductions_minor: number;
  purchase_cash_minor: number;
  refunds_count: number;
  refunds_total_minor: number;
  cash_refunds_minor: number;
  expected_cash_minor: number;
  counted_cash_minor: number | null;
  variance_minor: number | null;
}

export const END_REASON_LOGOUT = 'logout';
export const END_REASON_APP_RESTARTED = 'app_restarted';
export const END_REASON_FORCED = 'forced';
export const END_REASON_PASSWORD_RESET = 'password_reset';
