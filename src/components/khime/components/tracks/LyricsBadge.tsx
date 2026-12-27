import React from 'react';

type LyricsBadgeProps = {
  kind?: 'synced' | 'plain' | null;
  size?: 'sm' | 'md';
  className?: string;
};

/**
 * Compact rounded square badge indicating a track's lyrics type:
 * - "E" (teal) for synced / time-coded lyrics
 * - "T" (neutral) for plain / non-timestamped lyrics
 */
export function LyricsBadge({ kind = 'plain', size = 'sm', className = '' }: LyricsBadgeProps) {
  const isSynced = kind === 'synced';
  const label = isSynced ? 'E' : 'T';
  const title = isSynced
    ? 'متن زمان‌دار (همگام‌سازی‌شده با پخش)'
    : 'متن ساده (بدون زمان‌بندی)';

  const sizeClass =
    size === 'md'
      ? 'w-[20px] h-[20px] rounded-[5px] text-[11px]'
      : 'w-[17px] h-[17px] rounded-[4px] text-[10px]';

  return (
    <span
      dir="ltr"
      title={title}
      aria-label={title}
      className={`inline-flex items-center justify-center shrink-0 font-black leading-none select-none border transition-colors ${sizeClass} ${
        isSynced
          ? 'bg-teal-500/20 text-teal-300 border-teal-400/50'
          : 'bg-white/[0.10] text-slate-200 border-white/25'
      } ${className}`}
    >
      {label}
    </span>
  );
}
