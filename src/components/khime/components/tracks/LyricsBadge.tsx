import React from 'react';

type LyricsBadgeProps = {
  kind?: 'synced' | 'plain' | null;
  className?: string;
};

/**
 * Compact rounded square "E" badge indicating a track has lyrics available.
 * Teal accent distinguishes synced (time-coded) lyrics from plain lyrics.
 */
export function LyricsBadge({ kind = 'plain', className = '' }: LyricsBadgeProps) {
  const isSynced = kind === 'synced';
  const title = isSynced
    ? 'دارای متن نوا (همگام‌سازی‌شده / Synced)'
    : 'دارای متن نوا';

  return (
    <span
      dir="ltr"
      title={title}
      aria-label={title}
      className={`inline-flex items-center justify-center shrink-0 w-[17px] h-[17px] rounded-[4px] text-[10px] font-black leading-none select-none border ${
        isSynced
          ? 'bg-teal-500/20 text-teal-300 border-teal-400/45'
          : 'bg-white/[0.12] text-gray-200 border-white/25'
      } ${className}`}
    >
      E
    </span>
  );
}
