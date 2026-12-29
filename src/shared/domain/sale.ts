/**
 * Port of 7aseb-rs/src/domain/sale.rs
 *
 * Cart, pricing/tax allocation, offer allocation, and sale models.
 */
import { AppError } from './errors';
import {
  I64_MAX,
  I64_MIN,
  checkedAddI64,
  checkedMulI64,
  clampToI64,
  divRoundHalfUp,
  saturatingAddI64,
  saturatingMulI64,
  saturatingSubI64,
  toBigInt,
} from './money';
import type { DebtSummary } from './debt';
import { effectivePriceMinor, type Product } from './product';

const I128_MAX = (1n << 127n) - 1n;

export interface TaxConfig {
  enabled: boolean;
  rate_bps: number;
  inclusive: boolean;
}

export function taxConfigDefault(): TaxConfig {
  return { enabled: false, rate_bps: 1400, inclusive: true };
}

export interface CartLine {
  product_id: number;
  name: string;
  sku: string;
  normal_price_minor: number;
  unit_price_minor: number;
  quantity: number;
  cost_minor: number;
  stock_available: number;
  is_active: boolean;
}

export interface Cart {
  lines: CartLine[];
}

export function cartDefault(): Cart {
  return { lines: [] };
}

export function cloneCart(cart: Cart): Cart {
  return { lines: cart.lines.map((line) => ({ ...line })) };
}

/** Port of `services::checkout::line_for`: build a cart line from a product. */
export function lineFor(product: Product, quantity: number): CartLine {
  return {
    product_id: product.id,
    name: product.name,
    sku: product.sku,
    normal_price_minor: product.price_minor,
    unit_price_minor: effectivePriceMinor(product),
    quantity: Math.max(quantity, 1),
    cost_minor: product.cost_minor,
    stock_available: product.stock_qty,
    is_active: product.is_active,
  };
}

/** Port of `services::checkout::change_for`: cash amount due as change. */
export function changeFor(totalMinor: number, receivedMinor: number): number {
  const diff = saturatingSubI64(toBigInt(receivedMinor), toBigInt(totalMinor));
  return Number(diff > 0n ? diff : 0n);
}

export function cartTotalQuantity(cart: Cart): number {
  let total = 0n;
  for (const line of cart.lines) {
    total = saturatingAddI64(total, toBigInt(line.quantity));
  }
  return Number(total);
}

export function cartFind(cart: Cart, productId: number): CartLine | undefined {
  return cart.lines.find((line) => line.product_id === productId);
}

/** Mutates the cart, mirroring `Cart::add`. */
export function cartAdd(cart: Cart, line: CartLine): void {
  const existing = cartFind(cart, line.product_id);
  if (existing) {
    existing.quantity = Number(
      saturatingAddI64(toBigInt(existing.quantity), toBigInt(line.quantity)),
    );
  } else {
    cart.lines.push({ ...line });
  }
}

/** Mutates the cart, mirroring `Cart::set_quantity`. */
export function cartSetQuantity(cart: Cart, productId: number, quantity: number): void {
  if (quantity <= 0) {
    cart.lines = cart.lines.filter((line) => line.product_id !== productId);
  } else {
    const existing = cartFind(cart, productId);
    if (existing) {
      existing.quantity = quantity;
    }
  }
}

/**
 * Merge duplicate product lines by summing their quantities so stock
 * validation sees the total demand per product, not per line.
 */
export function cartCoalesceDuplicates(cart: Cart): void {
  const merged: CartLine[] = [];
  for (const line of cart.lines) {
    const existing = merged.find((l) => l.product_id === line.product_id);
    if (existing) {
      existing.quantity = Number(
        saturatingAddI64(toBigInt(existing.quantity), toBigInt(line.quantity)),
      );
    } else {
      merged.push({ ...line });
    }
  }
  cart.lines = merged;
}

export interface PricedLine {
  product_id: number;
  name: string;
  sku: string;
  quantity: number;
  unit_price_minor: number;
  discount_minor: number;
  base_minor: number;
  tax_minor: number;
  final_amount_minor: number;
  cost_minor: number;
}

