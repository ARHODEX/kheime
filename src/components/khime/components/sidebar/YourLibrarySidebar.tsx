import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpDown,
  BadgeCheck,
  ExternalLink,
  Folder,
  FolderPlus,
  Grid2x2,
  Grid3x3,
  Heart,
  Library,
  List,
  ListMusic,
  Mic2,
  Music,
  Plus,
  PlusSquare,
  Search,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type { Playlist, Track } from '../../../../features/khime/types';
import { PlaylistCoverThumb } from '../PlaylistCoverThumb';
import { UserAvatar } from '../../../../features/khime/components/UserAvatar';
import { playlistLibrarySubtitle } from '../../../../lib/playlistLabels';
import {
  endKhimeDrag,
  getActiveKhimeDrag,
  readKhimeDragPayload,
  startKhimeDrag,
  subscribeKhimeDrag,
  type KhimeDragArtist,
  type KhimeDragPayload,
} from '../../../../lib/dragTrack';
import type { PublicSiteLink } from '../SiteFooter';

export type LibraryFolder = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  playlistIds: string[];
  tracks: Track[];
};

export type FollowedArtistItem = {
  key: string;
  username: string | null;
  name: string;
  displayName: string;
  profilePic: string | null;
  verified?: boolean;
};

export type LibraryViewMode = 'list' | 'grid-2' | 'grid-3';
export type LibrarySortBy = 'newest' | 'recent' | 'creator';
export type LibraryFilterType = 'all' | 'playlists' | 'artists' | 'folders';

export interface YourLibrarySidebarProps {
  isAuthenticated: boolean;
  userDisplayName?: string;
  userUsername?: string;
  favoritesCount: number;
  favoritePlaylists: Playlist[];
  privatePlaylists: Playlist[];
  followedArtists: FollowedArtistItem[];
  folders: LibraryFolder[];
  activeView: string;
  activePlaylistId?: string | null;
  siteLinks: PublicSiteLink[];
  hideFooterLinks?: boolean;
  onRequestAuthForCreate: () => void;
  onCreatePlaylist: () => void;
  onCreateFolder: (name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onDropTrackToPlaylist: (playlistId: string, track: Track) => void;
  onDropTrackToFolder: (folderId: string, track: Track) => void;
  onDropPlaylistToFolder: (folderId: string, playlistId: string) => void;
  onRemoveTrackFromFolder: (folderId: string, trackPath: string) => void;
  onRemovePlaylistFromFolder: (folderId: string, playlistId: string) => void;
  onOpenFavorites: () => void;
  onOpenSavedPlaylist: (playlist: Playlist) => void;
  onOpenMyPlaylist: (playlist: Playlist) => void;
  onOpenArtist: (artist: FollowedArtistItem) => void;
  onPlayTrack: (track: Track, queue?: Track[]) => void;
  onFollowArtist?: (artist: KhimeDragArtist) => void;
}

const GUEST_DEFAULT_FOOTER_LABELS: Array<{ id: string; label: string }> = [
  { id: 'terms', label: 'قوانین و مقررات' },
  { id: 'privacy', label: 'حریم خصوصی و امنیت' },
  { id: 'contact', label: 'ارتباط با ما' },
  { id: 'about', label: 'درباره ما' },
  { id: 'support', label: 'حمایت از ما' },
];

export const YourLibrarySidebar: React.FC<YourLibrarySidebarProps> = ({
  isAuthenticated,
  userDisplayName,
  userUsername,
  favoritesCount,
  favoritePlaylists,
  privatePlaylists,
  followedArtists,
  folders,
  activeView,
  activePlaylistId,
  siteLinks,
  hideFooterLinks = false,
  onRequestAuthForCreate,
  onCreatePlaylist,
  onCreateFolder,
  onDeleteFolder,
  onDropTrackToPlaylist,
  onDropTrackToFolder,
  onDropPlaylistToFolder,
  onRemoveTrackFromFolder,
  onRemovePlaylistFromFolder,
  onOpenFavorites,
  onOpenSavedPlaylist,
  onOpenMyPlaylist,
  onOpenArtist,
  onPlayTrack,
  onFollowArtist,
}) => {
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterType, setFilterType] = useState<LibraryFilterType>('all');
  const [sortBy, setSortBy] = useState<LibrarySortBy>('recent');
  const [viewMode, setViewMode] = useState<LibraryViewMode>('list');
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [folderDraftOpen, setFolderDraftOpen] = useState(false);
  const [folderDraftName, setFolderDraftName] = useState('');
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [activeDrag, setActiveDrag] = useState<KhimeDragPayload | null>(() => getActiveKhimeDrag());

