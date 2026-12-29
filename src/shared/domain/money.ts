/**
 * Port of 7aseb-rs/src/domain/money.rs
 *
 * Money in integer piastres. No floating point is used for arithmetic:
 * values are widened to BigInt where overflow checks or precision matter.
 */
import { normalizeDigits } from './text';

export const I64_MAX = 9223372036854775807n;
export const I64_MIN = -9223372036854775808n;
/** i64::MAX as a JS number (matches Rust's saturating sentinel). */
export const I64_MAX_NUMBER = Number(I64_MAX);
export const I64_MIN_NUMBER = Number(I64_MIN);

export function toBigInt(value: number | bigint): bigint {
  return typeof value === 'bigint' ? value : BigInt(Math.trunc(value));
}

export function isI64(value: bigint): boolean {
  return value >= I64_MIN && value <= I64_MAX;
}

export function clampToI64(value: bigint): number {
  if (value > I64_MAX) {
    return I64_MAX_NUMBER;
  }
  if (value < I64_MIN) {
    return I64_MIN_NUMBER;
  }
  return Number(value);
}

/** Checked add on the i64 range; null means overflow. */
export function checkedAddI64(a: bigint, b: bigint): bigint | null {
  const sum = a + b;
  return isI64(sum) ? sum : null;
}

/** Checked multiply on the i64 range; null means overflow. */
export function checkedMulI64(a: bigint, b: bigint): bigint | null {
  const product = a * b;
  return isI64(product) ? product : null;
}

export function saturatingAddI64(a: bigint, b: bigint): bigint {
  const sum = a + b;
  if (sum > I64_MAX) {
    return I64_MAX;
  }
  if (sum < I64_MIN) {
    return I64_MIN;
  }
  return sum;
}

export function saturatingMulI64(a: bigint, b: bigint): bigint {
  const product = a * b;
  if (product > I64_MAX) {
    return I64_MAX;
  }
  if (product < I64_MIN) {
    return I64_MIN;
  }
  return product;
}

export function saturatingSubI64(a: bigint, b: bigint): bigint {
  const diff = a - b;
  if (diff > I64_MAX) {
    return I64_MAX;
  }
  if (diff < I64_MIN) {
    return I64_MIN;
  }
  return diff;
}

/**
 * Format piastres as whole EGP: 123456 -> "1,235" (half-up).
 *
 * The unit of the POS is the Egyptian pound; sub-pound remainders are never
 * shown to the user. Financial write paths keep stored amounts whole.
 */
export function formatMinor(minor: number | bigint): string {
  const value = toBigInt(minor);
  const abs = value < 0n ? -value : value;
  const whole = (abs + 50n) / 100n;
  const negative = value < 0n && whole > 0n;
  const wholeStr = whole.toString();
  let grouped = '';
  for (let index = wholeStr.length - 1; index >= 0; index -= 1) {
    const position = wholeStr.length - 1 - index;
    if (position > 0 && position % 3 === 0) {
      grouped = `,${grouped}`;
    }
    grouped = `${wholeStr[index]}${grouped}`;
  }
  return `${negative ? '-' : ''}${grouped}`;
}

/** Integer half-up division for non-negative values (port of div_round_half_up_i128). */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    return 0n;
  }
  const n = numerator > 0n ? numerator : 0n;
  return (n + denominator / 2n) / denominator;
}

/**
 * Tax portion for a line base amount.
 *
 * Exclusive: tax = round(base * rate / 10_000).
 * Inclusive: tax = round(base * rate / (10_000 + rate)).
 */
export function taxForLine(
  baseMinor: bigint,
  rateBps: bigint,
  inclusive: boolean,
  enabled: boolean,
): bigint {
  if (!enabled || rateBps <= 0n || baseMinor <= 0n) {
    return 0n;
  }
  const numerator = baseMinor * rateBps;
  const denominator = inclusive ? 10000n + rateBps : 10000n;
  const result = divRoundHalfUp(numerator, denominator);
  return result > I64_MAX ? I64_MAX : result;
}

/**
 * Split an amount proportionally by quantity, rounding half up, never
 * exceeding the total. Refunds are paid in whole Egyptian pounds.
 */
export function proportionalAmount(
  totalMinor: number | bigint,
  remainingQty: number | bigint,
  takeQty: number | bigint,
): number {
  const total = toBigInt(totalMinor);
  const remaining = toBigInt(remainingQty);
  const take = toBigInt(takeQty);
  if (remaining <= 0n || take <= 0n || total <= 0n) {
    return 0;
  }
  if (take >= remaining) {
    return Number(total);
  }
  const exact = divRoundHalfUp(total * take, remaining);
  const whole = ((exact + 50n) / 100n) * 100n;
  const clamped = whole < 0n ? 0n : whole > total ? total : whole;
  return Number(clamped);
}

/**
 * Parse a user-entered whole Egyptian pound amount such as "12" or "1,234"
 * into stored piastres. Decimal points and signs are rejected.
 */
export function parseAmount(input: string): number | null {
  const normalized = normalizeDigits(input);
  const trimmed = normalized.trim();
  if (trimmed === '' || trimmed.startsWith('-') || trimmed.startsWith('+')) {
    return null;
  }
  if (trimmed.includes('.')) {
    return null;
  }
  let digits: string;
  if (trimmed.includes(',')) {
    const groups = trimmed.split(',');
    const valid = groups.every((group, index) => {
      if (group.length === 0 || group.length > 3 || (index > 0 && group.length !== 3)) {
        return false;
      }
      return /^[0-9]+$/.test(group);
    });
    if (!valid) {
      return null;
    }
    digits = groups.join('');
  } else {
    if (!/^[0-9]+$/.test(trimmed)) {
      return null;
    }
    digits = trimmed;
  }
  let egp: bigint;
  try {
    egp = BigInt(digits);
  } catch {
    return null;
  }
  const minor = egp * 100n;
  if (minor > I64_MAX) {
    return null;
  }
  return Number(minor);
}
