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

export function ArtistProfileSkeleton() {
  return (
    <div className="flex-1 w-full pb-28" dir="rtl" role="status" aria-label="در حال بارگذاری پروفایل مداح">
      {/* Banner */}
      <Skeleton height="220px" width="100%" rounded="sm" className="sm:h-[260px] !rounded-none" />

      {/* Identity row */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 -mt-12 sm:-mt-14 relative z-10">
        <div className="flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-6">
          <Skeleton width="104px" height="104px" rounded="full" className="sm:w-[128px] sm:h-[128px] ring-4 ring-[#0a0f0f]" />
          <div className="flex-1 space-y-2.5 pb-1">
            <Skeleton height="26px" width="210px" rounded="md" />
            <Skeleton height="14px" width="150px" rounded="sm" />
            <div className="flex items-center gap-3 pt-1">
              <Skeleton height="40px" width="124px" rounded="lg" />
              <Skeleton height="40px" width="96px" rounded="lg" />
              <Skeleton height="40px" width="40px" rounded="lg" />
            </div>
          </div>
        </div>
      </div>

      {/* Tabs + Tracks */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 space-y-6">
        <div className="flex items-center gap-3 border-b border-white/[0.06] pb-3">
          <Skeleton height="32px" width="84px" rounded="full" />
          <Skeleton height="32px" width="76px" rounded="full" />
          <Skeleton height="32px" width="84px" rounded="full" />
        </div>
        <div className="space-y-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <TrackRowSkeleton key={i} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function AlbumPageSkeleton() {
  return (
    <div className="px-4 sm:px-6 max-w-4xl mx-auto pb-28" dir="rtl" role="status" aria-label="در حال بارگذاری آلبوم">
      <div className="flex flex-col sm:flex-row items-center sm:items-end gap-6 py-6 border-b border-white/[0.06]">
        <Skeleton width="192px" height="192px" rounded="lg" className="sm:w-[208px] sm:h-[208px]" />
        <div className="flex-1 w-full space-y-3 flex flex-col items-center sm:items-start">
          <Skeleton height="14px" width="88px" rounded="sm" />
          <Skeleton height="28px" width="65%" rounded="md" />
          <Skeleton height="14px" width="42%" rounded="sm" />
          <div className="flex gap-2.5 pt-2">
            <Skeleton height="42px" width="120px" rounded="lg" />
            <Skeleton height="42px" width="42px" rounded="lg" />
          </div>
        </div>
      </div>
      <div className="pt-5 space-y-1.5">
        {Array.from({ length: 6 }).map((_, i) => (
          <TrackRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

export function PublicUserProfileSkeleton() {
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-8 pb-28 w-full" dir="rtl" role="status" aria-label="در حال بارگذاری پروفایل">
      <div className="flex flex-col sm:flex-row items-center sm:items-end gap-5">
        <Skeleton width="96px" height="96px" rounded="full" />
        <div className="space-y-2.5 flex-1 flex flex-col items-center sm:items-start w-full">
          <Skeleton height="24px" width="180px" rounded="md" />
          <Skeleton height="14px" width="120px" rounded="sm" />
          <Skeleton height="12px" width="60%" rounded="sm" />
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
        {Array.from({ length: 4 }).map((_, i) => (
          <PlaylistCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

export function SearchResultsSkeleton() {
  return (
    <div className="space-y-7 py-2" dir="rtl" role="status" aria-label="در حال جستجو در کتابخانه">
      <div className="flex items-center justify-between gap-4">
        <Skeleton height="22px" width="150px" rounded="md" />
        <Skeleton height="14px" width="90px" rounded="sm" />
      </div>
      <div className="space-y-1.5">
        {Array.from({ length: 5 }).map((_, i) => (
          <TrackRowSkeleton key={i} />
        ))}
      </div>
      <div className="space-y-3">
        <Skeleton height="18px" width="130px" rounded="sm" />
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={i === 5 ? 'hidden lg:block' : i >= 3 ? 'hidden sm:block' : ''}>
              <ArtistCardSkeleton />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AnalyticsPanelSkeleton() {
  return (
    <div className="space-y-4 py-2" dir="rtl" role="status" aria-label="در حال بارگذاری آمار شنیداری">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3.5 space-y-2.5">
            <Skeleton height="12px" width="60%" rounded="sm" />
            <Skeleton height="26px" width="48%" rounded="md" />
          </div>
        ))}
      </div>
      <Skeleton height="180px" width="100%" rounded="lg" />
      <div className="space-y-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <TrackRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

export function StatsPageSkeleton() {
  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 pb-28 w-full max-w-6xl mx-auto" dir="rtl" role="status" aria-label="در حال بارگذاری آمار">
      <div className="space-y-2">
        <Skeleton height="28px" width="190px" rounded="md" />
        <Skeleton height="14px" width="260px" rounded="sm" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-5 space-y-3">
            <Skeleton height="14px" width="55%" rounded="sm" />
            <Skeleton height="30px" width="40%" rounded="md" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Skeleton height="240px" width="100%" rounded="lg" />
        <Skeleton height="240px" width="100%" rounded="lg" />
      </div>
    </div>
  );
}

export function TextDocumentSkeleton() {
  return (
    <div className="space-y-6 py-6" dir="rtl" role="status" aria-label="در حال بارگذاری">
      <div className="space-y-2.5">
        <Skeleton height="32px" width="60%" rounded="md" />
        <Skeleton height="12px" width="180px" rounded="sm" />
      </div>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="space-y-2.5">
          <Skeleton height="18px" width="38%" rounded="sm" />
          <Skeleton height="12px" width="100%" rounded="sm" />
          <Skeleton height="12px" width="92%" rounded="sm" />
          <Skeleton height="12px" width="76%" rounded="sm" />
        </div>
      ))}
    </div>
  );
}

export function LyricsShimmerSkeleton({ lines = 6, className = '' }: { lines?: number; className?: string }) {
  const widths = ['72%', '86%', '64%', '90%', '78%', '56%', '82%', '68%'];
  return (
    <div className={`flex flex-col gap-3 py-4 px-2 ${className}`} dir="rtl" role="status" aria-label="در حال بارگذاری متن نوا">
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className="w-full">
          <Skeleton height="14px" width={widths[i % widths.length]} rounded="sm" />
        </div>
      ))}
    </div>
  );
}

export function ExploreGridSkeleton({ variant = 'playlists', count = 8 }: { variant?: 'playlists' | 'artists' | 'tracks'; count?: number }) {
  if (variant === 'tracks') {
    return (
      <div className="space-y-1.5 py-2" dir="rtl" role="status" aria-label="در حال بارگذاری">
        {Array.from({ length: count }).map((_, i) => (
          <TrackRowSkeleton key={i} />
        ))}
      </div>
    );
  }
  if (variant === 'artists') {
    return (
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 sm:gap-4" dir="rtl" role="status" aria-label="در حال بارگذاری">
        {Array.from({ length: count }).map((_, i) => (
          <ArtistCardSkeleton key={i} />
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4" dir="rtl" role="status" aria-label="در حال بارگذاری">
      {Array.from({ length: count }).map((_, i) => (
        <PlaylistCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function PageViewSkeleton() {
  return (
    <div className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6 pb-28" dir="rtl" role="status" aria-label="در حال بارگذاری">
      <div className="flex items-center gap-4">
        <Skeleton width="56px" height="56px" rounded="lg" />
        <div className="space-y-2 flex-1">
          <Skeleton height="20px" width="44%" rounded="md" />
          <Skeleton height="12px" width="28%" rounded="sm" />
        </div>
      </div>
      <div className="space-y-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <TrackRowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

