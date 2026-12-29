/**
 * Port of 7aseb-rs/src/domain/errors.rs
 *
 * A user-facing error with a stable i18n key and optional technical detail.
 */
export interface AppErrorPayload {
  key: string;
  detail: string | null;
}

export class AppError extends Error {
  readonly key: string;
  readonly detail: string | null;

  constructor(key: string, detail: string | null = null) {
    super(detail ? `${key}: ${detail}` : key);
    this.name = 'AppError';
    this.key = key;
    this.detail = detail;
  }

  static new(key: string): AppError {
    return new AppError(key);
  }

  static withDetail(key: string, detail: string): AppError {
    return new AppError(key, detail);
  }

  /** Technical detail for logs, never shown as the primary message. */
  logDetail(): string {
    return this.detail ? `${this.key} (${this.detail})` : this.key;
  }

  toPayload(): AppErrorPayload {
    return { key: this.key, detail: this.detail };
  }
}

export function errDetail(key: string, detail: string): AppError {
  return AppError.withDetail(key, detail);
}

/**
 * Port of `impl From<rusqlite::Error> for AppError`.
 *
 * `node:sqlite` surfaces the same SQLite message text as rusqlite, so the
 * same substrings are matched and mapped to the same stable i18n keys.
 */
export function appErrorFromSqliteMessage(message: string): AppError {
  if (message.includes('UNIQUE constraint failed: users.username')) {
    return AppError.withDetail('error.username_taken', message);
  }
  if (message.includes('UNIQUE constraint failed: products.sku')) {
    return AppError.withDetail('error.sku_taken', message);
  }
  if (message.includes('UNIQUE constraint failed: products.barcode')) {
    return AppError.withDetail('error.barcode_taken', message);
  }
  if (message.includes('UNIQUE constraint failed: categories.name')) {
    return AppError.withDetail('error.category_exists', message);
  }
  // Trigger-aborted category duplicate (0005 duplicate triggers).
  if (message.includes('category exists')) {
    return AppError.withDetail('error.category_exists', message);
  }
  // Map schema trigger aborts to stable keys (AUD-12 / 0005 / 0006).
  const triggerMappings: ReadonlyArray<readonly [string, string]> = [
    ['last admin', 'error.last_admin'],
    ['stock key exhausted', 'error.stock_key_used'],
    ['sale product missing', 'error.product_missing'],
    ['stock product missing', 'error.product_missing'],
    ['invalid shift bounds', 'error.shift_invalid'],
    ['product delete forbidden', 'error.product_delete_forbidden'],
    ['category delete forbidden', 'error.category_delete_forbidden'],
    ['product name must not be empty', 'error.product_name_required'],
    ['refunds must not decrease', 'error.refunds_nondecreasing'],
    ['refund exceeds sale line', 'error.refund_exceeds'],
    ['return exceeds remaining sale line', 'error.return_exceeds'],
    ['invalid receipt sequence', 'error.invalid_receipt_sequence'],
    ['sku and barcode must not be empty', 'error.sku_barcode_required'],
  ];
  for (const [needle, key] of triggerMappings) {
    if (message.includes(needle)) {
      return AppError.withDetail(key, message);
    }
  }
  // SQLite raises "integer overflow" for SUM/integer arithmetic overflow;
  // surface it as a numeric-overflow error, not generic `error.database`.
  if (message.includes('integer overflow')) {
    return AppError.withDetail('error.numeric_overflow', message);
  }
  return AppError.withDetail('error.database', message);
}

/** Normalize any thrown value into an AppError at the IPC boundary. */
export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }
  if (
    error &&
    typeof error === 'object' &&
    'key' in error &&
    typeof (error as { key: unknown }).key === 'string'
  ) {
    const candidate = error as { key: string; detail?: unknown };
    const detail = typeof candidate.detail === 'string' ? candidate.detail : null;
    return new AppError(candidate.key, detail);
  }
  if (error instanceof Error) {
    return AppError.withDetail('unexpected_error', error.message);
  }
  return AppError.withDetail('unexpected_error', String(error));
}
