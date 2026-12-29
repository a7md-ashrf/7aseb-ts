/**
 * Port of 7aseb-rs/src/domain/product.rs
 */
import { AppError } from './errors';
import { asciiUppercase } from './text';

export interface Category {
  id: number;
  name: string;
  normalized_name: string;
  is_active: boolean;
  product_count: number;
  total_product_count: number;
}

export interface Product {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  category_id: number | null;
  category_name: string | null;
  price_minor: number;
  discount_price_minor: number | null;
  cost_minor: number;
  stock_qty: number;
  reorder_level: number;
  is_active: boolean;
  has_image: boolean;
  image_data_url: string | null;
  created_at: number;
  updated_at: number;
}

export function effectivePriceMinor(product: Product): number {
  return product.discount_price_minor ?? product.price_minor;
}

export function isLowStock(product: Product): boolean {
  return product.is_active && product.stock_qty <= product.reorder_level;
}

export function isOutOfStock(product: Product): boolean {
  return product.stock_qty <= 0;
}

export interface ProductImage {
  mime_type: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface ProductFilter {
  query: string;
  category_id: number | null;
  only_active: boolean;
  low_stock: boolean;
  limit: number;
  offset: number;
}

export function productFilterDefault(): ProductFilter {
  return {
    query: '',
    category_id: null,
    only_active: false,
    low_stock: false,
    limit: 0,
    offset: 0,
  };
}

/** Validated input for creating a product. */
export interface NewProduct {
  sku: string | null;
  barcode: string | null;
  name: string;
  description: string;
  category_id: number | null;
  price_minor: number;
  discount_price_minor: number | null;
  cost_minor: number;
  initial_stock: number;
  reorder_level: number;
  is_active: boolean;
}

/** Input for editing a product. Stock is changed through inventory services. */
export interface ProductEdit {
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  category_id: number | null;
  price_minor: number;
  discount_price_minor: number | null;
  cost_minor: number;
  reorder_level: number;
  is_active: boolean;
}

function cleanOptional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * SKUs are case-insensitive at the point of sale (barcode scanners often emit
 * uppercase), so store them normalized to ASCII uppercase.
 */
function cleanSku(value: string): string {
  return asciiUppercase(value.trim());
}

export function validateNewProduct(input: NewProduct): NewProduct {
  const name = input.name.trim();
  if (name === '') {
    throw AppError.new('error.product_name');
  }
  if (input.price_minor <= 0) {
    throw AppError.new('error.price_positive');
  }
  if (input.discount_price_minor !== null) {
    const discount = input.discount_price_minor;
    if (discount <= 0 || discount >= input.price_minor) {
      throw AppError.new('error.discount_invalid');
    }
  }
  if (input.cost_minor < 0 || input.initial_stock < 0 || input.reorder_level < 0) {
    throw AppError.new('error.negative_value');
  }
  let sku: string | null = null;
  if (input.sku !== null) {
    const cleaned = cleanSku(input.sku);
    sku = cleaned === '' ? null : cleaned;
  }
  return {
    sku,
    barcode: cleanOptional(input.barcode ?? ''),
    name,
    description: input.description.trim(),
    category_id: input.category_id,
    price_minor: input.price_minor,
    discount_price_minor: input.discount_price_minor,
    cost_minor: input.cost_minor,
    initial_stock: input.initial_stock,
    reorder_level: input.reorder_level,
    is_active: input.is_active,
  };
}

export function validateProductEdit(input: ProductEdit): ProductEdit {
  const name = input.name.trim();
  const sku = cleanSku(input.sku);
  if (name === '') {
    throw AppError.new('error.product_name');
  }
  if (sku === '') {
    throw AppError.new('error.sku_required');
  }
  if (input.price_minor <= 0) {
    throw AppError.new('error.price_positive');
  }
  if (input.discount_price_minor !== null) {
    const discount = input.discount_price_minor;
    if (discount <= 0 || discount >= input.price_minor) {
      throw AppError.new('error.discount_invalid');
    }
  }
  if (input.cost_minor < 0 || input.reorder_level < 0) {
    throw AppError.new('error.negative_value');
  }
  return {
    sku,
    barcode: cleanOptional(input.barcode ?? ''),
    name,
    description: input.description.trim(),
    category_id: input.category_id,
    price_minor: input.price_minor,
    discount_price_minor: input.discount_price_minor,
    cost_minor: input.cost_minor,
    reorder_level: input.reorder_level,
    is_active: input.is_active,
  };
}
