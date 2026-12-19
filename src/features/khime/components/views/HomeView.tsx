import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Play,
  Search,
  Heart,
  MoreVertical,
  Music,
  X,
  Folder,
  PlusSquare,
  FolderOpen,
  UploadCloud,
  Users,
  Disc,
  Compass,
  Clapperboard,
  Loader2,
  Activity,
  TrendingUp,
  BarChart2,
  ArrowLeft,
  Clock,
  ChevronRight,
  ChevronDown,
  ListMusic,
  Repeat,
} from 'lucide-react';
import { PlaylistCoverThumb } from '../../../../components/khime/components/PlaylistCoverThumb';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';

import type { Track, Playlist, KhimeUser, DailyPlaylist, ForYouResponse, PublicTrustDoc } from '../../types';
import { DailyPlaylistsAllModal } from '../../../../components/khime/components/home/DailyPlaylistsAllModal';
import { CoverMosaic } from '../tracks/CoverMosaic';
import ForYouPromoSlider from '../../../../components/khime/components/home/ForYouPromoSlider';
import { UserAvatar } from '../UserAvatar';
import { TrustPageBody } from './TrustPageBody';
import { StatsView } from './StatsView';
import { SwipeableRow } from '../tracks/SwipeableRow';

import {
  canSavePlaylistToLibrary,
  enrichSavedLibraryPlaylist,
  isPlaylistInLibrary,
  preparePlaylistForLibrarySave,
} from '../../../../shared/playlistLibraryRefs';

import { 
  resolvePlaylistCoverUrl, 
  playlistUsesEmptyDefaultArt, 
  DEFAULT_EMPTY_PLAYLIST_COVER_URL, 
  UPLOADED_MUSICS_PLAYLIST_COVER_URL 
} from '../../../../shared/playlistCover';

import { formatTrackPlayCount, resolveTrackPlayCounts } from '../../../../lib/trackPlayCounts';

type HomeViewProps = {
  view: string;
  setView: (v: any) => void;
  navigate: (path: string) => void;
  user: KhimeUser | null;
  userStats: any;
  isStatsLoading: boolean;
  allUsers: KhimeUser[];
  searchResults: { tracks: Track[]; playlists: any[] };
  searchTab: 'all' | 'tracks' | 'playlists';
  setSearchTab: (tab: 'all' | 'tracks' | 'playlists') => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  searchWorking: boolean;
  handleSearch: (q: string) => void;
  userPlaylists: Playlist[];
  publicPlaylists: Playlist[];
  publicAlbums: Playlist[];
  forYou: ForYouResponse | null;
  forYouLoading: boolean;
  loadForYouPlaylist: () => Promise<void>;
  preferredGenres: string[];
  dailySuggestions: DailyPlaylist[];
  openDailyAllModal: () => void;
  favorites: Track[];
  favoritePlaylists: Playlist[];
  currentPlaylist: Playlist | null;
  setCurrentPlaylist: (pl: Playlist | null) => void;
  tracks: Track[];
  isPlaying: boolean;
  currentTrack: Track | null;
  playTrack: (t: Track, nextUp?: Track[]) => void;
  addToQueue: (t: Track) => void;
  addToQueueEnd: (t: Track) => void;
  toggleFavorite: (t: Track) => void;
  addToPlaylist: (pid: string, t: Track) => void;
  removeFromPlaylist: (pid: string, path: string) => void;
  shareTrack: (t: Track) => void;
  goToArtistIfKnown: (artist: string | null) => void;
  openSuggestionPlaylist: (pl: any) => void;
  canUseArtistStudio: boolean;
  openArtistMusicUpload: () => void;
  createPlaylist: () => void;
  isNotificationsOpen: boolean;
  notifications: any[];
  setUnreadNotifications: (n: number) => void;
  updatePreference: (pref: any) => void;
  loadNotifications: () => Promise<void>;
  setIsNotificationsOpen: (open: boolean) => void;
  notifsPanelLoading: boolean;
  setNotifsPanelLoading: (loading: boolean) => void;
  isGenrePickerOpen: boolean;
  setIsGenrePickerOpen: (open: boolean) => void;
  openSavedLibraryPlaylist: (pl: Playlist) => void;
  explorePlaylistQuery: string;
  setExplorePlaylistQuery: (q: string) => void;
  ambientMotionActive: boolean;
  jamSession: any;
  jamChatUnreadCount: number;
  openArtistProfile: (username: string) => void;
  handleUserClick: (u: KhimeUser) => void;
  trustLoading: boolean;
  trustErr: string | null;
  trustDoc: PublicTrustDoc | null;
  selectedGenre: string | null;
  selectedArtist: string | null;
  selectedCategory: string | null;
  browseGenre: (g: string) => Promise<void>;
  browseArtist: (a: string, opts?: any) => Promise<void>;
  browseCategory: (c: string) => Promise<void>;
  newReleases: any[];
  featuredArtists: any[];
  genres: any[];
  activeExploreSection: string;
  setActiveExploreSection: (s: any) => void;
  loadDiscoveryData: () => void;
  artistProfileUsername: string | null;
  playlistMoreOpen: boolean;
  setPlaylistMoreOpen: (open: boolean) => void;
  togglePlaylistVisibility: () => void;
  toggleFavoritePlaylist: (pl: Playlist) => void;
  playlistIsInLibrary: (pl: Playlist) => boolean;
  showPlaylistLibraryActions: (pl: Playlist) => boolean;
  isShareablePlaylist: (pl: Playlist) => boolean;
  sharePlaylist: (pl: Playlist) => void;
  selectedUser?: KhimeUser | null;
};

