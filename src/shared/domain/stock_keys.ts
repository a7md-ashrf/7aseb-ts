/**
 * Shared stock-authorization DTOs (port of types from
 * 7aseb-rs/src/data/stock_keys.rs and services/stock_authorization.rs).
 */
export interface StockAuthorizationKey {
  id: number;
  public_selector: string;
  code_hash: string;
  cashier_id: number;
  issued_by_user_id: number;
  created_at: number;
  expires_at: number;
  used_at: number | null;
  used_shift_id: number | null;
  revoked_at: number | null;
  revoked_by: number | null;
  revoke_reason: string | null;
  used_lines: number;
  used_quantity: number;
  used_products: string | null;
  max_uses: number;
  used_count: number;
}

export interface GeneratedStockKey {
  id: number;
  code: string;
}

export interface StockKeyConsumption {
  key_id: number;
  purchase_id: number;
  total_quantity: number;
  lines: Array<[string, number]>;
}
