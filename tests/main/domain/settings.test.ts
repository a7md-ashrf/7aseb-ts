import { describe, expect, it } from 'vitest';
import {
  returnPolicyFor,
  settingsAsMap,
  settingsDefault,
  settingsFromMap,
  settingsTaxConfig,
} from '../../../src/shared/domain/settings';

describe('domain/settings (port of domain/settings.rs)', () => {
  it('defaults are typed', () => {
    const settings = settingsDefault();
    expect(settings.language).toBe('ar');
    expect(settings.return_window_days).toBe(3);
    expect(settings.tax_rate_bps).toBe(1400);
    expect(settings.tax_enabled).toBe(false);
    expect(settings.tax_inclusive).toBe(true);
    expect(settings.currency_symbol).toBe('ج.م');
    expect(settings.receipt_width_mm).toBe(80);
    expect(settings.backup_retention).toBe(14);
  });

  it('round trips through map', () => {
    const settings = {
      ...settingsDefault(),
      return_window_days: 7,
      tax_enabled: true,
      receipt_prefix: 'POS',
    };
    const map = settingsAsMap(settings);
    const parsed = settingsFromMap(map);
    expect(parsed).toEqual(settings);
    expect(parsed.return_window_days).toBe(7);
    expect(parsed.tax_enabled).toBe(true);
  });

  it('clamps and normalizes out-of-range values like the Rust loader', () => {
    const map = new Map<string, string>([
      ['return_window_days', '9999'],
      ['auto_lock_minutes', '-5'],
      ['tax_rate_bps', '1430'],
      ['receipt_width_mm', '10'],
      ['backup_retention', '0'],
    ]);
    const settings = settingsFromMap(map);
    expect(settings.return_window_days).toBe(3650);
    expect(settings.auto_lock_minutes).toBe(0);
    expect(settings.tax_rate_bps).toBe(1400);
    expect(settings.receipt_width_mm).toBe(58);
    expect(settings.backup_retention).toBe(1);
  });

  it('exposes a tax config view', () => {
    const settings = {
      ...settingsDefault(),
      tax_enabled: true,
      tax_rate_bps: 1400,
      tax_inclusive: false,
    };
    expect(settingsTaxConfig(settings)).toEqual({
      enabled: true,
      rate_bps: 1400,
      inclusive: false,
    });
  });

  it('uses custom return policy text or a localized default', () => {
    const settings = settingsDefault();
    expect(returnPolicyFor(settings, 3, 'ar')).toBe(
      'يمكن الإرجاع خلال 3 يوم من تاريخ الشراء بفاتورة أصلية.',
    );
    expect(returnPolicyFor(settings, 3, 'en')).toBe(
      'Returns accepted within 3 days of purchase with the original receipt.',
    );
    const custom = { ...settings, return_policy_text: '  سياسة مخصصة  ' };
    expect(returnPolicyFor(custom, 3, 'en')).toBe('سياسة مخصصة');
  });
});
