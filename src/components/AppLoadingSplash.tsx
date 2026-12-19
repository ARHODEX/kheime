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
      className="fixed inset-0 z-[100] flex min-h-[100dvh] items-center justify-center bg-[var(--kh-bg-canvas)] p-4 overflow-hidden"
      dir="rtl"
      role="status"
      aria-live="polite"
      aria-label="در حال بارگذاری برنامه"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-32 -left-32 h-[50vw] w-[50vw] rounded-full blur-3xl opacity-[0.10]"
        style={{ background: 'radial-gradient(circle at 30% 30%, var(--kh-accent), transparent 62%)' }}
      />

      <motion.div
        initial={{ scale: 0.96, opacity: 0, y: 10 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        className="relative flex w-[min(380px,calc(100vw-2rem))] flex-col items-center rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] p-8 shadow-2xl"
      >
        <div className="relative mb-6" aria-hidden>
          <img
            src={APP_LOGO_URL}
            alt={BRAND_NAME}
            width={80}
            height={80}
            className="relative h-20 w-20 rounded-2xl object-cover ring-1 ring-[var(--kh-border-default)]"
            decoding="async"
          />
        </div>

        <BrandWordmark as="h1" className="text-3xl sm:text-4xl tracking-tight" />
        <p className="mt-2 max-w-[16rem] text-center text-sm text-[var(--kh-text-secondary)] font-medium">
          {BRAND.tagline}
        </p>

        <div className="mt-8 w-full space-y-2.5">
          <div className="flex w-full items-center justify-between text-xs font-bold text-[var(--kh-text-muted)]">
            <span>در حال آماده‌سازی</span>
            <span className="kh-num text-[var(--kh-accent)]">
              {pct.toLocaleString('fa-IR', { useGrouping: false })}٪
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--kh-bg-surface)]">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${pct}%` }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
              className="h-full rounded-full bg-[var(--kh-accent)]"
            />
          </div>
          <p className="min-h-5 pt-0.5 text-center text-xs font-medium text-[var(--kh-text-muted)]">
            {stage}
          </p>
        </div>
      </motion.div>
    </motion.div>
  );
}
