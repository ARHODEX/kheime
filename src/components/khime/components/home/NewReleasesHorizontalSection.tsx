import React, { memo, useMemo } from 'react';
import { Play } from 'lucide-react';
import { formatRelativeTimeFa, trackReleaseTimestamp } from '../../../../lib/relativeTimeFa';
import { CoverImage } from '../../../../features/khime/components/tracks/CoverImage';

export type NewReleaseTrack = {
  path: string;
  name?: string;
  title?: string;
  artist?: string;
  modified?: number | null;
  createdAt?: number | null;
  uploadDate?: number | string | null;
  releaseDate?: number | string | null;
};

type Props = {
  tracks: NewReleaseTrack[];
  currentTrackPath?: string | null;
  onPlay: (track: NewReleaseTrack, queue: NewReleaseTrack[]) => void;
  onOpenAll?: () => void;
  className?: string;
  /** Mobile grid cap (default 9). */
  mobileLimit?: number;
  /** Desktop horizontal scroll cap (default 20). */
  desktopLimit?: number;
  /** `grid` keeps cubic tiles on all breakpoints (explore). Default `responsive` = grid mobile + scroll desktop. */
  layout?: 'responsive' | 'grid';
};

const MOBILE_GRID_LIMIT = 9;
const DESKTOP_SCROLL_LIMIT = 20;

function NewReleaseCard({
  track,
  idx,
  tracks,
  isCurrent,
  onPlay,
  compact = false,
}: {
  track: NewReleaseTrack;
  idx: number;
  tracks: NewReleaseTrack[];
  isCurrent: boolean;
  onPlay: (track: NewReleaseTrack, queue: NewReleaseTrack[]) => void;
  compact?: boolean;
}) {
  const queue = tracks.slice(idx + 1);
  const relative = formatRelativeTimeFa(trackReleaseTimestamp(track));

  return (
    <button
      type="button"
      onClick={() => onPlay(track, queue)}
      className={`group text-right bg-[#181818]/60 rounded-2xl hover:bg-[#282828] transition active:scale-95 border border-white/5 ${
        compact ? 'p-1.5 sm:p-2' : 'shrink-0 snap-start w-[140px] p-3'
      }`}
    >
      <div
        className={`relative w-full aspect-square bg-[#222] rounded-xl overflow-hidden border border-white/5 shadow-md ${
          compact ? 'mb-1.5' : 'mb-2'
        }`}
      >
        <CoverImage path={track.path} />
        {relative ? (
          <span className="absolute bottom-1 left-1 right-1 z-10 text-center text-[8px] sm:text-[9px] font-bold text-white/90 bg-black/55 backdrop-blur-sm rounded-md px-1 py-0.5 truncate leading-tight">
            {relative}
          </span>
        ) : null}
        <span className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          <Play fill="white" size={compact ? 16 : 18} className="text-white ml-0.5" />
        </span>
      </div>
      <p
        className={`font-black truncate leading-snug ${compact ? 'text-[10px] sm:text-[11px]' : 'text-xs'} ${
          isCurrent ? 'text-teal-400' : 'text-white'
        }`}
      >
        {track.title || track.name}
      </p>
      <p className={`text-gray-500 truncate mt-0.5 ${compact ? 'text-[9px]' : 'text-[10px]'}`}>
        {track.artist || 'نامشخص'}
      </p>
    </button>
  );
}

export const NewReleasesHorizontalSection = memo(function NewReleasesHorizontalSection({
  tracks,
  currentTrackPath,
  onPlay,
  onOpenAll,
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

  const mobileTracks = sorted.slice(0, Math.min(mobileLimit, 9));
  const desktopTracks = sorted.slice(0, desktopLimit);
  const gridTracks = sorted.slice(0, Math.min(mobileLimit, 9));

  return (
    <section dir="rtl" className={`animate-in fade-in duration-300 ${className}`}>
      <div className="flex items-baseline justify-between mb-3 sm:mb-4 gap-3">
        <h2 className="text-lg sm:text-2xl font-black tracking-tight">انتشارهای جدید</h2>
        {sorted.length > 0 && onOpenAll ? (
          <button
            type="button"
            onClick={onOpenAll}
            className="text-[11px] sm:text-xs font-black uppercase tracking-wider text-teal-300 hover:text-white shrink-0"
          >
            همه
          </button>
        ) : null}
      </div>
      {sorted.length > 0 ? (
        layout === 'grid' ? (
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2 sm:gap-3">
            {gridTracks.map((track, idx) => (
              <NewReleaseCard
                key={track.path}
                track={track}
                idx={idx}
                tracks={gridTracks}
                isCurrent={currentTrackPath === track.path}
                onPlay={onPlay}
                compact
              />
            ))}
          </div>
        ) : (
        <>
          {/* Mobile: 3-column compact grid */}
          <div className="grid grid-cols-3 gap-2 md:hidden">
            {mobileTracks.map((track, idx) => (
              <NewReleaseCard
                key={track.path}
                track={track}
                idx={idx}
                tracks={mobileTracks}
                isCurrent={currentTrackPath === track.path}
                onPlay={onPlay}
                compact
              />
            ))}
          </div>

          {/* Desktop: horizontal scroll */}
          <div className="hidden md:flex flex-row gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory no-scrollbar pb-1">
            {desktopTracks.map((track, idx) => (
              <NewReleaseCard
                key={track.path}
                track={track}
                idx={idx}
                tracks={desktopTracks}
                isCurrent={currentTrackPath === track.path}
                onPlay={onPlay}
              />
            ))}
          </div>
        </>
        )
      ) : (
        <div className="py-10 text-center bg-white/5 rounded-2xl border border-dashed border-white/10 text-gray-500 text-sm">
          هنوز نوای جدیدی در کاتالوگ نیست.
        </div>
      )}
    </section>
  );
});
