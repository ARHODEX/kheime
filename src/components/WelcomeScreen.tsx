import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { BRAND_NAME } from '../lib/brand';

interface WelcomeScreenProps {
  onComplete: () => void;
}

// Animated background — pure CSS/SVG, no <foreignObject> (it doesn't paint
// reliably on iOS Safari / older Android WebViews, which was the root cause
// of the broken mobile animations). All motion uses plain DOM nodes.
function AnimatedBackdrop({ slideIndex }: { slideIndex: number }) {
  const palettes = [
    { a: '#14b8a6', b: '#22d3ee', c: '#8b5cf6' },
    { a: '#f97316', b: '#ec4899', c: '#a855f7' },
    { a: '#10b981', b: '#06b6d4', c: '#3b82f6' },
    { a: '#eab308', b: '#f43f5e', c: '#22c55e' },
    { a: '#06b6d4', b: '#14b8a6', c: '#fbbf24' },
  ];
  const c = palettes[slideIndex % palettes.length];

  const notes = useMemo(() => {
    return Array.from({ length: 14 }).map((_, i) => ({
      left: (i * 7 + 13) % 100,
      size: 12 + ((i * 3) % 14),
      duration: 9 + (i % 6),
      delay: (i * 0.55) % 6,
      drift: ((i % 5) - 2) * 12,
    }));
  }, []);

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      <motion.div
        aria-hidden
        className="absolute -top-32 -left-32 w-[60vw] h-[60vw] rounded-full blur-3xl opacity-50"
        animate={{ x: [0, 30, -20, 0], y: [0, 20, -10, 0], scale: [1, 1.1, 0.95, 1] }}
        transition={{ duration: 14, repeat: Infinity, ease: 'easeInOut' }}
        style={{ background: `radial-gradient(circle at 30% 30%, ${c.a}, transparent 60%)` }}
      />
      <motion.div
        aria-hidden
        className="absolute -bottom-40 -right-32 w-[65vw] h-[65vw] rounded-full blur-3xl opacity-50"
        animate={{ x: [0, -30, 25, 0], y: [0, -25, 15, 0], scale: [1, 0.9, 1.05, 1] }}
        transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
        style={{ background: `radial-gradient(circle at 70% 70%, ${c.b}, transparent 60%)` }}
      />
      <motion.div
        aria-hidden
        className="absolute top-1/3 left-1/2 -translate-x-1/2 w-[50vw] h-[50vw] rounded-full blur-3xl opacity-40"
        animate={{ x: [0, 20, -20, 0], y: [0, -20, 20, 0], scale: [1, 1.05, 0.95, 1] }}
        transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }}
        style={{ background: `radial-gradient(circle at 50% 50%, ${c.c}, transparent 60%)` }}
      />

      {/* Floating note glyphs as plain DOM <div>s so iOS animates them. */}
      <div className="absolute inset-0">
        {notes.map((n, i) => (
          <div
            key={i}
            className="welcome-note"
            style={{
              left: `${n.left}%`,
              width: `${n.size}px`,
              height: `${n.size}px`,
              animationDuration: `${n.duration}s`,
              animationDelay: `${n.delay}s`,
              ['--drift' as any]: `${n.drift}px`,
            }}
          >
            <svg viewBox="0 0 24 24" fill="rgba(255,255,255,0.5)" stroke="rgba(255,255,255,0.4)" strokeWidth="1">
              <path d="M9 17V5l12-2v12" />
              <circle cx="6" cy="17" r="3" />
              <circle cx="18" cy="15" r="3" />
            </svg>
          </div>
        ))}
      </div>

      <div
        aria-hidden
        className="absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)',
          backgroundSize: '40px 40px',
        }}
      />

      <style>{`
        .welcome-note {
          position: absolute;
          top: 110%;
          opacity: 0;
          animation-name: noteRise;
          animation-iteration-count: infinite;
          animation-timing-function: linear;
          will-change: transform, opacity;
        }
        @keyframes noteRise {
          0%   { transform: translate3d(0, 0, 0) rotate(-12deg); opacity: 0; }
          12%  { opacity: 0.85; }
          50%  { transform: translate3d(var(--drift, 0px), -60vh, 0) rotate(0deg); opacity: 0.85; }
          90%  { opacity: 0.6; }
          100% { transform: translate3d(calc(var(--drift, 0px) * 0.4), -120vh, 0) rotate(18deg); opacity: 0; }
        }
        @keyframes pulseRing {
          0%, 100% { transform: scale(1); opacity: 0.6; }
          50% { transform: scale(1.18); opacity: 0.1; }
        }
        @keyframes orbit {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        @keyframes equalizerA { 0%, 100% { height: 22%; } 50% { height: 92%; } }
        @keyframes equalizerB { 0%, 100% { height: 60%; } 50% { height: 30%; } }
        @keyframes equalizerC { 0%, 100% { height: 38%; } 50% { height: 80%; } }
        @keyframes equalizerD { 0%, 100% { height: 70%; } 50% { height: 18%; } }
        @keyframes heartBeat { 0%, 100% { transform: scale(1); } 25% { transform: scale(1.15); } 50% { transform: scale(0.95); } 75% { transform: scale(1.08); } }
        @keyframes float-y { 0%, 100% { transform: translateY(0px); } 50% { transform: translateY(-4px); } }
        @keyframes radiate {
          0% { transform: scale(0.6); opacity: 0.0; }
          40% { opacity: 0.45; }
          100% { transform: scale(1.8); opacity: 0; }
        }
        @media (prefers-reduced-motion: reduce) {
          .welcome-note { animation: none !important; opacity: 0.4; transform: translateY(-30vh); }
        }
      `}</style>
    </div>
  );
}

