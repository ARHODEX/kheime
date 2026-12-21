import React, { memo, useMemo } from 'react';
import { formatRelativeTimeFa, trackReleaseTimestamp } from '../../../../lib/relativeTimeFa';
import { UnifiedTrackRow } from '../tracks/UnifiedTrackRow';

export type NewReleaseTrack = {
  path: string;
  name?: string;
  title?: string;
  artist?: string;
  artists?: string[];
  duration?: number;
  modified?: number | null;
  createdAt?: number | null;
  uploadDate?: number | string | null;
  releaseDate?: number | string | null;
};

type Props = {
  tracks: NewReleaseTrack[];
  currentTrackPath?: string | null;
  isPlaying?: boolean;
  isBuffering?: boolean;
  likedPaths?: Set<string>;
  onPlay: (track: NewReleaseTrack, queue: NewReleaseTrack[]) => void;
  onOpenAll?: () => void;
  onOpenArtist?: (name: string) => void;
  onToggleLike?: (track: NewReleaseTrack) => void;
  onAddToQueue?: (track: NewReleaseTrack) => void;
  onShare?: (track: NewReleaseTrack) => void;
  className?: string;
  mobileLimit?: number;
  desktopLimit?: number;
  layout?: 'responsive' | 'grid';
};

const MOBILE_GRID_LIMIT = 10;
const DESKTOP_SCROLL_LIMIT = 12;

export const NewReleasesHorizontalSection = memo(function NewReleasesHorizontalSection({
  tracks,
  currentTrackPath,
  isPlaying = false,
  isBuffering = false,
  likedPaths,
  onPlay,
  onOpenAll,
  onOpenArtist,
  onToggleLike,
  onAddToQueue,
  onShare,
  className = '',
  mobileLimit = MOBILE_GRID_LIMIT,
  desktopLimit = DESKTOP_SCROLL_LIMIT,
  layout = 'responsive',
}: Props) {
  const sorted = useMemo(
    () =>
      [...tracks]
        .filter((t) => String(t.path || '').trim())
        .sort((a, b) => trackReleaseTimestamp(b) - trackReleaseTimestamp(a)),
    [tracks],
  );

  const listTracks = sorted.slice(
    0,
    layout === 'grid' ? Math.min(mobileLimit, 12) : Math.min(desktopLimit, 12),
  );

  return (
    <section dir="rtl" className={`animate-in fade-in duration-300 ${className}`}>
      <div className="flex items-baseline justify-between mb-4 sm:mb-5 gap-3">
        <h2 className="text-lg sm:text-2xl font-black tracking-tight text-white">انتشارهای جدید</h2>
        {sorted.length > 0 && onOpenAll ? (
          <button
            type="button"
            onClick={onOpenAll}
            className="text-xs font-bold text-teal-300 hover:text-white hover:underline underline-offset-4 shrink-0 cursor-pointer"
          >
            مشاهده همه
          </button>
        ) : null}
      </div>
      {sorted.length > 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2.5 sm:gap-3">
          {listTracks.map((track, idx) => (
            <UnifiedTrackRow
              key={track.path}
              track={track}
              index={idx}
              variant="card"
              isCurrent={currentTrackPath === track.path}
              isPlaying={isPlaying}
              isBuffering={isBuffering}
              isLiked={likedPaths?.has(track.path)}
              metaText={formatRelativeTimeFa(trackReleaseTimestamp(track))}
              onPlay={() => onPlay(track, listTracks)}
              onOpenArtist={onOpenArtist}
              onToggleLike={onToggleLike ? () => onToggleLike(track) : undefined}
              onAddToQueue={onAddToQueue ? () => onAddToQueue(track) : undefined}
              onShare={onShare ? () => onShare(track) : undefined}
            />
          ))}
        </div>
      ) : (
        <div className="py-10 text-center bg-white/5 rounded-2xl border border-dashed border-white/10 text-gray-500 text-sm">
          هنوز نوای جدیدی در کاتالوگ نیست.
        </div>
      )}
    </section>
  );
});
