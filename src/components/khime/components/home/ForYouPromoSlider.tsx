import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronLeft, ChevronRight, Play, Sparkles } from 'lucide-react';
import { CoverMosaic } from '../../../../features/khime/components/tracks/CoverMosaic';
import {
  formatNoheCount,
  suggestionDisplayDescription,
  suggestionDisplayName,
} from '../../../../lib/suggestionLabels';
import { openSafeExternalUrl } from '../../../../lib/safeUrl';

const SLIDE_SHELL = 'w-full aspect-[3/1] rounded-2xl overflow-hidden';

type ForYouPlaylist = {
  kind?: string;
  name?: string;
  description?: string;
  coverPath?: string | null;
  coverMosaic?: string[] | null;
  trackCount?: number;
  tracks?: unknown[];
};

type ForYouPayload = {
  type?: 'history' | 'preferences' | 'onboarding' | string;
  playlist?: ForYouPlaylist | null;
  message?: string;
};

type PromoSlide = {
  id: string;
  title?: string;
  imageUrl: string;
  redirectUrl: string;
};

type PromoApiResponse = {
  autoplayEnabled: boolean;
  autoplayIntervalMs: number;
  promoSlotCount: number;
  slides: PromoSlide[];
};

type Props = {
  forYouLoading: boolean;
  forYou: ForYouPayload | null;
  preferredGenres: string[];
  onOpenPlaylist: (playlist: ForYouPlaylist) => void;
  onRetry: () => void;
  onEditGenres: () => void;
  showGenreEdit?: boolean;
  onNavigateInternal?: (url: string) => boolean;
};

function PromoBannerSlide({
  slide,
  onNavigateInternal,
}: {
  slide: PromoSlide;
  onNavigateInternal?: (url: string) => boolean;
}) {
  const url = String(slide.redirectUrl || '').trim();
  const hasLink = Boolean(url);
  const open = () => {
    if (!url) return;
    if (onNavigateInternal && onNavigateInternal(url)) return;
    openSafeExternalUrl(url);
  };

  const inner = (
    <>
      <img
        src={slide.imageUrl}
        alt={slide.title || 'پیشنهاد ویژه'}
        className="absolute inset-0 w-full h-full object-cover object-center"
        loading="lazy"
        referrerPolicy="no-referrer"
      />
      {slide.title ? (
        <>
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
          <div className="relative z-10 h-full flex flex-col justify-end px-3.5 py-2.5 sm:px-6 sm:py-4 lg:px-7 lg:py-5">
            <p className="text-xs sm:text-base lg:text-lg font-black text-white truncate drop-shadow">{slide.title}</p>
          </div>
        </>
      ) : null}
    </>
  );

  if (!hasLink) {
    return (
      <div className={`${SLIDE_SHELL} relative border border-white/10 bg-[#121717] text-right block`}>
        {inner}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={open}
      className={`${SLIDE_SHELL} group relative border border-white/10 bg-[#121717] text-right block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400 cursor-pointer`}
    >
      {inner}
    </button>
  );
}

function NavButton({
  direction,
  onClick,
  label,
}: {
  direction: 'prev' | 'next';
  onClick: () => void;
  label: string;
}) {
  const Icon = direction === 'prev' ? ChevronRight : ChevronLeft;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="group inline-flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 rounded-full border border-white/12 bg-white/[0.06] hover:bg-white/12 hover:border-teal-400/35 text-gray-200 hover:text-white transition-all active:scale-95 shadow-[0_4px_24px_rgba(0,0,0,0.35)] backdrop-blur-md"
    >
      <Icon size={18} className="transition-transform group-hover:scale-110" strokeWidth={2.25} />
    </button>
  );
}

