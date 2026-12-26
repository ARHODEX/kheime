import React, { useMemo } from 'react';
import { Layers } from 'lucide-react';

export interface UnifiedGenreCardProps {
  name: string;
  count?: number | null;
  coverPath?: string | null;
  variant?: 'default' | 'tilted';
  onClick: () => void;
  compact?: boolean;
  className?: string;
}

/** Curated dark-spectrum tones harmonizing with Khime's dark teal canvas. */
const GENRE_SURFACES = [
  'from-[#0f3d3e] via-[#0c2728] to-[#0b1617] border-teal-500/25 hover:border-teal-400/50',
  'from-[#123347] via-[#0e2230] to-[#0b141a] border-sky-500/25 hover:border-sky-400/45',
  'from-[#1e3531] via-[#132320] to-[#0c1614] border-emerald-500/25 hover:border-emerald-400/45',
  'from-[#262b42] via-[#171b2b] to-[#0e111a] border-indigo-400/25 hover:border-indigo-300/45',
  'from-[#362c22] via-[#211b15] to-[#12100d] border-amber-500/25 hover:border-amber-400/45',
  'from-[#2e2438] via-[#1c1624] to-[#110e15] border-violet-400/25 hover:border-violet-300/45',
  'from-[#342329] via-[#21161a] to-[#120d0f] border-rose-400/25 hover:border-rose-300/45',
];

function hashName(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i += 1) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/**
 * Single source of truth for genre cards across Home, Search, Explore, and SharedTrackView.
 * Supports `variant="tilted"` showing the latest track cover tilted in the opposite bottom corner.
 */
export const UnifiedGenreCard: React.FC<UnifiedGenreCardProps> = ({
  name,
  count,
  coverPath,
  variant = 'default',
  onClick,
  compact = false,
  className = '',
}) => {
  const numericCount = typeof count === 'number' && Number.isFinite(count) ? count : null;
  const coverUrl = coverPath
    ? coverPath.startsWith('/api/') || coverPath.startsWith('http')
      ? coverPath
      : `/api/thumbnail?file=${encodeURIComponent(coverPath)}&size=240`
    : null;

  const surfaceClass = useMemo(
    () =>
      variant === 'tilted'
        ? GENRE_SURFACES[hashName(name) % GENRE_SURFACES.length]
        : 'from-teal-900/45 via-[#0f1617] to-cyan-950/45 border-teal-500/20 hover:border-teal-400/45 hover:from-teal-800/50',
    [name, variant],
  );

  if (variant === 'tilted') {
    return (
      <button
        type="button"
        onClick={onClick}
        className={[
          'group relative w-full overflow-hidden rounded-2xl border bg-gradient-to-br text-start shadow-md transition-all duration-200 active:scale-[0.98] cursor-pointer flex flex-col justify-between',
          compact ? 'min-h-[92px] p-3.5' : 'min-h-[108px] sm:min-h-[120px] p-4',
          surfaceClass,
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <div className="relative z-10 max-w-[68%] flex flex-col gap-1">
          <span className="font-black text-white leading-snug text-sm sm:text-[15px] line-clamp-2">
            {name}
          </span>
          {numericCount !== null ? (
            <span className="text-[11px] font-medium text-white/65 tabular-nums">
              {numericCount.toLocaleString('fa-IR')} نوا
            </span>
          ) : null}
        </div>

        {coverUrl ? (
          <div
            className="pointer-events-none absolute -bottom-2.5 -end-2.5 h-[72px] w-[72px] sm:h-[82px] sm:w-[82px] overflow-hidden rounded-lg border border-white/15 bg-black/40 shadow-2xl transition-transform duration-300 rtl:-rotate-[18deg] ltr:rotate-[18deg] group-hover:scale-105 rtl:group-hover:-rotate-[12deg] ltr:group-hover:rotate-[12deg]"
            aria-hidden
          >
            <img
              src={coverUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="h-full w-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          </div>
        ) : (
          <Layers
            size={compact ? 42 : 52}
            className="pointer-events-none absolute -bottom-2 -end-2 text-white/15 transition-transform duration-300 rtl:-rotate-[14deg] ltr:rotate-[14deg] group-hover:scale-105"
            aria-hidden
          />
        )}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'group relative w-full overflow-hidden rounded-2xl border bg-gradient-to-br text-start shadow-lg transition-all duration-200 active:scale-[0.98] cursor-pointer flex flex-col justify-between',
        compact ? 'min-h-[80px] p-3.5' : 'aspect-[16/10] p-4 sm:p-5',
        surfaceClass,
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Layers
        size={compact ? 40 : 56}
        className="pointer-events-none absolute -end-2.5 -bottom-2.5 text-teal-400/10 transition-transform duration-500 group-hover:text-teal-300/20 rtl:group-hover:-rotate-6 ltr:group-hover:rotate-6"
        aria-hidden
      />
      <span
        className={[
          'relative z-10 font-black text-white leading-snug truncate',
          compact ? 'text-sm' : 'text-base sm:text-lg',
        ].join(' ')}
      >
        {name}
      </span>
      {numericCount !== null ? (
        <span className="relative z-10 mt-2 w-fit text-[11px] font-bold text-teal-300/90 tabular-nums">
          {numericCount.toLocaleString('fa-IR')} نوا
        </span>
      ) : (
        <span className="relative z-10 mt-2 w-fit text-[10px] font-bold text-teal-300/75">
          مشاهده نواها
        </span>
      )}
    </button>
  );
};
