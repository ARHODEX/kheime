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

const SLIDE_SHELL =
  'w-full aspect-[3/1] md:aspect-auto md:h-[188px] rounded-2xl overflow-hidden';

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
  /** Handle a banner redirect that points back into our own app (e.g. a shared playlist
   *  link). Returns true if it navigated internally; false → caller falls back to opening
   *  the URL externally. */
  onNavigateInternal?: (url: string) => boolean;
};

function PromoBannerSlide({
  slide,
  onNavigateInternal,
}: {
  slide: PromoSlide;
  onNavigateInternal?: (url: string) => boolean;
}) {
  const open = () => {
    const url = String(slide.redirectUrl || '').trim();
    if (!url) return;
    // A playlist/artist share link from our own app must open in-app (the SPA deep-link
    // handler resolves it) — window.open('_blank') would spawn a new tab or, in the mobile
    // webview, fail to load the playlist at all.
    if (onNavigateInternal && onNavigateInternal(url)) return;
    openSafeExternalUrl(url);
  };

  return (
    <button
      type="button"
      onClick={open}
      className={`${SLIDE_SHELL} group relative border border-white/10 bg-[#121717] text-right block focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400`}
    >
      <img
        src={slide.imageUrl}
        alt={slide.title || 'پیشنهاد ویژه'}
        className="absolute inset-0 w-full h-full object-cover"
        loading="lazy"
        referrerPolicy="no-referrer"
      />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
      <div className="relative z-10 h-full flex flex-col justify-end px-3 py-2 sm:px-3.5 sm:py-2.5">
        {slide.title ? <p className="text-sm font-black text-white truncate">{slide.title}</p> : null}
      </div>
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
          className={`${SLIDE_SHELL} group text-right px-3 sm:px-3.5 border border-teal-400/35 bg-gradient-to-br from-teal-500/40 via-cyan-400/25 to-teal-700/45 hover:from-teal-400/50 hover:via-cyan-300/30 hover:to-teal-600/55 transition-all block w-full`}
        >
          <div className="flex items-center h-full gap-2.5 sm:gap-3 flex-row-reverse">
            <div className="relative w-[76px] h-[76px] sm:w-20 sm:h-20 md:w-[84px] md:h-[84px] shrink-0 rounded-lg overflow-hidden bg-gradient-to-br from-teal-600 to-teal-900 border border-white/10">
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
              <div className="absolute top-1 right-1 text-teal-200">
                <Sparkles size={12} />
              </div>
            </div>
            <div className="flex-1 min-w-0 text-right">
              <h3 className="text-sm sm:text-base font-black tracking-tight truncate">
                {suggestionDisplayName(forYou.playlist.kind || forYou.type, forYou.playlist.name)}
              </h3>
              <p className="text-[11px] sm:text-xs text-gray-300 line-clamp-2 mt-0.5">
                {suggestionDisplayDescription(
                  forYou.playlist.kind || forYou.type,
                  forYou.playlist.description,
                  preferredGenres,
                )}
              </p>
              <p className="text-[10px] text-gray-400 mt-0.5">
                {formatNoheCount(forYou.playlist.trackCount ?? forYou.playlist.tracks?.length ?? 0)} • هر روز
                به‌روز می‌شود
              </p>
            </div>
            <span className="w-8 h-8 sm:w-9 sm:h-9 self-center rounded-full bg-teal-400 text-black flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
              <Play fill="black" size={14} className="ml-0.5" />
            </span>
          </div>
        </button>
      );
    }
    if (preferredGenres.length > 0) {
      return (
        <div
          className={`${SLIDE_SHELL} border border-teal-400/30 bg-gradient-to-br from-teal-500/30 via-cyan-500/15 to-teal-900/45 px-3 py-2.5 sm:px-3.5 sm:py-3 text-right flex flex-col justify-center`}
        >
          <h3 className="text-sm sm:text-base font-black text-white">در حال آماده‌سازی نوحه‌های شما...</h3>
          <p className="text-[11px] sm:text-xs text-gray-300 mt-1.5 leading-5">
            {forYou?.message || 'در حال ساخت لیست‌پخش امروز بر اساس سبک‌های شما. معمولاً چند ثانیه طول می‌کشد.'}
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-2 text-xs font-black bg-teal-500 text-black hover:bg-teal-400 px-4 py-2 rounded-full"
            >
              تلاش مجدد
            </button>
            <button
              type="button"
              onClick={onEditGenres}
              className="inline-flex items-center gap-2 text-xs font-black text-teal-200 hover:text-white px-4 py-2 rounded-full border border-teal-500/30"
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
          className={`${SLIDE_SHELL} border border-teal-400/35 bg-gradient-to-br from-teal-500/35 via-cyan-400/20 to-teal-800/40 px-3 py-2.5 sm:px-3.5 sm:py-3 text-right flex flex-col justify-center`}
        >
          <h3 className="text-sm sm:text-base font-black tracking-tight">دریافت پیشنهادات شخصی‌سازی شده</h3>
          <p className="text-[11px] sm:text-xs text-gray-300 mt-1.5 leading-5">{forYou.message}</p>
          <button
            type="button"
            onClick={onEditGenres}
            className="mt-3 inline-flex items-center gap-2 text-xs sm:text-sm font-black bg-teal-500 text-black hover:bg-teal-400 px-4 py-2 rounded-full"
          >
            انتخاب سبک‌ها <ChevronRight size={14} />
          </button>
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
      <header className="flex items-end justify-between gap-3 mb-3 sm:mb-4 md:hidden" dir="rtl">
        <h2 className="text-lg sm:text-2xl font-black tracking-tight text-white">پیشنهاد ویژه</h2>
        {showGenreEdit ? (
          <button
            type="button"
            onClick={onEditGenres}
            className="text-[11px] sm:text-xs font-black uppercase tracking-wider text-gray-300 hover:text-white"
          >
            ویرایش
          </button>
        ) : null}
      </header>

      <div
        className="relative w-full overflow-hidden touch-pan-y rounded-2xl p-1.5 sm:p-2 bg-[#121212]/40 border border-white/[0.06]"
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