/** Zero-dependency fixed-row virtualized list compatible with React 19. */
function List({
  height,
  itemCount,
  itemSize,
  width,
  children,
}: {
  height: number;
  itemCount: number;
  itemSize: number;
  width: number | string;
  children: (props: { index: number; style: React.CSSProperties }) => React.ReactNode;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const totalHeight = itemCount * itemSize;
  const overscan = 4;
  const startIndex = Math.max(0, Math.floor(scrollTop / itemSize) - overscan);
  const visibleCount = Math.ceil(height / itemSize) + overscan * 2;
  const endIndex = Math.min(itemCount - 1, startIndex + visibleCount);

  const items: React.ReactNode[] = [];
  for (let i = startIndex; i <= endIndex; i++) {
    items.push(
      children({
        index: i,
        style: {
          position: 'absolute',
          top: i * itemSize,
          left: 0,
          right: 0,
          height: itemSize,
        },
      }),
    );
  }

  return (
    <div
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style={{ height, width, overflowY: 'auto', position: 'relative' }}
    >
      <div style={{ height: totalHeight, position: 'relative', width: '100%' }}>
        {items}
      </div>
    </div>
  );
}

// Virtualized Track Table
function VirtualizedTrackTable({
  tracks,
  onPlay,
  currentTrack,
  isPlaying,
  favorites,
  userPlaylists,
  view,
  currentPlaylist,
  user,
  addToQueue,
  addToQueueEnd,
  toggleFavorite,
  addToPlaylist,
  removeFromPlaylist,
  shareTrack,
  goToArtistIfKnown,
}: {
  tracks: Track[];
  onPlay: (t: Track) => void;
  currentTrack: Track | null;
  isPlaying: boolean;
  favorites: Track[];
  userPlaylists: Playlist[];
  view: string;
  currentPlaylist: Playlist | null;
  user: any;
  addToQueue: (t: Track) => void;
  addToQueueEnd: (t: Track) => void;
  toggleFavorite: (t: Track) => void;
  addToPlaylist: (pid: string, t: Track) => void;
  removeFromPlaylist: (pid: string, path: string) => void;
  shareTrack?: (t: Track) => void;
  goToArtistIfKnown: (artist?: string | null) => void;
}) {
  const [playCounts, setPlayCounts] = useState<Record<string, number>>({});
  const [listHeight, setListHeight] = useState(500);

  useEffect(() => {
    const updateHeight = () => {
      setListHeight(Math.max(300, window.innerHeight - 340));
    };
    updateHeight();
    window.addEventListener('resize', updateHeight);
    return () => window.removeEventListener('resize', updateHeight);
  }, []);

  const pathsKey = useMemo(() => tracks.map((t) => t.path).join('\0'), [tracks]);

  useEffect(() => {
    let cancelled = false;
    const paths = tracks.map((t) => t.path).filter(Boolean);
    if (!paths.length) {
      setPlayCounts({});
      return;
    }
    void resolveTrackPlayCounts(paths).then((counts) => {
      if (!cancelled) setPlayCounts(counts);
    });
    return () => {
      cancelled = true;
    };
  }, [pathsKey, tracks]);

  const trackDurationLabel = (track: Track): string => {
    const d = track.duration;
    if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
      const mins = Math.floor(d / 60);
      const secs = Math.floor(d % 60);
      return `${mins}:${secs.toString().padStart(2, '0')}`;
    }
    return '—';
  };

  const coverThumb = (track: Track, size: 'sm' | 'md', isCurrent: boolean) => {
    return (
      <div className={`relative shrink-0 rounded overflow-hidden bg-[#282828] ${size === 'sm' ? 'w-9 h-9' : 'w-10 h-10'}`}>
        <Music size={size === 'sm' ? 16 : 18} className="text-gray-500 absolute inset-0 m-auto z-0" />
        <img
          key={track.path}
          src={`/api/cover?file=${encodeURIComponent(track.path)}`}
          alt=""
          className="w-full h-full object-cover absolute inset-0 z-10"
          referrerPolicy="no-referrer"
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
        />
        {isCurrent ? (
          <span
            className="absolute inset-0 z-20 bg-black/50 flex items-end justify-center gap-0.5 pb-1.5 eq-bars text-[#14b8a6]"
            data-playing={isPlaying ? 'true' : 'false'}
            style={{ opacity: isPlaying ? 1 : 0.5 }}
          >
            <span className="eq-bar h-2.5" style={{ animationDelay: '0s' }} />
            <span className="eq-bar h-1.5" style={{ animationDelay: '0.15s' }} />
            <span className="eq-bar h-3" style={{ animationDelay: '0.3s' }} />
          </span>
        ) : null}
      </div>
    );
  };

  const renderMobileRow = ({ index, style }: { index: number; style: React.CSSProperties }) => {
    const track = tracks[index];
    const isCurrent = currentTrack?.path === track.path;
    const isFav = favorites.some((f) => f.path === track.path);
    const playLabel = formatTrackPlayCount(playCounts[track.path]);

    return (
      <div style={style} key={track.path}>
        <SwipeableRow
          onSwipeRight={() => {
            addToQueueEnd(track);
            toast.success(`«${track.title || track.name}» به صف اضافه شد`);
          }}
        >
          <li
            onClick={() => onPlay(track)}
            className={`flex items-center gap-2 px-1 py-2.5 active:bg-white/5 rounded-lg cursor-pointer ${isCurrent ? 'text-[#14b8a6]' : ''}`}
          >
            <span
              className="w-9 shrink-0 text-left text-[11px] tabular-nums text-gray-500"
              title={playLabel ? `${playCounts[track.path]?.toLocaleString('fa-IR')} پخش` : undefined}
            >
              {playLabel || (
                <span className={`inline-block w-full text-center font-bold ${isCurrent ? 'text-[#14b8a6]' : ''}`}>
                  {index + 1}
                </span>
              )}
            </span>
            {coverThumb(track, 'sm', isCurrent)}
            <div className="flex-1 min-w-0">
              <p className={`font-bold text-[15px] leading-snug truncate ${isCurrent ? 'text-[#14b8a6]' : 'text-white'}`}>
                {track.title || track.name}
              </p>
              <button
                type="button"
                className="text-[12px] text-gray-400 truncate mt-0.5 block w-full text-right hover:text-white hover:underline"
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  goToArtistIfKnown(track.artist);
                }}
              >
                {track.artist || 'هنرمند نامشخص'}
              </button>
            </div>
            <span className="text-[11px] text-gray-500 tabular-nums shrink-0 w-10 text-left">
              {trackDurationLabel(track)}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                toggleFavorite(track);
              }}
              className={`p-1.5 shrink-0 ${isFav ? 'text-[#14b8a6]' : 'text-gray-400'}`}
              aria-label={isFav ? 'Unlike' : 'Like'}
            >
              <Heart size={18} fill={isFav ? 'currentColor' : 'none'} />
            </button>
          </li>
        </SwipeableRow>
      </div>
    );
  };

  const renderDesktopRow = ({ index, style }: { index: number; style: React.CSSProperties }) => {
    const track = tracks[index];
    const isCurrent = currentTrack?.path === track.path;
    const playLabel = formatTrackPlayCount(playCounts[track.path]);

    return (
      <div
        key={track.path}
        role="row"
        onClick={() => onPlay(track)}
        className={`group grid items-center gap-x-3 gap-y-0 px-3 py-2 rounded-md cursor-pointer hover:bg-white/10 transition-colors ${
          isCurrent ? 'text-[#14b8a6]' : ''
        }`}
        style={{ ...style, gridTemplateColumns: '2.25rem minmax(0,1fr) minmax(5rem,9rem) 3.25rem 3.5rem 3rem' }}
      >
        <div className="flex items-center justify-center text-sm text-gray-400 group-hover:text-white tabular-nums">
          {isCurrent ? (
            <span className="eq-bars flex items-end gap-0.5 h-3 text-[#14b8a6]" data-playing={isPlaying ? 'true' : 'false'}>
              <span className="eq-bar h-2" style={{ animationDelay: '0s' }} />
              <span className="eq-bar h-1.5" style={{ animationDelay: '0.15s' }} />
              <span className="eq-bar h-2.5" style={{ animationDelay: '0.3s' }} />
            </span>
          ) : (
            index + 1
          )}
        </div>

        <div className="flex items-center gap-2.5 min-w-0">
          {coverThumb(track, 'md', isCurrent)}
          <div className="min-w-0 flex-1">
            <p className="font-bold text-sm truncate leading-tight">{track.title || track.name}</p>
            <button
              type="button"
              className="text-xs text-gray-400 group-hover:text-white truncate text-right block max-w-full hover:underline"
              onClick={(e) => {
                e.stopPropagation();
                goToArtistIfKnown(track.artist);
              }}
            >
              {track.artist || 'هنرمند نامشخص'}
            </button>
          </div>
        </div>

        <p className="text-sm text-gray-400 group-hover:text-white truncate hidden lg:block">{track.album || '—'}</p>

        <span className="text-sm text-gray-400 group-hover:text-white tabular-nums text-left">{trackDurationLabel(track)}</span>

        <span
          className="text-xs text-gray-500 group-hover:text-gray-300 tabular-nums text-left"
          title={playLabel ? `${playCounts[track.path]?.toLocaleString('fa-IR')} پخش` : undefined}
        >
          {playLabel || '—'}
        </span>

        <div className="flex items-center justify-start gap-0.5 opacity-0 group-hover:opacity-100">
          <Heart
            size={16}
            className={`cursor-pointer transition-colors ${
              favorites.some((f) => f.path === track.path) ? 'text-[#14b8a6]' : 'text-gray-400 hover:text-white'
            }`}
            fill={favorites.some((f) => f.path === track.path) ? 'currentColor' : 'none'}
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              toggleFavorite(track);
            }}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="relative" dir="rtl">
      {/* Mobile list */}
      <div className="md:hidden">
        <List
          height={listHeight}
          itemCount={tracks.length}
          itemSize={56}
          width="100%"
        >
          {renderMobileRow}
        </List>
      </div>

      {/* Desktop table */}
      <div className="hidden md:block">
        <div
          className="grid items-center gap-x-3 px-3 py-2.5 text-[10px] font-bold uppercase tracking-widest text-gray-500 border-b border-white/10 mb-2"
          style={{ gridTemplateColumns: '2.25rem minmax(0,1fr) minmax(5rem,9rem) 3.25rem 3.5rem 3rem' }}
        >
          <span className="text-center">#</span>
          <span>عنوان</span>
          <span className="truncate hidden lg:block">آلبوم</span>
          <span className="text-left">
            <Clock size={14} className="inline opacity-70" />
          </span>
          <span className="text-left">پخش</span>
          <span aria-hidden />
        </div>
        <List
          height={listHeight}
          itemCount={tracks.length}
          itemSize={56}
          width="100%"
        >
          {renderDesktopRow}
        </List>
      </div>
    </div>
  );
}

