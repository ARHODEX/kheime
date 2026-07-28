import { motion } from 'motion/react';
import { APP_LOGO_URL, BRAND, BRAND_NAME } from '../lib/brand';
import { BrandWordmark } from './BrandWordmark';

type Props = {
  progress?: number;
  stage?: string;
};

export function AppLoadingSplash({ progress = 18, stage = 'درحال اتصال...' }: Props) {
  const pct = Math.max(0, Math.min(100, Math.round(progress)));

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[100] flex min-h-[100dvh] items-center justify-center bg-[#121212] p-4 overflow-hidden"
      dir="rtl"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-32 -left-32 h-[55vw] w-[55vw] rounded-full blur-3xl opacity-20"
        style={{ background: 'radial-gradient(circle at 30% 30%, hsl(var(--primary)), transparent 60%)' }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-40 -right-32 h-[60vw] w-[60vw] rounded-full blur-3xl opacity-15"
        style={{ background: 'radial-gradient(circle at 70% 70%, hsl(var(--primary) / 0.8), transparent 60%)' }}
      />

      <motion.div
        initial={{ scale: 0.92, opacity: 0, y: 12 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        className="relative flex w-[min(400px,calc(100vw-2rem))] flex-col items-center rounded-3xl border border-white/10 bg-black/50 p-8 shadow-2xl shadow-black/50 backdrop-blur-xl"
      >
        <div className="relative mb-6" aria-hidden>
          <span className="absolute inset-0 -m-3 rounded-3xl border border-primary/25 animate-ping opacity-45" />
          <span className="absolute inset-0 -m-1.5 rounded-2xl bg-primary/10 blur-md" />
          <img
            src={APP_LOGO_URL}
            alt={BRAND_NAME}
            width={88}
            height={88}
            className="relative h-[5.5rem] w-[5.5rem] rounded-2xl object-cover shadow-lg shadow-black/40 ring-1 ring-white/10"
            decoding="async"
          />
        </div>

        <BrandWordmark as="h1" className="text-3xl sm:text-4xl tracking-tight" />
        <p className="mt-2 max-w-[16rem] text-center text-sm text-slate-400 font-medium">{BRAND.tagline}</p>

        <div className="mt-8 w-full space-y-2">
          <div className="flex w-full items-center justify-between text-[10px] font-black uppercase tracking-[0.2em] text-slate-500">
            <span>درحال بارگذاری</span>
            <span className="tabular-nums text-primary font-bold">{pct.toLocaleString('fa-IR', { useGrouping: false })}٪</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
              className="h-full rounded-full bg-primary shadow-[0_0_16px_rgba(20,184,166,0.45)]"
            />
          </div>
          <p className="min-h-5 pt-1 text-center text-xs font-semibold tracking-wider text-slate-500">
            {stage}
          </p>
        </div>
      </motion.div>
    </motion.div>
  );
}