export interface Quote {
  lines: PricedLine[];
  subtotal_minor: number;
  discount_total_minor: number;
  /** Merchandise total before discounts, checked during pricing. */
  gross_subtotal_minor: number;
  tax_total_minor: number;
  total_minor: number;
  /**
   * True when any intermediate total could not be represented as i64.
   * Checkout must reject the quote instead of committing saturated money.
   */
  has_overflow: boolean;
}

/**
 * Price a cart authoritatively. All arithmetic is integer.
 *
 * Tax is calculated for the invoice and then allocated to lines by largest
 * remainder. Every line tax is a whole Egyptian pound, so receipts and
 * refunds never contain sub-pound residue.
 */
export function quote(cart: Cart, tax: TaxConfig): Quote {
  const lines: PricedLine[] = [];
  const taxParts: Array<{ lineIndex: number; units: bigint; remainder: bigint }> = [];
  let taxNumeratorSum = 0n;
  let hasOverflow = false;
  const enabled = tax.enabled && tax.rate_bps > 0;
  const rate = toBigInt(tax.rate_bps);
  const denominator = tax.inclusive ? 10000n + rate : 10000n;

  for (const line of cart.lines) {
    const unitPrice = toBigInt(line.unit_price_minor);
    const quantity = toBigInt(line.quantity);
    const normalPrice = toBigInt(line.normal_price_minor);

    const baseChecked = checkedMulI64(unitPrice, quantity);
    let base: bigint;
    if (baseChecked === null) {
      hasOverflow = true;
      base = saturatingMulI64(unitPrice, quantity);
    } else {
      base = baseChecked;
    }

    const discountUnitRaw = normalPrice - unitPrice;
    const discountUnit = discountUnitRaw > 0n ? discountUnitRaw : 0n;
    const discountChecked = checkedMulI64(discountUnit, quantity);
    let discount: bigint;
    if (discountChecked === null) {
      hasOverflow = true;
      discount = saturatingMulI64(discountUnit, quantity);
    } else {
      discount = discountChecked;
    }

    if (enabled && base > 0n) {
      const numerator = base * rate;
      if (numerator > I128_MAX - taxNumeratorSum) {
        hasOverflow = true;
        taxNumeratorSum = I128_MAX / 2n;
      } else {
        taxNumeratorSum += numerator;
      }
      const floorPiastres = numerator / denominator;
      const remainder = numerator % denominator;
      taxParts.push({
        lineIndex: lines.length,
        units: floorPiastres / 100n,
        remainder: (floorPiastres % 100n) * denominator + remainder,
      });
    }

    const baseMinor = clampToI64(base);
    lines.push({
      product_id: line.product_id,
      name: line.name,
      sku: line.sku,
      quantity: line.quantity,
      unit_price_minor: line.unit_price_minor,
      discount_minor: clampToI64(discount),
      base_minor: baseMinor,
      tax_minor: 0,
      final_amount_minor: baseMinor,
      cost_minor: line.cost_minor,
    });
  }

  const invoiceUnits =
    taxParts.length === 0 ? 0n : divRoundHalfUp(taxNumeratorSum, denominator * 100n);
  const allocated = taxParts.reduce((sum, part) => sum + part.units, 0n);
  // A saturated quote is rejected by checkout; never iterate a saturated
  // remainder one unit at a time.
  const remaining = hasOverflow ? 0n : invoiceUnits > allocated ? invoiceUnits - allocated : 0n;

  taxParts.sort((a, b) => {
    if (a.remainder > b.remainder) {
      return -1;
    }
    if (a.remainder < b.remainder) {
      return 1;
    }
    return a.lineIndex - b.lineIndex;
  });

  const count = taxParts.length;
  const extra: bigint[] = new Array<bigint>(count).fill(0n);
  // Equivalent to Rust's `while remaining > 0 { extra[index % count] += 1; ... }`:
  // distribute `remaining` one-by-one over the sorted order.
  if (count > 0 && remaining > 0n) {
    const rounds = remaining / BigInt(count);
    const leftover = remaining % BigInt(count);
    for (let index = 0; index < count; index += 1) {
      extra[index] = rounds + (BigInt(index) < leftover ? 1n : 0n);
    }
  }

  for (let position = 0; position < count; position += 1) {
    const part = taxParts[position];
    const taxUnits = part.units + extra[position];
    const taxAmount = saturatingMulI64(taxUnits, 100n);
    const line = lines[part.lineIndex];
    line.tax_minor = clampToI64(taxAmount);
    if (!tax.inclusive) {
      const lineBase = toBigInt(line.base_minor);
      const sum = checkedAddI64(lineBase, taxAmount);
      if (sum === null) {
        hasOverflow = true;
        line.final_amount_minor = clampToI64(saturatingAddI64(lineBase, taxAmount));
      } else {
        line.final_amount_minor = Number(sum);
      }
    }
  }

  const addChecked = (accumulator: bigint, value: bigint): bigint => {
    const sum = checkedAddI64(accumulator, value);
    if (sum === null) {
      hasOverflow = true;
      return saturatingAddI64(accumulator, value);
    }
    return sum;
  };

  let subtotal = 0n;
  let discountTotal = 0n;
  let taxTotal = 0n;
  let total = 0n;
  for (const line of lines) {
    subtotal = addChecked(subtotal, toBigInt(line.base_minor));
    discountTotal = addChecked(discountTotal, toBigInt(line.discount_minor));
    taxTotal = addChecked(taxTotal, toBigInt(line.tax_minor));
    total = addChecked(total, toBigInt(line.final_amount_minor));
  }

  // The displayed pre-discount subtotal is an intermediate total too: it must
  // flag overflow rather than silently saturating to i64::MAX.
  const grossSubtotal = addChecked(subtotal, discountTotal);

  return {
    lines,
    subtotal_minor: Number(subtotal),
    discount_total_minor: Number(discountTotal),
    gross_subtotal_minor: Number(grossSubtotal),
    tax_total_minor: Number(taxTotal),
    total_minor: Number(total),
    has_overflow: hasOverflow,
  };
}

