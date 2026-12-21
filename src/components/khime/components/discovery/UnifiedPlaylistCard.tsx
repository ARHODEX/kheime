import React from 'react';
import { Play } from 'lucide-react';

export interface UnifiedPlaylistCardProps {
  title: string;
  subtitle?: string;
  media: React.ReactNode;
  onClick: () => void;
  showPlayButton?: boolean;
  className?: string;
}

/**
 * Single source of truth for playlist & curated collection cards across Home, Explore, and SharedTrackView.
 */
export const UnifiedPlaylistCard: React.FC<UnifiedPlaylistCardProps> = ({
  title,
  subtitle,
  media,
  onClick,
  showPlayButton = true,
  className = '',
}) => {
  return (
    <button
      type="button"
      onClick={onClick}
      dir="rtl"
      className={[
        'group w-full min-w-0 rounded-2xl border border-white/[0.07] bg-[#141818] p-3 sm:p-3.5 text-right shadow-lg transition-all duration-200 hover:border-teal-500/35 hover:bg-[#1a2020] active:scale-[0.98] cursor-pointer flex flex-col',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-gradient-to-br from-teal-500/25 to-cyan-500/15 shadow-md mb-2.5 sm:mb-3">
        {media}
        {showPlayButton ? (
          <span
            className="absolute bottom-2.5 right-2.5 flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-teal-400 text-black shadow-xl transition-all duration-200 opacity-0 sm:translate-y-2 sm:group-hover:opacity-100 sm:group-hover:translate-y-0"
            aria-hidden
          >
            <Play fill="black" size={16} className="ml-0.5" />
          </span>
        ) : null}
      </div>
      <h3 className="text-xs sm:text-sm font-bold text-white leading-snug truncate w-full">
        {title}
      </h3>
      {subtitle ? (
        <p className="mt-1 text-[11px] sm:text-xs text-slate-400 truncate tabular-nums w-full">
          {subtitle}
        </p>
      ) : null}
    </button>
  );
};