  useEffect(() => {
    const unsub = subscribeKhimeDrag((payload) => {
      setActiveDrag(payload);
      if (!payload) setDropTargetKey(null);
    });
    const onGlobalDragEnd = () => {
      setActiveDrag(null);
      setDropTargetKey(null);
    };
    window.addEventListener('dragend', onGlobalDragEnd);
    window.addEventListener('drop', onGlobalDragEnd);
    return () => {
      unsub();
      window.removeEventListener('dragend', onGlobalDragEnd);
      window.removeEventListener('drop', onGlobalDragEnd);
    };
  }, []);

  const dragType = activeDrag?.type ?? null;

  const openFolder = useMemo(
    () => folders.find((f) => f.id === openFolderId) || null,
    [folders, openFolderId],
  );

  // Merge user-created and saved playlists for sorting/filtering
  const allPlaylists = useMemo(() => {
    const mine = privatePlaylists.map((p, idx) => ({
      playlist: p,
      isMine: true,
      key: String(p.id || p.path || p.name),
      creator: userDisplayName || userUsername || 'شما',
      ts: Number((p as any).updatedAt || (p as any).createdAt || p.id) || (10000 - idx),
      addedOrder: idx,
    }));
    const saved = favoritePlaylists.map((p, idx) => ({
      playlist: p,
      isMine: false,
      key: String(p.id || p.catalogRef || p.path || p.name),
      creator: p.owner || 'خیمه',
      ts: Number((p as any).updatedAt || (p as any).createdAt || 0) || (5000 - idx),
      addedOrder: mine.length + idx,
    }));
    return [...mine, ...saved];
  }, [privatePlaylists, favoritePlaylists, userDisplayName, userUsername]);

