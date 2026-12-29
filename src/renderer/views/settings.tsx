/**
 * Port of 7aseb-rs/src/views/settings.rs
 */
import { useState } from 'react';
import { toAppError } from '@shared/domain/errors';
import type { Settings } from '@shared/domain/settings';
import { parseUserInt } from '@shared/domain/text';
import { languageCode, languageFromCode } from '@shared/i18n';
import { invoke } from '../api';
import { useAppState } from '../app/state';
import { FieldError, PageHeader, SectionCard } from '../components/ui';

export interface Draft {
  store_name: string;
  store_address: string;
  store_phone: string;
  tax_number: string;
  receipt_prefix: string;
  receipt_width: string;
  receipt_header: string;
  receipt_footer: string;
  receipt_print_automatically: boolean;
  return_window_days: string;
  return_policy_text: string;
  auto_lock_minutes: string;
  tax_enabled: boolean;
  tax_rate: string;
  tax_inclusive: boolean;
  cash_drawer_enabled: boolean;
  backup_dir: string;
  backup_retention: string;
  auto_backup_daily: boolean;
}

export function draftFromSettings(settings: Settings): Draft {
  return {
    store_name: settings.store_name,
    store_address: settings.store_address,
    store_phone: settings.store_phone,
    tax_number: settings.tax_number,
    receipt_prefix: settings.receipt_prefix,
    receipt_width: String(settings.receipt_width_mm),
    receipt_header: settings.receipt_header,
    receipt_footer: settings.receipt_footer,
    receipt_print_automatically: settings.receipt_print_automatically,
    return_window_days: String(settings.return_window_days),
    return_policy_text: settings.return_policy_text,
    auto_lock_minutes: String(settings.auto_lock_minutes),
    tax_enabled: settings.tax_enabled,
    tax_rate: String(Math.trunc(settings.tax_rate_bps / 100)),
    tax_inclusive: settings.tax_inclusive,
    cash_drawer_enabled: settings.cash_drawer_enabled,
    backup_dir: settings.backup_dir,
    backup_retention: String(settings.backup_retention),
    auto_backup_daily: settings.auto_backup_daily,
  };
}

function parseDraftInt(value: string, key: string): number {
  const parsed = parseUserInt(value);
  if (parsed === null) {
    throw new Error(key);
  }
  return parsed;
}

/**
 * Apply the form draft onto the latest settings snapshot (not the one captured
 * when the page mounted), so an external language change is preserved.
 */
export function draftApply(draft: Draft, base: Settings): Settings {
  const next: Settings = { ...base };
  next.store_name = draft.store_name.trim();
  next.store_address = draft.store_address.trim();
  next.store_phone = draft.store_phone.trim();
  next.tax_number = draft.tax_number.trim();
  next.receipt_prefix = draft.receipt_prefix.trim();
  next.receipt_width_mm = parseDraftInt(draft.receipt_width, 'error.receipt_width');
  next.receipt_header = draft.receipt_header.trim();
  next.receipt_footer = draft.receipt_footer.trim();
  next.receipt_print_automatically = draft.receipt_print_automatically;
  next.return_window_days = parseDraftInt(draft.return_window_days, 'error.return_window');
  next.return_policy_text = draft.return_policy_text.trim();
  next.auto_lock_minutes = parseDraftInt(draft.auto_lock_minutes, 'error.auto_lock');
  next.tax_enabled = draft.tax_enabled;
  const taxPercent = parseDraftInt(draft.tax_rate, 'error.tax_rate');
  if (taxPercent < 0 || taxPercent > 100) {
    throw new Error('error.tax_rate');
  }
  next.tax_rate_bps = taxPercent * 100;
  next.tax_inclusive = draft.tax_inclusive;
  next.cash_drawer_enabled = draft.cash_drawer_enabled;
  next.backup_dir = draft.backup_dir.trim();
  next.backup_retention = parseDraftInt(draft.backup_retention, 'error.backup_retention');
  next.auto_backup_daily = draft.auto_backup_daily;
  return next;
}

