// @vitest-environment jsdom
import './setup';
import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { RecoveryCodeCard } from '../../src/renderer/views/auth';
import {
  AuthSplit,
  LockOverlay,
  RestartGate,
  authRouteTarget,
  type AuthRouteName,
} from '../../src/renderer/views/shell';
import {
  parseOptionalAmount,
  parseOptionalNonNegativeAmount,
} from '../../src/renderer/views/products';
import { draftApply, draftFromSettings } from '../../src/renderer/views/settings';
import { durationLabel } from '../../src/renderer/views/shift';
import { Icon } from '../../src/renderer/components/Icon';
import { settingsDefault } from '../../src/shared/domain/settings';
import { t } from '../../src/shared/i18n';
import { renderWithState } from './test-utils';

describe('views/auth (port of views/auth.rs tests)', () => {
  it('recovery code card renders one-time code with continue', () => {
    const { container } = renderWithState(
      <RecoveryCodeCard code="TEST-CODE-1234" onContinue={() => {}} />,
      { startup: { has_users: false } },
    );
    expect(screen.getByText('TEST-CODE-1234')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'متابعة' })).toBeInTheDocument();
    // `onContinue` wiring is not leaked into markup.
    expect(container.innerHTML).not.toContain('on_continue');
  });

  it('setup is not redirected while the recovery code is pending', () => {
    expect(authRouteTarget('setup', false, false, false)).toBeNull();
    expect(authRouteTarget('setup', true, false, false)).toBe('login');
  });
});

