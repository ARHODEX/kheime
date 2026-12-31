import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, CornerDownLeft } from 'lucide-react';
import { getVisibleWorkspaces, type AdminTabId } from './adminNavConfig';

export const adminInputClass =
  'w-full min-h-[40px] rounded-[var(--kh-radius-md)] border border-[var(--kh-border-default)] bg-[var(--adm-bg-input)] px-3 py-2 text-[13px] text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] outline-none transition-colors focus:border-[var(--kh-accent)] focus:ring-1 focus:ring-[var(--kh-accent)]/40 disabled:cursor-not-allowed disabled:opacity-50';

export const adminSelectClass =
  'min-h-[40px] rounded-[var(--kh-radius-md)] border border-[var(--kh-border-default)] bg-[var(--adm-bg-input)] px-3 py-2 text-[13px] text-[var(--kh-text-primary)] outline-none transition-colors focus:border-[var(--kh-accent)] focus:ring-1 focus:ring-[var(--kh-accent)]/40 disabled:cursor-not-allowed disabled:opacity-50';

export const adminTextareaClass =
  'w-full rounded-[var(--kh-radius-md)] border border-[var(--kh-border-default)] bg-[var(--adm-bg-input)] px-3 py-2.5 text-[13px] text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] outline-none transition-colors focus:border-[var(--kh-accent)] focus:ring-1 focus:ring-[var(--kh-accent)]/40 disabled:cursor-not-allowed disabled:opacity-50';

export type AdminButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type AdminButtonSize = 'sm' | 'md';

export function AdminButton({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: AdminButtonVariant;
  size?: AdminButtonSize;
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-[var(--kh-radius-md)] font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--kh-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--adm-bg-canvas)]';
  const sizes: Record<AdminButtonSize, string> = {
    sm: 'min-h-[34px] px-3 py-1.5 text-xs',
    md: 'min-h-[40px] px-4 py-2 text-[13px]',
  };
  const variants: Record<AdminButtonVariant, string> = {
    primary: 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] hover:bg-[var(--kh-accent-hover)] font-bold',
    secondary:
      'border border-[var(--kh-border-default)] bg-[var(--adm-bg-surface-2)] text-[var(--kh-text-primary)] hover:bg-[var(--kh-bg-hover)] hover:border-[var(--kh-border-strong)]',
    ghost: 'text-[var(--kh-text-secondary)] hover:bg-white/[0.06] hover:text-[var(--kh-text-primary)]',
    danger:
      'border border-red-500/30 bg-red-500/10 text-red-300 hover:bg-red-500/20 hover:text-red-200',
  };
  return <button type={type} className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...props} />;
}

export type AdminHeaderSubTab = {
  id: string;
  label: string;
  count?: number;
  icon?: React.ReactNode;
};