/** Allocate a cart-level offer across lines by largest remainder, in whole EGP. */
export function allocateOffer(lines: PricedLine[], offerMinor: number): number[] {
  if (offerMinor < 0) {
    throw AppError.new('error.invalid_amount');
  }
  const offer = toBigInt(offerMinor);
  let total = 0n;
  for (const line of lines) {
    total += toBigInt(line.final_amount_minor);
  }
  if (offer > total) {
    throw AppError.new('error.offer_exceeds_total');
  }
  if (offer === 0n || lines.length === 0) {
    return lines.map(() => 0);
  }

  const allocations: bigint[] = [];
  const remainders: Array<{ index: number; remainder: bigint }> = [];
  let allocated = 0n;
  for (let index = 0; index < lines.length; index += 1) {
    const numerator = offer * toBigInt(lines[index].final_amount_minor);
    const floor = numerator / total;
    const remainder = numerator % total;
    allocations.push(floor);
    allocated += floor;
    remainders.push({ index, remainder });
  }

  remainders.sort((a, b) => {
    if (a.remainder > b.remainder) {
      return -1;
    }
    if (a.remainder < b.remainder) {
      return 1;
    }
    return a.index - b.index;
  });

  let remaining = offer - allocated;
  let position = 0;
  while (remaining > 0n) {
    const index = remainders[position % remainders.length].index;
    if (allocations[index] < toBigInt(lines[index].final_amount_minor)) {
      allocations[index] += 1n;
      remaining -= 1n;
    }
    position += 1;
    if (position > remainders.length * 2 && remaining > 0n) {
      throw AppError.new('error.numeric_overflow');
    }
  }

  return allocations.map((value) => {
    if (value < I64_MIN || value > I64_MAX) {
      throw AppError.new('error.numeric_overflow');
    }
    return Number(value);
  });
}

export type PaymentMethod = 'cash' | 'card' | 'credit';

export function paymentMethodAsStr(method: PaymentMethod): PaymentMethod {
  return method;
}