describe('views/shell (port of views/shell.rs + integration UI tests)', () => {
  it('renders auth split and lock overlay without untranslated keys or a logout loophole', () => {
    const { container } = renderWithState(
      <>
        <AuthSplit titleKey="login_title">
          <div>login form</div>
        </AuthSplit>
        <LockOverlay />
      </>,
      { startup: { has_users: true } },
    );

    expect(screen.getByTestId('auth-split-title')).toBeInTheDocument();
    expect(screen.getByTestId('lock-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('lock-unlock-btn')).toBeInTheDocument();
    expect(screen.getByText('login form')).toBeInTheDocument();

    // The lock screen must not offer an unauthenticated logout.
    const html = container.innerHTML;
    const lockSection = html.split('data-testid="lock-overlay"')[1];
    expect(lockSection).toBeDefined();
    expect(lockSection).not.toContain('logout');

    // No raw translation keys leaked into the markup.
    for (const key of [
      'login_title',
      'lock_title',
      'lock_hint',
      'unlock',
      'auth_point_sell',
      'partial_refund',
    ]) {
      expect(html).not.toContain(`>${key}<`);
    }
  });

  it('auth routes are canonical for every session stage', () => {
    // Fresh install: any auth route goes to setup unless already there.
    expect(authRouteTarget('login', false, false, false)).toBe('setup');
    expect(authRouteTarget('forgot', false, false, false)).toBe('setup');
    expect(authRouteTarget('setup', false, false, false)).toBeNull();
    // Setup done: setup/change-password go to login.
    expect(authRouteTarget('setup', true, false, false)).toBe('login');
    expect(authRouteTarget('change-password', true, false, false)).toBe('login');
    expect(authRouteTarget('login', true, false, false)).toBeNull();
    expect(authRouteTarget('forgot', true, false, false)).toBeNull();
    // Pending forced password change: everything goes to change-password.
    expect(authRouteTarget('login', true, false, true)).toBe('change-password');
    expect(authRouteTarget('change-password', true, false, true)).toBeNull();
    // Signed in: every auth route goes to the dashboard.
    for (const route of ['setup', 'login', 'forgot', 'change-password'] as AuthRouteName[]) {
      expect(authRouteTarget(route, true, true, false)).toBe('dashboard');
    }
  });

  it('restart gate replaces all routes after a restore', () => {
    renderWithState(
      <RestartGate>
        <div data-testid="protected-router-outlet" />
      </RestartGate>,
      { startup: { has_users: true }, overrides: { restart_required: true } },
    );

    expect(screen.getByTestId('restart-required')).toBeInTheDocument();
    expect(screen.queryByTestId('protected-router-outlet')).toBeNull();
    expect(screen.queryByText('restore_requires_restart')).toBeNull();
    expect(screen.getByRole('button', { name: t('ar', 'restart_now') })).toBeInTheDocument();
  });
});

describe('views/products (port of views/products.rs test)', () => {
  it('cost accepts zero and empty but discount requires a positive amount', () => {
    // Cost: "" -> null, "0" -> 0, "12" -> 1200; decimals are rejected.
    expect(parseOptionalNonNegativeAmount('')).toBeNull();
    expect(parseOptionalNonNegativeAmount('  ')).toBeNull();
    expect(parseOptionalNonNegativeAmount('0')).toBe(0);
    expect(() => parseOptionalNonNegativeAmount('0.00')).toThrow('error.invalid_amount');
    expect(parseOptionalNonNegativeAmount('12')).toBe(1200);
    expect(() => parseOptionalNonNegativeAmount('-1')).toThrow('error.invalid_amount');
    expect(() => parseOptionalNonNegativeAmount('abc')).toThrow('error.invalid_amount');

    // Discount: "" -> null, but zero/negative are rejected.
    expect(parseOptionalAmount('')).toBeNull();
    expect(parseOptionalAmount('12')).toBe(1200);
    expect(() => parseOptionalAmount('0')).toThrow('error.discount_invalid');
    expect(() => parseOptionalAmount('0.00')).toThrow('error.invalid_amount');
    expect(() => parseOptionalAmount('-1')).toThrow('error.invalid_amount');
    expect(() => parseOptionalAmount('abc')).toThrow('error.invalid_amount');
  });
});

describe('views/settings (port of views/settings.rs test)', () => {
  it('stale draft does not revert an external language change', () => {
    const current = { ...settingsDefault(), language: 'ar' };
    const draft = draftFromSettings(current);
    current.language = 'en';
    const saved = draftApply(draft, current);
    expect(saved.language).toBe('en');
  });

  it('rejects invalid drafts with stable error keys', () => {
    const base = settingsDefault();
    const draft = draftFromSettings(base);
    expect(() => draftApply({ ...draft, tax_rate: '101' }, base)).toThrow('error.tax_rate');
    expect(() => draftApply({ ...draft, tax_rate: '' }, base)).toThrow('error.tax_rate');
    expect(() => draftApply({ ...draft, return_window_days: '' }, base)).toThrow(
      'error.return_window',
    );
    expect(() => draftApply({ ...draft, backup_retention: 'abc' }, base)).toThrow(
      'error.backup_retention',
    );
    const applied = draftApply(
      { ...draft, tax_rate: '15', receipt_width: '58', store_name: '  متجر  ' },
      base,
    );
    expect(applied.tax_rate_bps).toBe(1500);
    expect(applied.receipt_width_mm).toBe(58);
    expect(applied.store_name).toBe('متجر');
  });
});

describe('views/shift (port of views/shift.rs test)', () => {
  it('duration is localized', () => {
    const started = 1_000_000;
    const ended = started + 125 * 60_000;
    expect(durationLabel(started, ended, 'en')).toBe('2h 5m');
    expect(durationLabel(started, ended, 'ar')).toBe('2س 5د');
    expect(durationLabel(started, started + 5 * 60_000, 'en')).toBe('5m');
    expect(durationLabel(started, started + 5 * 60_000, 'ar')).toBe('5د');
  });
});

describe('components/Icon (port of components/icon.rs)', () => {
  it('renders the icon asset, follows aliases and falls back to inbox', () => {
    const { container, rerender } = renderWithState(<Icon name="activity" size={20} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('class')).toBe('icon');
    expect(svg?.getAttribute('data-icon')).toBe('activity');
    expect(svg?.getAttribute('width')).toBe('20');
    expect(svg?.innerHTML).not.toBe('');
    expect(svg?.innerHTML).not.toContain('<svg');

    rerender(<Icon name="trash" className="extra" />);
    const aliased = container.querySelector('svg');
    expect(aliased?.getAttribute('class')).toBe('icon extra');
    expect(aliased?.getAttribute('data-icon')).toBe('trash');
    expect(aliased?.innerHTML).not.toBe('');

    rerender(<Icon name="does-not-exist" />);
    const fallback = container.querySelector('svg');
    expect(fallback?.getAttribute('data-icon')).toBe('does-not-exist');
    expect(fallback?.innerHTML).not.toBe('');
  });
});
