/**
 * Port of 7aseb-rs/src/data/receipts.rs
 */
import type { Db } from './db';

export type CounterType = 'sale' | 'return';

function counterTypeAsStr(counterType: CounterType): string {
  return counterType === 'sale' ? 'sale' : 'return';
}

/** Allocate the next receipt/return number inside the caller's transaction. */
export function nextNumber(
  db: Db,
  businessDate: string,
  counterType: CounterType,
  prefix: string,
): string {
  const row = db.get<{ next_sequence: number }>(
    `INSERT INTO receipt_counters(business_date, counter_type, next_sequence)
     VALUES (?1, ?2, 1)
     ON CONFLICT(business_date, counter_type)
     DO UPDATE SET next_sequence = next_sequence + 1
     RETURNING next_sequence`,
    businessDate,
    counterTypeAsStr(counterType),
  );
  const sequence = row?.next_sequence ?? 1;
  return `${prefix}-${businessDate}-${String(sequence).padStart(4, '0')}`;
}
