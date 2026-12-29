import { describe, expect, it } from 'vitest';
import {
  effectivePriceMinor,
  isLowStock,
  isOutOfStock,
  validateNewProduct,
  validateProductEdit,
  type Product,
} from '../../../src/shared/domain/product';

function product(overrides: Partial<Product> = {}): Product {
  return {
    id: 1,
    sku: 'P000001',
    barcode: null,
    name: 'Tea',
    description: '',
    category_id: null,
    category_name: null,
    price_minor: 1000,
    discount_price_minor: null,
    cost_minor: 500,
    stock_qty: 5,
    reorder_level: 2,
    is_active: true,
    has_image: false,
    image_data_url: null,
    created_at: 0,
    updated_at: 0,
    ...overrides,
  };
}

describe('domain/product (port of domain/product.rs)', () => {
  it('computes effective price and stock flags', () => {
    expect(effectivePriceMinor(product())).toBe(1000);
    expect(effectivePriceMinor(product({ discount_price_minor: 800 }))).toBe(800);
    expect(isLowStock(product({ stock_qty: 2, reorder_level: 2 }))).toBe(true);
    expect(isLowStock(product({ stock_qty: 2, reorder_level: 2, is_active: false }))).toBe(false);
    expect(isLowStock(product({ stock_qty: 3, reorder_level: 2 }))).toBe(false);
    expect(isOutOfStock(product({ stock_qty: 0 }))).toBe(true);
    expect(isOutOfStock(product({ stock_qty: 1 }))).toBe(false);
  });

  it('validates and normalizes a new product', () => {
    const validated = validateNewProduct({
      sku: ' p-01 ',
      barcode: '   ',
      name: '  Tea  ',
      description: '  hot  ',
      category_id: null,
      price_minor: 1000,
      discount_price_minor: 800,
      cost_minor: 500,
      initial_stock: 10,
      reorder_level: 2,
      is_active: true,
    });
    expect(validated).toMatchObject({
      sku: 'P-01',
      barcode: null,
      name: 'Tea',
      description: 'hot',
    });

    expect(() => validateNewProduct({ ...validated, sku: '   ' })).not.toThrow();
    const blankSku = validateNewProduct({ ...validated, sku: '   ' });
    expect(blankSku.sku).toBeNull();

    expect(() => validateNewProduct({ ...validated, name: '   ' })).toThrowError(
      expect.objectContaining({ key: 'error.product_name' }),
    );
    expect(() => validateNewProduct({ ...validated, price_minor: 0 })).toThrowError(
      expect.objectContaining({ key: 'error.price_positive' }),
    );
    expect(() => validateNewProduct({ ...validated, discount_price_minor: 1000 })).toThrowError(
      expect.objectContaining({ key: 'error.discount_invalid' }),
    );
    expect(() => validateNewProduct({ ...validated, cost_minor: -1 })).toThrowError(
      expect.objectContaining({ key: 'error.negative_value' }),
    );
  });

  it('validates and normalizes a product edit (sku required)', () => {
    const edit = validateProductEdit({
      sku: ' p-01 ',
      barcode: '',
      name: ' Tea ',
      description: '',
      category_id: 3,
      price_minor: 1000,
      discount_price_minor: null,
      cost_minor: 0,
      reorder_level: 0,
      is_active: true,
    });
    expect(edit.sku).toBe('P-01');
    expect(edit.name).toBe('Tea');
    expect(edit.barcode).toBeNull();

    expect(() => validateProductEdit({ ...edit, sku: '  ' })).toThrowError(
      expect.objectContaining({ key: 'error.sku_required' }),
    );
    expect(() => validateProductEdit({ ...edit, discount_price_minor: 0 })).toThrowError(
      expect.objectContaining({ key: 'error.discount_invalid' }),
    );
  });
});