// ============================================================================
// Scene-level icons — composed SVGs with gradients, depth, and motion.
// ============================================================================

function VinylScene() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <span className="absolute w-32 h-32 rounded-full" style={{ background: 'radial-gradient(circle, rgba(34,197,94,0.55), transparent 70%)' }} />
      <span className="absolute w-24 h-24 rounded-full border-2 border-teal-300/40" style={{ animation: 'pulseRing 2.6s ease-in-out infinite' }} />
      <div className="relative w-20 h-20 rounded-full shadow-2xl" style={{ background: 'radial-gradient(circle at 30% 30%, #1f2937, #050505 80%)', animation: 'orbit 12s linear infinite' }}>
        <span className="absolute inset-3 rounded-full border border-white/10" />
        <span className="absolute inset-6 rounded-full border border-white/10" />
        <span className="absolute inset-0 m-auto w-3 h-3 rounded-full bg-teal-400 shadow-[0_0_12px_rgba(16,185,129,0.8)]" />
        <span className="absolute left-1/2 top-1/2 w-px h-9 bg-gradient-to-b from-white/80 to-transparent -translate-x-1/2 -translate-y-full origin-bottom rotate-[35deg]" />
      </div>
    </div>
  );
}

// Story: a paper-airplane-style heart-letter sailing across a soft glow.
// More expressive than the previous heart glyph — feels like a story.
function StoryScene() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <span className="absolute w-32 h-32 rounded-full" style={{ background: 'radial-gradient(circle, rgba(244,63,94,0.45), transparent 70%)' }} />

      {/* Trailing dotted path */}
      <svg viewBox="0 0 100 60" className="absolute inset-0 w-full h-full opacity-70">
        <defs>
          <linearGradient id="trail" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="rgba(255,255,255,0)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0.6)" />
          </linearGradient>
        </defs>
        <path d="M5 50 Q 30 10 60 30 T 95 12" stroke="url(#trail)" strokeWidth="1.5" fill="none" strokeDasharray="2 3" />
      </svg>

      {/* Airplane + heart fused */}
      <div className="relative" style={{ animation: 'float-y 2.4s ease-in-out infinite' }}>
        <svg viewBox="0 0 64 64" className="w-16 h-16 drop-shadow-xl">
          <defs>
            <linearGradient id="planeFill" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fb7185" />
              <stop offset="60%" stopColor="#f97316" />
              <stop offset="100%" stopColor="#facc15" />
            </linearGradient>
            <linearGradient id="planeWing" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#fecaca" stopOpacity="0.65" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0.85" />
            </linearGradient>
          </defs>
          {/* Body */}
          <path d="M6 40 L60 14 L42 36 L24 30 Z" fill="url(#planeFill)" stroke="white" strokeOpacity="0.6" strokeWidth="1.5" strokeLinejoin="round" />
          {/* Fold / wing */}
          <path d="M24 30 L42 36 L30 48 Z" fill="url(#planeWing)" stroke="white" strokeOpacity="0.5" strokeWidth="1" strokeLinejoin="round" />
          {/* Tiny heart on the body */}
          <path d="M44 26c0-1.8-2-3-3.5-2.4-0.8-1.4-3-1.4-3.8 0C35 23 33 24.2 33 26c0 2.4 4 4.4 5.5 5.2 1.5-0.8 5.5-2.8 5.5-5.2z" fill="#fff" opacity="0.9" />
        </svg>
      </div>

      {/* Glints */}
      <span className="absolute top-2 right-4 w-1.5 h-1.5 rounded-full bg-white/80 animate-pulse" />
      <span className="absolute bottom-3 left-6 w-1 h-1 rounded-full bg-white/60" />
    </div>
  );
}

