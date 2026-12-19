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

function NewReleaseRow({
  track,
  idx,
  tracks,
  isCurrent,
  onPlay,
}: {
  track: NewReleaseTrack;
  idx: number;
  tracks: NewReleaseTrack[];
  isCurrent: boolean;
  onPlay: (track: NewReleaseTrack, queue: NewReleaseTrack[]) => void;
}) {
  const queue = tracks.slice(idx + 1);
  const relative = formatRelativeTimeFa(trackReleaseTimestamp(track));

  return (
    <button
      type="button"
      onClick={() => onPlay(track, queue)}
      className="group w-full flex flex-row items-center gap-3 px-3 py-2.5 text-right hover:bg-white/5 transition active:bg-white/10"
    >
      <div className="relative w-14 h-14 shrink-0 rounded-lg overflow-hidden bg-[#222] border border-white/5">
        <CoverImage path={track.path} />
        <span className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
          <Play fill="white" size={16} className="text-white ml-0.5" />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className={`font-bold text-sm truncate leading-snug ${isCurrent ? 'text-teal-400' : 'text-white'}`}>
          {track.title || track.name}
        </p>
        <p className="text-xs text-gray-400 truncate mt-0.5">{track.artist || 'نامشخص'}</p>
      </div>
      {relative ? (
        <span className="shrink-0 text-[11px] font-bold text-gray-500 tabular-nums">{relative}</span>
      ) : null}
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

  const listTracks = sorted.slice(0, layout === 'grid' ? Math.min(mobileLimit, 12) : Math.min(desktopLimit, 12));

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
        <div className="flex flex-col divide-y divide-white/5 rounded-2xl border border-white/5 bg-[#141414] overflow-hidden">
          {listTracks.map((track, idx) => (
            <div key={track.path}>
              <NewReleaseRow
                track={track}
                idx={idx}
                tracks={listTracks}
                isCurrent={currentTrackPath === track.path}
                onPlay={onPlay}
              />
            </div>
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
