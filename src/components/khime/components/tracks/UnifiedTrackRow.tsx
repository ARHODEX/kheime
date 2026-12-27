import React, { memo } from 'react';
import { Heart, ListPlus, Loader2, Pause, Play, Share2 } from 'lucide-react';
import { CoverImage } from '../../../../features/khime/components/tracks/CoverImage';
import { formatTime } from '../../../../features/khime/utils/format';
import { LyricsBadge } from './LyricsBadge';

export type UnifiedTrackItem = {
  path: string;
  name?: string;
  title?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  albumEn?: string;
  duration?: number;
  hasCover?: boolean;
  hasLyrics?: boolean;
  lyricsKind?: 'synced' | 'plain' | null;
  coverBust?: number;
  genres?: string[];
  slug?: string;
};

type Props = {
  track: UnifiedTrackItem;
  index?: number;
  isCurrent?: boolean;
  isPlaying?: boolean;
  isBuffering?: boolean;
  isLiked?: boolean;
  metaText?: string | null;
  variant?: 'card' | 'list';
  onPlay: () => void;
  onOpenTitle?: () => void;
  onOpenArtist?: (name: string) => void;
  onToggleLike?: () => void;
  onAddToQueue?: () => void;
  onShare?: () => void;
  trailing?: React.ReactNode;
};

function resolveArtistsList(track: UnifiedTrackItem): string[] {
  if (Array.isArray(track.artists) && track.artists.length > 0) {
    return track.artists.map((a) => String(a || '').trim()).filter(Boolean);
  }
  const raw = String(track.artist || '').trim();
  if (!raw) return ['مداح نامشخص'];
  const split = raw.split(/[،,]+/).map((s) => s.trim()).filter(Boolean);
  return split.length > 0 ? split : [raw];
}

export const UnifiedTrackRow = memo(function UnifiedTrackRow({
  track,
  index,
  isCurrent = false,
  isPlaying = false,
  isBuffering = false,
  isLiked = false,
  metaText,
  variant = 'list',
  onPlay,
  onOpenTitle,
  onOpenArtist,
  onToggleLike,
  onAddToQueue,
  onShare,
  trailing,
}: Props) {
  const title = (track.title || track.name || 'نوای بی‌نام').trim();
  const artists = resolveArtistsList(track);
  const durationText =
    track.duration && Number.isFinite(track.duration) && track.duration > 0
      ? formatTime(track.duration)
      : '';
  const rightMeta = metaText || durationText;

  const shellClass =
    variant === 'card'
      ? isCurrent
        ? 'bg-teal-500/12 border border-teal-400/35 rounded-xl'
        : 'bg-[#141717] hover:bg-white/[0.06] border border-white/[0.07] rounded-xl'
      : isCurrent
        ? 'bg-teal-500/10 rounded-xl'
        : 'hover:bg-white/[0.05] rounded-xl';

  return (
    <div
      dir="rtl"
      className={`group flex items-center gap-3 px-2.5 sm:px-3 py-2 transition-colors min-w-0 ${shellClass}`}
    >
      {typeof index === 'number' ? (
        <span
          className={`hidden sm:inline-flex w-5 justify-center text-xs tabular-nums shrink-0 ${
            isCurrent ? 'text-teal-300 font-black' : 'text-gray-500'
          }`}
        >
          {(index + 1).toLocaleString('fa-IR')}
        </span>
      ) : null}

      <button
        type="button"
        onClick={onPlay}
        aria-label={isCurrent && isPlaying ? `توقف ${title}` : `پخش ${title}`}
        className="relative w-12 h-12 sm:w-[52px] sm:h-[52px] shrink-0 rounded-lg overflow-hidden bg-[#1e2222] border border-white/10 focus-visible:outline-2 focus-visible:outline-teal-400 cursor-pointer"
      >
        <CoverImage path={track.path} />
        <span
          className={`absolute inset-0 flex items-center justify-center transition-opacity ${
            isCurrent ? 'bg-black/55 opacity-100' : 'bg-black/45 opacity-0 group-hover:opacity-100'
          }`}
        >
          {isCurrent && isBuffering ? (
            <Loader2 size={18} className="text-teal-300 animate-spin" />
          ) : isCurrent && isPlaying ? (
            <Pause size={18} fill="currentColor" className="text-teal-300" />
          ) : (
            <Play size={18} fill="white" className="text-white mr-0.5" />
          )}
        </span>
      </button>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {onOpenTitle ? (
            <button
              type="button"
              onClick={onOpenTitle}
              className={`block min-w-0 text-right text-sm font-bold truncate leading-snug hover:underline underline-offset-4 cursor-pointer ${
                isCurrent ? 'text-teal-300' : 'text-white'
              }`}
            >
              {title}
            </button>
          ) : (
            <button
              type="button"
              onClick={onPlay}
              className={`block min-w-0 text-right text-sm font-bold truncate leading-snug cursor-pointer ${
                isCurrent ? 'text-teal-300' : 'text-white'
              }`}
            >
              {title}
            </button>
          )}
          {track.hasLyrics ? <LyricsBadge kind={track.lyricsKind} /> : null}
        </div>

        <div className="flex items-center gap-1.5 text-xs text-gray-400 truncate mt-0.5">
          {artists.slice(0, 3).map((name, i) => (
            <React.Fragment key={`${name}-${i}`}>
              {i > 0 ? (
                <span aria-hidden="true" className="text-gray-600">
                  ·
                </span>
              ) : null}
              {onOpenArtist ? (
                <button
                  type="button"
                  onClick={() => onOpenArtist(name)}
                  className="truncate hover:text-teal-300 hover:underline underline-offset-2 transition-colors cursor-pointer"
                >
                  {name}
                </button>
              ) : (
                <span className="truncate">{name}</span>
              )}
            </React.Fragment>
          ))}
        </div>
      </div>

      {rightMeta ? (
        <span
          className="hidden sm:inline shrink-0 text-[11px] font-medium text-gray-400 tabular-nums whitespace-nowrap"
          dir={metaText ? 'rtl' : 'ltr'}
        >
          {rightMeta}
        </span>
      ) : null}

      {(onAddToQueue || onToggleLike || onShare || trailing) ? (
        <div className="flex items-center gap-0.5 shrink-0">
          {onAddToQueue ? (
            <button
              type="button"
              onClick={onAddToQueue}
              aria-label={`افزودن ${title} به صف`}
              title="افزودن به صف"
              className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <ListPlus size={16} />
            </button>
          ) : null}
          {onToggleLike ? (
            <button
              type="button"
              onClick={onToggleLike}
              aria-label={isLiked ? `حذف ${title} از پسندیده‌ها` : `پسندیدن ${title}`}
              title={isLiked ? 'حذف از پسندیده‌ها' : 'پسندیدن'}
              className={`min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                isLiked
                  ? 'text-teal-400 hover:bg-teal-500/15'
                  : 'text-gray-400 hover:text-white hover:bg-white/10'
              }`}
            >
              <Heart size={16} className={isLiked ? 'fill-teal-400' : ''} />
            </button>
          ) : null}
          {onShare ? (
            <button
              type="button"
              onClick={onShare}
              aria-label={`اشتراک‌گذاری ${title}`}
              title="اشتراک‌گذاری"
              className="hidden sm:flex min-w-[40px] min-h-[40px] rounded-lg items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <Share2 size={15} />
            </button>
          ) : null}
          {trailing}
        </div>
      ) : null}
    </div>
  );
});