export default function HomeView({
  view,
  setView,
  navigate,
  user,
  userStats,
  isStatsLoading,
  allUsers,
  searchResults,
  searchTab,
  setSearchTab,
  searchQuery,
  setSearchQuery,
  searchWorking,
  handleSearch,
  userPlaylists,
  publicPlaylists,
  publicAlbums,
  forYou,
  forYouLoading,
  loadForYouPlaylist,
  preferredGenres,
  dailySuggestions,
  openDailyAllModal,
  favorites,
  favoritePlaylists,
  currentPlaylist,
  setCurrentPlaylist,
  tracks,
  isPlaying,
  currentTrack,
  playTrack,
  addToQueue,
  addToQueueEnd,
  toggleFavorite,
  addToPlaylist,
  removeFromPlaylist,
  shareTrack,
  goToArtistIfKnown,
  openSuggestionPlaylist,
  canUseArtistStudio,
  openArtistMusicUpload,
  createPlaylist,
  isNotificationsOpen,
  notifications,
  setUnreadNotifications,
  updatePreference,
  loadNotifications,
  setIsNotificationsOpen,
  notifsPanelLoading,
  setNotifsPanelLoading,
  isGenrePickerOpen,
  setIsGenrePickerOpen,
  openSavedLibraryPlaylist,
  explorePlaylistQuery,
  setExplorePlaylistQuery,
  ambientMotionActive,
  jamSession,
  jamChatUnreadCount,
  openArtistProfile,
  handleUserClick,
  trustLoading,
  trustErr,
  trustDoc,
  selectedGenre,
  selectedArtist,
  selectedCategory,
  browseGenre,
  browseArtist,
  browseCategory,
  newReleases,
  featuredArtists,
  genres,
  activeExploreSection,
  setActiveExploreSection,
  loadDiscoveryData,
  artistProfileUsername,
  playlistMoreOpen,
  setPlaylistMoreOpen,
  togglePlaylistVisibility,
  toggleFavoritePlaylist,
  playlistIsInLibrary,
  showPlaylistLibraryActions,
  isShareablePlaylist,
  sharePlaylist,
  selectedUser,
}: HomeViewProps) {
  
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Helper for notification time formatting
  const formatNotificationRelativeTime = (timestamp: any) => {
    const ms = Number(timestamp) || 0;
    if (!ms) return '';
    const diffSecs = Math.floor((Date.now() - ms) / 1000);
    if (diffSecs < 60) return 'هم‌اکنون';
    const diffMins = Math.floor(diffSecs / 60);
    if (diffMins < 60) return `${diffMins.toLocaleString('fa-IR')} دقیقه پیش`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours.toLocaleString('fa-IR')} ساعت پیش`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays.toLocaleString('fa-IR')} روز پیش`;
  };

  const suggestionDisplayName = (kind?: string, name?: string): string => {
    const raw = String(name || '').trim();
    if (kind === 'daily') return `گلچین روزانه ${raw}`;
    if (kind === 'taste') return `میکس سبک ${raw}`;
    if (kind === 'preferences') return `میکس سلیقه شما`;
    return raw;
  };

  const suggestionDisplayDescription = (kind?: string, desc?: string, genresList?: string[]): string => {
    const d = String(desc || '').trim();
    if (d) return d;
    if (kind === 'preferences') {
      const list = Array.isArray(genresList) ? genresList.filter(Boolean) : [];
      if (list.length > 0) return `میکس روزانه شخصی‌سازی شده شامل سبک‌های ${list.join('، ')}.`;
      return 'میکس روزانه شخصی‌سازی شده بر اساس سبک‌های مورد علاقه شما.';
    }
    return 'گلچین شخصی‌سازی شده از نوحه‌ها و مناجات‌ها برای امروز.';
  };

  const formatNoheCount = (c: number): string => {
    return `${c.toLocaleString('fa-IR')} قطعه`;
  };

  const openSavedLibraryPlaylistLocal = (playlist: Playlist) => {
    openSavedLibraryPlaylist(playlist);
  };

  return (
    <>
      {/* Ambient background */}
      {view === 'home' && ambientMotionActive && currentTrack ? (
        <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden>
          <span className="ambient-orb a" />
          <span className="ambient-orb b" />
          <span className="ambient-orb c" />
        </div>
      ) : null}

      {view === 'home' ? (
        <div className="relative z-10 px-4 py-5 sm:p-6 md:p-8 space-y-7 sm:space-y-10 pb-36 md:pb-44">
          {jamSession ? (
            <section className="rounded-2xl border border-teal-500/20 bg-teal-500/10 p-4 sm:p-5 flex items-center justify-between gap-3 sm:gap-4">
              <div className="min-w-0">
                <p className="text-[10px] sm:text-xs uppercase tracking-[0.2em] text-teal-300 font-black">تلپات فعال</p>
                <p className="text-sm sm:text-base text-white font-bold truncate">اتاق {jamSession.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setView('jam')}
                className="relative shrink-0 inline-flex items-center gap-2 rounded-xl border border-teal-500/30 bg-black/30 px-3 sm:px-4 py-2 text-[11px] sm:text-xs font-black uppercase tracking-wider text-teal-300 hover:bg-black/50 transition-colors"
              >
                باز کردن
                {jamChatUnreadCount > 0 ? (
                  <span className="inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-teal-500 text-black text-[10px] font-black px-1.5">
                    {jamChatUnreadCount > 99 ? '99+' : jamChatUnreadCount}
                  </span>
                ) : null}
              </button>
            </section>
          ) : null}

          {user && !isNotificationsOpen && notifications.length > 0 ? (
            (() => {
              let lr = 0;
              try {
                lr = parseInt(localStorage.getItem(`lastReadNotif_${user.username}`) || '0', 10);
              } catch {
                lr = 0;
              }
              const fresh = notifications.filter((n: any) => (n.timestamp || 0) > lr).slice(0, 3);
              if (fresh.length === 0) return null;
              return (
                <section className="rounded-3xl border border-teal-500/25 bg-gradient-to-br from-teal-950/35 via-[#0f1412] to-black/90 p-4 sm:p-6 shadow-2xl backdrop-blur-md ring-1 ring-white/[0.05] w-[min(90vw,480px)] md:w-[min(90vw,680px)] mx-auto max-h-[80vh] flex flex-col">
                  <div className="flex items-start justify-between gap-3 mb-4 shrink-0">
                    <div className="min-w-0">
                      <p className="text-[10px] font-black text-teal-300/90" dir="rtl">برای شما</p>
                      <h2 className="text-lg sm:text-2xl font-black text-white mt-1 tracking-tight">آخرین اخبار</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUnreadNotifications(0);
                        const now = Date.now();
                        localStorage.setItem(`lastReadNotif_${user.username}`, String(now));
                        updatePreference({ lastReadNotificationTime: now });
                      }}
                      className="shrink-0 text-[11px] font-black uppercase tracking-wider text-teal-300 hover:text-white px-3 py-2 rounded-xl bg-black/30 border border-teal-500/25"
                    >
                      بستن
                    </button>
                  </div>
                  <div className="space-y-3 overflow-y-auto flex-1 pb-[env(safe-area-inset-bottom,16px)]">
                    {fresh.map((n: any) => (
                      <div key={n.id} className="rounded-2xl border border-white/[0.08] bg-black/40 px-4 py-3.5 shadow-inner">
                        <p className="text-[15px] font-black text-white leading-snug">{n.title}</p>
                        <p className="text-[13px] text-gray-300 mt-1.5 leading-relaxed">{n.message}</p>
                        <p className="text-[11px] text-gray-500 mt-2 font-semibold tabular-nums">{formatNotificationRelativeTime(n.timestamp)}</p>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsNotificationsOpen(true);
                      setNotifsPanelLoading(true);
                      void loadNotifications().finally(() => setNotifsPanelLoading(false));
                    }}
                    className="mt-4 shrink-0 w-full py-3 rounded-2xl text-xs font-black uppercase tracking-[0.15em] bg-teal-500/15 hover:bg-teal-500/25 text-teal-200 border border-teal-500/30 transition-colors"
                  >
                    صندوق ورودی کامل
                  </button>
                </section>
              );
            })()
          ) : null}

          {/* For You — promo slider */}
          <ForYouPromoSlider
            forYouLoading={forYouLoading}
            forYou={forYou as Parameters<typeof ForYouPromoSlider>[0]['forYou']}
            preferredGenres={preferredGenres}
            showGenreEdit={(forYou as { type?: string } | null)?.type === 'preferences'}
            onOpenPlaylist={(pl) => openSuggestionPlaylist(pl)}
            onRetry={() => void loadForYouPlaylist()}
            onEditGenres={() => setIsGenrePickerOpen(true)}
          />

          {/* Daily Suggestions */}
          {dailySuggestions.length > 0 ? (
            <section>
              <header className="flex items-end justify-between gap-3 mb-3 sm:mb-5" dir="rtl">
                <div className="min-w-0 flex-1 text-right">
                  <p className="home-suggestion-kicker text-[10px] sm:text-xs font-black text-teal-400 leading-relaxed">گلچین روزانه شخصی‌سازی شده بر اساس سابقه شما</p>
                  <h2 className="text-lg sm:text-2xl font-black tracking-tight mt-0.5">انتخاب‌های روز</h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void openDailyAllModal()}
                    className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-black uppercase tracking-wider text-teal-300 hover:text-white px-2.5 py-1 rounded-full border border-teal-500/30"
                  >
                    همه
                  </button>
                </div>
              </header>

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                {dailySuggestions.map((pl) => (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => openSuggestionPlaylist(pl)}
                    className="text-center sm:text-right bg-[#121212] hover:bg-[#181818] active:bg-[#1a1a1a] active:scale-[0.98] transition-all rounded-xl p-2.5 sm:p-3 shadow-lg group border border-white/5"
                  >
                    <div className="aspect-square bg-gradient-to-br from-teal-500/30 to-cyan-500/20 rounded-lg mb-2 sm:mb-3 overflow-hidden relative shadow-xl mx-auto sm:mx-0">
                      <CoverMosaic paths={pl.coverMosaic} fallbackCover={pl.coverPath ? `/api/cover?file=${encodeURIComponent(pl.coverPath)}` : null} />
                      <span className="absolute bottom-2 right-2 w-10 h-10 sm:w-11 sm:h-11 bg-teal-500 rounded-full flex items-center justify-center text-black opacity-0 sm:group-hover:opacity-100 sm:group-hover:translate-y-0 sm:translate-y-2 transition-all shadow-xl">
                        <Play fill="black" size={18} className="ml-0.5" />
                      </span>
                    </div>
                    <h3 className="font-bold text-[13px] sm:text-sm truncate leading-snug">{suggestionDisplayName(pl.kind, pl.name)}</h3>
                    <p className="text-[11px] sm:text-xs text-gray-400 truncate mt-0.5 line-clamp-2">{suggestionDisplayDescription(pl.kind, pl.description, pl.genre ? [pl.genre] : undefined) || 'گلچین روزانه'} • {formatNoheCount(pl.trackCount ?? pl.tracks?.length ?? 0)}</p>
                  </button>
                ))}
              </div>
            </section>
          ) : null}



        </div>

      ) : view === 'artist_profile' && artistProfileUsername ? (
        <div className="pb-32 px-4">
          <p className="text-center py-20 text-gray-400">Loading Artist Profile...</p>
        </div>
      ) : view === 'trust' ? (
        <div className="pb-32 px-4 sm:px-6 md:px-8 pt-6 sm:pt-8 max-w-3xl mx-auto animate-in fade-in duration-200">
          <button
            type="button"
            onClick={() => { setView('home'); navigate('/'); }}
            className="inline-flex items-center gap-2 text-xs sm:text-sm font-black text-teal-300 hover:text-white px-4 py-2 rounded-full border border-teal-500/30 bg-black/40 mb-6"
          >
            <ArrowLeft size={18} />
            برگشت
          </button>
          <TrustPageBody loading={trustLoading} err={trustErr} doc={trustDoc} />
        </div>
      ) : view === 'stats' ? (
        <StatsView stats={userStats} loading={isStatsLoading} user={user} />
      ) : view === 'genres_list' ? (
        <div className="px-4 py-5 sm:p-8 pb-32 animate-in fade-in duration-200 md:duration-300">
          <header className="flex items-center justify-between gap-3 mb-3 sm:mb-5">
            <div>
              <h1 className="text-2xl sm:text-4xl md:text-5xl font-black tracking-tight italic leading-none">کاوش</h1>
              <p className="text-gray-400 text-[10px] sm:text-xs font-bold mt-1 uppercase tracking-widest flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-500 md:animate-pulse"></span>
                {genres.length.toLocaleString('fa-IR')} سبک · {featuredArtists.length.toLocaleString('fa-IR')} هنرمند
              </p>
            </div>
            <button 
              onClick={() => {
                loadDiscoveryData();
                toast.success('تازه‌سازی شد');
              }}
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center border border-white/10 active:scale-90 transition"
              aria-label="تازه‌سازی"
            >
              <Repeat size={18} className="text-gray-300" />
            </button>
          </header>

          <div className="sticky top-0 z-10 -mx-4 sm:mx-0 px-4 sm:px-0 py-2 bg-gradient-to-b from-[#121212] via-[#121212]/95 to-transparent mb-4 sm:mb-6">
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {[
                { id: 'all', label: 'همه', icon: <Activity size={13} /> },
                { id: 'playlists', label: 'پلی‌لیست‌ها', icon: <ListMusic size={13} /> },
                { id: 'genres', label: 'سبک‌ها', icon: <Music size={13} /> },
                { id: 'artists', label: 'هنرمندان', icon: <Users size={13} /> },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveExploreSection(tab.id as any)}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[11px] font-black uppercase tracking-wider transition-colors border ${activeExploreSection === tab.id ? 'bg-teal-500 text-black border-teal-400' : 'text-gray-300 bg-white/5 border-white/10 hover:bg-white/10'}`}
                >
                  {tab.icon}
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-10 sm:space-y-12">
            {activeExploreSection === 'all' && (
              <>
                {newReleases.length > 0 && (
                  <section>
                    <h2 className="text-lg sm:text-2xl font-black mb-4 sm:mb-6 tracking-tight text-white">انتشارهای جدید</h2>
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                      {newReleases.map((item) => (
                        <button
                          key={item.id}
                          onClick={() => openSavedLibraryPlaylistLocal(item)}
                          className="text-center sm:text-right bg-[#121212] hover:bg-[#181818] rounded-xl p-2.5 sm:p-3 border border-white/5 transition-all group active:scale-[0.98]"
                        >
                          <div className="aspect-square rounded-lg overflow-hidden relative shadow-lg mb-2 sm:mb-3">
                            <PlaylistCoverThumb playlist={item} className="w-full h-full object-cover" />
                            <span className="absolute bottom-2 right-2 w-9 h-9 sm:w-11 sm:h-11 bg-teal-500 rounded-full flex items-center justify-center text-black opacity-0 sm:group-hover:opacity-100 sm:group-hover:translate-y-0 sm:translate-y-2 transition-all shadow-xl">
                              <Play fill="black" size={18} className="ml-0.5" />
                            </span>
                          </div>
                          <h3 className="font-bold text-[13px] sm:text-sm truncate leading-snug">{item.name}</h3>
                          <p className="text-[11px] text-gray-400 mt-0.5 truncate">{item.owner === 'public-album' ? 'آلبوم' : 'لیست‌پخش'}</p>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {featuredArtists.length > 0 && (
                  <section>
                    <h2 className="text-lg sm:text-2xl font-black mb-4 sm:mb-6 tracking-tight text-white">هنرمندان برجسته</h2>
                    <div className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar bleed-x-mobile pb-2">
                      {featuredArtists.slice(0, 12).map((artist) => (
                        <button
                          key={artist.username}
                          onClick={() => openArtistProfile(artist.username)}
                          className="flex flex-col items-center gap-2 min-w-[88px] sm:min-w-[120px] group cursor-pointer"
                        >
                          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#282828] overflow-hidden shadow-lg group-hover:scale-105 transition-transform relative">
                            <UserAvatar profilePic={artist.profilePic} className="w-full h-full" />
                          </div>
                          <span className="text-xs sm:text-sm font-bold group-hover:underline truncate max-w-[88px] sm:max-w-[120px]">{artist.displayName}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                {publicPlaylists.length > 0 && (
                  <section>
                    <h2 className="text-lg sm:text-2xl font-black mb-4 sm:mb-6 tracking-tight text-white">لیست‌پخش‌های برگزیده</h2>
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                      {publicPlaylists.slice(0, 8).map((playlist) => (
                        <button
                          key={playlist.id}
                          onClick={() => openSavedLibraryPlaylistLocal(playlist)}
                          className="text-center sm:text-right bg-[#121212] hover:bg-[#181818] rounded-xl p-2.5 sm:p-3 border border-white/5 transition-all group active:scale-[0.98]"
                        >
                          <div className="aspect-square rounded-lg overflow-hidden relative shadow-lg mb-2 sm:mb-3">
                            <PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" />
                            <span className="absolute bottom-2 right-2 w-9 h-9 sm:w-11 sm:h-11 bg-teal-500 rounded-full flex items-center justify-center text-black opacity-0 sm:group-hover:opacity-100 sm:group-hover:translate-y-0 sm:translate-y-2 transition-all shadow-xl">
                              <Play fill="black" size={18} className="ml-0.5" />
                            </span>
                          </div>
                          <h3 className="font-bold text-[13px] sm:text-sm truncate leading-snug">{playlist.name}</h3>
                          <p className="text-[11px] text-gray-400 mt-0.5 truncate">لیست‌پخش برگزیده</p>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}

            {activeExploreSection === 'playlists' && (
              <section>
                <div className="mb-4 sm:mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <h2 className="text-lg sm:text-2xl font-black text-white tracking-tight">لیست‌های پخش و آلبوم‌ها</h2>
                  <div className="relative w-full sm:w-64">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
                    <input
                      type="text"
                      placeholder="فیلتر لیست‌ها…"
                      value={explorePlaylistQuery}
                      onChange={(e) => setExplorePlaylistQuery(e.target.value)}
                      className="w-full bg-[#181818] border border-white/10 rounded-full pl-8 pr-4 py-1.5 text-xs text-white outline-none focus:border-teal-500 transition-colors"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                  {publicPlaylists.filter(pl => pl.name.toLowerCase().includes(explorePlaylistQuery.toLowerCase())).map((playlist) => (
                    <button
                      key={playlist.id}
                      onClick={() => openSavedLibraryPlaylistLocal(playlist)}
                      className="text-center sm:text-right bg-[#121212] hover:bg-[#181818] rounded-xl p-2.5 sm:p-3 border border-white/5 transition-all group active:scale-[0.98]"
                    >
                      <div className="aspect-square rounded-lg overflow-hidden relative shadow-lg mb-2 sm:mb-3">
                        <PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" />
                      </div>
                      <h3 className="font-bold text-[13px] sm:text-sm truncate leading-snug">{playlist.name}</h3>
                      <p className="text-[11px] text-gray-400 mt-0.5">لیست‌پخش برگزیده</p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {activeExploreSection === 'genres' && (
              <section>
                <h2 className="text-lg sm:text-2xl font-black text-white mb-4 sm:mb-6 tracking-tight">مرور بر اساس سبک</h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {genres.map((genre) => (
                    <button
                      key={genre.name}
                      onClick={() => browseGenre(genre.name)}
                      className="text-right p-4 rounded-2xl bg-[#181818] border border-white/5 hover:bg-[#202020] active:scale-[0.97] transition-all"
                    >
                      <h3 className="font-black text-base text-white">{genre.name}</h3>
                      <p className="text-xs text-gray-400 mt-1">{formatNoheCount(genre.count)}</p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {activeExploreSection === 'artists' && (
              <section>
                <h2 className="text-lg sm:text-2xl font-black text-white mb-4 sm:mb-6 tracking-tight">مرور بر اساس هنرمند</h2>
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-4">
                  {featuredArtists.map((artist) => (
                    <button
                      key={artist.username}
                      onClick={() => openArtistProfile(artist.username)}
                      className="flex flex-col items-center gap-2 cursor-pointer group"
                    >
                      <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#282828] overflow-hidden shadow-lg group-hover:scale-105 transition-transform relative">
                        <UserAvatar profilePic={artist.profilePic} className="w-full h-full" />
                      </div>
                      <span className="text-xs sm:text-sm font-bold group-hover:underline truncate text-center max-w-[88px] sm:max-w-[120px]">{artist.displayName}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      ) : (view === 'artist' || view === 'category' || view === 'genre') && (selectedArtist || selectedCategory || selectedGenre) ? (
        <div className="px-4 py-5 sm:p-8 pb-32" dir="rtl">
          <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6 sm:mb-8 text-right bg-gradient-to-b from-teal-950/20 to-transparent p-4 sm:p-6 rounded-2xl border border-white/5">
            <div>
              <p className="text-xs font-black uppercase tracking-wider text-teal-400">
                {view === 'artist' ? 'هنرمند' : view === 'genre' ? 'سبک' : 'دسته'}
              </p>
              <h1 className="text-2xl sm:text-4xl md:text-5xl font-black text-white tracking-tight mt-1">
                {view === 'artist' ? selectedArtist : view === 'genre' ? selectedGenre : selectedCategory}
              </h1>
            </div>
            <button
              onClick={() => {
                if (view === 'artist' && selectedArtist) browseArtist(selectedArtist, { reloadSameView: true });
                else if (view === 'genre' && selectedGenre) browseGenre(selectedGenre);
                else if (view === 'category' && selectedCategory) browseCategory(selectedCategory);
              }}
              className="px-4 py-2 rounded-full bg-white/5 hover:bg-white/10 text-white text-xs font-bold border border-white/10"
            >
              به‌روزرسانی
            </button>
          </header>

          <VirtualizedTrackTable
            tracks={tracks}
            onPlay={(t) => {
              const index = tracks.findIndex((tr) => tr.path === t.path);
              playTrack(t, tracks.slice(index + 1));
            }}
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            favorites={favorites}
            userPlaylists={userPlaylists}
            view={view}
            currentPlaylist={currentPlaylist}
            user={user}
            addToQueue={addToQueue}
            addToQueueEnd={addToQueueEnd}
            toggleFavorite={toggleFavorite}
            addToPlaylist={addToPlaylist}
            removeFromPlaylist={removeFromPlaylist}
            shareTrack={shareTrack}
            goToArtistIfKnown={goToArtistIfKnown}
          />
        </div>
      ) : view === 'search' ? (
        <div className="px-4 py-4 sm:p-8 pb-32">
          {/* Mobile inline search bar */}
          <div className="md:hidden mb-4 flex flex-col gap-1.5">
            <div className="relative">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" size={18} />
              <input
                ref={searchInputRef}
                type="search"
                inputMode="search"
                enterKeyHint="search"
                autoComplete="off"
                spellCheck={false}
                value={searchQuery}
                onChange={(e) => handleSearch(e.target.value)}
                placeholder="جستجوی نوا، آلبوم، هنرمند، کاربر..."
                className="w-full bg-[#242424] rounded-full py-3 pl-11 pr-10 text-sm focus:ring-2 focus:ring-teal-400 outline-none text-right"
                autoFocus
                aria-busy={searchWorking}
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => { handleSearch(''); searchInputRef.current?.focus(); }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-gray-400 hover:text-white hover:bg-white/10"
                  aria-label="پاک کردن جستجو"
                >
                  <X size={16} />
                </button>
              ) : null}
            </div>
            {searchWorking ? (
              <div className="flex items-center gap-2 text-teal-400 text-xs font-bold">
                <Loader2 size={14} className="animate-spin shrink-0" />
                <span>در حال جستجو…</span>
              </div>
            ) : null}
          </div>

          {(() => {
            const q = searchQuery.trim().toLowerCase();
            const isArtistAccount = (u: { role?: string; isArtist?: boolean }) =>
              u.role === 'artist' || u.isArtist === true;
            const matchedAccounts = q
              ? allUsers
                  .filter((u) => u.username !== user?.username)
                  .filter((u) => (u.displayName || '').toLowerCase().includes(q) || (u.username || '').toLowerCase().includes(q))
                  .slice(0, 12)
              : [];
            const matchedArtists = matchedAccounts.filter(isArtistAccount);
            const matchedProfiles = matchedAccounts.filter((u) => !isArtistAccount(u));
            const searchTracks = searchResults.tracks || [];
            const hasTracks = searchTracks.length > 0;
            const hasArtists = matchedArtists.length > 0;
            const hasProfiles = matchedProfiles.length > 0;
            const hasAnyResults = hasTracks || hasArtists || hasProfiles;

            if (!searchQuery.trim()) {
              return (
                <div className="space-y-7" dir="rtl">
                  <section>
                    <h3 className="text-[11px] uppercase tracking-[0.2em] font-black text-gray-400 mb-3 text-right">گشت و گذار</h3>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      {([
                        { label: 'سبک‌ها', icon: <Music size={20} />, color: 'from-purple-600 to-indigo-700', onClick: () => { setActiveExploreSection('genres'); setView('genres_list'); } },
                        { label: 'هنرمندان', icon: <Users size={20} />, color: 'from-blue-600 to-cyan-700', onClick: () => { setActiveExploreSection('artists'); setView('genres_list'); } },
                        { label: 'نمایه‌ها', icon: <Clapperboard size={20} />, color: 'from-violet-600 to-teal-700', onClick: () => { setView('namayeh'); navigate('/namayeh'); } },
                        { label: 'پسندیده‌ها', icon: <Heart size={20} />, color: 'from-red-600 to-orange-700', onClick: () => { setView('favorites'); navigate('/favorites'); } },
                      ] as const).map((card) => (
                        <button
                          key={card.label}
                          type="button"
                          onClick={card.onClick}
                          className={`aspect-[16/9] sm:aspect-[16/10] rounded-2xl bg-gradient-to-br ${card.color} p-3 sm:p-4 flex items-end justify-between font-black text-white text-sm sm:text-base shadow-xl active:scale-[0.98] transition-transform`}
                        >
                          <span className="uppercase tracking-wide">{card.label}</span>
                          <span className="opacity-80">{card.icon}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                </div>
              );
            }

            if (searchWorking) {
              return (
                <div className="flex flex-col items-center justify-center py-20 sm:py-28 gap-4 text-center px-6" dir="rtl" role="status" aria-live="polite">
                  <Loader2 size={40} className="animate-spin text-teal-400" />
                  <p className="text-sm font-bold text-gray-200">در حال جستجو در کتابخانه…</p>
                  <div className="search-progress-track w-full max-w-md">
                    <div className="search-progress-fill" />
                  </div>
                </div>
              );
            }

            if (hasAnyResults) {
              return (
                <div className="space-y-6 sm:space-y-8" dir="rtl">
                  <div className="hidden md:flex items-baseline justify-between gap-4">
                    <h2 className="text-2xl sm:text-3xl font-black">نتایج جستجو</h2>
                    <p className="text-xs text-gray-400 font-bold tabular-nums shrink-0">
                      {hasTracks ? formatNoheCount(searchTracks.length) : ''}
                      {hasArtists ? `${hasTracks ? ' · ' : ''}${matchedArtists.length.toLocaleString('fa-IR')} هنرمند` : ''}
                      {hasProfiles ? `${hasTracks || hasArtists ? ' · ' : ''}${matchedProfiles.length.toLocaleString('fa-IR')} کاربر` : ''}
                    </p>
                  </div>

                  {hasArtists && (
                    <section>
                      <h3 className="text-xs sm:text-sm font-black text-gray-400 mb-3 text-right">هنرمندان</h3>
                      <div className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar bleed-x-mobile pb-2">
                        {matchedArtists.map((u) => (
                          <button
                            key={u.username}
                            type="button"
                            onClick={() => openArtistProfile(u.username)}
                            className="flex flex-col items-center gap-2 min-w-[88px] sm:min-w-[120px] cursor-pointer group animate-fade-in"
                          >
                            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#282828] overflow-hidden shadow-lg group-hover:scale-105 transition-transform">
                              <UserAvatar profilePic={u.profilePic} profileColor={u.profileColor} className="w-full h-full" />
                            </div>
                            <span className="text-xs sm:text-sm font-bold group-hover:underline truncate max-w-[88px] sm:max-w-[120px]">{u.displayName || u.username}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {hasProfiles && (
                    <section>
                      <h3 className="text-xs sm:text-sm font-black text-gray-400 mb-3 text-right">کاربران</h3>
                      <div className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar bleed-x-mobile pb-2">
                        {matchedProfiles.map((u) => (
                          <button
                            key={u.username}
                            type="button"
                            onClick={() => handleUserClick(u)}
                            className="flex flex-col items-center gap-2 min-w-[88px] sm:min-w-[120px] cursor-pointer group animate-fade-in"
                          >
                            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-[#282828] overflow-hidden shadow-lg group-hover:scale-105 transition-transform">
                              <UserAvatar profilePic={u.profilePic} profileColor={u.profileColor} className="w-full h-full" />
                            </div>
                            <span className="text-xs sm:text-sm font-bold group-hover:underline truncate max-w-[88px] sm:max-w-[120px]">{u.displayName || u.username}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {hasTracks && (
                    <section>
                      <h3 className="text-xs sm:text-sm font-black text-gray-400 mb-3 text-right">نوحه‌ها</h3>
                      <VirtualizedTrackTable 
                        tracks={searchTracks} 
                        onPlay={(t) => {
                          const index = searchTracks.findIndex((tr) => tr.path === t.path);
                          playTrack(t, searchTracks.slice(index + 1));
                        }}
                        currentTrack={currentTrack}
                        isPlaying={isPlaying}
                        favorites={favorites}
                        userPlaylists={userPlaylists}
                        view={view}
                        currentPlaylist={currentPlaylist}
                        user={user}
                        addToQueue={addToQueue}
                        addToQueueEnd={addToQueueEnd}
                        toggleFavorite={toggleFavorite}
                        addToPlaylist={addToPlaylist}
                        removeFromPlaylist={removeFromPlaylist}
                        shareTrack={shareTrack}
                        goToArtistIfKnown={goToArtistIfKnown}
                      />
                    </section>
                  )}
                </div>
              );
            }

            return (
              <div className="flex flex-col items-center justify-center h-64 text-gray-500 text-center px-6" dir="rtl">
                <Search size={56} className="mb-3 opacity-20" />
                <p className="text-base sm:text-xl font-bold">نتیجه‌ای برای «{searchQuery}» پیدا نشد</p>
                <p className="text-xs sm:text-sm text-gray-400 mt-1">کلمهٔ دیگری امتحان کنید.</p>
              </div>
            );
          })()}
        </div>
      ) : view === 'user' && selectedUser ? (
        <div className="flex-1 overflow-y-auto custom-scrollbar text-right" dir="rtl">
          <div className="p-8 flex items-end gap-6 bg-gradient-to-b from-blue-900/50 to-transparent pb-12">
            <div className="w-52 h-52 bg-[#282828] rounded-full shadow-2xl overflow-hidden">
              <UserAvatar
                profilePic={selectedUser.profilePic}
                profileColor={selectedUser.profileColor}
                className="w-full h-full"
                iconClassName="w-[38%] h-[38%]"
              />
            </div>
            <div className="flex-1 text-right">
              <h1 className="text-7xl font-black mb-6 tracking-tighter">{selectedUser.displayName}</h1>
              <p className="text-sm font-bold text-gray-400">Public Profile</p>
              {selectedUser.bio && (
                <p className="text-gray-300 mt-4 max-w-2xl text-base leading-relaxed">{selectedUser.bio}</p>
              )}
            </div>
          </div>
        </div>
      ) : view === 'favorites' ? (
        <div className="flex-1 text-right" dir="rtl">
          <div className="px-4 sm:px-6 md:px-8 pt-4 sm:pt-6 md:pt-8 pb-6 sm:pb-8 md:pb-10 bg-gradient-to-b from-purple-900/50 to-transparent">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end justify-between">
              <div>
                <p className="text-xs font-black uppercase text-purple-300">کتابخانه شما</p>
                <h1 className="text-2xl sm:text-4xl md:text-5xl font-black text-white mt-1">نواهای پسندیده شده</h1>
              </div>
            </div>
          </div>
          <div className="px-4 sm:px-6 md:px-8 pb-32">
            {favorites.length === 0 ? (
              <p className="text-sm text-gray-400 py-12">هیچ نوحه‌ای در علاقه‌مندی‌ها وجود ندارد.</p>
            ) : (
              <VirtualizedTrackTable
                tracks={favorites}
                onPlay={(t) => {
                  const index = favorites.findIndex((tr) => tr.path === t.path);
                  playTrack(t, favorites.slice(index + 1));
                }}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                favorites={favorites}
                userPlaylists={userPlaylists}
                view={view}
                currentPlaylist={currentPlaylist}
                user={user}
                addToQueue={addToQueue}
                addToQueueEnd={addToQueueEnd}
                toggleFavorite={toggleFavorite}
                addToPlaylist={addToPlaylist}
                removeFromPlaylist={removeFromPlaylist}
                shareTrack={shareTrack}
                goToArtistIfKnown={goToArtistIfKnown}
              />
            )}
          </div>
        </div>
      ) : view === 'playlist' && currentPlaylist ? (
        <div className="flex-1 text-right" dir="rtl">
          {/* Playlist header */}
          <div className="px-4 sm:px-6 md:px-8 pt-4 sm:pt-6 md:pt-8 pb-6 sm:pb-8 md:pb-10 bg-gradient-to-b from-teal-900/50 to-transparent">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end justify-between">
              <div className="min-w-0">
                <p className="text-xs font-black uppercase text-teal-300">لیست پخش</p>
                <h1 className="text-2xl sm:text-4xl md:text-5xl font-black text-white mt-1 truncate">{currentPlaylist.name}</h1>
                <p className="text-xs sm:text-sm text-gray-400 mt-2">
                  مالک: {currentPlaylist.owner || 'خیمه'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setPlaylistMoreOpen(true)}
                  className="p-2 hover:bg-white/5 rounded-full text-gray-400 hover:text-white"
                >
                  <MoreVertical size={20} />
                </button>
              </div>
            </div>
          </div>
          <div className="px-4 sm:px-6 md:px-8 pb-32">
            {(!tracks || tracks.length === 0) ? (
              <p className="text-sm text-gray-400 py-12">این لیست‌پخش خالی است.</p>
            ) : (
              <VirtualizedTrackTable
                tracks={tracks}
                onPlay={(t) => {
                  const index = tracks.findIndex((tr) => tr.path === t.path);
                  playTrack(t, tracks.slice(index + 1));
                }}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                favorites={favorites}
                userPlaylists={userPlaylists}
                view={view}
                currentPlaylist={currentPlaylist}
                user={user}
                addToQueue={addToQueue}
                addToQueueEnd={addToQueueEnd}
                toggleFavorite={toggleFavorite}
                addToPlaylist={addToPlaylist}
                removeFromPlaylist={removeFromPlaylist}
                shareTrack={shareTrack}
                goToArtistIfKnown={goToArtistIfKnown}
              />
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