  const filteredPlaylists = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = allPlaylists.filter((entry) => {
      if (!q) return true;
      return (
        entry.playlist.name.toLowerCase().includes(q) ||
        entry.creator.toLowerCase().includes(q)
      );
    });
    if (sortBy === 'newest') {
      return [...list].sort((a, b) => b.ts - a.ts);
    }
    if (sortBy === 'creator') {
      return [...list].sort((a, b) => a.creator.localeCompare(b.creator, 'fa'));
    }
    // 'recent' — default preserved order
    return list;
  }, [allPlaylists, query, sortBy]);

  const filteredArtists = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = followedArtists.filter((a) => {
      if (!q) return true;
      return (
        a.displayName.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q)
      );
    });
    if (sortBy === 'creator') {
      return [...list].sort((a, b) => a.displayName.localeCompare(b.displayName, 'fa'));
    }
    return list;
  }, [followedArtists, query, sortBy]);

  const filteredFolders = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = folders.filter((f) => (!q ? true : f.name.toLowerCase().includes(q)));
    if (sortBy === 'newest') {
      return [...list].sort((a, b) => b.createdAt - a.createdAt);
    }
    if (sortBy === 'recent') {
      return [...list].sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'fa'));
  }, [folders, query, sortBy]);

  const activeFooterLinks = useMemo(() => {
    const configured = siteLinks.filter(
      (l) => (l.placement === 'footer' || l.placement === 'both') && Boolean(l.url),
    );
    if (configured.length > 0) return configured;
    return GUEST_DEFAULT_FOOTER_LABELS;
  }, [siteLinks]);

  const handleSubmitFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = folderDraftName.trim();
    if (!trimmed) return;
    onCreateFolder(trimmed);
    setFolderDraftName('');
    setFolderDraftOpen(false);
  };

  // Guest Mode Sidebar
  if (!isAuthenticated) {
    const isArtistDragGuest = dragType === 'artist';
    return (
      <div
        onDragOver={(e) => {
          if (isArtistDragGuest || dragType === 'track') {
            e.preventDefault();
            setDropTargetKey('guest-auth');
          }
        }}
        onDragLeave={() => setDropTargetKey((k) => (k === 'guest-auth' ? null : k))}
        onDrop={(e) => {
          e.preventDefault();
          setDropTargetKey(null);
          endKhimeDrag();
          onRequestAuthForCreate();
        }}
        className="relative bg-[#121212] rounded-xl flex-1 flex flex-col min-h-0 overflow-hidden"
        dir="rtl"
      >
        {dragType ? (
          <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-[4px] p-4 transition-opacity">
            <div className={`w-full rounded-2xl border-2 border-dashed p-5 text-center space-y-2 ${dropTargetKey === 'guest-auth' ? 'border-teal-400 bg-teal-500/15' : 'border-white/25 bg-[#111717]/90'}`}>
              <UserPlus size={26} className="mx-auto text-teal-300" />
              <p className="text-xs font-black text-white">برای ذخیره در کتابخانه وارد شوید</p>
              <p className="text-[11px] text-slate-300">رها کنید تا صفحه ورود باز شود</p>
            </div>
          </div>
        ) : null}
        <div className="px-4 py-3.5 flex items-center justify-between text-gray-300 shrink-0 border-b border-white/[0.06]">
          <div className="flex items-center gap-2 text-white">
            <Library size={20} />
            <span className="font-black text-sm">کتابخانه شما</span>
          </div>
          <button
            type="button"
            onClick={onRequestAuthForCreate}
            aria-label="ساخت پلی‌لیست"
            title="ساخت پلی‌لیست"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gray-300 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <Plus size={18} />
          </button>
        </div>

        <div className="flex-1 flex flex-col justify-between min-h-0 overflow-y-auto px-3 pt-4 pb-4 custom-scrollbar">
          <div className="space-y-3">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.04] p-4 space-y-3">
              <p className="text-sm font-black text-white leading-snug">
                اولین پلی‌لیست خود را بسازید
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">
                نواهای موردعلاقه خود را دسته‌بندی کنید و همیشه همراه داشته باشید.
              </p>
              <button
                type="button"
                onClick={onRequestAuthForCreate}
                className="w-full min-h-[38px] rounded-full bg-white hover:bg-teal-300 text-black text-xs font-black transition-colors cursor-pointer"
              >
                ساخت پلی‌لیست
              </button>
            </div>
          </div>

          {!hideFooterLinks ? (
            <footer aria-label="پیوندهای خیمه" className="mt-6 pt-4 border-t border-white/[0.07]">
              <nav className="flex flex-wrap gap-x-3.5 gap-y-2 text-[11px] text-slate-400">
                {activeFooterLinks.map((item) => {
                  const url = 'url' in item ? item.url : '';
                  if (!url) {
                    return (
                      <span key={item.id} className="text-slate-500">
                        {item.label}
                      </span>
                    );
                  }
                  const isExternal = /^https?:\/\//i.test(url);
                  const openNew = 'openInNewTab' in item && item.openInNewTab && isExternal;
                  return (
                    <a
                      key={item.id}
                      href={url}
                      target={openNew ? '_blank' : undefined}
                      rel={isExternal ? 'noopener noreferrer' : undefined}
                      className="inline-flex items-center gap-1 hover:text-teal-300 transition-colors"
                    >
                      <span>{item.label}</span>
                      {openNew ? <ExternalLink size={10} className="opacity-60" aria-hidden /> : null}
                    </a>
                  );
                })}
              </nav>
            </footer>
          ) : null}
        </div>
      </div>
    );
  }

  // Logged-in Mode Sidebar
  const gridColsClass =
    viewMode === 'grid-3'
      ? 'grid grid-cols-3 gap-2'
      : viewMode === 'grid-2'
        ? 'grid grid-cols-2 gap-2.5'
        : 'space-y-1';

  const cycleSort = () => {
    setSortBy((cur) => (cur === 'recent' ? 'newest' : cur === 'newest' ? 'creator' : 'recent'));
  };

  const sortLabel =
    sortBy === 'newest'
      ? 'جدیدترین اضافه‌شده‌ها'
      : sortBy === 'creator'
        ? 'سازنده'
        : 'اخیراً اضافه‌شده';

  const isDraggingArtist = dragType === 'artist';
  const isDraggingTrack = dragType === 'track';
  const isDraggingPlaylist = dragType === 'playlist';

  return (
    <div
      className={`relative bg-[#121212] rounded-xl flex-1 flex flex-col min-h-0 overflow-hidden transition-shadow ${
        dragType ? 'ring-1 ring-teal-400/35' : ''
      }`}
      dir="rtl"
    >
      {/* Artist Drag Spotlight Drop Zone */}
      {isDraggingArtist ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDropTargetKey('follow-artist');
          }}
          onDragLeave={() => setDropTargetKey((k) => (k === 'follow-artist' ? null : k))}
          onDrop={(e) => {
            e.preventDefault();
            const payload = readKhimeDragPayload(e);
            setDropTargetKey(null);
            endKhimeDrag();
            if (payload?.type === 'artist') {
              onFollowArtist?.(payload.artist);
            }
          }}
          className="absolute inset-0 z-40 flex flex-col items-center justify-center bg-[#070a0a]/80 backdrop-blur-[5px] p-5 transition-all"
        >
          <div
            className={`w-full rounded-2xl border-2 border-dashed p-6 text-center space-y-3 transition-all ${
              dropTargetKey === 'follow-artist'
                ? 'border-teal-400 bg-teal-500/20 scale-[1.02] shadow-[0_0_32px_rgba(20,184,166,0.28)]'
                : 'border-teal-400/50 bg-[#121919]/90'
            }`}
          >
            <div className="mx-auto w-14 h-14 rounded-full bg-teal-500/15 border border-teal-400/40 flex items-center justify-center overflow-hidden">
              {activeDrag?.type === 'artist' && activeDrag.artist.image ? (
                <img
                  src={activeDrag.artist.image}
                  alt=""
                  className="w-full h-full object-cover"
                />
              ) : (
                <UserPlus size={24} className="text-teal-300" />
              )}
            </div>
            <div className="space-y-1">
              <p className="text-sm font-black text-white">دنبال کردن هنرمند</p>
              <p className="text-xs text-teal-200/90 truncate">
                {activeDrag?.type === 'artist' ? activeDrag.artist.name : 'هنرمند'}
              </p>
              <p className="text-[11px] text-slate-400">
                اینجا رها کنید تا به کتابخانه شما اضافه شود
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {/* Top Library Header */}
      <div className={`px-3.5 pt-3.5 pb-2 flex items-center justify-between gap-2 shrink-0 relative transition-opacity ${isDraggingTrack || isDraggingPlaylist ? 'opacity-40 blur-[1px]' : ''}`}>
        <button
          type="button"
          onClick={() => setOpenFolderId(null)}
          className="flex items-center gap-2 text-white hover:text-teal-300 transition cursor-pointer min-w-0"
        >
          <Library size={20} className="shrink-0" />
          <span className="font-black text-sm truncate">کتابخانه شما</span>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setCreateMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full bg-white/[0.08] hover:bg-white/[0.15] px-2.5 py-1.5 text-xs font-bold text-white transition cursor-pointer"
              aria-expanded={createMenuOpen}
            >
              <Plus size={14} />
              <span>ایجاد</span>
            </button>

            {createMenuOpen ? (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setCreateMenuOpen(false)}
                  aria-hidden
                />
                <div className="absolute left-0 top-full mt-1.5 z-50 w-48 rounded-xl border border-white/10 bg-[#1e2323] p-1.5 shadow-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      onCreatePlaylist();
                    }}
                    className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-bold text-white hover:bg-white/10 text-start cursor-pointer"
                  >
                    <PlusSquare size={15} className="text-teal-400 shrink-0" />
                    <span>ساخت پلی‌لیست</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      setFolderDraftOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-bold text-white hover:bg-white/10 text-start cursor-pointer"
                  >
                    <FolderPlus size={15} className="text-amber-300 shrink-0" />
                    <span>ساخت پوشه</span>
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {/* Inline Folder Create Form */}
      {folderDraftOpen ? (
        <form onSubmit={handleSubmitFolder} className="px-3 pb-2.5 shrink-0">
          <div className="flex items-center gap-1.5 rounded-xl border border-teal-500/30 bg-black/40 p-1.5">
            <input
              type="text"
              autoFocus
              value={folderDraftName}
              onChange={(e) => setFolderDraftName(e.target.value)}
              placeholder="نام پوشه..."
              className="flex-1 min-w-0 bg-transparent px-2 py-1 text-xs text-white placeholder:text-slate-500 outline-none"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded-lg bg-teal-500 text-black text-[11px] font-black cursor-pointer"
            >
              ساخت
            </button>
            <button
              type="button"
              onClick={() => {
                setFolderDraftOpen(false);
                setFolderDraftName('');
              }}
              className="p-1 text-slate-400 hover:text-white cursor-pointer"
              aria-label="لغو"
            >
              <X size={13} />
            </button>
          </div>
        </form>
      ) : null}

      {/* Filter Pills */}
      {!openFolder ? (
        <>
          <div className={`px-3 pb-2 flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden shrink-0 transition-opacity ${isDraggingTrack || isDraggingPlaylist ? 'opacity-35 blur-[1px]' : ''}`}>
            {([
              { id: 'all', label: 'همه' },
              { id: 'playlists', label: 'پلی‌لیست‌ها' },
              { id: 'artists', label: 'هنرمندان' },
              { id: 'folders', label: 'پوشه‌ها' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterType(tab.id)}
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                  filterType === tab.id
                    ? 'bg-white text-black'
                    : 'bg-white/[0.07] text-slate-300 hover:bg-white/[0.14]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search + Sort + Grid/List Controls */}
          <div className={`px-3 pb-2 flex items-center justify-between gap-2 shrink-0 border-b border-white/[0.06] transition-opacity ${isDraggingTrack || isDraggingPlaylist ? 'opacity-35 blur-[1px]' : ''}`}>
            {searchOpen || query ? (
              <div className="relative flex-1 min-w-0">
                <Search
                  size={13}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
                />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="جستجو در کتابخانه..."
                  className="w-full rounded-lg bg-white/[0.07] py-1.5 pr-7 pl-6 text-xs text-white placeholder:text-slate-500 outline-none focus:ring-1 focus:ring-teal-400/50"
                />
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setSearchOpen(false);
                  }}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                  aria-label="بستن جستجو"
                >
                  <X size={12} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-white/10 transition cursor-pointer"
                title="جستجو در کتابخانه"
                aria-label="جستجو در کتابخانه"
              >
                <Search size={15} />
              </button>
            )}

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={cycleSort}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-slate-400 hover:text-white hover:bg-white/[0.06] transition cursor-pointer"
                title="تغییر مرتب‌سازی"
              >
                <span className="truncate max-w-[92px]">{sortLabel}</span>
                <ArrowUpDown size={12} />
              </button>

              <div className="flex items-center rounded-lg bg-white/[0.05] p-0.5 border border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="نمایش لیستی"
                  title="نمایش لیستی"
                  className={`p-1 rounded-md cursor-pointer ${
                    viewMode === 'list' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <List size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid-2')}
                  aria-label="گرید دوتایی"
                  title="گرید دوتایی"
                  className={`p-1 rounded-md cursor-pointer ${
                    viewMode === 'grid-2' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Grid2x2 size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid-3')}
                  aria-label="گرید سه‌تایی"
                  title="گرید سه‌تایی"
                  className={`p-1 rounded-md cursor-pointer ${
                    viewMode === 'grid-3' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Grid3x3 size={13} />
                </button>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {/* Scrollable Body */}
      <div className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-2.5 pt-2.5 pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] custom-scrollbar">
        {/* Non-droppable dark blur scrim when dragging tracks or playlists */}
        {(isDraggingTrack || isDraggingPlaylist) && !openFolder ? (
          <div
            aria-hidden
            className="pointer-events-none sticky top-0 z-10 -mt-1 mb-2 rounded-lg border border-teal-400/30 bg-[#070b0b]/90 px-2.5 py-1.5 text-center text-[11px] font-bold text-teal-200 backdrop-blur-md shadow-lg"
          >
            {isDraggingTrack
              ? 'روی یکی از پلی‌لیست‌ها یا پوشه‌های روشن رها کنید'
              : 'روی یکی از پوشه‌های روشن رها کنید'}
          </div>
        ) : null}
        {openFolder ? (
          /* Inside a Folder — drop target for both tracks & playlists */
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDropTargetKey(`folder:${openFolder.id}`);
            }}
            onDragLeave={() => setDropTargetKey((k) => (k === `folder:${openFolder.id}` ? null : k))}
            onDrop={(e) => {
              e.preventDefault();
              setDropTargetKey(null);
              const payload = readKhimeDragPayload(e);
              if (!payload) return;
              if (payload.type === 'track') {
                onDropTrackToFolder(openFolder.id, payload.track);
              } else if (payload.type === 'playlist') {
                onDropPlaylistToFolder(openFolder.id, payload.playlistId);
              }
            }}
            className={`space-y-3 rounded-xl transition ${
              dropTargetKey === `folder:${openFolder.id}`
                ? 'ring-2 ring-teal-400 bg-teal-500/10 p-1.5'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
              <button
                type="button"
                onClick={() => setOpenFolderId(null)}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-300 hover:text-white cursor-pointer"
              >
                <ArrowRight size={14} />
                <span className="truncate font-black text-white">{openFolder.name}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteFolder(openFolder.id);
                  setOpenFolderId(null);
                }}
                aria-label="حذف پوشه"
                title="حذف پوشه"
                className="p-1.5 rounded-lg text-slate-400 hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
              >
                <Trash2 size={14} />
              </button>
            </div>

            {openFolder.playlistIds.length > 0 ? (
              <div className="space-y-1">
                <p className="px-1 text-[10px] font-bold text-slate-500">پلی‌لیست‌ها</p>
                {openFolder.playlistIds.map((pid) => {
                  const found = allPlaylists.find((x) => x.key === pid);
                  if (!found) return null;
                  return (
                    <div
                      key={pid}
                      className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/[0.06] group"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          found.isMine
                            ? onOpenMyPlaylist(found.playlist)
                            : onOpenSavedPlaylist(found.playlist)
                        }
                        className="flex items-center gap-2.5 flex-1 min-w-0 text-start cursor-pointer"
                      >
                        <div className="w-9 h-9 rounded-md overflow-hidden bg-[#242828] shrink-0">
                          <PlaylistCoverThumb playlist={found.playlist} className="w-full h-full object-cover" iconSize={18} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-white truncate">{found.playlist.name}</p>
                          <p className="text-[10px] text-slate-400 truncate">{found.creator}</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemovePlaylistFromFolder(openFolder.id, pid)}
                        className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-300 cursor-pointer"
                        aria-label="حذف از پوشه"
                      >
                        <X size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {openFolder.tracks.length > 0 ? (
              <div className="space-y-1">
                <p className="px-1 text-[10px] font-bold text-slate-500">نواها</p>
                {openFolder.tracks.map((tr) => (
                  <div
                    key={tr.path}
                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-white/[0.06] group"
                  >
                    <button
                      type="button"
                      onClick={() => onPlayTrack(tr, openFolder.tracks)}
                      className="flex items-center gap-2.5 flex-1 min-w-0 text-start cursor-pointer"
                    >
                      <div className="w-9 h-9 rounded-md overflow-hidden bg-[#242828] shrink-0 flex items-center justify-center">
                        {tr.hasCover ? (
                          <img
                            src={`/api/thumbnail?file=${encodeURIComponent(tr.path)}&size=120`}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Music size={15} className="text-slate-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-white truncate">{tr.title || tr.name}</p>
                        <p className="text-[10px] text-slate-400 truncate">{tr.artist || 'نامشخص'}</p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveTrackFromFolder(openFolder.id, tr.path)}
                      className="opacity-0 group-hover:opacity-100 p-1 text-slate-400 hover:text-red-300 cursor-pointer"
                      aria-label="حذف از پوشه"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            {openFolder.playlistIds.length === 0 && openFolder.tracks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 py-8 px-3 text-center text-xs text-slate-400 leading-relaxed">
                هر نوا یا پلی‌لیستی را بکشید و اینجا رها کنید تا داخل این پوشه قرار بگیرد.
              </div>
            ) : null}
          </div>
        ) : (
          /* Root Library Items */
          <div className={gridColsClass}>
            {/* Folders */}
            {(filterType === 'all' || filterType === 'folders') &&
              filteredFolders.map((folder) => {
                const isDrop = dropTargetKey === `folder:${folder.id}`;
                const totalItems = folder.playlistIds.length + folder.tracks.length;
                if (viewMode === 'list') {
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setOpenFolderId(folder.id)}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDropTargetKey(`folder:${folder.id}`);
                      }}
                      onDragLeave={() =>
                        setDropTargetKey((k) => (k === `folder:${folder.id}` ? null : k))
                      }
                      onDrop={(e) => {
                        e.preventDefault();
                        setDropTargetKey(null);
                        const payload = readKhimeDragPayload(e);
                        if (!payload) return;
                        if (payload.type === 'track') onDropTrackToFolder(folder.id, payload.track);
                        else if (payload.type === 'playlist')
                          onDropPlaylistToFolder(folder.id, payload.playlistId);
                      }}
                      className={`relative w-full flex items-center gap-2.5 py-1.5 px-2 rounded-lg text-start transition cursor-pointer ${
                        isDrop
                          ? 'z-20 bg-teal-500/25 ring-2 ring-teal-400 shadow-[0_0_20px_rgba(20,184,166,0.25)]'
                          : isDraggingTrack || isDraggingPlaylist
                            ? 'z-20 bg-[#182121] ring-1 ring-teal-400/40 hover:bg-teal-500/15'
                            : 'hover:bg-white/[0.06] text-gray-300'
                      }`}
                    >
                      <div className="w-10 h-10 rounded-lg bg-[#232828] border border-white/10 flex items-center justify-center shrink-0 text-amber-300">
                        <Folder size={19} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-white truncate">{folder.name}</p>
                        <p className="text-[11px] text-slate-400 truncate tabular-nums">
                          پوشه · {totalItems.toLocaleString('fa-IR')} مورد
                        </p>
                      </div>
                    </button>
                  );
                }

                return (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() => setOpenFolderId(folder.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDropTargetKey(`folder:${folder.id}`);
                    }}
                    onDragLeave={() =>
                      setDropTargetKey((k) => (k === `folder:${folder.id}` ? null : k))
                    }
                    onDrop={(e) => {
                      e.preventDefault();
                      setDropTargetKey(null);
                      const payload = readKhimeDragPayload(e);
                      if (!payload) return;
                      if (payload.type === 'track') onDropTrackToFolder(folder.id, payload.track);
                      else if (payload.type === 'playlist')
                        onDropPlaylistToFolder(folder.id, payload.playlistId);
                    }}
                    className={`relative rounded-xl p-2 text-start transition cursor-pointer flex flex-col ${
                      isDrop
                        ? 'z-20 bg-teal-500/25 ring-2 ring-teal-400 shadow-[0_0_20px_rgba(20,184,166,0.25)]'
                        : isDraggingTrack || isDraggingPlaylist
                          ? 'z-20 bg-[#182121] ring-1 ring-teal-400/40'
                          : 'hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="w-full aspect-square rounded-xl bg-[#232828] border border-white/10 flex items-center justify-center mb-1.5 text-amber-300">
                      <Folder size={viewMode === 'grid-3' ? 24 : 30} />
                    </div>
                    <p className="text-xs font-bold text-white truncate w-full">{folder.name}</p>
                    {viewMode === 'grid-2' ? (
                      <p className="text-[10px] text-slate-400 truncate tabular-nums">
                        {totalItems.toLocaleString('fa-IR')} مورد
                      </p>
                    ) : null}
                  </button>
                );
              })}

            {/* Liked Songs (Square) */}
            {(filterType === 'all' || filterType === 'playlists') &&
              !query &&
              (viewMode === 'list' ? (
                <button
                  type="button"
                  onClick={onOpenFavorites}
                  className={`w-full flex items-center gap-2.5 py-1.5 px-2 rounded-lg text-start transition cursor-pointer ${
                    isDraggingTrack || isDraggingPlaylist
                      ? 'opacity-25 blur-[2px] grayscale pointer-events-none'
                      : activeView === 'favorites'
                        ? 'bg-white/10 text-white'
                        : 'text-gray-300 hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="w-10 h-10 bg-gradient-to-br from-purple-700 to-blue-500 rounded-lg flex items-center justify-center shadow shrink-0">
                    <Heart size={18} fill="white" className="text-white" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-white truncate">نواهای پسندیده‌شده</p>
                    <p className="text-[11px] text-slate-400 truncate tabular-nums">
                      پلی‌لیست · {favoritesCount.toLocaleString('fa-IR')} نوا
                    </p>
                  </div>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenFavorites}
                  className={`rounded-xl p-2 text-start transition cursor-pointer flex flex-col ${
                    activeView === 'favorites' ? 'bg-white/10' : 'hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="w-full aspect-square bg-gradient-to-br from-purple-700 to-blue-500 rounded-xl flex items-center justify-center shadow mb-1.5">
                    <Heart size={viewMode === 'grid-3' ? 22 : 28} fill="white" className="text-white" />
                  </div>
                  <p className="text-xs font-bold text-white truncate w-full">پسندیده‌ها</p>
                  {viewMode === 'grid-2' ? (
                    <p className="text-[10px] text-slate-400 truncate tabular-nums">
                      {favoritesCount.toLocaleString('fa-IR')} نوا
                    </p>
                  ) : null}
                </button>
              ))}

            {/* Playlists (Square — Drop targets for tracks, Draggable into folders) */}
            {(filterType === 'all' || filterType === 'playlists') &&
              filteredPlaylists.map(({ playlist, isMine, key, creator }) => {
                const isActive =
                  activeView === 'playlist' &&
                  (activePlaylistId === playlist.id || activePlaylistId === playlist.name);
                const canDropTrack = isMine && Boolean(playlist.id);
                const isDrop = dropTargetKey === `pl:${key}`;

                if (viewMode === 'list') {
                  return (
                    <button
                      key={key}
                      type="button"
                      draggable
                      onDragStart={(e) => startKhimeDrag(e, { type: 'playlist', playlistId: key })}
                      onDragEnd={endKhimeDrag}
                      onDragOver={(e) => {
                        if (!canDropTrack) return;
                        e.preventDefault();
                        setDropTargetKey(`pl:${key}`);
                      }}
                      onDragLeave={() => setDropTargetKey((k) => (k === `pl:${key}` ? null : k))}
                      onDrop={(e) => {
                        if (!canDropTrack) return;
                        e.preventDefault();
                        setDropTargetKey(null);
                        const payload = readKhimeDragPayload(e);
                        if (payload?.type === 'track' && playlist.id) {
                          onDropTrackToPlaylist(playlist.id, payload.track);
                        }
                      }}
                      onClick={() =>
                        isMine ? onOpenMyPlaylist(playlist) : onOpenSavedPlaylist(playlist)
                      }
                      className={`relative w-full flex items-center gap-2.5 py-1.5 px-2 rounded-lg text-start transition cursor-pointer ${
                        isDrop
                          ? 'z-20 bg-teal-500/25 ring-2 ring-teal-400 shadow-[0_0_20px_rgba(20,184,166,0.25)]'
                          : isDraggingTrack && canDropTrack
                            ? 'z-20 bg-[#182121] ring-1 ring-teal-400/40 hover:bg-teal-500/15'
                            : (isDraggingTrack && !canDropTrack) || isDraggingPlaylist
                              ? 'opacity-25 blur-[2px] grayscale pointer-events-none'
                              : isActive
                                ? 'bg-white/10 text-white'
                                : 'text-gray-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="w-10 h-10 bg-[#282828] rounded-lg overflow-hidden shrink-0">
                        <PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" iconSize={20} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-white truncate">{playlist.name}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {isMine
                            ? playlistLibrarySubtitle(playlist, { userDisplayName })
                            : `پلی‌لیست · ${creator}`}
                        </p>
                      </div>
                    </button>
                  );
                }

                return (
                  <button
                    key={key}
                    type="button"
                    draggable
                    onDragStart={(e) => startKhimeDrag(e, { type: 'playlist', playlistId: key })}
                    onDragEnd={endKhimeDrag}
                    onDragOver={(e) => {
                      if (!canDropTrack) return;
                      e.preventDefault();
                      setDropTargetKey(`pl:${key}`);
                    }}
                    onDragLeave={() => setDropTargetKey((k) => (k === `pl:${key}` ? null : k))}
                    onDrop={(e) => {
                      if (!canDropTrack) return;
                      e.preventDefault();
                      setDropTargetKey(null);
                      const payload = readKhimeDragPayload(e);
                      if (payload?.type === 'track' && playlist.id) {
                        onDropTrackToPlaylist(playlist.id, payload.track);
                      }
                    }}
                    onClick={() =>
                      isMine ? onOpenMyPlaylist(playlist) : onOpenSavedPlaylist(playlist)
                    }
                    className={`relative rounded-xl p-2 text-start transition cursor-pointer flex flex-col ${
                      isDrop
                        ? 'z-20 bg-teal-500/25 ring-2 ring-teal-400 shadow-[0_0_20px_rgba(20,184,166,0.25)]'
                        : isDraggingTrack && canDropTrack
                          ? 'z-20 bg-[#182121] ring-1 ring-teal-400/40'
                          : (isDraggingTrack && !canDropTrack) || isDraggingPlaylist
                            ? 'opacity-25 blur-[2px] grayscale pointer-events-none'
                            : isActive
                              ? 'bg-white/10'
                              : 'hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="w-full aspect-square bg-[#282828] rounded-xl overflow-hidden shadow mb-1.5">
                      <PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" iconSize={24} />
                    </div>
                    <p className="text-xs font-bold text-white truncate w-full">{playlist.name}</p>
                    {viewMode === 'grid-2' ? (
                      <p className="text-[10px] text-slate-400 truncate">{creator}</p>
                    ) : null}
                  </button>
                );
              })}

            {/* Followed Artists (Circular!) */}
            {(filterType === 'all' || filterType === 'artists') &&
              filteredArtists.map((artist) => {
                const dimArtist = isDraggingTrack || isDraggingPlaylist;
                if (viewMode === 'list') {
                  return (
                    <button
                      key={`art-${artist.key}`}
                      type="button"
                      onClick={() => onOpenArtist(artist)}
                      className={`w-full flex items-center gap-2.5 py-1.5 px-2 rounded-lg text-start text-gray-300 transition cursor-pointer ${
                        dimArtist
                          ? 'opacity-25 blur-[2px] grayscale pointer-events-none'
                          : 'hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="w-10 h-10 rounded-full overflow-hidden bg-[#232828] shrink-0">
                        {artist.profilePic ? (
                          <UserAvatar profilePic={artist.profilePic} className="w-full h-full" iconClassName="w-[45%] h-[45%]" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-slate-500">
                            <Mic2 size={16} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-white truncate flex items-center gap-1">
                          <span className="truncate">{artist.displayName}</span>
                          {artist.verified ? <BadgeCheck size={13} className="text-teal-400 shrink-0" /> : null}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">هنرمند</p>
                      </div>
                    </button>
                  );
                }

                return (
                  <button
                    key={`art-${artist.key}`}
                    type="button"
                    onClick={() => onOpenArtist(artist)}
                    className={`rounded-xl p-2 text-center transition cursor-pointer flex flex-col items-center ${
                      dimArtist
                        ? 'opacity-25 blur-[2px] grayscale pointer-events-none'
                        : 'hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="w-full aspect-square rounded-full overflow-hidden bg-[#232828] border border-white/10 mb-1.5">
                      {artist.profilePic ? (
                        <UserAvatar profilePic={artist.profilePic} className="w-full h-full" iconClassName="w-[45%] h-[45%]" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-500">
                          <Mic2 size={22} />
                        </div>
                      )}
                    </div>
                    <p className="text-xs font-bold text-white truncate w-full">{artist.displayName}</p>
                    {viewMode === 'grid-2' ? (
                      <p className="text-[10px] text-slate-400">هنرمند</p>
                    ) : null}
                  </button>
                );
              })}

            {filteredPlaylists.length === 0 &&
            filteredArtists.length === 0 &&
            filteredFolders.length === 0 &&
            query ? (
              <div className="col-span-full py-10 text-center text-xs text-slate-500">
                موردی در کتابخانه شما یافت نشد.
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};
