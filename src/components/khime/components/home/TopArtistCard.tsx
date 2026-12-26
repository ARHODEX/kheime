import React from 'react';
import { BadgeCheck, Mic2 } from 'lucide-react';

export interface TopArtistCardProps {
  name: string;
  imageUrl?: string | null;
  verified?: boolean;
  onClick: () => void;
  className?: string;
}

/**
 * Circular artist card for "برترین هنرمندان" row:
 * circular profile photo -> artist name -> "هنرمند" subtitle.
 */
export const TopArtistCard: React.FC<TopArtistCardProps> = ({
  name,
  imageUrl,
  verified = false,
  onClick,
  className = '',
}) => {
  return (
    <button
      type="button"
      role="listitem"
      onClick={onClick}
      className={[
        'group snap-start shrink-0 w-[132px] sm:w-[152px] md:w-[164px] text-start rounded-2xl p-2 sm:p-2.5 transition-colors duration-200 hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400/60 cursor-pointer flex flex-col items-center',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-full border border-white/[0.08] bg-[#161c1c] shadow-lg mb-2.5">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={name}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-teal-900/35 to-[#121616] text-slate-500">
            <Mic2 size={30} aria-hidden />
          </div>
        )}
      </div>

      <span className="inline-flex max-w-full items-center justify-center gap-1 text-[13px] sm:text-sm font-bold text-white truncate">
        <span className="truncate">{name}</span>
        {verified ? (
          <BadgeCheck size={14} className="shrink-0 text-teal-400" aria-label="تأیید شده" />
        ) : null}
      </span>
      <span className="mt-0.5 text-xs text-slate-400">هنرمند</span>
    </button>
  );
};
