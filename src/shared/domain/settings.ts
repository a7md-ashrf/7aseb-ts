/**
 * Port of 7aseb-rs/src/domain/settings.rs
 *
 * Typed application settings. Every field maps to a row in `settings`.
 */
import type { Language } from '../i18n';
import type { TaxConfig } from './sale';

export interface Settings {
  language: string;
  currency_code: string;
  currency_symbol: string;
  return_window_days: number;
  auto_lock_minutes: number;
  cash_drawer_enabled: boolean;
  tax_enabled: boolean;
  tax_rate_bps: number;
  tax_inclusive: boolean;
  receipt_prefix: string;
  receipt_width_mm: number;
  receipt_header: string;
  receipt_footer: string;
  return_policy_text: string;
  store_name: string;
  store_address: string;
  store_phone: string;
  tax_number: string;
  backup_dir: string;
  backup_retention: number;
  auto_backup_daily: boolean;
  receipt_print_automatically: boolean;
  low_stock_visible_on_dashboard: boolean;
}

export const DEFAULT_ROWS: ReadonlyArray<readonly [string, string]> = [
  ['language', 'ar'],
  ['currency_code', 'EGP'],
  ['currency_symbol', 'ج.م'],
  ['return_window_days', '3'],
  ['auto_lock_minutes', '5'],
  ['cash_drawer_enabled', '1'],
  ['tax_enabled', '0'],
  ['tax_rate_bps', '1400'],
  ['tax_inclusive', '1'],
  ['receipt_prefix', 'INV'],
  ['receipt_width_mm', '80'],
  ['receipt_header', ''],
  ['receipt_footer', ''],
  ['return_policy_text', ''],
  ['store_name', '7aseb'],
  ['store_address', ''],
  ['store_phone', ''],
  ['tax_number', ''],
  ['backup_dir', ''],
  ['backup_retention', '14'],
  ['auto_backup_daily', '1'],
  ['receipt_print_automatically', '0'],
  ['low_stock_visible_on_dashboard', '1'],
];

function parseBool(value: string, fallback: boolean): boolean {
  if (value === '1' || value === 'true') {
    return true;
  }
  if (value === '0' || value === 'false') {
    return false;
  }
  return fallback;
}

function parseI64(value: string, fallback: number): number {
  const trimmed = value.trim();
  if (!/^[+-]?[0-9]+$/.test(trimmed)) {
    return fallback;
  }
  try {
    const parsed = BigInt(trimmed);
    if (parsed > 9223372036854775807n || parsed < -9223372036854775808n) {
      return fallback;
    }
    return Number(parsed);
  } catch {
    return fallback;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function settingsDefault(): Settings {
  return settingsFromMap(new Map());
}

export function settingsFromMap(map: Map<string, string>): Settings {
  const get = (key: string): string | undefined => map.get(key);
  const value = (key: string): string => get(key) ?? '';
  const defaultValue = (key: string): string => {
    const row = DEFAULT_ROWS.find(([k]) => k === key);
    return row ? row[1] : '';
  };
  const withDefault = (key: string): string => {
    const existing = get(key);
    return existing !== undefined ? existing : defaultValue(key);
  };
  const int = (key: string): number => {
    const fallback = parseI64(defaultValue(key), 0);
    return parseI64(withDefault(key), fallback);
  };
  const boolean = (key: string): boolean => {
    const fallback = parseBool(defaultValue(key), false);
    return parseBool(withDefault(key), fallback);
  };

  const rawTaxRate = clamp(int('tax_rate_bps'), 0, 10000);
  const roundedTaxRate = clamp(Math.trunc((rawTaxRate + 50) / 100) * 100, 0, 10000);

  return {
    language: withDefault('language'),
    currency_code: withDefault('currency_code'),
    currency_symbol: withDefault('currency_symbol'),
    return_window_days: clamp(int('return_window_days'), 0, 3650),
    auto_lock_minutes: clamp(int('auto_lock_minutes'), 0, 240),
    cash_drawer_enabled: boolean('cash_drawer_enabled'),
    tax_enabled: boolean('tax_enabled'),
    tax_rate_bps: roundedTaxRate,
    tax_inclusive: boolean('tax_inclusive'),
    receipt_prefix: withDefault('receipt_prefix'),
    receipt_width_mm: clamp(int('receipt_width_mm'), 58, 120),
    receipt_header: value('receipt_header'),
    receipt_footer: value('receipt_footer'),
    return_policy_text: value('return_policy_text'),
    store_name: withDefault('store_name'),
    store_address: value('store_address'),
    store_phone: value('store_phone'),
    tax_number: value('tax_number'),
    backup_dir: value('backup_dir'),
    backup_retention: clamp(int('backup_retention'), 1, 365),
    auto_backup_daily: boolean('auto_backup_daily'),
    receipt_print_automatically: boolean('receipt_print_automatically'),
    low_stock_visible_on_dashboard: boolean('low_stock_visible_on_dashboard'),
  };
}

export function settingsTaxConfig(settings: Settings): TaxConfig {
  return {
    enabled: settings.tax_enabled,
    rate_bps: settings.tax_rate_bps,
    inclusive: settings.tax_inclusive,
  };
}

/**
 * Serialize settings as a key → string map, sorted by key to match the
 * BTreeMap iteration order used by the Rust implementation.
 */
export function settingsAsMap(settings: Settings): Map<string, string> {
  const entries: Array<[string, string]> = [
    ['language', settings.language],
    ['currency_code', settings.currency_code],
    ['currency_symbol', settings.currency_symbol],
    ['return_window_days', String(settings.return_window_days)],
    ['auto_lock_minutes', String(settings.auto_lock_minutes)],
    ['cash_drawer_enabled', boolStr(settings.cash_drawer_enabled)],
    ['tax_enabled', boolStr(settings.tax_enabled)],
    ['tax_rate_bps', String(settings.tax_rate_bps)],
    ['tax_inclusive', boolStr(settings.tax_inclusive)],
    ['receipt_prefix', settings.receipt_prefix],
    ['receipt_width_mm', String(settings.receipt_width_mm)],
    ['receipt_header', settings.receipt_header],
    ['receipt_footer', settings.receipt_footer],
    ['return_policy_text', settings.return_policy_text],
    ['store_name', settings.store_name],
    ['store_address', settings.store_address],
    ['store_phone', settings.store_phone],
    ['tax_number', settings.tax_number],
    ['backup_dir', settings.backup_dir],
    ['backup_retention', String(settings.backup_retention)],
    ['auto_backup_daily', boolStr(settings.auto_backup_daily)],
    ['receipt_print_automatically', boolStr(settings.receipt_print_automatically)],
    ['low_stock_visible_on_dashboard', boolStr(settings.low_stock_visible_on_dashboard)],
  ];
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return new Map(entries);
}

function boolStr(value: boolean): string {
  return value ? '1' : '0';
}

/**
 * Return policy text for a receipt: the custom text when set, otherwise a
 * localized default using the given (possibly snapshotted) window.
 */
export function returnPolicyFor(settings: Settings, windowDays: number, lang: Language): string {
  if (settings.return_policy_text.trim() !== '') {
    return settings.return_policy_text.trim();
  }
  if (lang === 'ar') {
    return `يمكن الإرجاع خلال ${windowDays} يوم من تاريخ الشراء بفاتورة أصلية.`;
  }
  return `Returns accepted within ${windowDays} days of purchase with the original receipt.`;
}