export function AdminPageHeader({
  title,
  description,
  actions,
  meta,
  icon,
  subTabs,
  activeSubTab,
  onSubTabChange,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  meta?: React.ReactNode;
  icon?: React.ReactNode;
  subTabs?: AdminHeaderSubTab[];
  activeSubTab?: string;
  onSubTabChange?: (id: string) => void;
}) {
  return (
    <div className="rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] overflow-hidden">
      <div className="flex flex-col gap-3.5 px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          {icon ? (
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--kh-border-default)] bg-[var(--adm-bg-surface-2)] text-[var(--kh-accent-hover)]">
              {icon}
            </div>
          ) : null}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 className="text-base sm:text-lg font-bold tracking-tight text-[var(--kh-text-primary)] truncate">
                {title}
              </h2>
              {meta ? (
                <span className="text-xs text-[var(--kh-text-muted)] kh-num">{meta}</span>
              ) : null}
            </div>
            {description ? (
              <p className="mt-0.5 text-xs sm:text-[13px] leading-relaxed text-[var(--kh-text-secondary)] max-w-3xl">
                {description}
              </p>
            ) : null}
          </div>
        </div>
        {actions ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0 lg:justify-end">
            {actions}
          </div>
        ) : null}
      </div>
      {subTabs && subTabs.length > 0 && onSubTabChange ? (
        <div className="flex items-center gap-1 overflow-x-auto border-t border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/40 px-4 py-2 sm:px-5 custom-scrollbar">
          {subTabs.map((t) => {
            const active = activeSubTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSubTabChange(t.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)] ring-1 ring-inset ring-[var(--kh-border-accent)]'
                    : 'text-[var(--kh-text-secondary)] hover:bg-white/[0.04] hover:text-[var(--kh-text-primary)]'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
                {typeof t.count === 'number' ? (
                  <span className="text-[11px] opacity-75 kh-num">
                    ({t.count.toLocaleString('fa-IR')})
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function AdminSection({
  title,
  description,
  actions,
  children,
  noPadding = false,
  className = '',
}: {
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  noPadding?: boolean;
  className?: string;
}) {
  return (
    <section
      className={`rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] overflow-hidden ${className}`}
    >
      {title || actions ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--kh-border-subtle)] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            {title ? (
              <h3 className="text-sm font-bold text-[var(--kh-text-primary)]">{title}</h3>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-xs text-[var(--kh-text-muted)]">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex items-center gap-2 shrink-0">{actions}</div> : null}
        </header>
      ) : null}
      <div className={noPadding ? '' : 'p-4 sm:p-5'}>{children}</div>
    </section>
  );
}

export function AdminStatStrip({
  items,
  cols = 3,
}: {
  items: Array<{ label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'default' | 'accent' | 'warning' | 'danger' }>;
  cols?: 2 | 3 | 4;
}) {
  const gridCls =
    cols === 4
      ? 'grid-cols-2 lg:grid-cols-4'
      : cols === 2
        ? 'grid-cols-1 sm:grid-cols-2'
        : 'grid-cols-1 sm:grid-cols-3';
  const toneCls: Record<string, string> = {
    default: 'text-[var(--kh-text-primary)]',
    accent: 'text-[var(--kh-accent-hover)]',
    warning: 'text-amber-300',
    danger: 'text-red-300',
  };
  return (
    <div
      className={`grid ${gridCls} gap-px overflow-hidden rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-subtle)] bg-[var(--kh-border-subtle)]`}
    >
      {items.map((item, idx) => (
        <div key={`${item.label}-${idx}`} className="bg-[var(--adm-bg-surface)] px-4 py-4 sm:px-5">
          <p className="text-xs font-medium text-[var(--kh-text-muted)]">{item.label}</p>
          <p className={`mt-1.5 text-2xl font-bold tracking-tight kh-num ${toneCls[item.tone || 'default']}`}>
            {item.value}
          </p>
          {item.hint ? <p className="mt-1 text-[11px] text-[var(--kh-text-muted)]">{item.hint}</p> : null}
        </div>
      ))}
    </div>
  );
}

export function AdminEmptyState({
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
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
      {icon ? <div className="mb-3 text-[var(--kh-text-muted)] opacity-60">{icon}</div> : null}
      <p className="text-sm font-semibold text-[var(--kh-text-primary)]">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-xs text-[var(--kh-text-muted)] leading-relaxed">{description}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function AdminLoadingState({ label = 'در حال بارگذاری…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center px-4 py-12 text-[13px] text-[var(--kh-text-muted)]" role="status" aria-live="polite">
      {label}
    </div>
  );
}

export function AdminModal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'max-w-md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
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
      className="fixed inset-0 z-[260] flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-4"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} overflow-hidden rounded-[var(--kh-radius-xl)] border border-[var(--kh-border-default)] bg-[var(--adm-bg-surface)] shadow-[var(--kh-shadow-lg)]`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--kh-border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-[var(--kh-text-primary)] truncate">{title}</h2>
            {subtitle ? <div className="mt-0.5 text-xs text-[var(--kh-text-muted)]">{subtitle}</div> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--kh-text-muted)] hover:bg-white/[0.06] hover:text-[var(--kh-text-primary)] transition-colors cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
        <div className="p-5">{children}</div>
        {footer ? (
          <div className="flex items-center justify-end gap-2 border-t border-[var(--kh-border-subtle)] bg-[var(--adm-bg-canvas)]/40 px-5 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function AdminCommandPalette({
  open,
  onClose,
  onSelectTab,
  adminRole,
  activeTab,
}: {
  open: boolean;
  onClose: () => void;
  onSelectTab: (tab: AdminTabId) => void;
  adminRole: 'owner' | 'limited' | null;
  activeTab: AdminTabId;
}) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = getVisibleWorkspaces(adminRole).flatMap((ws) =>
      ws.tabs.map((tab) => ({
        workspaceLabel: ws.label,
        tab,
      })),
    );
    if (!q) return list;
    return list.filter(({ workspaceLabel, tab }) => {
      const hay = `${tab.label} ${tab.shortLabel || ''} ${tab.description} ${tab.id} ${tab.keywords || ''} ${workspaceLabel}`.toLowerCase();
      return hay.includes(q);
    });
  }, [adminRole, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === 'Enter' && items[selectedIndex]) {
        e.preventDefault();
        onSelectTab(items[selectedIndex].tab.id);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, items, selectedIndex, onSelectTab, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[300] flex items-start justify-center bg-black/70 backdrop-blur-[2px] px-4 pt-[12vh]"
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="پرش سریع در پنل مدیریت"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-[var(--kh-radius-xl)] border border-[var(--kh-border-default)] bg-[var(--adm-bg-surface)] shadow-[var(--kh-shadow-lg)]">
        <div className="flex items-center gap-2.5 border-b border-[var(--kh-border-subtle)] px-4 py-3">
          <Search size={16} className="text-[var(--kh-text-muted)] shrink-0" aria-hidden />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجوی بخش یا صفحه در پنل مدیریت…"
            className="w-full bg-transparent text-sm text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] font-medium text-[var(--kh-text-muted)] border border-[var(--kh-border-default)] rounded px-1.5 py-0.5 kh-ltr hover:text-[var(--kh-text-primary)] cursor-pointer"
          >
            Esc
          </button>
        </div>
        <div className="max-h-[55vh] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--kh-text-muted)]">بخشی با این عبارت پیدا نشد.</div>
          ) : (
            items.map(({ workspaceLabel, tab }, idx) => {
              const Icon = tab.icon;
              const isSelected = idx === selectedIndex;
              const isCurrent = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    onSelectTab(tab.id);
                    onClose();
                  }}
                  className={`flex w-full items-center gap-3 rounded-[var(--kh-radius-md)] px-3 py-2.5 text-right transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-text-primary)]'
                      : 'text-[var(--kh-text-secondary)] hover:bg-white/[0.04]'
                  }`}
                >
                  <Icon
                    size={16}
                    className={`shrink-0 ${isSelected || isCurrent ? 'text-[var(--kh-accent)]' : 'text-[var(--kh-text-muted)]'}`}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold truncate">{tab.label}</span>
                      {isCurrent ? (
                        <span className="text-[10px] text-[var(--kh-accent-hover)]">فعلی</span>
                      ) : null}
                    </div>
                    <p className="text-[11px] text-[var(--kh-text-muted)] truncate">{workspaceLabel} · {tab.description}</p>
                  </div>
                  {isSelected ? <CornerDownLeft size={14} className="text-[var(--kh-accent)] shrink-0" aria-hidden /> : null}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
