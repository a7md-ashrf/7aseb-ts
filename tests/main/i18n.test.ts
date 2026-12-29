import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  OUTPUT_PATH,
  RUST_I18N_PATH,
  generateI18nModule,
  readRustI18n,
} from '../../scripts/sync-i18n.mjs';
import {
  AR,
  EN,
  languageCode,
  languageDirection,
  languageFromCode,
  movementKey,
  saleStatusKey,
  t,
} from '../../src/shared/i18n';

// The sibling Rust repository exists on the developer machine but not in CI.
const rustSourceAvailable = fs.existsSync(RUST_I18N_PATH);

describe('i18n (port of src/i18n/mod.rs)', () => {
  it('generated module on disk matches the generator output', () => {
    const expected = generateI18nModule({
      ar: new Map(Object.entries(AR)),
      en: new Map(Object.entries(EN)),
    });
    expect(fs.readFileSync(OUTPUT_PATH, 'utf8')).toBe(expected);
  });

  it('has matching AR/EN key sets with 683 non-empty keys each', () => {
    const arKeys = Object.keys(AR);
    const enKeys = Object.keys(EN);
    expect(arKeys).toHaveLength(683);
    expect(enKeys).toHaveLength(683);
    expect(new Set(arKeys)).toEqual(new Set(enKeys));
    for (const key of arKeys) {
      expect(AR[key], `AR ${key}`).not.toBe('');
      expect(EN[key], `EN ${key}`).not.toBe('');
    }
  });

  it.skipIf(!rustSourceAvailable)('generated tables match the Rust source exactly', () => {
    const rust = readRustI18n();
    expect(rust.ar.size).toBe(683);
    expect(rust.en.size).toBe(683);
    expect(AR).toEqual(Object.fromEntries(rust.ar));
    expect(EN).toEqual(Object.fromEntries(rust.en));
  });

  it('translates known keys and falls back to the key', () => {
    expect(t('ar', 'app_name')).toBe('حاسب');
    expect(t('en', 'app_name')).toBe('7aseb');
    expect(t('ar', 'not_a_real_key')).toBe('not_a_real_key');
    expect(t('en', 'not_a_real_key')).toBe('not_a_real_key');
    expect(t('ar', '')).toBe('');
  });

  it('covers the key list asserted by the Rust test', () => {
    const keys = [
      'login_title',
      'auth_point_sell',
      'partial_refund',
      'change_password_title',
      'unexpected_error',
      'restart_now',
      'restore_requires_restart',
      'rebuild_search_index',
      'error.password_same_as_old',
      'error.category_inactive',
      'payment_method',
      'error.shift_not_open',
      'error.sale_not_found',
      'error.total_positive',
      'error.numeric_overflow',
      'tax_rate',
      'auth_events',
    ];
    for (const key of keys) {
      for (const lang of ['ar', 'en'] as const) {
        const value = t(lang, key);
        expect(value, `${key} (${lang})`).not.toBe('');
        expect(value, `${key} (${lang})`).not.toBe(key);
      }
    }
  });

  it('maps language codes and directions', () => {
    expect(languageFromCode('en')).toBe('en');
    expect(languageFromCode('EN')).toBe('en');
    expect(languageFromCode('ar')).toBe('ar');
    expect(languageFromCode('')).toBe('ar');
    expect(languageCode('ar')).toBe('ar');
    expect(languageDirection('ar')).toBe('rtl');
    expect(languageDirection('en')).toBe('ltr');
  });

  it('builds sale status and movement label keys', () => {
    expect(saleStatusKey('completed')).toBe('sale_status.completed');
    expect(saleStatusKey('partially_refunded')).toBe('sale_status.partially_refunded');
    expect(saleStatusKey('fully_refunded')).toBe('sale_status.fully_refunded');
    expect(movementKey('sale')).toBe('movement.sale');
    expect(movementKey('deletion')).toBe('movement.deletion');
  });
});
