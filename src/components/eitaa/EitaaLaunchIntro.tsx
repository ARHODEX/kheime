import React, { useEffect, useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { APP_LOGO_URL } from '../../lib/brand';
import { eitaaHapticImpact } from '../../lib/eitaaSdk';

interface EitaaLaunchIntroProps {
  onComplete: () => void;
  isAuthReady?: boolean;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];
const EASE_LOCK: [number, number, number, number] = [0.22, 1, 0.36, 1];

/** Clean geometric Eitaa-inspired amber emblem mark (custom vector). */
function EitaaEmblemSvg() {
  return (
    <svg
      viewBox="0 0 64 64"
      className="h-12 w-12 sm:h-14 sm:w-14"
      aria-hidden="true"
      fill="none"
    >
      <path
        d="M35.5 11C23.8 11 15 19.6 15 30.8c0 5.4 2.1 10.3 5.7 13.9 2.4 2.4 3.1 4.1 2.2 6.8 6.4-1.2 10.1-2.5 14.1-2.5 11.4 0 18.8-8 18.8-18.3 0-10.9-8.5-19.7-20.3-19.7Z"
        stroke="rgba(255,255,255,0.96)"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M25.5 31.2c2.5-6.1 8.4-10.1 14.9-9.8-2.4 5.6-6.2 9.4-10.8 12.1 3.7 1 7.6-.2 10.9-2.8-1.4 6.2-6.8 10.8-13.2 10.8-2.5 0-4.4-.5-5.6-1.4"
        stroke="rgba(255,255,255,0.95)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Crisp fallback monogram if `/khime.png` ever fails to load. */
function KhimeFallbackGlyph() {
  return (
    <span className="text-3xl sm:text-4xl font-black text-teal-200 select-none" aria-hidden="true">
      خ
    </span>
  );
}

/** Minimal geometric crosshair tick (`+`) used for architectural alignment marks. */
function CrosshairTick({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 14 14" className={`h-3.5 w-3.5 ${className}`} aria-hidden="true">
      <path
        d="M7 1v12M1 7h12"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function EitaaLaunchIntro({ onComplete }: EitaaLaunchIntroProps) {
  const prefersReduced = useReducedMotion();
  const [stage, setStage] = useState<'approach' | 'cross' | 'lock' | 'reveal'>('approach');
  const [logoFailed, setLogoFailed] = useState(false);
  const [eitaaLogoFailed, setEitaaLogoFailed] = useState(false);

  const timings = useMemo(
    () =>
      prefersReduced
        ? { cross: 120, lock: 260, reveal: 700, done: 1050 }
        : { cross: 620, lock: 1280, reveal: 2150, done: 2620 },
    [prefersReduced],
  );

  useEffect(() => {
    const timers: number[] = [];
    timers.push(window.setTimeout(() => setStage('cross'), timings.cross));
    timers.push(
      window.setTimeout(() => {
        setStage('lock');
        eitaaHapticImpact('medium');
      }, timings.lock),
    );
    timers.push(window.setTimeout(() => setStage('reveal'), timings.reveal));
    timers.push(window.setTimeout(() => onComplete(), timings.done));

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [onComplete, timings]);

  const isApproaching = stage === 'approach';
  const isCross = stage === 'cross';
  const isLocked = stage === 'lock' || stage === 'reveal';
  const isRevealing = stage === 'reveal';

  const progressScale = isRevealing ? 1 : isLocked ? 0.86 : isCross ? 0.56 : 0.24;

  return (
    <motion.div
      role="dialog"
      aria-label="خوش‌آمدگویی برنامک ایتا خیمه"
      dir="rtl"
      initial={{ opacity: 1 }}
      animate={{ opacity: isRevealing ? 0 : 1 }}
      transition={{ duration: prefersReduced ? 0.2 : 0.45, ease: EASE_OUT_EXPO }}
      className="fixed inset-0 z-[200] flex flex-col items-center justify-between overflow-hidden bg-[#06090a] px-6 py-10 text-white select-none"
      style={{
        paddingTop: 'max(2.5rem, var(--eitaa-safe-top, 0px))',
        paddingBottom: 'max(2rem, var(--eitaa-safe-bottom, 0px))',
      }}
    >
      {/* Subtle architectural dual-brand warmth (10% accent budget, deep neutral field) */}
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <motion.div
          animate={{
            opacity: isLocked ? 0.24 : 0.16,
            scale: isLocked ? 1.15 : 1,
          }}
          transition={{ duration: 0.7, ease: EASE_OUT_EXPO }}
          className="absolute top-1/2 left-1/2 h-[380px] w-[380px] -translate-x-[72%] -translate-y-1/2 rounded-full bg-[#f27b1d]/35 blur-[110px]"
        />
        <motion.div
          animate={{
            opacity: isLocked ? 0.22 : 0.14,
            scale: isLocked ? 1.15 : 1,
          }}
          transition={{ duration: 0.7, ease: EASE_OUT_EXPO }}
          className="absolute top-1/2 left-1/2 h-[380px] w-[380px] -translate-x-[28%] -translate-y-1/2 rounded-full bg-[#14b8a6]/35 blur-[110px]"
        />
        {/* Fine studio alignment hairlines */}
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-gradient-to-r from-transparent via-white/[0.08] to-transparent" />
        <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-gradient-to-b from-transparent via-white/[0.07] to-transparent" />
      </div>

      {/* Four corner alignment crosshairs */}
      <div className="pointer-events-none relative flex w-full max-w-md items-center justify-between text-white/25" aria-hidden="true">
        <CrosshairTick />
        <span className="text-[11px] font-medium tracking-wide text-white/45">
          خیمه · برنامک ایتا
        </span>
        <CrosshairTick />
      </div>

      {/* Center Interlock Stage */}
      <div className="relative flex w-full max-w-md flex-col items-center justify-center">
        <div className="relative flex h-44 w-full items-center justify-center">
          {/* Concentric lock ripple emitted at moment of interlock */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={
              isLocked
                ? { opacity: [0.55, 0], scale: [0.78, 1.95] }
                : { opacity: 0, scale: 0.6 }
            }
            transition={{ duration: 0.85, ease: EASE_OUT_EXPO }}
            className="pointer-events-none absolute h-32 w-32 rounded-[2.25rem] border border-white/40"
          />
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.7 }}
            animate={
              isLocked
                ? { opacity: [0.4, 0], scale: [0.85, 1.48] }
                : { opacity: 0, scale: 0.7 }
            }
            transition={{ duration: 0.75, delay: 0.08, ease: EASE_OUT_EXPO }}
            className="pointer-events-none absolute h-32 w-32 rounded-[2.25rem] border border-teal-300/45"
          />

          {/* Orbiting precision `+` corner sparks around interlock */}
          {!prefersReduced &&
            [
              { x: -112, y: -56, delay: 0.05 },
              { x: 112, y: -56, delay: 0.12 },
              { x: -102, y: 60, delay: 0.18 },
              { x: 102, y: 60, delay: 0.08 },
            ].map((pos, idx) => (
              <motion.div
                key={idx}
                aria-hidden="true"
                initial={{ opacity: 0, scale: 0.4, x: pos.x * 1.25, y: pos.y * 1.25 }}
                animate={
                  isLocked
                    ? { opacity: [0.75, 0], scale: [1, 0.5], x: pos.x * 0.55, y: pos.y * 0.55 }
                    : isCross
                      ? { opacity: 0.45, scale: 1, x: pos.x, y: pos.y }
                      : { opacity: 0, scale: 0.4, x: pos.x * 1.25, y: pos.y * 1.25 }
                }
                transition={{ duration: 0.55, delay: pos.delay, ease: EASE_LOCK }}
                className="pointer-events-none absolute text-white/60"
              >
                <CrosshairTick className="h-3 w-3" />
              </motion.div>
            ))}

          {/* Unified Interlock Pair */}
          <motion.div
            animate={{
              scale: isRevealing ? 1.08 : isLocked ? 1.02 : 1,
            }}
            transition={{ duration: 0.5, ease: EASE_OUT_EXPO }}
            className="relative flex items-center justify-center"
            dir="ltr"
          >
            {/* Left Tile: Exact Official Eitaa Persian SVG Logo */}
            <motion.div
              initial={prefersReduced ? { x: -10, opacity: 1 } : { x: -88, opacity: 0, scale: 0.84, rotate: -6 }}
              animate={
                isLocked
                  ? { x: 8, opacity: 1, scale: 1, rotate: -2 }
                  : isCross
                    ? { x: -24, opacity: 1, scale: 1, rotate: 0 }
                    : { x: -52, opacity: 1, scale: 0.96, rotate: -2 }
              }
              transition={{ duration: prefersReduced ? 0.2 : 0.64, ease: EASE_LOCK }}
              className="relative z-10 flex h-24 sm:h-28 items-center justify-center px-1 sm:px-2"
            >
              {!eitaaLogoFailed ? (
                <img
                  src="/assets/eitaa-logo-persian.svg"
                  alt="لوگوی رسمی ایتا"
                  width={200}
                  height={95}
                  referrerPolicy="no-referrer"
                  onError={() => setEitaaLogoFailed(true)}
                  className="h-16 sm:h-20 w-auto object-contain drop-shadow-[0_12px_32px_rgba(255,117,52,0.35)]"
                />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-[1.15rem] bg-[#FF7534]">
                  <EitaaEmblemSvg />
                </div>
              )}
            </motion.div>

            {/* Center Interlock `+` Emblem */}
            <motion.div
              aria-hidden="true"
              initial={{ opacity: 0, scale: 0.3, rotate: -90 }}
              animate={
                isLocked
                  ? { opacity: 1, scale: 0.92, rotate: 0 }
                  : isCross
                    ? { opacity: 1, scale: 1.08, rotate: 0 }
                    : isApproaching
                      ? { opacity: 0.35, scale: 0.72, rotate: -45 }
                      : { opacity: 0, scale: 0.3 }
              }
              transition={{ duration: prefersReduced ? 0.2 : 0.5, ease: EASE_LOCK }}
              className="relative z-30 -mx-3 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/25 bg-[#090d0e] shadow-[0_0_24px_rgba(255,255,255,0.18)]"
            >
              <svg viewBox="0 0 24 24" className="h-4.5 w-4.5 text-white" fill="none">
                <path
                  d="M12 5v14M5 12h14"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            </motion.div>

            {/* Right Tile: Khime Logo */}
            <motion.div
              initial={prefersReduced ? { x: 10, opacity: 1 } : { x: 88, opacity: 0, scale: 0.84, rotate: 6 }}
              animate={
                isLocked
                  ? { x: -8, opacity: 1, scale: 1, rotate: 2 }
                  : isCross
                    ? { x: 24, opacity: 1, scale: 1, rotate: 0 }
                    : { x: 52, opacity: 1, scale: 0.96, rotate: 2 }
              }
              transition={{ duration: prefersReduced ? 0.2 : 0.64, ease: EASE_LOCK }}
              className="relative z-20 flex h-24 w-24 sm:h-28 sm:w-28 shrink-0 items-center justify-center rounded-[1.75rem] border border-teal-400/35 bg-[#0c1415] shadow-[0_18px_50px_-14px_rgba(20,184,166,0.45)]"
            >
              {!logoFailed ? (
                <img
                  src={APP_LOGO_URL}
                  alt="لوگوی خیمه"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="h-14 w-14 sm:h-16 sm:w-16 rounded-2xl object-contain"
                />
              ) : (
                <KhimeFallbackGlyph />
              )}
            </motion.div>
          </motion.div>
        </div>

        {/* Crisp Editorial Copy Lockup */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: isApproaching ? 0.72 : 1, y: isLocked ? 0 : 4 }}
          transition={{ duration: 0.55, ease: EASE_OUT_EXPO }}
          className="mt-6 text-center"
        >
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white [text-wrap:balance]">
            خیمه در ایتا
          </h1>
          <p className="mt-2.5 flex items-center justify-center gap-2 text-xs sm:text-sm font-medium text-white/60">
            <span>نوحه و مناجات</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span>متن هم‌زمان</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span>بدون نیاز به نصب</span>
          </p>
        </motion.div>
      </div>

      {/* Bottom Precision Progress Rail & Skip Control */}
      <div className="flex w-full max-w-xs flex-col items-center gap-4">
        <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <motion.div
            initial={{ scaleX: 0 }}
            animate={{ scaleX: progressScale }}
            transition={{ duration: prefersReduced ? 0.2 : 0.6, ease: EASE_OUT_EXPO }}
            style={{ transformOrigin: 'right center' }}
            className="h-full w-full bg-gradient-to-l from-[#14b8a6] via-white/90 to-[#f27b1d]"
          />
        </div>
        <button
          type="button"
          onClick={() => {
            eitaaHapticImpact('light');
            onComplete();
          }}
          className="inline-flex min-h-[44px] items-center justify-center px-5 text-xs font-semibold text-white/55 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400/70 rounded-xl whitespace-nowrap"
        >
          ورود سریع
        </button>
      </div>
    </motion.div>
  );
}