// Telpat: two waveform avatars connected by a pulsing signal.
function TelpatScene() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <span className="absolute w-32 h-32 rounded-full" style={{ background: 'radial-gradient(circle, rgba(16,185,129,0.5), transparent 70%)' }} />
      <span className="absolute w-20 h-20 rounded-full border border-teal-300/30" style={{ animation: 'radiate 3s ease-out infinite' }} />
      <span className="absolute w-20 h-20 rounded-full border border-teal-400/30" style={{ animation: 'radiate 3s ease-out 1s infinite' }} />

      <svg viewBox="0 0 120 80" className="relative w-[88%] h-auto drop-shadow-xl">
        <defs>
          <linearGradient id="avA" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#14b8a6" />
            <stop offset="100%" stopColor="#10b981" />
          </linearGradient>
          <linearGradient id="avB" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#f59e0b" />
          </linearGradient>
          <linearGradient id="signal" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.3" />
            <stop offset="50%" stopColor="#ffffff" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#fbbf24" stopOpacity="0.3" />
          </linearGradient>
        </defs>

        {/* Avatar A */}
        <g transform="translate(8 18)">
          <circle cx="18" cy="22" r="22" fill="url(#avA)" stroke="white" strokeOpacity="0.6" strokeWidth="1.5" />
          {/* Headphones bow */}
          <path d="M2 22 Q18 -2 34 22" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
          <rect x="0" y="18" width="6" height="10" rx="2" fill="white" />
          <rect x="30" y="18" width="6" height="10" rx="2" fill="white" />
        </g>

        {/* Connecting signal */}
        <path d="M52 40 Q60 22 68 40 Q76 58 84 40" stroke="url(#signal)" strokeWidth="3" fill="none" strokeLinecap="round">
          <animate attributeName="stroke-dasharray" values="0 60; 30 30; 60 0" dur="2.2s" repeatCount="indefinite" />
        </path>

        {/* Avatar B */}
        <g transform="translate(74 18)">
          <circle cx="18" cy="22" r="22" fill="url(#avB)" stroke="white" strokeOpacity="0.6" strokeWidth="1.5" />
          <path d="M2 22 Q18 -2 34 22" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" />
          <rect x="0" y="18" width="6" height="10" rx="2" fill="white" />
          <rect x="30" y="18" width="6" height="10" rx="2" fill="white" />
        </g>
      </svg>
    </div>
  );
}

function SparkleScene() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <span className="absolute w-28 h-28 rounded-full" style={{ background: 'radial-gradient(circle, rgba(251,191,36,0.55), transparent 70%)' }} />
      <svg viewBox="0 0 64 64" className="w-16 h-16">
        <defs>
          <linearGradient id="sparkleFill" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#f97316" />
          </linearGradient>
        </defs>
        <path d="M32 6l4 14 14 4-14 4-4 14-4-14-14-4 14-4z" fill="url(#sparkleFill)" stroke="white" strokeOpacity="0.4" />
        <circle cx="14" cy="50" r="3" fill="white" opacity="0.8" />
        <circle cx="52" cy="46" r="2" fill="white" opacity="0.6" />
        <circle cx="48" cy="14" r="2" fill="white" opacity="0.6" />
      </svg>
    </div>
  );
}

function MailScene() {
  return (
    <div className="relative w-full h-full flex items-center justify-center">
      <span className="absolute w-28 h-28 rounded-full" style={{ background: 'radial-gradient(circle, rgba(56,189,248,0.55), transparent 70%)' }} />
      <svg viewBox="0 0 64 64" className="w-16 h-14">
        <defs>
          <linearGradient id="envFill" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="100%" stopColor="#6366f1" />
          </linearGradient>
        </defs>
        <rect x="8" y="14" width="48" height="34" rx="6" fill="url(#envFill)" stroke="white" strokeOpacity="0.5" />
        <path d="M8 18l24 18 24-18" fill="none" stroke="white" strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M22 38l-8 8M42 38l8 8" fill="none" stroke="white" strokeOpacity="0.6" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </div>
  );
}

interface Slide {
  eyebrow: string;
  title: string;
  body: React.ReactNode;
  Scene: () => React.JSX.Element;
  accent: string;
  cta?: string;
}

