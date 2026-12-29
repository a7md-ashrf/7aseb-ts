/**
 * Port of 7aseb-rs/src/components/ui.rs
 */
import type { ReactNode } from 'react';
import { formatMinor } from '@shared/domain/money';
import { useAppState } from '../app/state';
import { Icon } from './Icon';

export { Icon };
export { TOAST_TTL_MS } from '../app/state';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string | null;
  actions?: ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        <h1>{title}</h1>
        {subtitle ? <p className="muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </header>
  );
}

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className ?? ''}`}>{children}</section>;
}

export function SectionCard({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string | null;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card section-card">
      <div className="section-card-head">
        <div>
          <h2>{title}</h2>
          {subtitle ? <p className="muted small">{subtitle}</p> : null}
        </div>
        {actions ? <div className="row gap-sm">{actions}</div> : null}
      </div>
      <div className="section-card-body">{children}</div>
    </section>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone,
  icon,
}: {
  label: string;
  value: string;
  hint?: string | null;
  tone?: string | null;
  icon?: string | null;
}) {
  const toneClass = tone ?? '';
  return (
    <div className={`stat-card ${toneClass}`}>
      <div className="stat-card-top">
        <span className="stat-label">{label}</span>
        {icon ? (
          <span className="stat-icon">
            <Icon name={icon} size={16} />
          </span>
        ) : null}
      </div>
      <div className="stat-value" dir="ltr">
        {value}
      </div>
      {hint ? <div className="stat-hint">{hint}</div> : null}
    </div>
  );
}

export function Badge({ label, tone }: { label: string; tone?: string | null }) {
  const className = `badge ${tone ?? 'neutral'}`;
  return <span className={className}>{label}</span>;
}

export function MoneyText({ minor, symbol }: { minor: number; symbol?: string | null }) {
  return (
    <span className="money">
      <span className="money-amount" dir="ltr">
        {formatMinor(minor)}
      </span>
      {symbol ? <span className="money-symbol">{symbol}</span> : null}
    </span>
  );
}

export function EmptyState({
  title,
  hint,
  icon,
}: {
  title: string;
  hint?: string | null;
  icon?: string | null;
}) {
  const iconName = icon ?? 'inbox';
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Icon name={iconName} size={24} />
      </div>
      <h3>{title}</h3>
      {hint ? <p className="muted">{hint}</p> : null}
    </div>
  );
}

export function Spinner({ label }: { label?: string | null }) {
  return (
    <div className="spinner-wrap">
      <span className="spinner" aria-hidden="true" />
      {label ? <span className="muted">{label}</span> : null}
    </div>
  );
}

export function Modal({
  title,
  onClose,
  wide,
  footer,
  children,
}: {
  title: string;
  onClose: () => void;
  wide?: boolean;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const className = wide ? 'modal wide' : 'modal';
  return (
    <div className="modal-backdrop" role="presentation" onClick={() => onClose()}>
      <div
        className={className}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" type="button" aria-label="close" onClick={() => onClose()}>
            <Icon name="x" size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const state = useAppState();
  const cancelLabel = state.tr('cancel');
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-ghost" type="button" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            className={danger ? 'btn btn-danger' : 'btn btn-primary'}
            type="button"
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p>{message}</p>
    </Modal>
  );
}

export function LanguageToggle({ compact }: { compact?: boolean }) {
  const state = useAppState();
  const current = state.lang();
  const className = compact ? 'lang-toggle compact' : 'lang-toggle';
  return (
    <div className={className} role="group" aria-label="language">
      <button
        className={current === 'ar' ? 'active' : ''}
        type="button"
        onClick={() => void state.setLanguage('ar')}
      >
        العربية
      </button>
      <button
        className={current === 'en' ? 'active' : ''}
        type="button"
        onClick={() => void state.setLanguage('en')}
      >
        English
      </button>
    </div>
  );
}

export function FieldError({ message }: { message?: string | null }) {
  if (!message) {
    return null;
  }
  return (
    <p className="field-error" role="alert">
      {message}
    </p>
  );
}

export const GITHUB_PROFILE_URL = 'https://www.github.com/a7md-ashrf/a7mdashrf.io';
export const GITHUB_PROFILE_LABEL = 'github.com/a7md-ashrf/a7mdashrf.io';

export function PosWatermark() {
  return (
    <a
      className="pos-watermark"
      href={GITHUB_PROFILE_URL}
      target="_blank"
      rel="noopener noreferrer"
      dir="ltr"
    >
      {GITHUB_PROFILE_LABEL}
    </a>
  );
}

export function ToastHost() {
  const state = useAppState();
  const toast = state.toast;
  if (!toast) {
    return null;
  }
  const tone = toast.kind === 'success' ? 'success' : 'error';
  const message = state.tr(toast.key);
  return (
    <div className="toast-host" aria-live="polite">
      <div className={`toast ${tone}`}>
        <span className="toast-dot" />
        <div className="toast-text">
          <strong>{message}</strong>
          {toast.detail ? <span className="toast-detail">{toast.detail}</span> : null}
        </div>
        <button
          className="icon-btn"
          type="button"
          aria-label="dismiss"
          onClick={() => state.set_toast(null)}
        >
          <Icon name="x" size={16} />
        </button>
      </div>
    </div>
  );
}
