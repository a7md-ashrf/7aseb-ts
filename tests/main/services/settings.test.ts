import { describe, expect, it } from 'vitest';
import { settingsDefault } from '../../../src/shared/domain/settings';
import { validate } from '../../../src/main/services/settings';

describe('services/settings validate (port of services/settings.rs)', () => {
  it('accepts valid settings', () => {
    expect(() => validate(settingsDefault())).not.toThrow();
    expect(() =>
      validate({
        ...settingsDefault(),
        language: 'en',
        receipt_prefix: 'POS_1',
        receipt_width_mm: 58,
      }),
    ).not.toThrow();
    expect(() =>
      validate({ ...settingsDefault(), tax_enabled: true, tax_rate_bps: 1400 }),
    ).not.toThrow();
  });

  it('rejects out-of-range and malformed values with stable error keys', () => {
    const base = settingsDefault();
    const cases: Array<[typeof base, string]> = [
      [{ ...base, language: 'fr' }, 'error.language_invalid'],
      [{ ...base, return_window_days: 3651 }, 'error.return_window'],
      [{ ...base, return_window_days: -1 }, 'error.return_window'],
      [{ ...base, auto_lock_minutes: 241 }, 'error.auto_lock'],
      [{ ...base, tax_rate_bps: 1450 }, 'error.tax_rate'],
      [{ ...base, tax_rate_bps: 10001 }, 'error.tax_rate'],
      [{ ...base, tax_enabled: true, tax_rate_bps: 0 }, 'error.tax_rate'],
      [{ ...base, backup_retention: 0 }, 'error.backup_retention'],
      [{ ...base, backup_retention: 366 }, 'error.backup_retention'],
      [{ ...base, receipt_prefix: '   ' }, 'error.receipt_prefix'],
      [{ ...base, receipt_prefix: 'ret' }, 'error.receipt_prefix'],
      [{ ...base, receipt_prefix: 'INV-1' }, 'error.receipt_prefix'],
      [{ ...base, receipt_width_mm: 57 }, 'error.receipt_width'],
      [{ ...base, receipt_width_mm: 121 }, 'error.receipt_width'],
    ];
    for (const [settings, key] of cases) {
      expect(() => validate(settings)).toThrowError(expect.objectContaining({ key }));
    }
  });
});