export default function WelcomeScreen({ onComplete }: WelcomeScreenProps) {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const startX = useRef<number | null>(null);

  const slides: Slide[] = useMemo(
    () => [
      {
        eyebrow: 'خوش‌آمدید',
        title: `خوش‌آمدید به ${BRAND_NAME}`,
        accent: 'from-teal-400 to-cyan-400',
        Scene: VinylScene,
        body: (
          <>
            <p>یک برنامه موسیقی ساخته شده برای دوستان و افرادی که به آنها اهمیت می‌دهید.</p>
            <p className="mt-3 text-gray-300">برای دیدن بخش‌های مختلف برنامه، راهنمای کوتاه را دنبال کنید.</p>
          </>
        ),
      },
      {
        eyebrow: 'داستان ما',
        title: `چرا ${BRAND_NAME} وجود دارد؟`,
        accent: 'from-rose-400 to-orange-400',
        Scene: StoryScene,
        body: (
          <>
            <p>
              من {BRAND_NAME} را برای فردی که برایم بیشترین اهمیت را داشت ساختم — کسی که می‌خواستم موسیقی‌هایم را با او به اشتراک بگذارم، در زمان‌هایی که قطعی‌ها و فیلترینگ ما را از اسپاتیفای دور نگه می‌داشت.
            </p>
            <p className="mt-3 text-gray-300">
              زندگی مسیر دیگری را پیش گرفت و من هرگز نتوانستم این برنامه را آن‌طور که تصور می‌کردم به دست او برسانم.
            </p>
            <p className="mt-3 text-gray-300">
              بنابراین آن را اینجا به صورت عمومی قرار می‌دهم: فضایی دنج برای گوش دادن به موسیقی در کنار هم، حتی زمانی که دنیا این کار را سخت می‌کند.
            </p>
            <p className="mt-3 text-teal-300 font-bold">
              اگر لحظات زیبایی برای به اشتراک گذاشتن دارید، تلپات برای همین است — با کسی که دوستش دارید موسیقی گوش کنید.
            </p>
          </>
        ),
      },
      {
        eyebrow: 'تلپات',
        title: 'تلپات قلب تپنده برنامه است',
        accent: 'from-teal-400 to-teal-300',
        Scene: TelpatScene,
        body: (
          <>
            <p>تلپات به گروهی از دوستان اجازه می‌دهد تا یک نوا را کاملاً همزمان گوش دهند.</p>
            <p className="mt-3">یک اتاق بسازید، لینک آن را با دیگران به اشتراک بگذارید و به صورت زنده با هم گوش کنید و گفتگو کنید.</p>
            <p className="mt-3 text-gray-300">سایر بخش‌های برنامه (جستجو، لیست‌های پخش، آمار) مشابه پخش‌کننده‌های موسیقی دیگری است که می‌شناسید.</p>
          </>
        ),
      },
      {
        eyebrow: 'نسخه آزمایشی',
        title: 'ما هنوز در نسخه آزمایشی هستیم',
        accent: 'from-amber-300 to-orange-400',
        Scene: SparkleScene,
        body: (
          <>
            <p>برنامه {BRAND_NAME} هنوز به صورت رسمی منتشر نشده و آرشیو آن جهانی نیست.</p>
            <p className="mt-3">ما لیست‌های پخش متنوعی را از آرشیو خودمان بر اساس سبک‌های مختلف گلچین کرده‌ایم.</p>
            <p className="mt-3">همچنین می‌توانید نواهای خود را بارگذاری کرده و با جامعه کاربران به اشتراک بگذارید.</p>
            <p className="mt-3 text-gray-300">(ما چند پیشنهاد عالی در سبک‌های مختلف قرار داده‌ایم تا از روز اول نواهای خوبی برای شنیدن داشته باشید.)</p>
          </>
        ),
      },
      {
        eyebrow: 'بازخورد',
        title: 'نظرات شما برای ما مهم است',
        accent: 'from-sky-400 to-indigo-400',
        Scene: MailScene,
        body: (
          <>
            <p>مشکلی دیده‌اید؟ ایده‌ای دارید؟ به ما بگویید — دکمه "ارسال بازخورد" در برنامه وجود دارد.</p>
            <p className="mt-3">ثبت‌نام نیاز به کد معرف دارد. اگر دوستی آن را برای شما نفرستاده، می‌توانید از کد عمومی <span className="font-mono bg-white/10 rounded-md px-2 py-0.5 mx-1">Monty</span> استفاده کنید.</p>
            <p className="mt-4 text-teal-300 font-bold">بیایید شروع کنیم!</p>
          </>
        ),
        cta: `ورود به ${BRAND_NAME}`,
      },
    ],
    [],
  );

  const last = slides.length - 1;

  const goNext = () => {
    if (index >= last) {
      onComplete();
      return;
    }
    setDirection(1);
    setIndex((i) => Math.min(last, i + 1));
  };
  const goPrev = () => {
    if (index <= 0) return;
    setDirection(-1);
    setIndex((i) => Math.max(0, i - 1));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') goNext();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'Escape') onComplete();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  const handleTouchStart = (e: React.TouchEvent) => {
    startX.current = e.touches[0].clientX;
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    if (startX.current == null) return;
    const dx = e.changedTouches[0].clientX - startX.current;
    if (dx < -45) goNext();
    else if (dx > 45) goPrev();
    startX.current = null;
  };

  const slide = slides[index];
  const Scene = slide.Scene;

  return (
    <div
      className="fixed inset-0 z-[100] bg-[#050808] text-white overflow-hidden"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      dir="rtl"
    >
      <AnimatedBackdrop slideIndex={index} />

      <div className="relative z-10 h-full min-h-[100dvh] flex flex-col">
        {/* Top bar */}
        <div className="flex items-center justify-between px-4 sm:px-6 md:px-10 pt-[max(env(safe-area-inset-top,0px),1rem)] pb-2">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-md bg-[#14b8a6] flex items-center justify-center shadow-lg shadow-teal-500/30">
              <svg viewBox="0 0 24 24" className="w-4 h-4 text-black" fill="currentColor"><path d="M9 17V5l12-2v12" /><circle cx="6" cy="17" r="3" /><circle cx="18" cy="15" r="3" /></svg>
            </span>
            <span className="font-black tracking-tight">{BRAND_NAME}</span>
          </div>
          <button
            type="button"
            onClick={onComplete}
            className="text-xs sm:text-sm font-bold text-gray-300 hover:text-white px-3 py-1.5 rounded-full border border-white/15 hover:bg-white/5 transition-colors"
          >
            رد کردن
          </button>
        </div>

        {/* Slide content */}
        <div className="flex-1 flex items-center justify-center px-5 sm:px-10 pb-32 sm:pb-28">
          <div className="w-full max-w-2xl text-right">
            <AnimatePresence mode="wait" custom={direction}>
              <motion.div
                key={index}
                custom={direction}
                initial={{ opacity: 0, x: direction === 1 ? -40 : 40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: direction === 1 ? 40 : -40 }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className={`inline-flex items-center justify-center w-28 h-28 rounded-3xl bg-gradient-to-br ${slide.accent} shadow-2xl mb-6 sm:mb-7`}>
                  <div className="w-full h-full flex items-center justify-center bg-black/40 backdrop-blur-sm rounded-3xl overflow-hidden">
                    <Scene />
                  </div>
                </div>
                <p className="text-[11px] sm:text-xs font-black uppercase tracking-[0.3em] text-teal-300 mb-2">{slide.eyebrow}</p>
                <h1 className="text-3xl sm:text-5xl md:text-6xl font-black tracking-tight leading-[1.05] mb-4 sm:mb-6">
                  {slide.title}
                </h1>
                <div className="text-base sm:text-lg text-gray-200 leading-8 max-w-xl">
                  {slide.body}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>

        {/* Footer: dots + nav */}
        <div className="absolute left-0 right-0 bottom-0 px-4 sm:px-6 md:px-10 pb-[max(env(safe-area-inset-bottom,0px),1.25rem)]">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={goPrev}
              disabled={index === 0}
              className={`inline-flex items-center justify-center w-12 h-12 rounded-full border transition-all ${index === 0 ? 'opacity-30 cursor-not-allowed border-white/10' : 'border-white/15 hover:bg-white/5 active:scale-95'}`}
              aria-label="قبلی"
            >
              <ChevronLeft size={20} className="rotate-180" />
            </button>

            <div className="flex items-center gap-1.5 animate-pulse-ring">
              {slides.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setDirection(i > index ? 1 : -1);
                    setIndex(i);
                  }}
                  aria-label={`Slide ${i + 1}`}
                  className={`transition-all rounded-full ${i === index ? 'w-7 h-2 bg-teal-400' : 'w-2 h-2 bg-white/25 hover:bg-white/40'}`}
                />
              ))}
            </div>

            <button
              type="button"
              onClick={goNext}
              className={`inline-flex items-center gap-2 h-12 px-5 sm:px-6 rounded-full font-black text-sm sm:text-base shadow-2xl transition-transform active:scale-95 ${index === last ? 'bg-teal-400 text-black' : 'bg-white text-black'}`}
            >
              <span>{index === last ? slide.cta || 'شروع کار' : 'بعدی'}</span>
              <ArrowRight size={18} className="rotate-180" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