export function SettingsPage() {
  const state = useAppState();
  const tr = state.tr;
  const lang = state.lang();
  const [draft, setDraft] = useState<Draft>(() => draftFromSettings(state.settings));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const updateDraft = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((previous) => ({ ...previous, [key]: value }));
  };

  const save = async () => {
    if (busy) {
      return;
    }
    const actor = state.actor();
    if (!actor) {
      return;
    }
    setError(null);
    let next: Settings;
    try {
      next = draftApply(draft, state.settings);
    } catch (failure) {
      setError(tr(failure instanceof Error ? failure.message : String(failure)));
      return;
    }
    setBusy(true);
    try {
      const saved = await invoke('settings.update', { actor, settings: next });
      setBusy(false);
      state.set_settings(saved);
      await state.reloadSettings();
      state.ok('settings_saved');
    } catch (failure) {
      setBusy(false);
      setError(tr(toAppError(failure).key));
    }
  };

  return (
    <div className="page-stack">
      <PageHeader title={tr('nav.settings')} subtitle={tr('settings_hint')} />

      <FieldError message={error} />

      <div className="settings-grid">
        <SectionCard title={tr('general')}>
          <div className="form-grid">
            <label className="field">
              <span>{tr('store_name')}</span>
              <input
                type="text"
                value={draft.store_name}
                onChange={(event) => updateDraft('store_name', event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('store_phone')}</span>
              <input
                type="text"
                dir="ltr"
                value={draft.store_phone}
                onChange={(event) => updateDraft('store_phone', event.target.value)}
              />
            </label>
            <label className="field span-2">
              <span>{tr('store_address')}</span>
              <input
                type="text"
                value={draft.store_address}
                onChange={(event) => updateDraft('store_address', event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('tax_number')}</span>
              <input
                type="text"
                dir="ltr"
                value={draft.tax_number}
                onChange={(event) => updateDraft('tax_number', event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('language')}</span>
              <select
                value={languageCode(lang)}
                onChange={(event) => {
                  void state.setLanguage(languageFromCode(event.target.value));
                }}
              >
                <option value="ar">العربية</option>
                <option value="en">English</option>
              </select>
            </label>
          </div>
        </SectionCard>

        <SectionCard title={tr('receipt_settings')}>
          <div className="form-grid">
            <label className="field">
              <span>{tr('receipt_prefix')}</span>
              <input
                type="text"
                dir="ltr"
                value={draft.receipt_prefix}
                onChange={(event) => updateDraft('receipt_prefix', event.target.value)}
              />
            </label>
            <label className="field">
              <span>{tr('receipt_width')}</span>
              <select
                value={draft.receipt_width}
                onChange={(event) => updateDraft('receipt_width', event.target.value)}
              >
                <option value="58">58 mm</option>
                <option value="80">80 mm</option>
              </select>
            </label>
            <label className="field span-2">
              <span>{tr('receipt_header')}</span>
              <textarea
                rows={2}
                value={draft.receipt_header}
                onChange={(event) => updateDraft('receipt_header', event.target.value)}
              />
            </label>
            <label className="field span-2">
              <span>{tr('receipt_footer')}</span>
              <textarea
                rows={2}
                value={draft.receipt_footer}
                onChange={(event) => updateDraft('receipt_footer', event.target.value)}
              />
            </label>
            <label className="check-row span-2">
              <input
                type="checkbox"
                checked={draft.receipt_print_automatically}
                onChange={(event) =>
                  updateDraft('receipt_print_automatically', event.target.checked)
                }
              />
              <span>{tr('receipt_print_automatically')}</span>
            </label>
          </div>
        </SectionCard>

        <SectionCard title={tr('returns_settings')}>
          <div className="form-grid">
            <label className="field">
              <span>{tr('return_window_days')}</span>
              <input
                type="number"
                min="0"
                max="3650"
                dir="ltr"
                value={draft.return_window_days}
                onChange={(event) => updateDraft('return_window_days', event.target.value)}
              />
            </label>
            <label className="field span-2">
              <span>{tr('return_policy')}</span>
              <textarea
                rows={2}
                value={draft.return_policy_text}
                onChange={(event) => updateDraft('return_policy_text', event.target.value)}
              />
            </label>
          </div>
        </SectionCard>

        <SectionCard title={tr('security')} subtitle={tr('security_hint')}>
          <div className="form-grid">
            <label className="field">
              <span>{tr('auto_lock_minutes')}</span>
              <input
                type="number"
                min="0"
                max="240"
                dir="ltr"
                value={draft.auto_lock_minutes}
                onChange={(event) => updateDraft('auto_lock_minutes', event.target.value)}
              />
            </label>
          </div>
        </SectionCard>

        <SectionCard title={tr('tax_settings')}>
          <div className="form-grid">
            <label className="check-row span-2">
              <input
                type="checkbox"
                checked={draft.tax_enabled}
                onChange={(event) => updateDraft('tax_enabled', event.target.checked)}
              />
              <span>{tr('tax_enabled')}</span>
            </label>
            <label className="field">
              <span>{tr('tax_rate')}</span>
              <input
                type="text"
                inputMode="numeric"
                dir="ltr"
                value={draft.tax_rate}
                onChange={(event) => updateDraft('tax_rate', event.target.value)}
              />
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={draft.tax_inclusive}
                onChange={(event) => updateDraft('tax_inclusive', event.target.checked)}
              />
              <span>{tr('tax_inclusive')}</span>
            </label>
          </div>
        </SectionCard>

        <SectionCard title={tr('cash_drawer')}>
          <label className="check-row">
            <input
              type="checkbox"
              checked={draft.cash_drawer_enabled}
              onChange={(event) => updateDraft('cash_drawer_enabled', event.target.checked)}
            />
            <span>{tr('cash_drawer')}</span>
          </label>
          <p className="muted small">{tr('shift_open_hint')}</p>
        </SectionCard>

        <SectionCard title={tr('backups')}>
          <div className="form-grid">
            <label className="field span-2">
              <span>{tr('backup_dir')}</span>
              <input
                type="text"
                dir="ltr"
                value={draft.backup_dir}
                onChange={(event) => updateDraft('backup_dir', event.target.value)}
              />
              <span className="hint">{tr('backup_dir_warning')}</span>
            </label>
            <label className="field">
              <span>{tr('backup_retention')}</span>
              <input
                type="number"
                min="1"
                max="365"
                dir="ltr"
                value={draft.backup_retention}
                onChange={(event) => updateDraft('backup_retention', event.target.value)}
              />
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={draft.auto_backup_daily}
                onChange={(event) => updateDraft('auto_backup_daily', event.target.checked)}
              />
              <span>{tr('auto_backup_daily')}</span>
            </label>
          </div>
        </SectionCard>
      </div>

      <div className="form-actions sticky">
        <button
          className="btn btn-primary btn-lg"
          type="button"
          disabled={busy}
          onClick={() => void save()}
        >
          {busy ? tr('loading') : tr('save')}
        </button>
      </div>
    </div>
  );
}
