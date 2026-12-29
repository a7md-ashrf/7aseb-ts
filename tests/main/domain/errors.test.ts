import { describe, expect, it } from 'vitest';
import {
  AppError,
  appErrorFromSqliteMessage,
  errDetail,
  toAppError,
} from '../../../src/shared/domain/errors';

describe('domain/errors (port of domain/errors.rs)', () => {
  it('builds errors with stable keys and detail', () => {
    const simple = AppError.new('error.database');
    expect(simple.key).toBe('error.database');
    expect(simple.detail).toBeNull();
    expect(simple.logDetail()).toBe('error.database');

    const detailed = errDetail('error.database', 'boom');
    expect(detailed.logDetail()).toBe('error.database (boom)');
    expect(detailed.message).toBe('error.database: boom');
    expect(detailed.toPayload()).toEqual({ key: 'error.database', detail: 'boom' });
  });

  it('maps SQLite constraint and trigger messages to stable keys', () => {
    expect(appErrorFromSqliteMessage('UNIQUE constraint failed: users.username')).toMatchObject({
      key: 'error.username_taken',
    });
    expect(appErrorFromSqliteMessage('UNIQUE constraint failed: products.sku')).toMatchObject({
      key: 'error.sku_taken',
    });
    expect(appErrorFromSqliteMessage('UNIQUE constraint failed: products.barcode')).toMatchObject({
      key: 'error.barcode_taken',
    });
    expect(appErrorFromSqliteMessage('UNIQUE constraint failed: categories.name')).toMatchObject({
      key: 'error.category_exists',
    });
    expect(appErrorFromSqliteMessage('category exists')).toMatchObject({
      key: 'error.category_exists',
    });
    expect(appErrorFromSqliteMessage('last admin')).toMatchObject({ key: 'error.last_admin' });
    expect(appErrorFromSqliteMessage('stock key exhausted')).toMatchObject({
      key: 'error.stock_key_used',
    });
    expect(appErrorFromSqliteMessage('sale product missing')).toMatchObject({
      key: 'error.product_missing',
    });
    expect(appErrorFromSqliteMessage('stock product missing')).toMatchObject({
      key: 'error.product_missing',
    });
    expect(appErrorFromSqliteMessage('invalid shift bounds')).toMatchObject({
      key: 'error.shift_invalid',
    });
    expect(appErrorFromSqliteMessage('product delete forbidden')).toMatchObject({
      key: 'error.product_delete_forbidden',
    });
    expect(appErrorFromSqliteMessage('category delete forbidden')).toMatchObject({
      key: 'error.category_delete_forbidden',
    });
    expect(appErrorFromSqliteMessage('product name must not be empty')).toMatchObject({
      key: 'error.product_name_required',
    });
    expect(appErrorFromSqliteMessage('refunds must not decrease')).toMatchObject({
      key: 'error.refunds_nondecreasing',
    });
    expect(appErrorFromSqliteMessage('refund exceeds sale line')).toMatchObject({
      key: 'error.refund_exceeds',
    });
    expect(appErrorFromSqliteMessage('return exceeds remaining sale line')).toMatchObject({
      key: 'error.return_exceeds',
    });
    expect(appErrorFromSqliteMessage('invalid receipt sequence')).toMatchObject({
      key: 'error.invalid_receipt_sequence',
    });
    expect(appErrorFromSqliteMessage('sku and barcode must not be empty')).toMatchObject({
      key: 'error.sku_barcode_required',
    });
    expect(appErrorFromSqliteMessage('integer overflow')).toMatchObject({
      key: 'error.numeric_overflow',
    });
    expect(appErrorFromSqliteMessage('something else')).toMatchObject({
      key: 'error.database',
      detail: 'something else',
    });
  });

  it('normalizes thrown values to AppError', () => {
    const original = errDetail('error.io', 'disk full');
    expect(toAppError(original)).toBe(original);
    expect(toAppError({ key: 'error.database', detail: 'from main' })).toMatchObject({
      key: 'error.database',
      detail: 'from main',
    });
    expect(toAppError(new Error('kaboom'))).toMatchObject({
      key: 'unexpected_error',
      detail: 'kaboom',
    });
    expect(toAppError('raw')).toMatchObject({
      key: 'unexpected_error',
      detail: 'raw',
    });
  });
});
