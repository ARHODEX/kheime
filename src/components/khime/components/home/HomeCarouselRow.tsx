import React from 'react';
import { ChevronLeft } from 'lucide-react';

export interface HomeCarouselRowProps {
  id?: string;
  title: string;
  onShowAll?: () => void;
  showAllLabel?: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * Semantic, RTL/LTR-aware horizontal discovery row for Home (Desktop & Mobile).
 */
export const HomeCarouselRow: React.FC<HomeCarouselRowProps> = ({
  id,
  title,
  onShowAll,
  showAllLabel = 'نمایش همه',
  children,
  className = '',
}) => {
  return (
    <section
      id={id}
      aria-label={title}
      className={['w-full min-w-0', className].filter(Boolean).join(' ')}
    >
      <div className="mb-3.5 flex items-center justify-between gap-3">
        <h2 className="text-lg sm:text-xl font-black tracking-tight text-white truncate">
          {title}
        </h2>
        {onShowAll ? (
          <button
            type="button"
            onClick={onShowAll}
            className="shrink-0 inline-flex items-center gap-0.5 rounded-lg py-1.5 px-2 text-xs sm:text-[13px] font-bold text-slate-400 transition-colors hover:text-teal-300 cursor-pointer min-h-[36px]"
          >
            <span>{showAllLabel}</span>
            <ChevronLeft size={15} className="ltr:rotate-180" aria-hidden />
          </button>
        ) : null}
      </div>

      <div
        role="list"
        className="flex gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory pb-2 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
    </section>
  );
};