function ForYouPromoSlider({
  forYouLoading,
  forYou,
  preferredGenres,
  onOpenPlaylist,
  onRetry,
  onEditGenres,
  showGenreEdit = false,
  onNavigateInternal,
}: Props) {
  const [promo, setPromo] = useState<PromoApiResponse | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const pauseAutoplayRef = useRef(false);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/home/promo-slides', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data) setPromo(data as PromoApiResponse);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const hasForYouSlide =
    forYouLoading ||
    Boolean(forYou?.playlist) ||
    preferredGenres.length > 0 ||
    forYou?.type === 'onboarding';

  const promoSlides = promo?.slides ?? [];

  const forYouSlide = useMemo(() => {
    if (!hasForYouSlide) return null;
    if (forYouLoading) {
      return (
        <div
          className={`${SLIDE_SHELL} border border-teal-400/30 bg-gradient-to-br from-teal-500/30 via-cyan-500/15 to-teal-900/45 px-3 py-2.5 sm:px-3.5 sm:py-3 flex flex-col justify-center`}
        >
          <h3 className="text-sm sm:text-base font-black text-white">در حال آماده‌سازی نوحه‌های شما...</h3>
          <div className="search-progress-track w-full mt-3" role="status" aria-live="polite">
            <div className="search-progress-fill" />
          </div>
        </div>
      );
    }
    if (forYou?.playlist) {
      const pl = forYou.playlist;
      const adminCoverUrl = pl.coverPath?.trim()
        ? `/api/cover?file=${encodeURIComponent(pl.coverPath.trim())}`
        : null;

      return (
        <button
          type="button"
          onClick={() => onOpenPlaylist(pl)}
          className={`${SLIDE_SHELL} group text-right px-3 sm:px-6 lg:px-8 border border-teal-400/35 bg-gradient-to-br from-teal-600/35 via-cyan-600/20 to-[#0f1f1f] hover:from-teal-500/45 hover:via-cyan-500/25 hover:to-[#132929] transition-all block w-full cursor-pointer`}
        >
          <div className="flex items-center h-full gap-2.5 sm:gap-5 lg:gap-6 flex-row-reverse">
            <div className="relative h-[74%] aspect-square max-h-[210px] shrink-0 rounded-xl overflow-hidden bg-gradient-to-br from-teal-600 to-teal-900 border border-white/15 shadow-xl">
              {adminCoverUrl ? (
                <img
                  src={adminCoverUrl}
                  alt=""
                  className="absolute inset-0 w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                  loading="lazy"
                />
              ) : (
                <CoverMosaic paths={pl.coverMosaic} fallbackCover={null} />
              )}
              <div className="absolute top-1.5 right-1.5 text-teal-200 hidden sm:block">
                <Sparkles size={14} />
              </div>
            </div>
            <div className="flex-1 min-w-0 text-right space-y-0.5 sm:space-y-1.5">
              <p className="text-[10px] sm:text-xs font-bold text-teal-200/90 hidden sm:block">پیشنهاد ویژه شما</p>
              <h3 className="text-xs sm:text-lg lg:text-2xl font-black tracking-tight text-white truncate">
                {suggestionDisplayName(forYou.playlist.kind || forYou.type, forYou.playlist.name)}
              </h3>
              <p className="text-[10px] sm:text-xs lg:text-sm text-gray-200/90 line-clamp-1 sm:line-clamp-2 leading-relaxed">
                {suggestionDisplayDescription(
                  forYou.playlist.kind || forYou.type,
                  forYou.playlist.description,
                  preferredGenres,
                )}
              </p>
              <p className="text-[10px] sm:text-xs text-teal-100/75 tabular-nums truncate">
                {formatNoheCount(forYou.playlist.trackCount ?? forYou.playlist.tracks?.length ?? 0)} • هر روز به‌روز می‌شود
              </p>
            </div>
            <span className="w-8 h-8 sm:w-11 sm:h-11 lg:w-12 lg:h-12 self-center rounded-full bg-teal-400 text-black flex items-center justify-center group-hover:scale-105 transition-transform shrink-0 shadow-lg">
              <Play fill="black" size={16} className="ml-0.5" />
            </span>
          </div>
        </button>
      );
    }
    if (preferredGenres.length > 0) {
      return (
        <div
          className={`${SLIDE_SHELL} border border-teal-400/30 bg-gradient-to-br from-teal-600/25 via-cyan-600/15 to-[#0f1f1f] px-4 sm:px-7 py-2 sm:py-4 text-right flex flex-col justify-center`}
        >
          <h3 className="text-xs sm:text-lg font-black text-white truncate">در حال آماده‌سازی نوحه‌های شما...</h3>
          <p className="text-[10px] sm:text-xs lg:text-sm text-gray-300 mt-1 line-clamp-2">
            {forYou?.message || 'در حال ساخت لیست‌پخش امروز بر اساس سبک‌های شما. معمولاً چند ثانیه طول می‌کشد.'}
          </p>
          <div className="flex flex-wrap gap-2 mt-2 sm:mt-4">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-black bg-teal-500 text-black hover:bg-teal-400 px-3 sm:px-4 py-1.5 sm:py-2 rounded-full cursor-pointer"
            >
              تلاش مجدد
            </button>
            <button
              type="button"
              onClick={onEditGenres}
              className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-black text-teal-200 hover:text-white px-3 sm:px-4 py-1.5 sm:py-2 rounded-full border border-teal-500/35 cursor-pointer"
            >
              ویرایش سبک‌ها
            </button>
          </div>
        </div>
      );
    }
    if (forYou?.type === 'onboarding') {
      return (
        <div
          className={`${SLIDE_SHELL} border border-teal-400/35 bg-gradient-to-br from-teal-600/30 via-cyan-600/15 to-[#0f1f1f] px-4 sm:px-7 py-2 sm:py-4 text-right flex flex-col justify-center`}
        >
          <h3 className="text-xs sm:text-lg lg:text-xl font-black tracking-tight text-white truncate">
            دریافت پیشنهادات شخصی‌سازی شده
          </h3>
          <p className="text-[10px] sm:text-xs lg:text-sm text-gray-300 mt-1 line-clamp-1 sm:line-clamp-2">
            {forYou.message}
          </p>
          <div className="mt-2 sm:mt-4">
            <button
              type="button"
              onClick={onEditGenres}
              className="inline-flex items-center gap-1.5 text-[11px] sm:text-sm font-black bg-teal-500 text-black hover:bg-teal-400 px-3.5 sm:px-5 py-1.5 sm:py-2.5 rounded-full cursor-pointer"
            >
              انتخاب سبک‌ها <ChevronRight size={14} />
            </button>
          </div>
        </div>
      );
    }
    return null;
  }, [
    forYouLoading,
    forYou,
    hasForYouSlide,
    onEditGenres,
    onOpenPlaylist,
    onRetry,
    preferredGenres,
  ]);

  const slides = useMemo(() => {
    const items: React.ReactNode[] = [];
    if (forYouSlide) items.push(forYouSlide);
    for (const slide of promoSlides) {
      items.push(
        <div key={slide.id} className="w-full h-full">
          <PromoBannerSlide slide={slide} onNavigateInternal={onNavigateInternal} />
        </div>,
      );
    }
    return items;
  }, [forYouSlide, promoSlides, onNavigateInternal]);

  const slideCount = slides.length;

  useEffect(() => {
    if (activeIndex >= slideCount) setActiveIndex(0);
  }, [activeIndex, slideCount]);

  const pauseAutoplay = useCallback(() => {
    pauseAutoplayRef.current = true;
    window.setTimeout(() => {
      pauseAutoplayRef.current = false;
    }, 12000);
  }, []);

  const goTo = useCallback(
    (index: number, dir: -1 | 1) => {
      if (slideCount <= 0) return;
      pauseAutoplay();
      setDirection(dir);
      setActiveIndex(((index % slideCount) + slideCount) % slideCount);
    },
    [pauseAutoplay, slideCount],
  );

  const goNext = useCallback(() => {
    goTo(activeIndex + 1, 1);
  }, [activeIndex, goTo]);

  const goPrev = useCallback(() => {
    goTo(activeIndex - 1, -1);
  }, [activeIndex, goTo]);

  useEffect(() => {
    if (!promo?.autoplayEnabled || slideCount <= 1) return;
    const ms = Math.max(3000, promo.autoplayIntervalMs || 6000);
    const id = window.setInterval(() => {
      if (pauseAutoplayRef.current) return;
      setDirection(1);
      setActiveIndex((prev) => (prev + 1) % slideCount);
    }, ms);
    return () => window.clearInterval(id);
  }, [promo?.autoplayEnabled, promo?.autoplayIntervalMs, slideCount]);

  const onTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.changedTouches[0]?.clientX ?? null;
    pauseAutoplay();
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    if (startX == null || slideCount <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? startX;
    const delta = endX - startX;
    if (Math.abs(delta) < 48) return;
    if (delta > 0) goNext();
    else goPrev();
  };

  if (slideCount === 0) return null;

  const slideVariants = {
    enter: (d: number) => ({
      x: d > 0 ? '100%' : '-100%',
      opacity: 0,
    }),
    center: {
      x: 0,
      opacity: 1,
    },
    exit: (d: number) => ({
      x: d > 0 ? '-100%' : '100%',
      opacity: 0,
    }),
  };

  return (
    <section className="w-full">
      <header className="flex items-end justify-between gap-3 mb-3.5 sm:mb-4" dir="rtl">
        <div className="min-w-0 text-right">
          <p className="text-[11px] sm:text-xs font-bold text-teal-400 mb-0.5">منتخب و رویدادها</p>
          <h2 className="text-lg sm:text-2xl font-black tracking-tight text-white">پیشنهاد ویژه</h2>
        </div>
        {showGenreEdit ? (
          <button
            type="button"
            onClick={onEditGenres}
            className="text-xs font-bold text-teal-300 hover:text-white hover:underline underline-offset-4 shrink-0 min-h-[36px] px-1 cursor-pointer"
          >
            ویرایش سبک‌ها
          </button>
        ) : null}
      </header>

      <div
        className="relative w-full overflow-hidden touch-pan-y rounded-2xl bg-[#121212]/40 border border-white/[0.06] shadow-xl"
        dir="rtl"
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <AnimatePresence mode="wait" custom={direction}>
          <motion.div
            key={activeIndex}
            custom={direction}
            variants={slideVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="w-full"
          >
            {slides[activeIndex]}
          </motion.div>
        </AnimatePresence>
      </div>

      {slideCount > 1 ? (
        <>
          <div className="hidden md:flex items-center justify-center gap-4 mt-4" dir="rtl">
            <NavButton direction="prev" onClick={goPrev} label="اسلاید قبلی" />
            <div className="flex items-center gap-2 min-w-[72px] justify-center" dir="rtl">
              {slides.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`اسلاید ${i + 1}`}
                  aria-current={i === activeIndex}
                  onClick={() => goTo(i, i > activeIndex ? 1 : -1)}
                  className={`h-1.5 rounded-full transition-all ${
                    i === activeIndex ? 'w-6 bg-teal-400' : 'w-1.5 bg-white/25 hover:bg-white/40'
                  }`}
                />
              ))}
            </div>
            <NavButton direction="next" onClick={goNext} label="اسلاید بعدی" />
          </div>

          <div className="flex md:hidden justify-center gap-1.5 mt-3" dir="rtl">
            {slides.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`اسلاید ${i + 1}`}
                aria-current={i === activeIndex}
                onClick={() => goTo(i, i > activeIndex ? 1 : -1)}
                className={`h-1.5 rounded-full transition-all ${
                  i === activeIndex ? 'w-5 bg-teal-400' : 'w-1.5 bg-white/25'
                }`}
              />
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

export default memo(ForYouPromoSlider);
