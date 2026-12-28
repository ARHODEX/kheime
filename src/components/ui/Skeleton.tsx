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

export function ArtistCardSkeleton() {
  return (
    <div className="flex flex-col items-center gap-2.5 p-2" aria-hidden="true">
      <Skeleton width="100%" height="0" className="aspect-square" rounded="full" style={{ paddingBottom: '100%', height: 'unset' }} />
      <Skeleton height="12px" width="70%" rounded="sm" />
      <Skeleton height="10px" width="42%" rounded="sm" />
    </div>
  );
}

export function HomePageSkeleton() {
  return (
    <div className="px-4 py-5 sm:p-6 space-y-8 pb-36" dir="rtl" role="status" aria-label="در حال بارگذاری">
      {/* Hero slider placeholder */}
      <Skeleton height="184px" width="100%" rounded="lg" className="sm:h-[220px]" />

      {/* Quick genres row */}
      <div className="flex gap-2.5 overflow-hidden">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="shrink-0">
            <Skeleton height="38px" width={i % 2 === 0 ? '96px' : '116px'} rounded="full" />
          </div>
        ))}
      </div>

      {/* Top tracks row */}
      <div className="space-y-3">
        <Skeleton height="18px" width="160px" rounded="sm" />
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className={i === 4 ? 'hidden lg:block' : i >= 2 ? 'hidden sm:block' : ''}>
              <PlaylistCardSkeleton />
            </div>
          ))}
        </div>
      </div>

      {/* Top artists row */}
      <div className="space-y-3">
        <Skeleton height="18px" width="150px" rounded="sm" />
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={i === 5 ? 'hidden lg:block' : i >= 3 ? 'hidden sm:block' : ''}>
              <ArtistCardSkeleton />
            </div>
          ))}
        </div>
      </div>

      {/* Recent tracks list */}
      <div className="space-y-1.5">
        <Skeleton height="18px" width="140px" rounded="sm" className="mb-2" />
        {Array.from({ length: 4 }).map((_, i) => (
          <TrackRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
