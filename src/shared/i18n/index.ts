/**
 * Port of the language API in 7aseb-rs/src/i18n/mod.rs.
 */
import type { SaleStatus } from '../domain/sale';
import type { MovementType } from '../domain/stock';
import { AR, EN } from './messages.generated';

export type Language = 'ar' | 'en';

export function languageFromCode(code: string): Language {
  return code.toLowerCase() === 'en' ? 'en' : 'ar';
}

export function languageCode(lang: Language): 'ar' | 'en' {
  return lang;
}

export function languageDirection(lang: Language): 'rtl' | 'ltr' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

/** Translate a UI key. Unknown keys return the key so missing text is obvious. */
export function t(lang: Language, key: string): string {
  const table = lang === 'ar' ? AR : EN;
  const value = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : '';
  if (value === '' && key !== '') {
    return key;
  }
  return value;
}

export function saleStatusKey(status: SaleStatus): string {
  switch (status) {
    case 'partially_refunded':
      return 'sale_status.partially_refunded';
    case 'fully_refunded':
      return 'sale_status.fully_refunded';
    default:
      return 'sale_status.completed';
  }
}

export function movementKey(movement: MovementType): string {
  return `movement.${movement}`;
}

export { AR, EN };
