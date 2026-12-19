import React from 'react';
import type { CatalogGenreRow } from '../../lib/adminCatalogApi';

type Props = {
  genres: CatalogGenreRow[];
  value: string | null;
  onChange: (name: string | null) => void;
  /** Compact tiles for side panels */
  compact?: boolean;
  showAll?: boolean;
  className?: string;
};

export function AdminGenreSelect({
  genres,
  value,
  onChange,
  compact = false,
  showAll = true,
  className = '',
}: Props) {
  const tileClass = (active: boolean) =>
    `aspect-square flex items-center justify-center rounded-lg border text-center font-bold leading-tight transition-colors ${
      compact ? 'text-[9px] p-1 min-w-0' : 'text-[10px] p-1.5'
    } ${
      active
        ? 'border-teal-500/60 bg-teal-500/25 text-white'
        : 'border-white/15 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:border-white/25'
    }`;

  return (
    <div
      className={`grid gap-1.5 ${compact ? 'grid-cols-4' : 'grid-cols-3 sm:grid-cols-4'} ${className}`}
      dir="rtl"
    >
      {showAll ? (
        <button type="button" className={tileClass(value === null)} onClick={() => onChange(null)}>
          همه
        </button>
      ) : null}
      {genres.map((g) => (
        <button
          key={g.name}
          type="button"
          title={g.count > 0 ? `${g.count} نوحه` : undefined}
          className={tileClass(value === g.name)}
          onClick={() => onChange(value === g.name ? null : g.name)}
        >
          <span className="line-clamp-3 break-words">{g.name}</span>
        </button>
      ))}
    </div>
  );
}

type MultiProps = {
  genres: CatalogGenreRow[];
  value: string[];
  onChange: (names: string[]) => void;
  compact?: boolean;
  className?: string;
};

/** Multi-select genre tiles (toggle on/off). */
export function AdminGenreMultiSelect({
  genres,
  value,
  onChange,
  compact = false,
  className = '',
}: MultiProps) {
  const tileClass = (active: boolean) =>
    `aspect-square flex items-center justify-center rounded-lg border text-center font-bold leading-tight transition-colors ${
      compact ? 'text-[9px] p-1 min-w-0' : 'text-[10px] p-1.5'
    } ${
      active
        ? 'border-teal-500/60 bg-teal-500/25 text-white'
        : 'border-white/15 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:border-white/25'
    }`;

  const toggle = (name: string) => {
    onChange(value.includes(name) ? value.filter((g) => g !== name) : [...value, name]);
  };

  return (
    <div
      className={`grid gap-1.5 ${compact ? 'grid-cols-4' : 'grid-cols-3 sm:grid-cols-4'} ${className}`}
      dir="rtl"
    >
      {genres.map((g) => (
        <button
          key={g.name}
          type="button"
          title={g.count > 0 ? `${g.count} نوحه` : undefined}
          className={tileClass(value.includes(g.name))}
          onClick={() => toggle(g.name)}
        >
          <span className="line-clamp-3 break-words">{g.name}</span>
        </button>
      ))}
    </div>
  );
}

/** Square genre badges for track cards (read-only). Empty slot when no genres. */
export function AdminGenreBadges({ genres }: { genres: string[] }) {
  const list = genres.map((g) => String(g).trim()).filter(Boolean);
  return (
    <div className="flex flex-wrap gap-1.5 mt-2 items-center">
      {list.length > 0 ? (
        list.map((g) => (
          <span
            key={g}
            className="inline-flex items-center justify-center w-12 h-12 rounded-lg border border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] text-[9px] font-bold text-violet-100 text-center p-1 leading-tight"
          >
            <span className="line-clamp-3 break-words">{g}</span>
          </span>
        ))
      ) : (
        <span
          className="inline-flex items-center justify-center w-12 h-12 rounded-lg border border-dashed border-slate-600/80 bg-[var(--adm-bg-surface-2)]/40 text-[9px] font-bold text-slate-500"
          title="بدون سبک"
        >
          —
        </span>
      )}
    </div>
  );
}
