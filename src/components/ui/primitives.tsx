import React, { useEffect } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '../../lib/utils';

/* ── Accessible Modal / Dialog ─────────────────────────────────────────────── */
export function KhimeModal({
  open,
  title,
  subtitle,
  onClose,
  children,
  maxWidthClass = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[var(--kh-z-modal)] flex items-center justify-center bg-[var(--kh-bg-overlay)] backdrop-blur-sm p-4"
      onClick={onClose}
      dir="rtl"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'w-full rounded-2xl border border-[var(--kh-border-default)] bg-[var(--kh-bg-elevated)] shadow-2xl overflow-hidden',
          maxWidthClass,
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--kh-border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[var(--kh-text-primary)]">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-xs text-[var(--kh-text-secondary)]">{subtitle}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="inline-flex h-10 w-10 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[var(--kh-text-secondary)] hover:bg-[var(--kh-bg-surface)] hover:text-[var(--kh-text-primary)] transition-colors"
          >
            <X size={18} />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

/* ── Quiet Inline Alert ────────────────────────────────────────────────────── */
export function KhimeAlert({
  tone = 'info',
  children,
  className,
}: {
  tone?: 'info' | 'success' | 'warning' | 'error';
  children: React.ReactNode;
  className?: string;
}) {
  const styles =
    tone === 'success'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
      : tone === 'warning'
        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
        : tone === 'error'
          ? 'border-red-500/30 bg-red-500/10 text-red-200'
          : 'border-sky-500/30 bg-sky-500/10 text-sky-200';
  const Icon =
    tone === 'success' ? CheckCircle2 : tone === 'warning' ? AlertTriangle : tone === 'error' ? AlertCircle : Info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed', styles, className)}
    >
      <Icon size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/* ── Empty State ───────────────────────────────────────────────────────────── */
export function KhimeEmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] px-6 py-12 text-center">
      {icon ? <div className="mb-3 text-[var(--kh-text-muted)]">{icon}</div> : null}
      <p className="text-sm font-bold text-[var(--kh-text-primary)]">{title}</p>
      {description ? <p className="mt-1.5 max-w-sm text-xs text-[var(--kh-text-secondary)] leading-relaxed">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

/* ── Error State ───────────────────────────────────────────────────────────── */
export function KhimeErrorState({
  title = 'بارگذاری با خطا مواجه شد',
  description,
  onRetry,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-red-500/25 bg-red-500/5 px-6 py-10 text-center" role="alert">
      <AlertCircle size={24} className="mb-2 text-red-400" aria-hidden="true" />
      <p className="text-sm font-bold text-red-200">{title}</p>
      {description ? <p className="mt-1 text-xs text-red-200/80">{description}</p> : null}
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 min-h-[40px] rounded-lg border border-red-400/35 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-100 hover:bg-red-500/20 transition-colors"
        >
          تلاش مجدد
        </button>
      ) : null}
    </div>
  );
}

/* ── Accessible Switch ─────────────────────────────────────────────────────── */
export function KhimeSwitch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-[var(--kh-accent)]' : 'bg-[var(--kh-bg-hover)]',
      )}
    >
      <span
        className={cn(
          'pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform duration-150',
          checked ? '-translate-x-5' : '-translate-x-1',
        )}
      />
    </button>
  );
}

/* ── Interactive Tabs ──────────────────────────────────────────────────────── */
export function KhimeTabs<T extends string>({
  tabs,
  value,
  onChange,
  ariaLabel,
}: {
  tabs: Array<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--kh-bg-surface)] p-1 border border-[var(--kh-border-subtle)]"
    >
      {tabs.map((tab) => {
        const active = value === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={cn(
              'whitespace-nowrap rounded-md px-3 py-1.5 min-h-[36px] text-xs font-semibold transition-colors duration-150',
              active
                ? 'bg-[var(--kh-bg-elevated)] text-[var(--kh-text-primary)] shadow-sm'
                : 'text-[var(--kh-text-secondary)] hover:text-[var(--kh-text-primary)]',
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/* ── Pagination ────────────────────────────────────────────────────────────── */
export function KhimePagination({
  page,
  totalPages,
  onChange,
}: {
  page: number;
  totalPages: number;
  onChange: (nextPage: number) => void;
}) {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between gap-3 pt-3 text-xs text-[var(--kh-text-secondary)]">
      <span className="kh-num">
        صفحه {page.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onChange(Math.max(1, page - 1))}
          className="min-h-[38px] rounded-lg border border-[var(--kh-border-default)] px-3 py-1.5 font-semibold text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-surface)] disabled:opacity-40"
        >
          قبلی
        </button>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onChange(Math.min(totalPages, page + 1))}
          className="min-h-[38px] rounded-lg border border-[var(--kh-border-default)] px-3 py-1.5 font-semibold text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-surface)] disabled:opacity-40"
        >
          بعدی
        </button>
      </div>
    </div>
  );
}
