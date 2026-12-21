import React from 'react';
import { Layers } from 'lucide-react';

export interface UnifiedGenreCardProps {
  name: string;
  count?: number | null;
  onClick: () => void;
  compact?: boolean;
  className?: string;
}

/**
 * Single source of truth for genre cards across Home, Explore, and SharedTrackView.
 */
export const UnifiedGenreCard: React.FC<UnifiedGenreCardProps> = ({
  name,
  count,
  onClick,
  compact = false,
  className = '',
}) => {
  const numericCount = typeof count === 'number' && Number.isFinite(count) ? count : null;

  return (
    <button
      type="button"
      onClick={onClick}
      dir="rtl"
      className={[
        'group relative w-full overflow-hidden rounded-2xl border border-teal-500/20 bg-gradient-to-br from-teal-900/45 via-[#0f1617] to-cyan-950/45 text-right shadow-lg transition-all duration-200 hover:border-teal-400/45 hover:from-teal-800/50 active:scale-[0.98] cursor-pointer flex flex-col justify-between',
        compact ? 'min-h-[80px] p-3.5' : 'aspect-[16/10] p-4 sm:p-5',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <Layers
        size={compact ? 40 : 56}
        className="pointer-events-none absolute -left-2.5 -bottom-2.5 text-teal-400/10 transition-transform duration-500 group-hover:text-teal-300/20 group-hover:-rotate-6"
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
        <span className="relative z-10 mt-2 w-fit rounded-lg border border-teal-400/20 bg-black/35 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold text-teal-300 tabular-nums">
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
