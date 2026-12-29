import { describe, expect, it } from 'vitest';
import { I64_MAX_NUMBER } from '../../../src/shared/domain/money';
import {
  allocateOffer,
  cartAdd,
  cartCoalesceDuplicates,
  cartDefault,
  cartSetQuantity,
  cartTotalQuantity,
  quote,
  taxConfigDefault,
  type Cart,
  type CartLine,
} from '../../../src/shared/domain/sale';

function line(overrides: Partial<CartLine> = {}): CartLine {
  return {
    product_id: 1,
    name: 'Product',
    sku: 'P000001',
    normal_price_minor: 10_000,
    unit_price_minor: 10_000,
    quantity: 1,
    cost_minor: 4_000,
    stock_available: 10,
    is_active: true,
    ...overrides,
  };
}

describe('domain/sale (port of domain/sale.rs)', () => {
  it('discounted display subtotal reconciles to total for both tax modes', () => {
    const cart: Cart = {
      lines: [line({ name: 'Discounted', unit_price_minor: 8_000 })],
    };
    for (const inclusive of [true, false]) {
      const priced = quote(cart, { enabled: true, rate_bps: 1400, inclusive });
      expect(priced.subtotal_minor).toBe(8_000);
      expect(priced.discount_total_minor).toBe(2_000);
      expect(priced.gross_subtotal_minor).toBe(10_000);
      const displayedTotal =
        priced.gross_subtotal_minor -
        priced.discount_total_minor +
        (inclusive ? 0 : priced.tax_total_minor);
      expect(displayedTotal).toBe(priced.total_minor);
    }
  });

  it('unrepresentable totals are flagged for checkout rejection', () => {
    const cart: Cart = {
      lines: [
        line({
          name: 'Huge',
          normal_price_minor: I64_MAX_NUMBER,
          unit_price_minor: I64_MAX_NUMBER,
          quantity: 2,
          cost_minor: 0,
          stock_available: 2,
        }),
      ],
    };
    expect(quote(cart, taxConfigDefault()).has_overflow).toBe(true);
  });

  it('gross subtotal overflow is flagged even when components fit', () => {
    const cart: Cart = {
      lines: [
        line({
          name: 'Huge discount',
          normal_price_minor: 5_000_000_000_000_000_000,
          unit_price_minor: 2_500_000_000_000_000_000,
          quantity: 2,
          cost_minor: 0,
          stock_available: 2,
        }),
      ],
    };
    const priced = quote(cart, taxConfigDefault());
    expect(priced.subtotal_minor).toBe(5_000_000_000_000_000_000);
    expect(priced.discount_total_minor).toBe(5_000_000_000_000_000_000);
    expect(priced.has_overflow).toBe(true);
  });

  it('allocates invoice tax across lines in whole EGP by largest remainder', () => {
    const cart: Cart = {
      lines: [
        line({ product_id: 1, name: 'A', unit_price_minor: 10_000 }),
        line({ product_id: 2, name: 'B', normal_price_minor: 10_000, unit_price_minor: 10_000 }),
        line({ product_id: 3, name: 'C', normal_price_minor: 10_000, unit_price_minor: 10_000 }),
      ],
    };
    const priced = quote(cart, { enabled: true, rate_bps: 1400, inclusive: false });
    // 300.00 * 14% = 42.00 -> 14.00 per line
    expect(priced.lines.map((l) => l.tax_minor)).toEqual([1400, 1400, 1400]);
    expect(priced.tax_total_minor).toBe(4200);
    expect(priced.total_minor).toBe(34_200);
  });

  it('allocates a cart-level offer across lines in whole EGP', () => {
    const priced = quote(
      {
        lines: [
          line({ product_id: 1, normal_price_minor: 10_000, unit_price_minor: 10_000 }),
          line({ product_id: 2, normal_price_minor: 10_000, unit_price_minor: 10_000 }),
        ],
      },
      taxConfigDefault(),
    );
    const allocations = allocateOffer(priced.lines, 333);
    expect(allocations.reduce((sum, value) => sum + value, 0)).toBe(333);
    expect(allocations).toEqual([167, 166]);
    expect(() => allocateOffer(priced.lines, -1)).toThrowError(
      expect.objectContaining({ key: 'error.invalid_amount' }),
    );
    expect(() => allocateOffer(priced.lines, 20_001)).toThrowError(
      expect.objectContaining({ key: 'error.offer_exceeds_total' }),
    );
    expect(allocateOffer(priced.lines, 0)).toEqual([0, 0]);
  });

  it('merges duplicate cart lines and removes zero quantities', () => {
    const cart = cartDefault();
    cartAdd(cart, line({ product_id: 5, quantity: 2 }));
    cartAdd(cart, line({ product_id: 5, quantity: 3, normal_price_minor: 9_000 }));
    cartAdd(cart, line({ product_id: 6, quantity: 1 }));
    expect(cart.lines).toHaveLength(2);
    expect(cart.lines[0].quantity).toBe(5);
    expect(cartTotalQuantity(cart)).toBe(6);

    cartAdd(cart, line({ product_id: 5, quantity: 1 }));
    cartCoalesceDuplicates(cart);
    expect(cart.lines[0].quantity).toBe(6);

    cartSetQuantity(cart, 6, 0);
    expect(cart.lines.map((l) => l.product_id)).toEqual([5]);
    cartSetQuantity(cart, 5, 4);
    expect(cart.lines[0].quantity).toBe(4);
  });
});
