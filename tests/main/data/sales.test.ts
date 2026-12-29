import { describe, expect, it } from 'vitest';
import { i128ToI64 } from '../../../src/main/data/sales';

describe('data/sales (port of data/sales.rs)', () => {
  it('i128 to i64 narrowing rejects overflow instead of clamping', () => {
    const i64Max = 9223372036854775807n;
    const i64Min = -9223372036854775808n;
    expect(i128ToI64(0n)).toBe(0);
    expect(i128ToI64(i64Max)).toBe(Number(i64Max));
    expect(i128ToI64(i64Min)).toBe(Number(i64Min));
    expect(() => i128ToI64(i64Max + 1n)).toThrow();
    expect(() => i128ToI64(i64Min - 1n)).toThrow();
    expect(() => i128ToI64(i64Max + 1n)).toThrowError(
      expect.objectContaining({ key: 'error.numeric_overflow' }),
    );
  });
});
