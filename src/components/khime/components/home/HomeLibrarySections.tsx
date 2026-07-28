import React, { memo } from 'react';
import { Heart, Play, PlusSquare, UploadCloud } from 'lucide-react';
import { filterPrivateLibraryPlaylists } from '@/lib/services/privateLibraryPlaylists';
import { playlistLibrarySubtitle } from '../../../../lib/playlistLabels';
import { PlaylistCoverThumb } from '../PlaylistCoverThumb';

export type HomeLibraryPlaylist = {
  id?: string;
  name: string;
  path?: string;
  cover?: string | null;
  owner?: string;
  tracks?: unknown[];
};

type Props = {
  favoritesCount: number;
  favoritePlaylists: HomeLibraryPlaylist[];
  userPlaylists: HomeLibraryPlaylist[];
  username?: string;
  displayName?: string;
  viewerRole?: string;
  canUseArtistStudio?: boolean;
  onOpenFavorites: () => void;
  onOpenPlaylist: (playlist: HomeLibraryPlaylist) => void;
  onCreatePlaylist: () => void;
  onUpload?: () => void;
  canUploadMusic?: boolean;
};

function PlaylistTile({
  playlist,
  ownerLabel,
  onOpen,
}: {
  playlist: HomeLibraryPlaylist;
  ownerLabel: string;
  onOpen: () => void;
  key?: string | number;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="bg-card hover:bg-white/5 active:bg-white/10 active:scale-[0.98] transition-all rounded-xl p-2 sm:p-3 text-right shadow-lg border border-white/5 group min-w-[112px] sm:min-w-[140px] max-w-[140px] shrink-0"
    >
      <div className="aspect-square bg-popover rounded-lg mb-1.5 sm:mb-2 overflow-hidden relative shadow-xl">
        <PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" />
        <span className="absolute bottom-2 left-2 w-10 h-10 sm:w-12 sm:h-12 bg-primary rounded-full flex items-center justify-center text-primary-foreground opacity-0 sm:group-hover:opacity-100 sm:group-hover:translate-y-0 sm:translate-y-2 transition-all shadow-xl">
          <Play fill="currentColor" size={22} className="mr-0.5" />
        </span>
      </div>
      <h3 className="font-bold text-sm sm:text-base text-foreground truncate leading-snug">{playlist.name}</h3>
      <p className="text-[11px] sm:text-xs text-muted-foreground truncate mt-0.5">{ownerLabel}</p>
    </button>
  );
}

function Section({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="home-library-section">
      <header className="flex items-end justify-between gap-3 mb-4 sm:mb-5 pt-1">
        <div className="min-w-0 text-right">
          {subtitle ? (
            <p className="home-suggestion-kicker text-[10px] sm:text-xs font-black text-primary/90 leading-relaxed">
              {subtitle}
            </p>
          ) : null}
          <h2 className="text-lg sm:text-2xl font-black text-foreground tracking-tight truncate">{title}</h2>
        </div>
        {action}
      </header>
      <div className="flex gap-4 sm:gap-6 overflow-x-auto no-scrollbar bleed-x-mobile pb-2">
        {children}
      </div>
    </section>
  );
}

export const HomeLibrarySections = memo(function HomeLibrarySections({
  favoritesCount,
  favoritePlaylists,
  userPlaylists,
  username,
  displayName,
  viewerRole,
  canUseArtistStudio = false,
  onOpenFavorites,
  onOpenPlaylist,
  onCreatePlaylist,
  onUpload,
  canUploadMusic = false,
}: Props) {
  const myPlaylists = filterPrivateLibraryPlaylists(userPlaylists, {
    role: viewerRole,
    isArtist: viewerRole === 'artist' || canUseArtistStudio,
  });
  const me = displayName || username || 'شما';

  return (
    <div className="space-y-7 sm:space-y-10 pt-2 border-t border-white/5" dir="rtl">
      <Section
        title="نواهای پسندیده شده"
        subtitle="کتابخانه شما"
        action={
          <button
            type="button"
            onClick={onOpenFavorites}
            className="text-[11px] sm:text-xs font-black uppercase tracking-wider text-primary hover:text-primary/80 shrink-0 cursor-pointer"
          >
            باز کردن
          </button>
        }
      >
        <button
          type="button"
          onClick={onOpenFavorites}
          className="bg-card hover:bg-white/5 transition-all rounded-xl p-2 sm:p-3 text-right shadow-lg border border-white/5 group min-w-[112px] sm:min-w-[140px] max-w-[140px] shrink-0"
        >
          <div className="aspect-square bg-gradient-to-br from-teal-500 to-cyan-600 rounded-lg mb-1.5 sm:mb-2 flex items-center justify-center shadow-xl">
            <Heart size={36} fill="white" className="text-white" />
          </div>
          <h3 className="font-bold text-sm sm:text-base text-foreground truncate leading-snug">نواهای پسندیده شده</h3>
          <p className="text-[11px] sm:text-xs text-muted-foreground truncate mt-0.5">
            لیست پخش • {favoritesCount.toLocaleString('fa-IR')} نوا
          </p>
        </button>
      </Section>

      {favoritePlaylists.length > 0 ? (
        <Section title="لیست‌های پخش ذخیره شده" subtitle="پسندیده شده از کتابخانه">
          {favoritePlaylists.map((playlist) => (
            <PlaylistTile
              key={`fav-pl-${playlist.id || playlist.path || playlist.name}`}
              playlist={playlist}
              ownerLabel={`لیست پخش • ${playlist.owner || 'خیمه'}`}
              onOpen={() => onOpenPlaylist(playlist)}
            />
          ))}
        </Section>
      ) : null}

      <Section
        title="پلی‌لیست‌های من"
        subtitle="ایجاد شده توسط شما"
        action={
          <div className="flex items-center gap-3 shrink-0">
            {canUploadMusic && onUpload ? (
              <button
                type="button"
                onClick={onUpload}
                className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-black uppercase tracking-wider text-primary hover:text-primary/80 cursor-pointer"
              >
                <UploadCloud size={14} /> بارگذاری
              </button>
            ) : null}
            <button
              type="button"
              onClick={onCreatePlaylist}
              className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-black uppercase tracking-wider text-primary hover:text-primary/80 cursor-pointer"
            >
              <PlusSquare size={14} /> جدید
            </button>
          </div>
        }
      >
        {myPlaylists.map((playlist) => (
          <PlaylistTile
            key={`mine-${playlist.id}`}
            playlist={playlist}
            ownerLabel={`لیست پخش • ${me}`}
            onOpen={() => onOpenPlaylist(playlist)}
          />
        ))}
        <button
          type="button"
          onClick={onCreatePlaylist}
          className="bg-card hover:bg-white/5 transition-all rounded-xl p-2 sm:p-3 text-right shadow-lg border-2 border-dashed border-white/10 flex flex-col items-center justify-center gap-2 min-w-[112px] sm:min-w-[140px] max-w-[140px] shrink-0 aspect-square ms-4 sm:ms-6"
        >
          <PlusSquare size={28} className="text-muted-foreground animate-pulse-ring" />
          <span className="font-bold text-xs sm:text-sm text-muted-foreground">ایجاد لیست پخش</span>
        </button>
      </Section>
    </div>
  );
});
