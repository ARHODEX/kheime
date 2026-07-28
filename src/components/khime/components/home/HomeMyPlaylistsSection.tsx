import React, { memo } from 'react';
import { PlusSquare } from 'lucide-react';
import type { Playlist } from '../../../../features/khime/types';
import { PlaylistCoverThumb } from '../PlaylistCoverThumb';

type Props = {
  playlists: Playlist[];
  onOpenPlaylist: (playlist: Playlist) => void;
  onCreatePlaylist: () => void;
  className?: string;
};

export const HomeMyPlaylistsSection = memo(function HomeMyPlaylistsSection({
  playlists,
  onOpenPlaylist,
  onCreatePlaylist,
  className = '',
}: Props) {
  if (!playlists.length) {
    return (
      <section dir="rtl" className={className}>
        <h2 className="text-lg sm:text-2xl font-black tracking-tight text-white mb-3 sm:mb-4">
          پلی‌لیست‌های من
        </h2>
        <button
          type="button"
          onClick={onCreatePlaylist}
          className="w-full max-w-[140px] aspect-square rounded-xl border border-dashed border-white/20 bg-white/[0.03] hover:bg-white/[0.06] flex flex-col items-center justify-center gap-2 text-teal-300 transition-colors active:scale-[0.98]"
        >
          <PlusSquare size={28} />
          <span className="text-[11px] font-black">ایجاد پلی‌لیست</span>
        </button>
      </section>
    );
  }

  return (
    <section dir="rtl" className={className}>
      <h2 className="text-lg sm:text-2xl font-black tracking-tight text-white mb-3 sm:mb-4">
        پلی‌لیست‌های من
      </h2>

      <div className="flex flex-row gap-3 sm:gap-4 overflow-x-auto snap-x snap-mandatory no-scrollbar bleed-x-mobile pb-1">
        {playlists.map((playlist) => (
          <button
            key={playlist.id || playlist.path || playlist.name}
            type="button"
            onClick={() => onOpenPlaylist(playlist)}
            className="group shrink-0 snap-start w-[132px] sm:w-[140px] text-right active:scale-[0.98] transition-transform"
          >
            <div className="relative w-full aspect-square bg-[#282828] rounded-xl overflow-hidden border border-white/5 mb-1.5 sm:mb-2 shadow-md">
              <PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" iconSize={36} />
            </div>
            <p className="font-bold truncate text-[10px] sm:text-xs text-white leading-snug">
              {playlist.name}
            </p>
          </button>
        ))}

        <button
          type="button"
          onClick={onCreatePlaylist}
          className="shrink-0 snap-start w-[132px] sm:w-[140px] aspect-square rounded-xl border border-dashed border-white/20 bg-white/[0.03] hover:bg-white/[0.06] flex flex-col items-center justify-center gap-1.5 text-teal-300 transition-colors active:scale-[0.98]"
        >
          <PlusSquare size={24} />
          <span className="text-[10px] font-black px-1 text-center leading-snug">ایجاد پلی‌لیست</span>
        </button>
      </div>
    </section>
  );
});
