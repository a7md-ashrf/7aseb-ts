/**
 * Shared helpers for the data layer ports.
 */
import { AppError } from '@shared/domain/errors';

const I64_MAX = 9223372036854775807n;
const I64_MIN = -9223372036854775808n;

/** Mirrors `rusqlite::Error::FromSqlConversionFailure` mapped to `error.database`. */
export function invalidData(message: string): never {
  throw AppError.withDetail('error.database', message);
}

/** Checked i128 -> i64 narrowing; overflow -> error.numeric_overflow. */
export function narrowI64(value: bigint): number {
  if (value < I64_MIN || value > I64_MAX) {
    throw AppError.new('error.numeric_overflow');
  }
  return Number(value);
}

/** Map a 0/1 SQLite integer column to a boolean like rusqlite's `i64 == 1`. */
export function intToBool(value: unknown): boolean {
  return Number(value) === 1;
}

/**
 * Serialize audit details like serde_json's default BTreeMap-backed Value:
 * object keys sorted, arrays in order.
 */
export function jsonDetails(value: unknown): string {
  return JSON.stringify(sortJsonValue(value));
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue);
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      sorted[key] = sortJsonValue(source[key]);
    }
    return sorted;
  }
  return value;
}
