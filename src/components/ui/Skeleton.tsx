import React, { useEffect } from 'react';

// Inject shimmer keyframe once
let shimmerInjected = false;
function injectShimmer() {
  if (shimmerInjected || typeof document === 'undefined') return;
  shimmerInjected = true;
  const style = document.createElement('style');
  style.textContent = `
    @keyframes khime-shimmer {
      0%   { background-position: -200% 0 }
      100% { background-position:  200% 0 }
    }
    .khime-skeleton {
      background: linear-gradient(
        90deg,
        rgba(255,255,255,0.05) 25%,
        rgba(255,255,255,0.12) 50%,
        rgba(255,255,255,0.05) 75%
      );
      background-size: 200% 100%;
      animation: khime-shimmer 1.5s infinite;
    }
  `;
  document.head.appendChild(style);
}

type SkeletonProps = {
  width?: string;
  height?: string;
  rounded?: 'sm' | 'md' | 'lg' | 'full';
  className?: string;
  style?: React.CSSProperties;
};

const ROUNDED: Record<NonNullable<SkeletonProps['rounded']>, string> = {
  sm: '4px',
  md: '8px',
  lg: '16px',
  full: '9999px',
};

export function Skeleton({ width = '100%', height = '1rem', rounded = 'md', className = '', style }: SkeletonProps) {
  useEffect(() => { injectShimmer(); }, []);
  return (
    <div
      className={`khime-skeleton ${className}`}
      style={{ width, height, borderRadius: ROUNDED[rounded], flexShrink: 0, ...style }}
    />
  );
}

// ── TrackRowSkeleton ──────────────────────────────────────────────────────────
export function TrackRowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-2 py-2">
      <Skeleton width="40px" height="40px" rounded="sm" />
      <div className="flex-1 space-y-2">
        <Skeleton height="12px" width="60%" rounded="full" />
        <Skeleton height="10px" width="40%" rounded="full" />
      </div>
    </div>
  );
}

// ── PlaylistCardSkeleton ──────────────────────────────────────────────────────
export function PlaylistCardSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Skeleton width="100%" height="0" className="aspect-square" rounded="lg" style={{ paddingBottom: '100%', height: 'unset' } as React.CSSProperties} />
      <Skeleton height="12px" width="80%" rounded="full" />
      <Skeleton height="10px" width="50%" rounded="full" />
    </div>
  );
}

// ── HomePageSkeleton ──────────────────────────────────────────────────────────
export function HomePageSkeleton() {
  return (
    <div className="px-4 py-5 sm:p-6 space-y-8 pb-36" dir="rtl">
      {/* Hero / greeting */}
      <div className="space-y-3">
        <Skeleton height="14px" width="30%" rounded="full" />
        <Skeleton height="28px" width="55%" rounded="lg" />
        <Skeleton height="12px" width="70%" rounded="full" />
      </div>

      {/* Row 1 — playlists */}
      <div className="space-y-3">
        <Skeleton height="16px" width="25%" rounded="full" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <PlaylistCardSkeleton key={i} />
          ))}
        </div>
      </div>

      {/* Row 2 — tracks */}
      <div className="space-y-3">
        <Skeleton height="16px" width="25%" rounded="full" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <PlaylistCardSkeleton key={i} />
          ))}
        </div>
      </div>

      {/* Track list sample */}
      <div className="space-y-1">
        {Array.from({ length: 5 }).map((_, i) => (
          <TrackRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