export function parsePaymentMethod(value: string): PaymentMethod | null {
  return value === 'cash' || value === 'card' || value === 'credit' ? value : null;
}

export function paymentMethodLabelKey(method: PaymentMethod): string {
  return method;
}

export type SaleStatus = 'completed' | 'partially_refunded' | 'fully_refunded';

export function saleStatusAsStr(status: SaleStatus): SaleStatus {
  return status;
}

export function parseSaleStatus(value: string): SaleStatus {
  if (value === 'partially_refunded') {
    return 'partially_refunded';
  }
  if (value === 'fully_refunded') {
    return 'fully_refunded';
  }
  return 'completed';
}

export function saleStatusCanReturn(status: SaleStatus): boolean {
  return status !== 'fully_refunded';
}

export interface Sale {
  id: number;
  receipt_no: string;
  shift_id: number;
  cashier_id: number;
  cashier_name: string;
  subtotal_minor: number;
  discount_total_minor: number;
  tax_total_minor: number;
  total_minor: number;
  offer_discount_minor: number;
  offer_note: string | null;
  offered_by_user_id: number | null;
  payment_method: PaymentMethod;
  cash_received_minor: number | null;
  change_minor: number | null;
  status: SaleStatus;
  return_window_days: number;
  return_deadline_at: number | null;
  tax_rate_bps: number;
  tax_inclusive: boolean;
  created_at: number;
}

/** Merchandise total before product discounts, for display only. */
export function saleGrossSubtotalMinor(sale: Sale): number {
  return Number(
    saturatingAddI64(toBigInt(sale.subtotal_minor), toBigInt(sale.discount_total_minor)),
  );
}

export interface SaleItem {
  id: number;
  sale_id: number;
  /** Live product link. NULL after a hard delete; original identity remains. */
  product_id: number | null;
  original_product_id: number;
  name_snapshot: string;
  sku_snapshot: string;
  unit_snapshot: string;
  unit_price_minor: number;
  discount_minor: number;
  quantity: number;
  tax_minor: number;
  final_amount_minor: number;
  offer_allocated_minor: number;
  cost_snapshot_minor: number;
  refunded_quantity: number;
  refunded_amount_minor: number;
}

export function saleItemRemainingQuantity(item: SaleItem): number {
  return Math.max(item.quantity - item.refunded_quantity, 0);
}

export function saleItemRemainingAmountMinor(item: SaleItem): number {
  return Math.max(
    item.final_amount_minor - item.offer_allocated_minor - item.refunded_amount_minor,
    0,
  );
}

export interface SaleDetail {
  sale: Sale;
  items: SaleItem[];
  debt: DebtSummary | null;
}

export interface CreditSaleRequest {
  customer_id: number | null;
  system_user_id: number | null;
  new_customer_name: string | null;
  deposit_amount_minor: number;
  deposit_method: PaymentMethod | null;
  cash_received_minor: number | null;
  due_at: number | null;
  note: string | null;
  client_operation_id: string;
}

/** Inputs from the UI. Totals are always recalculated by the service. */
export interface CheckoutRequest {
  cart: Cart;
  payment_method: PaymentMethod;
  cash_received_minor: number | null;
  credit: CreditSaleRequest | null;
  offer_discount_minor: number;
  offer_note: string | null;
}

export type CartNoticeKind = 'removed' | 'quantity_reduced' | 'price_changed';

export interface CartNotice {
  product_name: string;
  kind: CartNoticeKind;
  old_value: number;
  new_value: number;
}

export interface CartValidation {
  cart: Cart;
  notices: CartNotice[];
}

export interface SaleFilter {
  from: number | null;
  to: number | null;
  cashier_id: number | null;
  shift_id: number | null;
  payment: PaymentMethod | null;
  status: SaleStatus | null;
  query: string | null;
  /** Restrict to sales that are not fully refunded (refundable). */
  refundable_only: boolean;
  limit: number;
}

export function saleFilterDefault(): SaleFilter {
  return {
    from: null,
    to: null,
    cashier_id: null,
    shift_id: null,
    payment: null,
    status: null,
    query: null,
    refundable_only: false,
    limit: 0,
  };
}
