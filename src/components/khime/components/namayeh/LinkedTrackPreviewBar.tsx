import React from 'react';
import { Loader2, Music2, Play } from 'lucide-react';

export type LinkedTrackPreview = {
  path: string;
  title: string;
  artist: string;
};

type Props = {
  track: LinkedTrackPreview;
  playing: boolean;
  loading?: boolean;
  /** Namayeh feed: name of the person who uploaded the video (shown above track.artist) */
  uploaderName?: string;
  /** Namayeh feed: tap bar → open playlist/album */
  onBarClick?: () => void;
  /** Upload preview: tap disc → toggle preview audio */
  onTogglePlay?: () => void;
  /** Namayeh feed: tap disc → open full player (no inline audio) */
  onDiscPlay?: () => void;
  /** Namayeh feed: tap uploader name → navigate to uploader's profile */
  onUploaderClick?: () => void;
  /** Namayeh feed: tap music artist name → navigate to artist profile page */
  onArtistClick?: () => void;
  className?: string;
};

function CoverThumb({ path, size = 'md' }: { path: string; size?: 'md' | 'sm' }) {
  const box = size === 'sm' ? 'w-12 h-12 rounded-xl' : 'w-12 h-12 rounded-xl';
  return (
    <div className={`${box} overflow-hidden bg-[#282828] shrink-0 relative border border-white/10`}>
      <Music2 size={18} className="absolute inset-0 m-auto text-gray-600 z-0" />
      <img
        src={`/api/cover?file=${encodeURIComponent(path)}`}
        alt=""
        className="w-full h-full object-cover relative z-10"
        referrerPolicy="no-referrer"
        onError={(e) => {
          e.currentTarget.style.display = 'none';
        }}
      />
    </div>
  );
}

function SpinningDisc({
  path,
  playing,
  loading,
  onClick,
  interactive,
}: {
  path: string;
  playing: boolean;
  loading?: boolean;
  onClick?: () => void;
  interactive?: boolean;
}) {
  const coverSrc = `/api/cover?file=${encodeURIComponent(path)}`;
  const inner = (
    <>
      <div
        className={`absolute inset-0 rounded-full overflow-hidden border-2 shadow-lg ${
          playing && !loading ? 'namayeh-disc-spin border-teal-400/50' : 'border-white/25 opacity-90'
        }`}
      >
        <img src={coverSrc} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
      </div>
      <div className="absolute inset-[18px] rounded-full bg-[#121212] border border-white/30 z-10 shadow-inner" />
      {loading ? (
        <Loader2 size={14} className="absolute z-20 animate-spin text-white" />
      ) : interactive && !playing ? (
        <span className="absolute z-20 w-7 h-7 rounded-full bg-white text-black flex items-center justify-center shadow-md">
          <Play size={14} fill="currentColor" className="ml-0.5" />
        </span>
      ) : null}
    </>
  );

  if (interactive && onClick) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        className="relative w-12 h-12 shrink-0 flex items-center justify-center"
        aria-label={playing ? 'توقف پیش‌نمایش' : 'پخش پیش‌نمایش'}
      >
        {inner}
      </button>
    );
  }

  return <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">{inner}</div>;
}

/** Linked-track bar for namayeh feed or upload preview. */
export function LinkedTrackPreviewBar({
  track,
  playing,
  loading,
  uploaderName,
  onBarClick,
  onTogglePlay,
  onDiscPlay,
  onUploaderClick,
  onArtistClick,
  className = '',
}: Props) {
  // Never render the raw file path (it's often a mojibake storage artifact). Prefer the
  // resolved title; otherwise derive a clean name from the filename (drop folder, extension
  // and a leading numeric id), falling back to a generic label.
  const label = (() => {
    const t = String(track.title || '').trim();
    if (t) return t;
    const base = String(track.path || '').replace(/\\/g, '/').split('/').pop() || '';
    const cleaned = base.replace(/\.[^.]+$/, '').replace(/^\d+[-_]+/, '').replace(/[-_]+/g, ' ').trim();
    return cleaned || 'نوای مرتبط';
  })();
  // The uploader and the track artist are frequently the same person — don't print the
  // name twice.
  const artistName = String(track.artist || '').trim();
  const showArtist = artistName.length > 0 && artistName !== String(uploaderName || '').trim();
  const isPreview = Boolean(onTogglePlay);
  const isNamayehDisc = Boolean(onDiscPlay);

  const body = (
    <>
      <CoverThumb path={track.path} />
      <div className="flex-1 min-w-0 text-right">
        <p className="text-[10px] font-bold text-teal-300 tracking-wider">نوحهٔ مرتبط</p>
        <p className="text-sm font-black text-white truncate mt-0.5">{label}</p>
        {uploaderName ? (
          <div className="flex flex-col gap-0">
            {onUploaderClick ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onUploaderClick(); }}
                className="text-xs text-gray-300 truncate text-right hover:text-white hover:underline transition-colors max-w-full block"
              >
                {uploaderName}
              </button>
            ) : (
              <p className="text-xs text-gray-300 truncate">{uploaderName}</p>
            )}
            {showArtist ? (
              onArtistClick ? (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onArtistClick(); }}
                  className="text-[10px] text-gray-500 truncate text-right hover:text-gray-300 hover:underline transition-colors max-w-full block"
                >
                  {artistName}
                </button>
              ) : (
                <p className="text-[10px] text-gray-500 truncate">{artistName}</p>
              )
            ) : null}
          </div>
        ) : artistName ? (
          onArtistClick ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onArtistClick(); }}
              className="text-xs text-gray-400 truncate text-right hover:text-white hover:underline transition-colors max-w-full block"
            >
              {artistName}
            </button>
          ) : (
            <p className="text-xs text-gray-400 truncate">{artistName}</p>
          )
        ) : null}
      </div>
      <SpinningDisc
        path={track.path}
        playing={playing}
        loading={loading}
        onClick={isNamayehDisc ? onDiscPlay : onTogglePlay}
        interactive={isPreview || isNamayehDisc}
      />
    </>
  );

  if (isPreview) {
    return (
      <div
        className={`flex items-center gap-3 p-3 rounded-2xl bg-gradient-to-l from-white/[0.12] to-white/[0.06] border border-white/15 shadow-lg backdrop-blur-md ${className}`}
        dir="rtl"
      >
        {body}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onBarClick?.()}
      className={`w-full flex items-center gap-3 p-3 rounded-2xl bg-gradient-to-l from-white/[0.12] to-white/[0.06] border border-white/15 shadow-lg backdrop-blur-md text-right active:scale-[0.99] transition-transform ${className}`}
      dir="rtl"
    >
      {body}
    </button>
  );
}
