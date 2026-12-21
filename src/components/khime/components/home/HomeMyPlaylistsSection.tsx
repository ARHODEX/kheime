import React, { memo } from 'react';
import { PlusSquare } from 'lucide-react';
import type { Playlist } from '../../../../features/khime/types';
import { PlaylistCoverThumb } from '../PlaylistCoverThumb';
import { UnifiedPlaylistCard } from '../discovery/UnifiedPlaylistCard';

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
          className="w-full max-w-[152px] aspect-square rounded-2xl border border-dashed border-white/20 bg-white/[0.03] hover:bg-white/[0.06] flex flex-col items-center justify-center gap-2 text-teal-300 transition-colors active:scale-[0.98] cursor-pointer"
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
          <div key={playlist.id || playlist.path || playlist.name} className="shrink-0 snap-start w-[148px] sm:w-[164px]">
            <UnifiedPlaylistCard
              title={playlist.name}
              subtitle={
                Array.isArray(playlist.tracks)
                  ? `${playlist.tracks.length.toLocaleString('fa-IR')} نوا`
                  : 'پلی‌لیست من'
              }
              onClick={() => onOpenPlaylist(playlist)}
              media={<PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" iconSize={36} />}
            />
          </div>
        ))}

        <button
          type="button"
          onClick={onCreatePlaylist}
          className="shrink-0 snap-start w-[148px] sm:w-[164px] rounded-2xl border border-dashed border-white/20 bg-white/[0.03] hover:bg-white/[0.06] flex flex-col items-center justify-center gap-2 text-teal-300 transition-colors active:scale-[0.98] cursor-pointer min-h-[180px]"
        >
          <PlusSquare size={24} />
          <span className="text-[11px] font-black px-1 text-center leading-snug">ایجاد پلی‌لیست</span>
        </button>
      </div>
    </section>
  );
});
