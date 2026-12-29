import { describe, expect, it } from 'vitest';
import {
  I64_MAX,
  divRoundHalfUp,
  formatMinor,
  parseAmount,
  proportionalAmount,
  taxForLine,
} from '../../../src/shared/domain/money';

describe('domain/money (port of domain/money.rs)', () => {
  it('formats money as whole EGP with half-up rounding', () => {
    expect(formatMinor(123456)).toBe('1,235');
    expect(formatMinor(100)).toBe('1');
    expect(formatMinor(-250)).toBe('-3');
    expect(formatMinor(-1)).toBe('0');
    expect(formatMinor(0)).toBe('0');
    expect(formatMinor(I64_MAX)).toBe('92,233,720,368,547,758');
  });

  it('parses whole EGP amounts and rejects decimals and signs', () => {
    expect(parseAmount('12')).toBe(1200);
    expect(parseAmount('1,234')).toBe(123400);
    expect(parseAmount('1,234,567')).toBe(123456700);
    expect(parseAmount('12.5')).toBeNull();
    expect(parseAmount('12.50')).toBeNull();
    expect(parseAmount('12.345')).toBeNull();
    expect(parseAmount('-1')).toBeNull();
    expect(parseAmount('+1')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('   ')).toBeNull();
    expect(parseAmount(',')).toBeNull();
    expect(parseAmount('1,')).toBeNull();
    expect(parseAmount(',1')).toBeNull();
    expect(parseAmount('1,2')).toBeNull();
    expect(parseAmount('1,234,56')).toBeNull();
    expect(parseAmount('1.')).toBeNull();
    expect(parseAmount('.5')).toBeNull();
    expect(parseAmount('92233720368547758')).toBe(Number(9223372036854775800n));
    expect(parseAmount('92233720368547759')).toBeNull();
    expect(parseAmount('١٢')).toBe(1200);
  });

  it('rounds half up', () => {
    expect(divRoundHalfUp(5n, 2n)).toBe(3n);
    expect(divRoundHalfUp(4n, 2n)).toBe(2n);
    expect(divRoundHalfUp(0n, 10n)).toBe(0n);
    expect(divRoundHalfUp(I64_MAX, 1n)).toBe(I64_MAX);
    expect(divRoundHalfUp(I64_MAX, 2n)).toBe(I64_MAX / 2n + 1n);
  });

  it('computes taxes inclusive and exclusive', () => {
    // 100.00 at 14% exclusive -> 14.00
    expect(taxForLine(10_000n, 1400n, false, true)).toBe(1_400n);
    // 100.00 inclusive of 14% -> 12.28 (10000*1400/11400 = 1228.07)
    expect(taxForLine(10_000n, 1400n, true, true)).toBe(1_228n);
    expect(taxForLine(10_000n, 1400n, true, false)).toBe(0n);
  });

  it('splits proportional refunds in whole pounds without exceeding the total', () => {
    expect(proportionalAmount(1000, 3, 1)).toBe(300);
    expect(proportionalAmount(1000, 3, 2)).toBe(700);
    expect(proportionalAmount(1000, 3, 3)).toBe(1000);
    expect(proportionalAmount(1, 2, 1)).toBe(0);
    expect(proportionalAmount(1, 2, 2)).toBe(1);
    expect(proportionalAmount(0, 2, 1)).toBe(0);
  });
});
