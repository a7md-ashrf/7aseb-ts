/**
 * Shared stock types (port of `MovementType`, `StockMovement`, `LedgerMismatch`
 * from 7aseb-rs/src/data/stock.rs).
 */
export type MovementType =
  'initial' | 'sale' | 'return' | 'adjustment' | 'stocktake' | 'damage' | 'deletion';

export function movementTypeAsStr(movementType: MovementType): MovementType {
  return movementType;
}

export function parseMovementType(value: string): MovementType {
  switch (value) {
    case 'sale':
    case 'return':
    case 'adjustment':
    case 'stocktake':
    case 'damage':
    case 'deletion':
      return value;
    default:
      return 'initial';
  }
}

export interface StockMovement {
  id: number;
  product_id: number | null;
  original_product_id: number;
  product_name: string;
  sku: string;
  delta: number;
  balance_after: number;
  movement_type: MovementType;
  sale_id: number | null;
  return_id: number | null;
  actor_id: number;
  actor_name: string;
  reason: string | null;
  created_at: number;
}

export interface LedgerMismatch {
  product_id: number;
  product_name: string;
  cached_stock: number;
  ledger_sum: number;
}
