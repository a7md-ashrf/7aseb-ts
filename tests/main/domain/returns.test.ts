import { describe, expect, it } from 'vitest';
import {
  calculateRefund,
  parseReturnDisposition,
  parseReturnSettlementKind,
} from '../../../src/shared/domain/returns';

describe('domain/returns (port of domain/returns.rs)', () => {
  it('refund never exceeds remaining', () => {
    expect(calculateRefund(1000, 3, 1)).toBe(300);
    expect(calculateRefund(1000, 3, 2)).toBe(700);
    expect(calculateRefund(1000, 3, 3)).toBe(1000);
    expect(calculateRefund(100, 3, 3)).toBe(100);
    expect(calculateRefund(100, 3, 4)).toBe(100);
    expect(calculateRefund(100, 0, 1)).toBe(0);
  });

  it('parses dispositions and settlement kinds', () => {
    expect(parseReturnDisposition('sellable')).toBe('sellable');
    expect(parseReturnDisposition('damaged')).toBe('damaged');
    expect(parseReturnDisposition('write_off')).toBe('write_off');
    expect(parseReturnDisposition('other')).toBeNull();
    expect(parseReturnSettlementKind('debt_reduction')).toBe('debt_reduction');
    expect(parseReturnSettlementKind('cash')).toBe('cash');
    expect(parseReturnSettlementKind('card')).toBe('card');
    expect(parseReturnSettlementKind('other')).toBeNull();
  });
});
