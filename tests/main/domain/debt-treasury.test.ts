import { describe, expect, it } from 'vitest';
import {
  debtStatusForBalance,
  parseDebtEntryType,
  parseDebtStatus,
} from '../../../src/shared/domain/debt';
import {
  parsePurchaseSourceKind,
  parseTreasuryEntryType,
  treasurySummaryDefault,
  treasurySummaryTotal,
} from '../../../src/shared/domain/treasury';
import {
  parseMovementType,
  movementTypeAsStr,
  type MovementType,
} from '../../../src/shared/domain/stock';

describe('domain/debt (port of domain/debt.rs)', () => {
  it('derives debt status from principal and outstanding', () => {
    expect(debtStatusForBalance(1000, 0)).toBe('settled');
    expect(debtStatusForBalance(1000, 1000)).toBe('open');
    expect(debtStatusForBalance(1000, 400)).toBe('partial');
  });

  it('parses status and entry types', () => {
    expect(parseDebtStatus('open')).toBe('open');
    expect(parseDebtStatus('partial')).toBe('partial');
    expect(parseDebtStatus('settled')).toBe('settled');
    expect(parseDebtStatus('other')).toBeNull();
    expect(parseDebtEntryType('charge')).toBe('charge');
    expect(parseDebtEntryType('payment')).toBe('payment');
    expect(parseDebtEntryType('return_reduction')).toBe('return_reduction');
    expect(parseDebtEntryType('other')).toBeNull();
  });
});

describe('domain/treasury (port of domain/treasury.rs)', () => {
  it('parses treasury entry types and purchase source kinds', () => {
    for (const value of [
      'initial',
      'admin_deposit',
      'admin_withdrawal',
      'sale',
      'refund',
      'debt_collection',
      'stock_purchase',
    ]) {
      expect(parseTreasuryEntryType(value)).toBe(value);
    }
    expect(parseTreasuryEntryType('other')).toBeNull();
    expect(parsePurchaseSourceKind('pos_cash')).toBe('pos_cash');
    expect(parsePurchaseSourceKind('external')).toBe('external');
    expect(parsePurchaseSourceKind('other')).toBeNull();
  });

  it('defaults to a zero summary', () => {
    const summary = treasurySummaryDefault();
    expect(summary.total_minor).toBe(0);
    expect(treasurySummaryTotal({ total_minor: 1234 })).toBe(1234);
  });
});

describe('domain/stock (MovementType)', () => {
  it('parses known movement types and falls back to initial', () => {
    const values: MovementType[] = [
      'initial',
      'sale',
      'return',
      'adjustment',
      'stocktake',
      'damage',
      'deletion',
    ];
    for (const value of values) {
      expect(parseMovementType(value)).toBe(value);
      expect(movementTypeAsStr(value)).toBe(value);
    }
    expect(parseMovementType('unknown')).toBe('initial');
  });
});
