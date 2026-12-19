import React from 'react';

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
  lg: '14px',
  full: '9999px',
};

export function Skeleton({ width = '100%', height = '1rem', rounded = 'md', className = '', style }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={`khime-skeleton ${className}`}
      style={{ width, height, borderRadius: ROUNDED[rounded], flexShrink: 0, ...style }}
    />
  );
}

export function TrackRowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-2 py-2" aria-hidden="true">
      <Skeleton width="44px" height="44px" rounded="md" />
      <div className="flex-1 space-y-2">
        <Skeleton height="12px" width="58%" rounded="sm" />
        <Skeleton height="10px" width="38%" rounded="sm" />
      </div>
    </div>
  );
}

export function PlaylistCardSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      <Skeleton width="100%" height="0" className="aspect-square" rounded="lg" style={{ paddingBottom: '100%', height: 'unset' }} />
      <Skeleton height="12px" width="76%" rounded="sm" />
      <Skeleton height="10px" width="48%" rounded="sm" />
    </div>
  );
}

export function HomePageSkeleton() {
  return (
    <div className="px-4 py-5 sm:p-6 space-y-8 pb-36" dir="rtl" role="status" aria-label="در حال بارگذاری">
      <div className="space-y-3">
        <Skeleton height="14px" width="28%" rounded="sm" />
        <Skeleton height="28px" width="50%" rounded="md" />
        <Skeleton height="12px" width="66%" rounded="sm" />
      </div>
      <div className="space-y-3">
        <Skeleton height="16px" width="22%" rounded="sm" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <PlaylistCardSkeleton key={i} />
          ))}
        </div>
      </div>
      <div className="space-y-3">
        <Skeleton height="16px" width="22%" rounded="sm" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <PlaylistCardSkeleton key={i} />
          ))}
        </div>
      </div>
      <div className="space-y-1">
        {Array.from({ length: 5 }).map((_, i) => (
          <TrackRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
