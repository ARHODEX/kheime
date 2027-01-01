import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { AuthScreen } from '../AuthScreen';
import { PlaylistTrackListSkeleton } from './components/PlaylistTrackListSkeleton';
import {
  ArtistProfileSkeleton,
  ExploreGridSkeleton,
  PageViewSkeleton,
  PublicUserProfileSkeleton,
  SearchResultsSkeleton,
  Skeleton,
  TrackRowSkeleton,
} from '../ui/Skeleton';
import { LyricsMainPanel } from './components/lyrics/LyricsMainPanel';
import { SyncedLyricsView } from './components/lyrics/SyncedLyricsView';
import { LyricsBadge } from './components/tracks/LyricsBadge';
import { UnifiedGenreCard } from './components/discovery/UnifiedGenreCard';
import { UnifiedPlaylistCard } from './components/discovery/UnifiedPlaylistCard';
import { HomeCarouselRow } from './components/home/HomeCarouselRow';
import { TopTrackCard } from './components/home/TopTrackCard';
import { TopArtistCard } from './components/home/TopArtistCard';
import {
  OpenAppSheet,
  usePwaInstallPrompt,
  type AppDownloadLinksPublic,
} from './components/mobile/OpenAppSheet';
import { SiteFooter, type PublicSiteLink } from './components/SiteFooter';
import { createPortal } from 'react-dom';
import { 
  Play, 
  Pause, 
  SkipBack, 
  SkipForward, 
  Volume2, 
  VolumeX, 
  Shuffle, 
  Repeat,
  Repeat1, 
  Search, 
  Home, 
  Library, 
  PlusSquare, 
  Heart, 
  MoreHorizontal, 
  MoreVertical,
  ChevronUp,
  ChevronDown,
  Clock,
  ListMusic,
  ArrowLeft,
  Music,
  X,
  Trash2,
  UploadCloud,
  UserCog,
  PanelRight,
  BarChart2,
  TrendingUp,
  PieChart as PieChartIcon,
  LogOut,
  Globe,
  Disc,
  Bell,
  Info,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Flag,
  Copy,
  Users,
  Layers,
  Folder,
  PlayCircle,
  Compass,
  Loader2,
  Activity,
  User as UserIcon,
  Crown,
  MessageSquare,
  Send,
  Check,
  Share2,
  Sliders,
  Link2,
  MessageCircle,
  Star,
  GripVertical,
  HelpCircle,
  HardDrive,
  Coffee,
  CloudDownload,
  RefreshCw,
  FileText,
  Pencil,
  Lock,
  Reply,
  Shield,
  Radio,
  Clapperboard,
  Video,
  Menu,
  ExternalLink,
  Smartphone,
  LayoutGrid,
  Image as ImageIcon,
  CalendarClock,
  Sparkles,
  Wifi,
} from 'lucide-react';
import { motion, AnimatePresence, LayoutGroup } from 'motion/react';
import { APP_LOGO_URL, applyBrandDocumentTitle, BRAND_NAME, SUPPORT } from '../../lib/brand';
import { getPlaybackDeviceId, getPlaybackDeviceLabel } from '../../lib/playbackDevice';
import { publicUserLabel } from '../../lib/publicUser';
import { trackBehaviorEvent, withGuestHeader } from '../../lib/behaviorTracker';
import { PlaybackDeviceGateModal } from './components/playback/PlaybackDeviceGateModal';
import { VerifiedBadge } from '../VerifiedBadge';
const JamView = React.lazy(() => import('../../features/khime/components/views/JamView'));
const TelpatLobbyModal = React.lazy(() =>
  import('../../features/khime/components/jam/TelpatLobbyModal').then((m) => ({ default: m.TelpatLobbyModal })),
);
import { copyTelpatCode, copyTelpatInviteLink } from '../../features/khime/utils/telpat';
import {
  createTelpatSocket,
  emitTelpatAck,
  type TelpatConnectionState,
} from '../../lib/telpatClient';
import {
  fetchPublicTelpats,
  type TelpatCapacitySnapshot,
  type TelpatPublicRoomSummary,
  type TelpatScheduledCeremonyDto,
} from '../../lib/adminTelpatJamApi';
import type {
  JamChatMessage,
  JamLiveReaction,
  JamReactionKind,
  JamSession,
  JamSuggestedTrack,
} from '../../features/khime/types';
import {
  canSavePlaylistToLibrary,
  CURATED_DAILY_PREFIX,
  curatedDailyRef,
  curatorIdFromDailyPayloadId,
  enrichSavedLibraryPlaylist,
  isPlaylistInLibrary,
  parseCuratorIdFromCatalogRef,
  preparePlaylistForLibrarySave,
  PUBLIC_ALBUM_PREFIX,
  PUBLIC_PLAYLIST_PREFIX,
} from '../../shared/playlistLibraryRefs';
import { PlaylistCoverThumb } from './components/PlaylistCoverThumb';
import { catalogPathFromLyricsClientInput } from '../../shared/lyricsPath';
import { sanitizeHighlightHtml } from '../../shared/highlightHtml';
import { fetchLyricsForPath, normalizeLyricsJson, lyricsDisplayText, type LyricsPayload } from '../../lib/lyricsApi';
import { PlayerSeekBar } from './components/player/PlayerSeekBar';
import { MiniPlayerProgress } from './components/player/MiniPlayerProgress';
import { DesktopPlayerBar } from './components/player/DesktopPlayerBar';
import { NowPlayingPanel } from './components/player/NowPlayingPanel';
import { FloatingMiniPlayer } from './components/player/FloatingMiniPlayer';
import { FullscreenPlayerOverlay } from './components/player/FullscreenPlayerOverlay';
import { MobileMiniPlayer } from './components/player/MobileMiniPlayer';
import { MobileExpandedPlayer } from './components/player/MobileExpandedPlayer';
import { AddToPlaylistModal } from './components/player/AddToPlaylistModal';
import {
  YourLibrarySidebar,
  type FollowedArtistItem,
  type LibraryFolder,
} from './components/sidebar/YourLibrarySidebar';
import { UserInitialAvatar } from './components/UserInitialAvatar';
import { formatPlaylistShareMessage } from '../../lib/playlistShare';
import { NewReleasesHorizontalSection } from './components/home/NewReleasesHorizontalSection';
import ForYouPromoSlider from './components/home/ForYouPromoSlider';
import { HomeLikedSongsGrid } from './components/home/HomeLikedSongsGrid';
import { HomeMyPlaylistsSection } from './components/home/HomeMyPlaylistsSection';
import { GuestInstantListenHero } from './components/home/GuestInstantListenHero';
import { GuestSignupNudgeBanner } from './components/home/GuestSignupNudgeBanner';
import { HomeQuickResumeSection } from './components/home/HomeQuickResumeSection';
import { OfflineLibraryView } from './components/offline/OfflineLibraryView';
import { PlaylistDownloadSheet } from './components/offline/PlaylistDownloadSheet';
import { triggerHaptic } from '../../lib/haptics';
import type { StoryShareTarget } from './components/StoryShareModal';
const StoryShareModal = React.lazy(() =>
  import('./components/StoryShareModal').then((m) => ({ default: m.StoryShareModal })),
);
import { useNextTrackPreloader } from './hooks/useNextTrackPreloader';
import { useSleepTimer } from './hooks/useSleepTimer';
import { CrossTabPlaybackBanner } from './components/playback/CrossTabPlaybackBanner';
import {
  TabPlaybackCoordinator,
  type CrossTabPlaybackSnapshot,
  type CrossTabTrackSnapshot,
} from '../../lib/tabPlaybackSync';
import { DailyPlaylistsAllModal } from './components/home/DailyPlaylistsAllModal';
import type { NamayehLinkedTrack } from './components/namayeh/NamayehFeed';
const NamayehFeed = React.lazy(() =>
  import('./components/namayeh/NamayehFeed').then((m) => ({ default: m.NamayehFeed })),
);
import { NamayehUploadModal } from './components/namayeh/NamayehUploadModal';
import { resolveTrackPlaybackContext, saveNamayehReturn } from '../../lib/namayehSession';
const ArtistProfilePage = React.lazy(() =>
  import('./components/artist/ArtistProfilePage').then((m) => ({ default: m.ArtistProfilePage })),
);
const PublicUserProfilePage = React.lazy(() =>
  import('../../features/khime/components/views/PublicUserProfilePage').then((m) => ({ default: m.PublicUserProfilePage })),
);
import { UserProfileSheet } from '../../features/khime/components/views/UserProfileSheet';
import {
  uploadUserProfileForm,
  uploadUserBanner,
  validateProfilePhotoFile,
} from '../../lib/profileUpload';
import { DEFAULT_EMPTY_PLAYLIST_COVER_URL, UPLOADED_MUSICS_PLAYLIST_COVER_URL, playlistUsesEmptyDefaultArt } from '../../shared/playlistCover';
import { ArtistStudioModals } from './components/artist/ArtistStudioModals';
import {
  isNavigableArtistName,
  pathnameRouteParam,
  encodeProfileId,
  decodeProfileId,
  isEncodedProfileId,
} from '../../features/khime/utils/artistNavigation';
import { fetchUserByUsername, resolveArtistAccount, toggleArtistFollow } from '../../lib/namayehApi';
import { ProfileFollowingSection } from './components/profile/ProfileFollowingSection';
import type { KhimeDragArtist } from '../../lib/dragTrack';
import { UserAvatar } from '../../features/khime/components/UserAvatar';
import { AppLoadingSplash } from '../AppLoadingSplash';
import { publishPlaybackClock } from '../../shared/playbackClock';
import {
  suggestionDisplayName,
  suggestionDisplayDescription,
  UPLOADED_PLAYLIST_DISPLAY_NAME,
  khimePlaylistOwnerLabel,
  formatNoheCount,
  formatNoheCountMicro,
  stripPlaylistFlairFromName,
} from '../../lib/suggestionLabels';
import {
  notificationDisplayTitle,
  notificationDisplayMessage,
  formatNotificationRelativeTimeFa,
} from '../../lib/notificationLabels';
import { isUploadedMusicsPlaylist } from '@/src/shared/uploadedPlaylist';
import { filterPrivateLibraryPlaylists } from '@/lib/services/privateLibraryPlaylists';
import {
  isNewReleasesSystemPlaylist,
  NEW_RELEASES_PLAYLIST_ID,
  NEW_RELEASES_PLAYLIST_NAME,
  NEW_RELEASES_PLAYLIST_OWNER,
} from '@/src/shared/newReleasesPlaylist';
import { playlistLibrarySubtitle } from '../../lib/playlistLabels';
import { isKhimeHomePath } from '../../lib/khimeRoutes';
import { buildTrackSeoSlug, buildLyricsSeoSlug, safeSeoHandle, trackPublicRef } from '../../shared/seoSlug';
import { createUniversalShareLink, triggerNativeOrClipboardShare } from '../../lib/shareClient';
import {
  clearLongTrackProgress,
  formatResumeTime,
  getLongTrackProgress,
  hydrateLongTrackProgressFromServer,
  loadLastPlayedTrack,
  saveLastPlayedTrack,
  saveLongTrackProgress,
} from '../../lib/longTrackResume';
import { parseAuthErrorResponse, validateAuthForm } from '../../lib/authApi';
import { useNavigate, useLocation } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import type { Track, Playlist, KhimeUser as User, PublicTrustDoc } from '../../features/khime/types';
import { authFetchInit, clearStoredAccessToken, getStoredAccessToken, setStoredAccessToken, KHIME_SESSION_REOPEN_MOBILE_PLAYER } from '../../features/khime/constants';
import {
  getDataSaverMode,
  isDataSaverActive,
  preloadPlaylistTracks,
  setDataSaverMode,
  subscribeDataSaver,
  trackStreamUrl,
  type DataSaverMode,
} from '../../lib/audioPreload';
import {
  buildPlaylistTracksCacheKey,
  fetchPlaylistTracksCached,
  getCachedPlaylistTracks,
  setCachedPlaylistTracks,
} from '../../lib/playlistTracksCache';
import { TrustPageBody } from '../../features/khime/components/views/TrustPageBody';
const StatsView = React.lazy(() =>
  import('../../features/khime/components/views/StatsView').then((m) => ({ default: m.StatsView })),
);
import { CoverMosaic } from '../../features/khime/components/tracks/CoverMosaic';
import { PullToDismiss } from '../../features/khime/components/jam/PullToDismiss';
import { formatDuration, formatTime } from '../../features/khime/utils/format';
import { QueueList } from '../../features/khime/components/tracks/QueueList';
import { TrackTable } from '../../features/khime/components/tracks/TrackTable';
import { UserPlaylistsView } from '../../features/khime/components/views/UserPlaylistsView';
import { SearchRecentPlaysSection } from './components/search/SearchRecentPlaysSection';
import {
  clearRecentSearchQueries,
  loadRecentSearchQueries,
  loadSearchPlayedTracks,
  rememberSearchPlayedTrack,
  removeSearchPlayedTrack,
  saveRecentSearchQuery,
  type SearchPlayedTrack,
} from '../../lib/searchHistory';
import { checkTrackPresence, purgeMissingTrack } from '../../lib/trackPurge';
import { isBenignPlaybackError } from '../../lib/playbackErrors';
import { preparePushAlerts, unsubscribePushAlerts } from '../../lib/pushAlerts';
import { clearKhimeCaches } from '../../lib/cacheReset';
import {
  batchCacheTracks,
  cacheTrackAudio,
  dropCachedTrack,
  fetchOfflineTrackIds,
  listLocalOfflineTracks,
  offlineObjectUrl,
  syncOfflineChange,
  upsertLocalOfflineMeta,
  type OfflineAudioQuality,
} from '../../lib/offlineLibraryClient';
import { applyCoverImageFallback } from '../../lib/coverFallback';
import { HomePageSkeleton } from '../ui/Skeleton';
import { PwaInstallSheet } from '../ui/PwaInstallSheet';
import { SharedTrackView, type SharedTrackData } from './SharedTrackView';
import { ReportDialogModal, type StructuredReportSubmission } from './components/namayeh/ReportDialogModal';
import { TECHNICAL_REPORT_REASONS } from '../../shared/reportReasons';
import {
  consumeRecentSearchQuery,
  markLandingPlayConversion,
  rememberSearchQuery,
  trackAnalyticsEvent,
  trackPageView,
} from '../../lib/analyticsClient';
import { openSafeExternalUrl } from '../../lib/safeUrl';
import { useEitaaMode } from '../../lib/eitaaContext';
import { EitaaAccountLinkCard } from '../eitaa/EitaaAccountLinkCard';

/** Lyrics viewer enabled in player; editing/syncing remains strictly admin-only. */
const LYRICS_UI_ENABLED = true;

const formatNotificationRelativeTime = formatNotificationRelativeTimeFa;
const KHIME_USER_CACHE_KEY = 'khime:userCache';

function readCachedUser(): User | null {
  try {
    const raw = sessionStorage.getItem(KHIME_USER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as User;
    return parsed?.username ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedUser(profile: User | null) {
  try {
    if (profile?.username) sessionStorage.setItem(KHIME_USER_CACHE_KEY, JSON.stringify(profile));
    else sessionStorage.removeItem(KHIME_USER_CACHE_KEY);
  } catch {
    /* ignore */
  }
}

// ─── Browse stale-while-revalidate cache ─────────────────────────────────────
const BROWSE_CACHE_KEY = 'khime_browse_cache';
const BROWSE_CACHE_TTL = 5 * 60 * 1000;

type HomeSectionKind =
  | 'promo_slides'
  | 'genres'
  | 'top_tracks'
  | 'top_artists'
  | 'new_releases'
  | 'top_collections'
  | 'artist_albums'
  | 'my_playlists'
  | 'custom_genre'
  | 'custom_artist';

type HomeSectionConfig = {
  id: string;
  kind: HomeSectionKind;
  title: string;
  visible: boolean;
  customValue?: string;
};

type NavVisibilityConfig = {
  home: boolean;
  search: boolean;
  stats: boolean;
  explore: boolean;
  namayeh: boolean;
  mahfel: boolean;
};

type ArtistAlbumCardItem = {
  key: string;
  album: string;
  albumEn?: string;
  artist: string;
  trackCount: number;
  samplePath: string;
  coverUrl: string | null;
  latestTs?: number;
};

const DEFAULT_HOME_SECTIONS: HomeSectionConfig[] = [
  { id: 'promo_slides', kind: 'promo_slides', title: 'اسلایدر پیشنهاد ویژه', visible: true },
  { id: 'genres', kind: 'genres', title: 'سبک‌ها', visible: true },
  { id: 'top_tracks', kind: 'top_tracks', title: 'برترین نواها', visible: true },
  { id: 'top_artists', kind: 'top_artists', title: 'برترین هنرمندان', visible: true },
  { id: 'new_releases', kind: 'new_releases', title: 'انتشارات جدید', visible: true },
  { id: 'top_collections', kind: 'top_collections', title: 'برترین گلچین‌ها', visible: true },
  { id: 'artist_albums', kind: 'artist_albums', title: 'آلبوم‌های مداحان', visible: true },
  { id: 'my_playlists', kind: 'my_playlists', title: 'پلی‌لیست‌های من', visible: true },
];

const DEFAULT_NAV_VISIBILITY: NavVisibilityConfig = {
  home: true,
  search: true,
  stats: true,
  explore: true,
  namayeh: false,
  mahfel: true,
};

type BrowseCache = {
  ts: number;
  genres: { name: string; count: number; latestCoverPath?: string | null; coverMosaic?: string[] }[];
  categories: { name: string; count: number }[];
  featuredArtists: { name: string; displayName: string; count: number; image: string | null; username?: string | null; verified?: boolean }[];
  latestUploadsPreview: Track[];
  topTracks?: Track[];
  artistAlbums?: ArtistAlbumCardItem[];
  homeSections?: HomeSectionConfig[];
  navVisibility?: NavVisibilityConfig;
  latestUploadsPlaylistMeta: { id: string; name: string; owner: string; trackCount: number } | null;
};

function readBrowseCache(): Omit<BrowseCache, 'ts'> | null {
  try {
    const raw = localStorage.getItem(BROWSE_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as BrowseCache;
    if (Date.now() - data.ts > BROWSE_CACHE_TTL) return null;
    return data;
  } catch {
    return null;
  }
}

function writeBrowseCache(data: Omit<BrowseCache, 'ts'>) {
  try {
    localStorage.setItem(BROWSE_CACHE_KEY, JSON.stringify({ ...data, ts: Date.now() }));
  } catch {}
}

export default function Khime({ isAdminRoute = false }: { isAdminRoute?: boolean }) {
  const navigate = useNavigate();
  const location = useLocation();

  // Promo banners can point at a shared link from our own app (e.g. a playlist). Open those
  // in-app via the SPA router so the deep-link handler resolves & loads them, instead of
  // spawning a new tab / failing inside the mobile webview. Returns true when handled.
  const handlePromoRedirect = useCallback(
    (rawUrl: string): boolean => {
      const url = String(rawUrl || '').trim();
      if (!url) return false;
      // Already a relative in-app path.
      if (url.startsWith('/') && !url.startsWith('//')) {
        navigate(url);
        return true;
      }
      try {
        const u = new URL(url, window.location.origin);
        const internalHosts = new Set(['web.khime.app', 'khime.app', 'www.khime.app', window.location.host]);
        if (internalHosts.has(u.host)) {
          navigate(u.pathname + u.search + u.hash);
          return true;
        }
      } catch {
        /* not a parseable absolute URL — fall through to external open */
      }
      return false;
    },
    [navigate],
  );

  const [user, setUser] = useState<User | null>(() => readCachedUser());
  const [offlineSaved, setOfflineSaved] = useState<string[]>(() => listLocalOfflineTracks().map((x) => x.trackId));
  const [offlineBusyPath, setOfflineBusyPath] = useState<string | null>(null);
  const [playlistDownloadOpen, setPlaylistDownloadOpen] = useState(false);
  const [playlistDownloadBusy, setPlaylistDownloadBusy] = useState(false);
  const [playlistDownloadProgress, setPlaylistDownloadProgress] = useState<{
    done: number;
    total: number;
    succeeded: number;
    failed: number;
    currentTitle: string;
  } | null>(null);
  const playlistDownloadAbortRef = useRef<AbortController | null>(null);
  const [autoplayRadioEnabled, setAutoplayRadioEnabled] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem('khime_autoplay_radio');
      return raw === null ? true : raw === '1';
    } catch {
      return true;
    }
  });
  const [notifFilter, setNotifFilter] = useState<'all' | 'releases'>('all');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authFormError, setAuthFormError] = useState<string | null>(null);
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [view, setView] = useState<'home' | 'playlist' | 'user' | 'favorites' | 'offline' | 'admin' | 'search' | 'stats' | 'genre' | 'artist' | 'category' | 'genres_list' | 'public_library' | 'trust' | 'namayeh' | 'artist_profile' | 'track' | 'jam' | 'profile'>(isAdminRoute ? 'admin' : 'home');
  // --- Telpat (real-time collaborative listening room) ---
  const telpatSocketRef = useRef<ReturnType<typeof createTelpatSocket> | null>(null);
  const [telpatConnState, setTelpatConnState] = useState<TelpatConnectionState>('disconnected');
  const [jamSession, setJamSession] = useState<JamSession | null>(null);
  const jamSessionRef = useRef<JamSession | null>(null);
  jamSessionRef.current = jamSession;
  const [jamChatMessages, setJamChatMessages] = useState<JamChatMessage[]>([]);
  const [jamChatUnreadCount, setJamChatUnreadCount] = useState(0);
  const [isJamChatOpen, setIsJamChatOpen] = useState(false);
  const isJamChatOpenRef = useRef(false);
  isJamChatOpenRef.current = isJamChatOpen;
  const [jamSyncBarOpen, setJamSyncBarOpen] = useState(false);
  const [jamOffsetSnapshot, setJamOffsetSnapshot] = useState<any>(null);
  const [jamMobileTab, setJamMobileTab] = useState<'now' | 'members' | 'queue'>('now');
  const [jamChatMobileExpanded, setJamChatMobileExpanded] = useState(false);
  const [jamChatDraft, setJamChatDraft] = useState('');
  const [jamChatSending, setJamChatSending] = useState(false);
  const [jamReplyingTo, setJamReplyingTo] = useState<JamChatMessage | null>(null);
  const [jamChatShowJumpFab, setJamChatShowJumpFab] = useState(false);
  const jamChatListRef = useRef<HTMLDivElement | null>(null);
  const jamChatDragStartY = useRef<number | null>(null);
  const [isAvailableTelpatOpen, setIsAvailableTelpatOpen] = useState(false);
  const [publicTelpats, setPublicTelpats] = useState<TelpatPublicRoomSummary[]>([]);
  const [publicCeremonies, setPublicCeremonies] = useState<TelpatScheduledCeremonyDto[]>([]);
  const [liveReactions, setLiveReactions] = useState<JamLiveReaction[]>([]);
  const [telpatDiscoveryEnabled, setTelpatDiscoveryEnabled] = useState(true);
  const [telpatCapacity, setTelpatCapacity] = useState<TelpatCapacitySnapshot | null>(null);
  const [telpatLobbyLoading, setTelpatLobbyLoading] = useState(false);
  const [telpatLobbyError, setTelpatLobbyError] = useState<string | null>(null);
  const [telpatCreating, setTelpatCreating] = useState(false);
  const [telpatJoiningId, setTelpatJoiningId] = useState<string | null>(null);
  const [serverActiveRoomId, setServerActiveRoomId] = useState<string | null>(null);
  const applyingRemoteJamRef = useRef(false);
  const pendingInviteCodeRef = useRef<string | null>(null);
  const [sharedTrack, setSharedTrack] = useState<SharedTrackData | null>(null);
  const [reportModalTrack, setReportModalTrack] = useState<Track | null>(null);
  const [reportModalPlaylist, setReportModalPlaylist] = useState<Playlist | null>(null);
  const [adminPasswordTarget, setAdminPasswordTarget] = useState<string | null>(null);
  const [adminPasswordDraft, setAdminPasswordDraft] = useState('');
  const [adminPasswordBusy, setAdminPasswordBusy] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [userStats, setUserStats] = useState<any>(null);
  const [isStatsLoading, setIsStatsLoading] = useState(false);
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [adminUsers, setAdminUsers] = useState<any[]>([]);
  const [searchResults, setSearchResults] = useState<{
    tracks: Track[];
    playlists: Playlist[];
    artists: Array<{ username: string; displayName: string; profilePic?: unknown; profileColor?: string | null; verified?: boolean }>;
    users: Array<{ username: string; displayName: string; profilePic?: unknown; profileColor?: string | null }>;
  }>({ tracks: [], playlists: [], artists: [], users: [] });
  const [searchMeiliHits, setSearchMeiliHits] = useState<Array<{
    path: string; title: string; artist: string; coverUrl: string; snippet: string; matchedTimeSec?: number | null;
  }>>([]);
  const [lyricsLimit, setLyricsLimit] = useState(3);
  const [searchTab, setSearchTab] = useState<'all'|'tracks'|'playlists'>('all');
  const [userPlaylists, setUserPlaylists] = useState<Playlist[]>([]);
  const [publicPlaylists, setPublicPlaylists] = useState<Playlist[]>([]);
  const [communityPlaylists, setCommunityPlaylists] = useState<Array<Playlist & {
    ownerDisplayName?: string;
    coverMosaic?: string[];
    trackCount?: number;
  }>>([]);
  const [publicAlbums, setPublicAlbums] = useState<Playlist[]>([]);
  type DailyPlaylist = {
    id: string;
    kind: 'daily' | 'taste' | 'preferences';
    curatorId?: string;
    name: string;
    description?: string;
    genre?: string;
    coverPath?: string | null;
    coverMosaic?: string[] | null;
    trackCount: number;
    tracks: Track[];
  };
  type ForYouResponse = {
    date: string;
    type: 'history' | 'preferences' | 'onboarding';
    playlist: DailyPlaylist | null;
    message?: string;
    missing?: { history: number; requiredHistory: number; genres: number };
  };
  const [forYou, setForYou] = useState<ForYouResponse | null>(null);
  const [forYouLoading, setForYouLoading] = useState(false);
  const forYouLoadingRef = useRef(false);
  const forYouRef = useRef<ForYouResponse | null>(null);
  const [dailySuggestions, setDailySuggestions] = useState<DailyPlaylist[]>([]);
  const [dailyAllOpen, setDailyAllOpen] = useState(false);
  const [dailyAllPlaylists, setDailyAllPlaylists] = useState<DailyPlaylist[]>([]);
  const [dailyAllLoading, setDailyAllLoading] = useState(false);
  const [exploreCuratedAll, setExploreCuratedAll] = useState<DailyPlaylist[]>([]);
  const [exploreCuratedAllLoading, setExploreCuratedAllLoading] = useState(false);
  const [explorePlaylistQuery, setExplorePlaylistQuery] = useState('');
  const [userPreferences, setUserPreferences] = useState<any>(null);
  const [preferredGenres, setPreferredGenres] = useState<string[]>([]);
  const [availableGenres, setAvailableGenres] = useState<Array<{ name: string; count: number }>>([]);
  const [isGenrePickerOpen, setIsGenrePickerOpen] = useState(false);
  const [genrePickerDraft, setGenrePickerDraft] = useState<string[]>([]);
  const [genrePickerSaving, setGenrePickerSaving] = useState(false);
  const isGenrePickerOpenRef = useRef(false);
  const [favorites, setFavorites] = useState<Track[]>([]);
  const [favoritePlaylists, setFavoritePlaylists] = useState<Playlist[]>([]);
  
  const [currentPlaylist, setCurrentPlaylist] = useState<Playlist | null>(null);
  const [playlistPlayCount, setPlaylistPlayCount] = useState<number | null>(null);
  const playlistPlayLoggedRef = useRef<string>('');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [queue, setQueue] = useState<Track[]>([]);
  const [history, setHistory] = useState<Track[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [pendingPlayPath, setPendingPlayPath] = useState<string | null>(null);
  const [volume, setVolume] = useState(70);
  const [isMuted, setIsMuted] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<'none' | 'one' | 'all'>('none');
  const [isQueueVisible, setIsQueueVisible] = useState(false);
  const [isRightSidebarVisible, setIsRightSidebarVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchWorking, setSearchWorking] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileUploadProgress, setProfileUploadProgress] = useState<number | null>(null);
  const [bannerUploadProgress, setBannerUploadProgress] = useState<number | null>(null);
  const [isCreatePlaylistModalOpen, setIsCreatePlaylistModalOpen] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [newPlaylistIsPublic, setNewPlaylistIsPublic] = useState(false);
  const [isAppMenuOpen, setIsAppMenuOpen] = useState(false);
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [isOpenAppSheetOpen, setIsOpenAppSheetOpen] = useState(false);
  const [siteLinks, setSiteLinks] = useState<PublicSiteLink[]>([]);
  const [appDownloads, setAppDownloads] = useState<AppDownloadLinksPublic>({
    androidDirectUrl: null,
    cafeBazaarUrl: null,
    myketUrl: null,
  });
  const {
    canPromptInstall: canPwaPromptInstall,
    isInstalled: isPwaInstalled,
    triggerInstall: triggerPwaInstall,
  } = usePwaInstallPrompt();
  const eitaa = useEitaaMode();
  const [donateLink, setDonateLink] = useState<{ url: string; label: string } | null>(null);
  const [mobileLyrics, setMobileLyrics] = useState<string | null>(null);
  const [mobileLyricsPayload, setMobileLyricsPayload] = useState<LyricsPayload | null>(null);
  const [mobileLyricsStatus, setMobileLyricsStatus] = useState<'idle' | 'loading' | 'ready' | 'empty' | 'error'>('idle');
  const mobileLyricsAbortRef = useRef<AbortController | null>(null);
  /** peek = default preview, expanded = full text (page scrolls), closed = header only */
  const [isLyricsCollapsed, setIsLyricsCollapsed] = useState(false);
  const [mobileVolumeOpen, setMobileVolumeOpen] = useState(false);
  const [lyricsTarget, setLyricsTarget] = useState<Track | null>(null);
  const [lyricsView, setLyricsView] = useState<Track | null>(null);
  const [lyricsText, setLyricsText] = useState('');
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsSaving, setLyricsSaving] = useState(false);
  const [lyricsMeta, setLyricsMeta] = useState<{ updatedBy: string | null; updatedAt: number | null } | null>(null);
  const [lyricsKind, setLyricsKind] = useState<'plain' | 'synced'>('plain');
  const [lyricsSource, setLyricsSource] = useState<'lrclib' | 'lyrics.ovh' | 'manual' | null>(null);
  const [lyricsSyncedLines, setLyricsSyncedLines] = useState<{ time: number; text: string }[]>([]);
  const [lyricsSyncing, setLyricsSyncing] = useState(false);
  const [lyricsSyncPhase, setLyricsSyncPhase] = useState('');
  const [isIndexingLyrics, setIsIndexingLyrics] = useState(false);
  /** When true, synced lyrics scroll the active line into view while playing. */
  const [lyricsAutoFollow, setLyricsAutoFollow] = useState(true);
  const lyricsScrollRef = useRef<HTMLDivElement | null>(null);
  const lyricsScrollProgrammaticRef = useRef(false);
  const mobilePlayerScrollRef = useRef<HTMLDivElement | null>(null);
  const mobileLyricsSectionRef = useRef<HTMLDivElement | null>(null);
  const mobileTitleMarqueeRef = useRef<HTMLParagraphElement | null>(null);
  const mobileArtistMarqueeRef = useRef<HTMLDivElement | null>(null);
  /** Stable seek handler for memoized lyric rows (implementation updated each render). */
  const seekToLyricsLineRef = useRef<(sec: number) => void>(() => {});
  const [storageInfo, setStorageInfo] = useState<{
    usedBytes: number;
    uploadsUsedBytes: number;
    softCapBytes: number;
    usedFraction: number;
    uploadsFraction: number;
    limits: { perUserDailyMb: number; perFileMb: number };
  } | null>(null);
  /** Same source as admin monitoring: `/api/storage-info` (disk + library size). */
  const [uploadDiskStats, setUploadDiskStats] = useState<{ total: number; free: number; appUsage: number } | null>(null);
  const [trustDoc, setTrustDoc] = useState<PublicTrustDoc | null>(null);
  const [trustLoading, setTrustLoading] = useState(false);
  const [trustErr, setTrustErr] = useState<string | null>(null);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [uploadQuota, setUploadQuota] = useState<{ used: number; limit: number; remaining: number; maxBytes: number } | null>(null);
  const [uploadInFlight, setUploadInFlight] = useState<{ name: string; progress: number } | null>(null);
  const [isUploadingCover, setIsUploadingCover] = useState(false);
  const [lastDurationUpdate, setLastDurationUpdate] = useState(0);
  const lastEmittedTimeRef = useRef(0);
  /** Coalesce audio timeupdate → publish shared playback clock at ~4 Hz (not full-tree re-renders). */
  const progressPaintRafRef = useRef<number | null>(null);
  const progressUiLastPaintRef = useRef(0);
  const PROGRESS_CLOCK_MS = 250;
  const syncPlaybackClock = (time: number, dur?: number) => {
    progressUiLastPaintRef.current = performance.now();
    const d = dur ?? audioRef.current?.duration;
    publishPlaybackClock(
      time,
      d !== undefined && Number.isFinite(d) && d > 0 ? d : undefined,
    );
  };
  /** After closing the expanded player, block accidental navigation (ghost taps on artist links under the overlay). */
  const suppressPostPlayerNavUntilRef = useRef(0);
  const mainScrollRef = useRef<HTMLDivElement>(null);
  const returnViewRef = useRef<'home' | 'genres_list'>('home');
  const prePlaylistViewRef = useRef<'home' | 'genres_list' | 'search' | 'favorites' | 'playlist' | string>('home');
  const homeScrollPosRef = useRef(0);
  const prevViewRef = useRef<string>('home');
  const togglePlayRef = useRef<() => void>(() => {});
  const trackingTrackRef = useRef<Track | null>(null);
  // The last track we played from the current playlist context. This lets
  // `nextTrack()` resume from the playlist even after a user-queued track
  // played out — so the queue stays a clean "play next" stack instead of
  // getting fused into the playlist itself.
  const playlistAnchorRef = useRef<string | null>(null);
  const playbackContextTracksRef = useRef<Track[]>([]);
  const tabSyncRef = useRef<TabPlaybackCoordinator | null>(null);
  const [remoteTabPlayback, setRemoteTabPlayback] = useState<CrossTabPlaybackSnapshot | null>(null);
  const dismissedRemoteTabKeyRef = useRef<string | null>(null);
  const pendingTransferSeekRef = useRef<number | null>(null);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notifsPanelLoading, setNotifsPanelLoading] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [activeExploreSection, setActiveExploreSection] = useState<'all' | 'genres' | 'artists' | 'playlists'>('all');
  const [isPlayerExpanded, setIsPlayerExpanded] = useState(false);
  const [isNowPlayingOpen, setIsNowPlayingOpen] = useState(false);
  const [isFloatingMiniPlayerOpen, setIsFloatingMiniPlayerOpen] = useState(false);
  const [isFullscreenPlayerOpen, setIsFullscreenPlayerOpen] = useState(false);
  const [addToPlaylistTarget, setAddToPlaylistTarget] = useState<Track | null>(null);
  const [libraryFolders, setLibraryFolders] = useState<LibraryFolder[]>([]);
  const [libraryFollowedArtists, setLibraryFollowedArtists] = useState<FollowedArtistItem[]>([]);
  const [mobilePlayerCoverReady, setMobilePlayerCoverReady] = useState(false);
  const [playlistShellLoading, setPlaylistShellLoading] = useState(false);
  const playlistLoadGenRef = useRef(0);
  const catalogVersionRef = useRef<number | null>(null);
  const [catalogRefreshNonce, setCatalogRefreshNonce] = useState(0);

  const [artistProfileId, setArtistProfileId] = useState<string | null>(null);
  const [namayehStartItemId, setNamayehStartItemId] = useState<string | null>(null);
  const [isNamayehUploadOpen, setIsNamayehUploadOpen] = useState(false);
  const [artistMusicOpen, setArtistMusicOpen] = useState(false);
  const [namayehLinkedTrack, setNamayehLinkedTrack] = useState<NamayehLinkedTrack | null>(null);
  const [namayehScrollCtx, setNamayehScrollCtx] = useState<{ itemId: string; scrollIndex: number } | null>(null);
  const [storyShareTarget, setStoryShareTarget] = useState<StoryShareTarget | null>(null);
  const guestPlayedPathsRef = useRef<Set<string>>(new Set());
  const guestListenSecAccumRef = useRef<number>(0);
  const guestLastTimeTrackRef = useRef<{ path: string; sec: number } | null>(null);
  const [guestNudgeEligible, setGuestNudgeEligible] = useState(false);
  const [guestNudgeDismissed, setGuestNudgeDismissed] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem('khime_guest_nudge_dismissed_at');
      if (!raw) return false;
      return Date.now() - Number(raw) < 24 * 60 * 60 * 1000;
    } catch {
      return false;
    }
  });

  const dismissGuestNudge = useCallback(() => {
    setGuestNudgeDismissed(true);
    try {
      window.localStorage.setItem('khime_guest_nudge_dismissed_at', String(Date.now()));
    } catch {
      /* ignore */
    }
  }, []);

  const openStoryShareForTrack = useCallback((track: Track) => {
    setStoryShareTarget({ kind: 'track', track });
  }, []);

  const openStoryShareForPlaylist = useCallback((playlist: Playlist, tracksCount?: number) => {
    setStoryShareTarget({ kind: 'playlist', playlist, tracksCount });
  }, []);

  // Browsing State
  const [genres, setGenres] = useState<
    { name: string; count: number; latestCoverPath?: string | null; coverMosaic?: string[] }[]
  >([]);
  const [categories, setCategories] = useState<{name: string, count: number}[]>([]);
  const [featuredArtists, setFeaturedArtists] = useState<
    { name: string; displayName: string; count: number; image: string | null; username?: string | null; verified?: boolean }[]
  >([]);
  const [allCatalogArtists, setAllCatalogArtists] = useState<
    { name: string; displayName: string; count: number; image: string | null; username?: string | null; verified?: boolean }[]
  >([]);
  const [allArtistsLoading, setAllArtistsLoading] = useState(false);
  const [allArtistsQ, setAllArtistsQ] = useState('');
  const [allArtistsHasMore, setAllArtistsHasMore] = useState(false);
  const [allArtistsTotal, setAllArtistsTotal] = useState(0);
  const [latestUploadsPreview, setLatestUploadsPreview] = useState<Track[]>([]);
  const [topTracks, setTopTracks] = useState<Track[]>([]);
  const [artistAlbums, setArtistAlbums] = useState<ArtistAlbumCardItem[]>([]);
  const [homeSections, setHomeSections] = useState<HomeSectionConfig[]>(DEFAULT_HOME_SECTIONS);
  const [navVisibility, setNavVisibility] = useState<NavVisibilityConfig>(DEFAULT_NAV_VISIBILITY);
  const [activeCalendarPlaylists, setActiveCalendarPlaylists] = useState<Array<{
    calendarId: string;
    title: string;
    theme: string;
    window: string;
    scheduleLabel: string;
    playlist: DailyPlaylist;
  }>>([]);
  const [latestUploadsPlaylistMeta, setLatestUploadsPlaylistMeta] = useState<{
    id: string;
    name: string;
    owner: string;
    trackCount: number;
  } | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [dataSaverMode, setDataSaverModeState] = useState<DataSaverMode>(() => getDataSaverMode());
  const [dataSaverActive, setDataSaverActive] = useState<boolean>(() => isDataSaverActive());
  useEffect(() => {
    const sync = () => {
      setDataSaverModeState(getDataSaverMode());
      setDataSaverActive(isDataSaverActive());
    };
    const unsub = subscribeDataSaver(sync);
    const conn = (navigator as unknown as { connection?: EventTarget }).connection;
    conn?.addEventListener?.('change', sync);
    return () => {
      unsub();
      conn?.removeEventListener?.('change', sync);
    };
  }, []);
  const handleChangeDataSaverMode = useCallback((nextMode: DataSaverMode) => {
    setDataSaverMode(nextMode);
    if (nextMode === 'on') {
      toast.success('حالت صرفه‌جویی اینترنت فعال شد (استریم سبک ۶۴kbps)');
    } else if (nextMode === 'auto') {
      toast.success('صرفه‌جویی هوشمند روی اینترنت ضعیف فعال شد');
    } else {
      toast.info('پخش با کیفیت اصلی فعال شد');
    }
    const audio = audioRef.current;
    const trackPath = trackingTrackRef.current?.path;
    if (audio && trackPath && audio.src && !audio.src.startsWith('blob:')) {
      const resumeAt = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const shouldPlay = !audio.paused;
      const nextSrc = window.location.origin + trackStreamUrl(trackPath);
      if (audio.src !== nextSrc) {
        audio.src = nextSrc;
        audio.load();
        const onReady = () => {
          audio.removeEventListener('loadedmetadata', onReady);
          try {
            if (resumeAt > 0.5) audio.currentTime = resumeAt;
          } catch {
            /* ignore */
          }
          if (shouldPlay) void audio.play().catch(() => {});
        };
        audio.addEventListener('loadedmetadata', onReady);
      }
    }
  }, []);
  const [genreArtists, setGenreArtists] = useState<string[]>([]);
  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [isBrowsingLoading, setIsBrowsingLoading] = useState(false);
  const [browseReady, setBrowseReady] = useState(() => readBrowseCache() !== null);
  const [browserCache] = useState<Map<string, any>>(new Map());
  /** Guards async user-data responses so a slow request cannot paint another account after switch. */

  const canUseArtistStudio = useMemo(() => {
    if (!user) return false;
    if (user.role === 'artist') return true;
    if (user.canUseArtistStudio === true) return true;
    return false;
  }, [user]);

  const privateLibraryPlaylists = useMemo(
    () => filterPrivateLibraryPlaylists(userPlaylists, {
      role: user?.role,
      isArtist: user?.role === 'artist' || user?.canUseArtistStudio === true,
    }),
    [userPlaylists, user?.role, user?.canUseArtistStudio],
  );

  const immersiveNamayeh = view === 'namayeh' || isNamayehUploadOpen;

  const openNamayehLinkedContext = useCallback(
    (ctx: {
      itemId: string;
      scrollIndex: number;
      track: NamayehLinkedTrack;
      artistUsername?: string;
    }) => {
      saveNamayehReturn({ itemId: ctx.itemId, scrollIndex: ctx.scrollIndex });
      const path = ctx.track.path;
      const track: Track =
        currentTrack?.path === path
          ? currentTrack
          : {
              name: ctx.track.title,
              path,
              title: ctx.track.title,
              artist: ctx.track.artist,
              size: 0,
              modified: 0,
            };

      try {
        void playTrackRef.current(track, undefined, { allowInNamayeh: true });
      } catch {
        /* playback must not block navigation */
      }

      const playbackCtx = resolveTrackPlaybackContext(path);
      if (playbackCtx) {
        navigate(`/playlist/${playbackCtx.owner}/${encodeURIComponent(playbackCtx.playlistId)}`, {
          state: { autoPlayTrack: track, fromNamayeh: true },
        });
        setView('playlist');
        return;
      }

      const artistUser = String(ctx.artistUsername || '').trim();
      if (artistUser) {
        openArtistProfileRef.current(artistUser);
        return;
      }
      goToArtistRef.current(ctx.track.artist, null);
    },
    [currentTrack, navigate],
  );

  const sessionUserRef = useRef<string | null>(null);
  const userPreferencesRef = useRef<any>(null);
  const preferredGenresRef = useRef<string[]>([]);

  const requireAuth = useCallback(
    (toastMsg?: string): boolean => {
      if (sessionUserRef.current || user?.username) return true;
      if (toastMsg) toast.message(toastMsg);
      setIsAuthModalOpen(true);
      return false;
    },
    [user?.username],
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const offlineFallbackRef = useRef('');
  const missingPurgeRef = useRef(new Set<string>());
  const playTrackRef = useRef<
    (track: Track, _newQueue?: Track[], opts?: { allowInNamayeh?: boolean }) => Promise<void> | void
  >(() => undefined);
  const goToArtistRef = useRef<(artist?: string | null, artistId?: string | null) => void>(() => undefined);
  const openArtistProfileRef = useRef<(username: string) => void>(() => undefined);

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const {
    playbackRate,
    setPlaybackRate,
    sleepMode,
    remainingSec: sleepRemainingSec,
    startSleepMinutes,
    startSleepTrackEnd,
    cancelSleepTimer,
    consumeTrackEndSleep,
  } = useSleepTimer({
    audioRef,
    volume,
    isMuted,
    trackPath: currentTrack?.path,
    onSleepExpired: (reason) => {
      setIsPlaying(false);
      toast.info(
        reason === 'track_end'
          ? 'پایان نوا: پخش با تایمر خواب متوقف شد.'
          : 'تایمر خواب به پایان رسید و پخش متوقف شد.',
      );
    },
  });

  useEffect(() => {
    applyBrandDocumentTitle();
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (view === 'track' && sharedTrack) {
      const title = sharedTrack.track.title || sharedTrack.track.name || 'قطعه';
      const artist = sharedTrack.artistStageName || sharedTrack.track.artist || BRAND_NAME;
      document.title = `${title} · ${artist} | ${BRAND_NAME}`;
    } else if (view === 'playlist' && currentPlaylist?.name) {
      document.title = `${currentPlaylist.name} | ${BRAND_NAME}`;
    } else if (view === 'artist' && selectedArtist) {
      document.title = `${selectedArtist} | ${BRAND_NAME}`;
    } else if (view === 'user' && selectedUser) {
      document.title = `${selectedUser.displayName || selectedUser.username} | ${BRAND_NAME}`;
    } else if (view === 'genre' && selectedGenre) {
      document.title = `سبک ${selectedGenre} | ${BRAND_NAME}`;
    } else if (view === 'category' && selectedCategory) {
      document.title = `${selectedCategory} | ${BRAND_NAME}`;
    } else if (view === 'genres_list') {
      document.title = `کاوش و مداحان | ${BRAND_NAME}`;
    } else if (view === 'search') {
      document.title = `جستجو | ${BRAND_NAME}`;
    } else if (view === 'offline') {
      document.title = `کتابخانه آفلاین | ${BRAND_NAME}`;
    } else if (view === 'namayeh') {
      document.title = `نمایه‌ها | ${BRAND_NAME}`;
    } else if (view === 'jam') {
      document.title = jamSession ? `محفل (${jamSession.id}) | ${BRAND_NAME}` : `محفل | ${BRAND_NAME}`;
    } else if (currentTrack && view === 'home') {
      document.title = `${currentTrack.title || currentTrack.name} · ${currentTrack.artist || BRAND_NAME} | ${BRAND_NAME}`;
    } else {
      applyBrandDocumentTitle();
    }
  }, [
    view,
    sharedTrack,
    currentPlaylist?.name,
    selectedArtist,
    selectedUser,
    selectedGenre,
    selectedCategory,
    currentTrack,
  ]);

  const [playerShellTabVisible, setPlayerShellTabVisible] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'visible',
  );
  const [playerShellReducedMotion, setPlayerShellReducedMotion] = useState(false);
  const [preferStaticAmbient, setPreferStaticAmbient] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.matchMedia('(pointer: coarse), (max-width: 768px)').matches;
  });
  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse), (max-width: 768px)');
    const onChange = () => setPreferStaticAmbient(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const ambientMotionActive =
    isPlaying && playerShellTabVisible && !playerShellReducedMotion && !preferStaticAmbient;
  const [libraryQuery, setLibraryQuery] = useState('');
  const [libraryTab, setLibraryTab] = useState<'all' | 'playlists'>('all');
  const [searchRecent, setSearchRecent] = useState<string[]>(() => loadRecentSearchQueries());
  const [searchPlayedTracks, setSearchPlayedTracks] = useState<SearchPlayedTrack[]>(() =>
    loadSearchPlayedTracks(),
  );
  const rememberSearch = (q: string) => {
    setSearchRecent(saveRecentSearchQuery(q));
  };
  const clearSearchRecent = () => {
    clearRecentSearchQueries();
    setSearchRecent([]);
  };

  const trackArtistsList = useCallback((track: Track | null | undefined): string[] => {
    if (!track) return [];
    if (Array.isArray(track.artists) && track.artists.length) {
      return track.artists.map((a) => String(a || '').trim()).filter(Boolean);
    }
    const raw = String(track.artist || '').trim();
    if (!raw) return [];
    return raw
      .split(/[,&،]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }, []);

  const handleMissingTrack = useCallback(async (trackPath: string) => {
    const path = String(trackPath || '').trim();
    if (!path || missingPurgeRef.current.has(path)) return;
    const presence = await checkTrackPresence(path);
    if (presence !== 'missing') return;
    missingPurgeRef.current.add(path);
    const purged = await purgeMissingTrack(path);
    if (!purged || purged.exists !== false) {
      missingPurgeRef.current.delete(path);
      return;
    }
    setFavorites((prev) => prev.filter((t) => t.path !== path));
    setTracks((prev) => prev.filter((t) => t.path !== path));
    setQueue((prev) => prev.filter((t) => t.path !== path));
    setUserPlaylists((prev) =>
      prev.map((pl) => ({
        ...pl,
        tracks: (pl.tracks || []).filter((t) => t.path !== path),
      })),
    );
    setFavoritePlaylists((prev) =>
      prev.map((pl) => ({
        ...pl,
        tracks: (pl.tracks || []).filter((t) => t.path !== path),
      })),
    );
    setSearchPlayedTracks(removeSearchPlayedTrack(path));
    if (trackingTrackRef.current?.path === path) {
      setCurrentTrack(null);
      trackingTrackRef.current = null;
      setIsPlaying(false);
      setIsBuffering(false);
      setPendingPlayPath(null);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
    }
  }, []);

  async function logTrackPlay(track: Track) {
    try {
      await fetch('/api/music/play', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          songId: track.path,
          songName: track.title || track.name,
          artist: track.artist || 'مداح ناشناس',
          coverUrl: `/api/cover?file=${encodeURIComponent(track.path)}`
        })
      });
    } catch (err) {
      console.error('Failed to log play event:', err);
    }
  }

  async function logPlaylistPlay(track: Track) {
    const pl = currentPlaylist;
    if (view !== 'playlist' || !pl?.owner) return;
    const playlistId = String(pl.id || pl.name || '').trim();
    if (!playlistId) return;
    if (!tracks.some((t) => t.path === track.path)) return;
    const logKey = `${pl.owner}:${playlistId}`;
    if (playlistPlayLoggedRef.current === logKey) return;
    playlistPlayLoggedRef.current = logKey;
    trackBehaviorEvent({
      eventType: 'playlist',
      playlistId,
      playlistName: String(pl.name || playlistId),
    });
    try {
      const res = await fetch('/api/playlists/play-count', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ owner: pl.owner, playlistId }),
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.playCount === 'number') setPlaylistPlayCount(data.playCount);
        if (data.counted) playlistPlayLoggedRef.current = logKey;
        else playlistPlayLoggedRef.current = '';
      }
    } catch (err) {
      console.error('Failed to log playlist play:', err);
      playlistPlayLoggedRef.current = '';
    }
  }

  function handleTrackEnded() {
    const tr = trackingTrackRef.current;
    if (tr?.path) {
      clearLongTrackProgress(tr, { authenticated: Boolean(sessionUserRef.current) });
      trackAnalyticsEvent({
        event: 'playback_completed',
        entityId: tr.path,
        entityTitle: tr.title || tr.name,
        artist: tr.artist,
      });
    }
    if (consumeTrackEndSleep()) {
      return;
    }
    nextTrack();
  }

  useEffect(() => {
    if (!user || isAuthLoading) return;
    void hydrateLongTrackProgressFromServer();
    try {
      if (localStorage.getItem('khime:afterRegister') !== '1') return;
      localStorage.removeItem('khime:afterRegister');
      void (async () => {
        await loadAvailableGenres();
        await loadUserPreferences();
        setGenrePickerDraft([]);
        setIsGenrePickerOpen(true);
      })();
    } catch {
      /* ignore */
    }
  }, [user, isAuthLoading]);

  useEffect(() => {
    trackingTrackRef.current = currentTrack;
  }, [currentTrack]);

  // Wire the Media Session API so OS-level "what's playing" controls (Chrome
  // media UI, AirPods, Bluetooth headphones, etc) show the right cover, title,
  // and artist instead of "untitled".
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const ms: any = (navigator as any).mediaSession;
    if (!currentTrack) {
      try { ms.metadata = null; } catch {}
      return;
    }
    try {
      const MM = (window as any).MediaMetadata;
      if (MM) {
        const artworkUrl = `${window.location.origin}/api/cover?file=${encodeURIComponent(currentTrack.path)}`;
        ms.metadata = new MM({
          title: currentTrack.title || currentTrack.name || 'Unknown track',
          artist: currentTrack.artist || 'Unknown artist',
          album: currentTrack.album || '',
          artwork: [
            { src: artworkUrl, sizes: '96x96',  type: 'image/jpeg' },
            { src: artworkUrl, sizes: '256x256', type: 'image/jpeg' },
            { src: artworkUrl, sizes: '512x512', type: 'image/jpeg' },
          ],
        });
      }
      ms.setActionHandler?.('play', () => { setIsPlaying(true); });
      ms.setActionHandler?.('pause', () => { setIsPlaying(false); });
      ms.setActionHandler?.('previoustrack', () => prevTrack());
      ms.setActionHandler?.('nexttrack', () => nextTrack());
      ms.setActionHandler?.('seekto', (details: any) => {
        if (audioRef.current && typeof details?.seekTime === 'number') {
          audioRef.current.currentTime = details.seekTime;
          syncPlaybackClock(details.seekTime);
        }
      });
    } catch (err) {
      console.warn('[Khime] mediaSession setup failed', err);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack?.path]);

  // Marquee for long title / artist in mobile expanded player
  useEffect(() => {
    if (!isPlayerExpanded) return;
    const applyMarquee = (el: HTMLElement | null) => {
      if (!el) return;
      const parent = el.parentElement;
      if (!parent) return;
      const overflow = el.scrollWidth - parent.clientWidth;
      el.classList.remove('marquee-anim');
      el.style.removeProperty('--mq-from');
      el.style.removeProperty('--mq-to');
      el.style.removeProperty('--mq-dur');
      if (overflow > 4) {
        const half = overflow / 2 + 6;
        el.style.setProperty('--mq-from', `${-half}px`);
        el.style.setProperty('--mq-to', `${half}px`);
        el.style.setProperty('--mq-dur', `${Math.max(4, overflow / 40)}s`);
        el.classList.add('marquee-anim');
      }
    };
    const t = setTimeout(() => {
      applyMarquee(mobileTitleMarqueeRef.current);
      applyMarquee(mobileArtistMarqueeRef.current);
    }, 220);
    return () => clearTimeout(t);
  }, [currentTrack?.path, isPlayerExpanded]);

  // Fetch lyrics for mobile player only while the active track is playing.
  useEffect(() => {
    if (!currentTrack) {
      mobileLyricsAbortRef.current?.abort();
      setMobileLyrics(null);
      setMobileLyricsPayload(null);
      setMobileLyricsStatus('idle');
      return;
    }
    setMobileLyrics(null);
    setMobileLyricsPayload(null);
    setMobileLyricsStatus('idle');
  }, [currentTrack?.path]);

  useEffect(() => {
    if (!currentTrack || !isPlaying) return;

    mobileLyricsAbortRef.current?.abort();
    const ac = new AbortController();
    mobileLyricsAbortRef.current = ac;
    setMobileLyricsStatus('loading');
    setMobileLyrics(null);
    setMobileLyricsPayload(null);

    fetchLyricsForPath(currentTrack.path, ac.signal)
      .then((data) => {
        if (ac.signal.aborted) return;
        const text = lyricsDisplayText(data);
        if (text || (data.kind === 'synced' && data.syncedLines?.length)) {
          setMobileLyrics(text);
          setMobileLyricsPayload(data);
          setMobileLyricsStatus('ready');
        } else {
          setMobileLyrics(null);
          setMobileLyricsPayload(null);
          setMobileLyricsStatus('empty');
        }
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        setMobileLyrics(null);
        setMobileLyricsPayload(null);
        setMobileLyricsStatus(err instanceof DOMException && err.name === 'AbortError' ? 'idle' : 'error');
      });

    return () => {
      ac.abort();
    };
  }, [currentTrack?.path, isPlaying]);

  // Keep mediaSession playbackState in sync with our isPlaying flag.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try { (navigator as any).mediaSession.playbackState = isPlaying ? 'playing' : 'paused'; } catch {}
  }, [isPlaying]);

  useEffect(() => {
    const onVis = () => {
      setPlayerShellTabVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMq = () => setPlayerShellReducedMotion(!!mq.matches);
    onMq();
    mq.addEventListener('change', onMq);
    return () => mq.removeEventListener('change', onMq);
  }, []);

  useEffect(() => {
    setMobilePlayerCoverReady(false);
  }, [currentTrack?.path, isPlayerExpanded]);

  useEffect(() => {
    return () => {
      if (progressPaintRafRef.current != null) {
        cancelAnimationFrame(progressPaintRafRef.current);
        progressPaintRafRef.current = null;
      }
    };
  }, []);

  const isNotificationsOpenRef = useRef(false);
  useEffect(() => {
    isNotificationsOpenRef.current = isNotificationsOpen;
  }, [isNotificationsOpen]);

  useEffect(() => {
    userPreferencesRef.current = userPreferences;
  }, [userPreferences]);

  useEffect(() => {
    preferredGenresRef.current = preferredGenres;
  }, [preferredGenres]);

  useEffect(() => {
    isGenrePickerOpenRef.current = isGenrePickerOpen;
  }, [isGenrePickerOpen]);

  useEffect(() => {
    if (!isGenrePickerOpen) return;
    setGenrePickerDraft([...preferredGenresRef.current]);
    if (availableGenres.length === 0) void loadAvailableGenres();
  }, [isGenrePickerOpen]);

  useEffect(() => {
    const pathTrust =
      location.pathname === '/trust' ||
      location.pathname === '/trust/' ||
      location.pathname === '/eitaa/trust' ||
      location.pathname === '/eitaa/trust/';
    const guestTrust = !user && pathTrust;
    const authedTrust = Boolean(user) && view === 'trust';
    if (!guestTrust && !authedTrust) return;
    let cancelled = false;
    setTrustLoading(true);
    setTrustErr(null);
    void fetch('/api/public/trust')
      .then((r) => {
        if (!r.ok) throw new Error('bad');
        return r.json() as Promise<PublicTrustDoc>;
      })
      .then((data) => {
        if (cancelled) return;
        setTrustDoc(data);
        setTrustLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setTrustErr('Could not load this page.');
        setTrustLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.username, view, location.pathname]);

  useLayoutEffect(() => {
    if (isAuthLoading) return;
    const next = user?.username ?? null;
    const prev = sessionUserRef.current;
    if (prev === next) return;
    sessionUserRef.current = next;
    browserCache.clear();
    setUserPlaylists([]);
    setFavorites([]);
    setFavoritePlaylists([]);
    setQueue([]);
    setHistory([]);
    setCurrentPlaylist(null);
    setTracks([]);
    setUserStats(null);
    setPreferredGenres([]);
    setAvailableGenres([]);
    setDailySuggestions([]);
    forYouRef.current = null;
    setForYou(null);
    setNotifications([]);
    setUnreadNotifications(0);
    setIsNotificationsOpen(false);
    setNotifsPanelLoading(false);
    setLibraryFolders([]);
    setLibraryFollowedArtists([]);
    if (prev && !next) {
      setCurrentTrack(null);
      setIsPlaying(false);
    }
  }, [user?.username, isAuthLoading]);

  useEffect(() => {
    if (isNotificationsOpen && user) {
      const now = Date.now();
      setUnreadNotifications(0);
      localStorage.setItem(`lastReadNotif_${user.username}`, String(now));
      updatePreference({ lastReadNotificationTime: now });
    }
  }, [isNotificationsOpen, notifications, user]);

  const refreshDonateLink = useCallback(() => {
    void fetch('/api/app/donate-link', { cache: 'no-store', credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.enabled && typeof d.url === 'string' && d.url.trim()) {
          setDonateLink({
            url: d.url.trim(),
            label: String(d.label || 'حمایت مالی').trim() || 'حمایت مالی',
          });
        } else {
          setDonateLink(null);
        }
      })
      .catch(() => setDonateLink(null));
  }, []);

  useEffect(() => {
    refreshDonateLink();
  }, [refreshDonateLink]);

  useEffect(() => {
    void fetch('/api/public/site-links')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || typeof d !== 'object') return;
        if (Array.isArray(d.links)) setSiteLinks(d.links);
        if (d.appDownloads && typeof d.appDownloads === 'object') {
          setAppDownloads({
            androidDirectUrl: typeof d.appDownloads.androidDirectUrl === 'string' ? d.appDownloads.androidDirectUrl : null,
            cafeBazaarUrl: typeof d.appDownloads.cafeBazaarUrl === 'string' ? d.appDownloads.cafeBazaarUrl : null,
            myketUrl: typeof d.appDownloads.myketUrl === 'string' ? d.appDownloads.myketUrl : null,
          });
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (isAppMenuOpen) refreshDonateLink();
  }, [isAppMenuOpen, refreshDonateLink]);

  useEffect(() => {
    if (isAuthLoading) return;
    void loadDailySuggestions();
    void loadPublicAlbums();
    void loadPublicPlaylists();
    void loadCommunityPlaylists();
    void loadAvailableGenres();
    if (!sessionUserRef.current) {
      void loadForYouPlaylist();
    }
    const runWhenIdle = (fn: () => void) => {
      if (typeof requestIdleCallback !== 'undefined') {
        requestIdleCallback(() => fn(), { timeout: 2500 });
      } else {
        window.setTimeout(fn, 48);
      }
    };
    runWhenIdle(() => {
      void loadDiscoveryData();
    });
  }, [isAuthLoading]);

  useEffect(() => {
    if (isAuthLoading || !user) return;
    void (async () => {
      await loadUserPreferences();
      await loadForYouPlaylist();
    })();
    void loadDailySuggestions();
    void loadAvailableGenres();
    void loadUserPlaylists();
    void loadFavorites();
    void loadAllUsers();
    void loadUserStats();
    void loadNotifications();
    void (async () => {
      try {
        const res = await fetch('/api/user/library/folders', authFetchInit());
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.folders)) setLibraryFolders(data.folders);
        }
      } catch {
        /* ignore */
      }
    })();
    void (async () => {
      try {
        const res = await fetch('/api/user/library/following-artists', authFetchInit());
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data?.artists)) setLibraryFollowedArtists(data.artists);
        }
      } catch {
        /* ignore */
      }
    })();
    if (user.username === 'amirmahdimon') {
      loadAdminUsers();
    }

    const onFollowsUpdated = () => {
      void fetch('/api/user/library/following-artists', authFetchInit())
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (Array.isArray(d?.artists)) setLibraryFollowedArtists(d.artists);
        })
        .catch(() => undefined);
    };
    window.addEventListener('khime:follows-updated', onFollowsUpdated);

    const onSuggestionsVisibility = () => {
      if (document.visibilityState !== 'visible' || !sessionUserRef.current) return;
      void loadDailySuggestions();
      void loadForYouPlaylist();
    };
    document.addEventListener('visibilitychange', onSuggestionsVisibility);

    return () => {
      window.removeEventListener('khime:follows-updated', onFollowsUpdated);
      document.removeEventListener('visibilitychange', onSuggestionsVisibility);
    };
  }, [user, isAuthLoading]);

  const allCatalogArtistsRef = useRef(allCatalogArtists);
  allCatalogArtistsRef.current = allCatalogArtists;

  const loadAllCatalogArtists = useCallback(async (q?: string, opts?: { append?: boolean }) => {
    const append = opts?.append === true;
    setAllArtistsLoading(true);
    try {
      const term = (q !== undefined ? q : allArtistsQ).trim();
      const offset = append ? allCatalogArtistsRef.current.length : 0;
      const params = new URLSearchParams({ limit: '200', offset: String(offset), verifiedOnly: 'true' });
      if (term) params.set('q', term);
      const res = await fetch(`/api/browse/catalog-artists?${params}`, authFetchInit());
      if (!res.ok) throw new Error('catalog_artists_failed');
      const data = await res.json();
      const batch = (data.artists || []) as { verified?: boolean; name?: string; displayName?: string; count?: number; username?: string | null; image?: string | null }[];
      setAllCatalogArtists((prev) => (append ? [...prev, ...batch] : batch));
      setAllArtistsHasMore(!!data.hasMore);
      setAllArtistsTotal(typeof data.total === 'number' ? data.total : batch.length);
    } catch (err) {
      console.error('Load catalog artists failed:', err);
      if (!append) {
        setAllCatalogArtists([]);
        setAllArtistsHasMore(false);
        setAllArtistsTotal(0);
      }
    } finally {
      setAllArtistsLoading(false);
    }
  }, [allArtistsQ]);

  const loadDiscoveryData = async (forceRefresh = false) => {
    try {
      // Populate state from localStorage cache immediately (stale-while-revalidate)
      const applyLayoutFromPayload = (payload: any) => {
        if (Array.isArray(payload?.artistAlbums)) {
          setArtistAlbums(payload.artistAlbums);
        }
        if (Array.isArray(payload?.homeSections) && payload.homeSections.length > 0) {
          setHomeSections(payload.homeSections);
        }
        if (payload?.navVisibility && typeof payload.navVisibility === 'object') {
          setNavVisibility({
            ...DEFAULT_NAV_VISIBILITY,
            ...payload.navVisibility,
          });
        }
      };

      if (!forceRefresh) {
        if (browserCache.has('explore:init:v8')) {
          const cached = browserCache.get('explore:init:v8');
          setGenres(cached.genres || []);
          setCategories(cached.categories || []);
          setFeaturedArtists(cached.featuredArtists || cached.trendingArtists || []);
          setLatestUploadsPreview(cached.latestUploads?.preview || []);
          setTopTracks(cached.topTracks || cached.latestUploads?.preview || []);
          setLatestUploadsPlaylistMeta(cached.latestUploads?.playlist || null);
          applyLayoutFromPayload(cached);
          setBrowseReady(true);
          void (async () => {
            try {
              const res = await fetch('/api/browse/init');
              if (!res.ok) return;
              const fresh = await res.json();
              setGenres(fresh.genres || []);
              setCategories(fresh.categories || []);
              setFeaturedArtists(fresh.featuredArtists || []);
              setLatestUploadsPreview(fresh.latestUploads?.preview || []);
              setTopTracks(fresh.topTracks || fresh.latestUploads?.preview || []);
              setLatestUploadsPlaylistMeta(fresh.latestUploads?.playlist || null);
              applyLayoutFromPayload(fresh);
              browserCache.set('explore:init:v8', fresh);
              writeBrowseCache({
                genres: fresh.genres || [],
                categories: fresh.categories || [],
                featuredArtists: fresh.featuredArtists || [],
                latestUploadsPreview: fresh.latestUploads?.preview || [],
                topTracks: fresh.topTracks || fresh.latestUploads?.preview || [],
                artistAlbums: fresh.artistAlbums || [],
                homeSections: fresh.homeSections,
                navVisibility: fresh.navVisibility,
                latestUploadsPlaylistMeta: fresh.latestUploads?.playlist || null,
              });
            } catch {}
          })();
          return;
        }
        const lsCache = readBrowseCache();
        if (lsCache) {
          setGenres(lsCache.genres);
          setCategories(lsCache.categories);
          setFeaturedArtists(lsCache.featuredArtists);
          setLatestUploadsPreview(lsCache.latestUploadsPreview);
          setTopTracks(lsCache.topTracks || lsCache.latestUploadsPreview || []);
          setLatestUploadsPlaylistMeta(lsCache.latestUploadsPlaylistMeta);
          applyLayoutFromPayload(lsCache);
          setBrowseReady(true);
          void (async () => {
            try {
              const res = await fetch('/api/browse/init');
              if (!res.ok) return;
              const fresh = await res.json();
              setGenres(fresh.genres || []);
              setCategories(fresh.categories || []);
              setFeaturedArtists(fresh.featuredArtists || []);
              setLatestUploadsPreview(fresh.latestUploads?.preview || []);
              setTopTracks(fresh.topTracks || fresh.latestUploads?.preview || []);
              setLatestUploadsPlaylistMeta(fresh.latestUploads?.playlist || null);
              applyLayoutFromPayload(fresh);
              browserCache.set('explore:init:v8', fresh);
              writeBrowseCache({
                genres: fresh.genres || [],
                categories: fresh.categories || [],
                featuredArtists: fresh.featuredArtists || [],
                latestUploadsPreview: fresh.latestUploads?.preview || [],
                topTracks: fresh.topTracks || fresh.latestUploads?.preview || [],
                artistAlbums: fresh.artistAlbums || [],
                homeSections: fresh.homeSections,
                navVisibility: fresh.navVisibility,
                latestUploadsPlaylistMeta: fresh.latestUploads?.playlist || null,
              });
            } catch {}
          })();
          return;
        }
      }
      const res = await fetch('/api/browse/init');
      if (!res.ok) throw new Error('Discovery load failed');
      const data = await res.json();
      setGenres(data.genres || []);
      setCategories(data.categories || []);
      setFeaturedArtists(data.featuredArtists || []);
      setLatestUploadsPreview(data.latestUploads?.preview || []);
      setTopTracks(data.topTracks || data.latestUploads?.preview || []);
      setLatestUploadsPlaylistMeta(data.latestUploads?.playlist || null);
      applyLayoutFromPayload(data);
      browserCache.set('explore:init:v8', data);
      writeBrowseCache({
        genres: data.genres || [],
        categories: data.categories || [],
        featuredArtists: data.featuredArtists || [],
        latestUploadsPreview: data.latestUploads?.preview || [],
        topTracks: data.topTracks || data.latestUploads?.preview || [],
        artistAlbums: data.artistAlbums || [],
        homeSections: data.homeSections,
        navVisibility: data.navVisibility,
        latestUploadsPlaylistMeta: data.latestUploads?.playlist || null,
      });
      setBrowseReady(true);
    } catch (err) {
      console.error('Load browse init failed:', err);
    }
  };

  useEffect(() => {
    const ac = new AbortController();
    fetch('/api/public/layout-config', { signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg) => {
        if (!cfg || ac.signal.aborted) return;
        if (Array.isArray(cfg.homeSections) && cfg.homeSections.length > 0) {
          setHomeSections(cfg.homeSections);
        }
        if (cfg.navVisibility && typeof cfg.navVisibility === 'object') {
          setNavVisibility({
            ...DEFAULT_NAV_VISIBILITY,
            ...cfg.navVisibility,
          });
        }
      })
      .catch(() => {});
    fetch('/api/home/active-calendar-playlist', { signal: ac.signal, cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        if (!payload || ac.signal.aborted) return;
        if (Array.isArray(payload.active)) {
          setActiveCalendarPlaylists(payload.active);
        }
      })
      .catch(() => {});
    return () => ac.abort();
  }, []);

  const handleFollowArtistFromDrag = useCallback(
    async (artist: KhimeDragArtist) => {
      if (!requireAuth('برای دنبال کردن هنرمند وارد حساب خود شوید.')) return;
      try {
        let username = (artist.username || '').trim();
        if (!username) {
          const hit = await resolveArtistAccount(artist.name);
          username = hit?.username?.trim() || '';
        }
        if (!username) {
          toast.info(`صفحه کاربری «${artist.name}» برای دنبال کردن هنوز متصل نشده است.`);
          return;
        }
        await toggleArtistFollow(username, true);
        setLibraryFollowedArtists((prev) => {
          const exists = prev.some((p) => (p.username || '').toLowerCase() === username.toLowerCase());
          if (exists) return prev;
          return [
            {
              key: username,
              username,
              name: artist.name,
              displayName: artist.name,
              profilePic: artist.image || null,
              verified: Boolean(artist.verified),
            },
            ...prev,
          ];
        });
        toast.success(`«${artist.name}» به هنرمندان دنبال‌شده شما اضافه شد.`);
      } catch {
        toast.error('دنبال کردن هنرمند انجام نشد.');
      }
    },
    [toast],
  );

  const openExplore = useCallback(
    (section: 'all' | 'genres' | 'artists' | 'playlists' = 'all') => {
      setActiveExploreSection(section);
      setView('genres_list');
      navigate('/explore');
      void loadDiscoveryData();
      if (section === 'artists') void loadAllCatalogArtists('');
    },
    [navigate, loadAllCatalogArtists],
  );

  const browseGenre = async (genre: string) => {
    setIsBrowsingLoading(true);
    setView('genre');
    setSelectedGenre(genre);
    try {
      const cacheKey = `genre:${genre}`;
      if (browserCache.has(cacheKey)) {
        setTracks(browserCache.get(cacheKey).tracks);
      } else {
        const res = await fetch(`/api/browse/genre/${encodeURIComponent(genre)}`);
        const data = await res.json();
        setTracks(data.tracks);
        browserCache.set(cacheKey, data);
      }
    } catch (err) {
      console.error('Browse genre failed:', err);
    } finally {
      setIsBrowsingLoading(false);
    }
  };

  const browseArtist = async (
    artist: string,
    opts?: { fromMobileExpanded?: boolean; syncFromUrl?: boolean; reloadSameView?: boolean },
  ) => {
    const name = String(artist ?? '').trim();
    if (!isNavigableArtistName(name)) return;
    if (opts?.fromMobileExpanded) {
      try {
        sessionStorage.setItem(KHIME_SESSION_REOPEN_MOBILE_PLAYER, '1');
      } catch {}
      setIsPlayerExpanded(false);
    } else if (!opts?.syncFromUrl) {
      try {
        sessionStorage.removeItem(KHIME_SESSION_REOPEN_MOBILE_PLAYER);
      } catch {}
    }
    setIsBrowsingLoading(true);
    setView('artist');
    setSelectedArtist(name);
    if (!opts?.syncFromUrl) {
      navigate(`/artist/${encodeURIComponent(name)}`);
    }
    try {
      const cacheKey = `artist:${name}`;
      if (browserCache.has(cacheKey)) {
        setTracks(browserCache.get(cacheKey).tracks);
      } else {
        const res = await fetch(`/api/browse/artist/${encodeURIComponent(name)}`);
        const data = await res.json();
        setTracks(data.tracks);
        if (data.displayName) setSelectedArtist(String(data.displayName));
        browserCache.set(cacheKey, data);
      }
    } catch (err) {
      console.error('Browse artist failed:', err);
    } finally {
      setIsBrowsingLoading(false);
    }
  };

  const openArtistProfile = useCallback((username: string, opaqueId?: string | null) => {
    const u = username.trim();
    if (!u) return;
    setArtistProfileId(u); // internal id stays the real username — API calls unchanged
    setView('artist_profile');
    const h = safeSeoHandle(u);
    const pid = encodeProfileId(u, opaqueId);
    if (h) navigate(`/artist/${encodeURIComponent(h)}`);
    else if (pid) navigate(`/creator/${encodeURIComponent(pid)}`);
  }, [navigate]);

  openArtistProfileRef.current = openArtistProfile;

  const goToArtistIfKnown = useCallback((artist?: string | null, artistId?: string | null) => {
    if (typeof performance !== 'undefined' && performance.now() < suppressPostPlayerNavUntilRef.current) {
      return;
    }
    const u = (artistId || '').trim();
    if (u && u.toLowerCase() !== 'undefined') {
      openArtistProfile(u);
      return;
    }
    if (!isNavigableArtistName(artist)) return;
    const a = String(artist).trim();
    void (async () => {
      try {
        const hit = await resolveArtistAccount(a);
        if (hit?.username?.trim()) openArtistProfile(hit.username.trim());
      } catch {
        /* no profile — catalog names are not artists */
      }
    })();
  }, [openArtistProfile]);

  goToArtistRef.current = goToArtistIfKnown;

  /** Mobile: open artist only from the full-screen player; sessionStorage reopens the player after back from artist. */
  const goToArtistFromMobileExpandedPlayer = (artist?: string | null) => {
    if (typeof performance !== 'undefined' && performance.now() < suppressPostPlayerNavUntilRef.current) {
      return;
    }
    if (!isNavigableArtistName(artist)) return;
    const a = String(artist).trim();
    void (async () => {
      try {
        const hit = await resolveArtistAccount(a);
        if (hit?.username?.trim()) {
          try {
            sessionStorage.setItem(KHIME_SESSION_REOPEN_MOBILE_PLAYER, '1');
          } catch { /* ignore */ }
          setIsPlayerExpanded(false);
          openArtistProfile(hit.username.trim());
        }
      } catch {
        /* no profile */
      }
    })();
  };

  const closeExpandedPlayer = (e?: React.MouseEvent | React.PointerEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    if (typeof performance !== 'undefined') {
      suppressPostPlayerNavUntilRef.current = performance.now() + 480;
    }
    setIsPlayerExpanded(false);
    setMobileVolumeOpen(false);
  };

  const browseCategory = async (category: string) => {
    setIsBrowsingLoading(true);
    setView('category');
    setSelectedCategory(category);
    try {
      const cacheKey = `category:${category}`;
      if (browserCache.has(cacheKey)) {
        setTracks(browserCache.get(cacheKey).tracks);
      } else {
        const res = await fetch(`/api/browse/category/${encodeURIComponent(category)}`);
        const data = await res.json();
        setTracks(data.tracks);
        browserCache.set(cacheKey, data);
      }
    } catch (err) {
      console.error('Browse category failed:', err);
    } finally {
      setIsBrowsingLoading(false);
    }
  };

  const loadAlbumTracks = async (albumName: string) => {
    setIsBrowsingLoading(true);
    try {
      const cacheKey = `album:${albumName}`;
      if (browserCache.has(cacheKey)) {
        return browserCache.get(cacheKey).tracks;
      } else {
        const res = await fetch(`/api/browse/album/${encodeURIComponent(albumName)}`);
        const data = await res.json();
        browserCache.set(cacheKey, data);
        return data.tracks;
      }
    } catch (err) {
      console.error('Fetch album tracks failed:', err);
      return [];
    } finally {
      setIsBrowsingLoading(false);
    }
  };

  const loadUserPreferences = async () => {
    const owner = sessionUserRef.current;
    if (!owner) return;
    try {
      const res = await fetch('/api/user/preferences', authFetchInit());
      if (sessionUserRef.current !== owner) return;
      if (res.ok) {
        const data = await res.json();
        if (sessionUserRef.current !== owner) return;
        setUserPreferences(data.preferences || { genres: [] });
        if (!isGenrePickerOpenRef.current) {
          setPreferredGenres(data.preferences?.genres || []);
        }
      }
    } catch (err) {
      console.error('Failed to load user preferences:', err);
    }
  };

  const updatePreference = async (updates: any) => {
    const owner = sessionUserRef.current;
    if (!owner) return;
    try {
      const res = await fetch('/api/user/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(updates),
      });
      if (sessionUserRef.current !== owner) return;
      if (res.ok) {
        const data = await res.json();
        if (sessionUserRef.current !== owner) return;
        setUserPreferences(data.preferences);
        if (updates.genres) setPreferredGenres(data.preferences?.genres || []);
      }
    } catch (err) {
      console.error('Failed to update preference:', err);
    }
  };

  const loadNotifications = async () => {
    const owner = sessionUserRef.current;
    if (!owner) return;
    try {
      const res = await fetch('/api/notifications', authFetchInit());
      if (sessionUserRef.current !== owner) return;
      if (res.ok) {
        const data = await res.json();
        if (sessionUserRef.current !== owner) return;
        const notifs = data.notifications || [];
        setNotifications(notifs);
        
        // Use server-side preference if available, fallback to localStorage for legacy or first-time
        let lastReadTime = userPreferences?.lastReadNotificationTime;
        if (lastReadTime === undefined) {
          const legacy = localStorage.getItem(`lastReadNotif_${owner}`);
          lastReadTime = legacy ? parseInt(legacy, 10) : 0;
        }

        const unread = isNotificationsOpenRef.current
          ? 0
          : notifs.filter((n: any) => n.timestamp > lastReadTime).length;
          setUnreadNotifications(unread);
      }
    } catch (err) {
      console.error('Failed to load notifications:', err);
    }
  };

  const loadUserStats = async () => {
    const owner = sessionUserRef.current;
    if (!owner) return;
    setIsStatsLoading(true);
    try {
      const res = await fetch('/api/user/stats', authFetchInit());
      if (sessionUserRef.current !== owner) return;
      if (res.ok) {
        const data = await res.json();
        if (sessionUserRef.current !== owner) return;
        setUserStats(data);
      }
    } catch (err) {
      console.error('Failed to load user stats:', err);
    } finally {
      if (sessionUserRef.current === owner) setIsStatsLoading(false);
    }
  };

  const openPlaylistShareCode = useCallback(async (code: string) => {
    const normalized = code.trim().toUpperCase();
    if (!normalized) return;
    try {
      const res = await fetch(`/api/share/resolve?kind=playlist-code&ref=${encodeURIComponent(normalized)}`);
      if (!res.ok) throw new Error('not found');
      const data = await res.json();
      if (data.scope === 'album') {
        const albumsRes = await fetch('/api/albums/albums');
        const albumsData = await albumsRes.json();
        const found = (albumsData.albums || []).find((p: any) => p.name === data.name);
        if (found) {
          setCurrentPlaylist({
            ...found,
            owner: 'public-album',
            id: found.name,
            cover: found.cover ?? `/api/playlist/cover/public-album/${encodeURIComponent(found.name)}`,
          });
          setView('playlist');
          navigate(`/playlist/public-album/${encodeURIComponent(found.name)}`, { replace: true });
          toast.success(`Opened album: ${found.name}`);
          return;
        }
      }
      if (data.scope === 'user' && data.owner) {
        const resPl = await fetch(`/api/users/${encodeURIComponent(data.owner)}/playlists`);
        const plData = await resPl.json();
        const found = (plData.playlists || []).find(
          (p: any) => p.id === data.playlistId || p.name === data.name || p.id === data.name,
        );
        if (found) {
          setCurrentPlaylist({ ...found, owner: data.owner });
          setView('playlist');
          navigate(`/playlist/${encodeURIComponent(data.owner)}/${encodeURIComponent(found.id || found.name)}`, { replace: true });
          toast.success(`Opened playlist: ${found.name}`);
          return;
        }
      }
      const listRes = await fetch('/api/playlists/playlists');
      const listData = await listRes.json();
      const found = (listData.playlists || []).find((p: any) => p.name === data.name);
      if (found) {
        setCurrentPlaylist({
          ...found,
          owner: 'public',
          id: found.name,
          path: found.path || `Playlists/${found.name}`,
          cover: `/api/playlist/cover/public/${encodeURIComponent(found.name)}`,
        });
        setView('playlist');
        navigate(`/playlist/public/${encodeURIComponent(found.name)}`, { replace: true });
        toast.success(`Opened playlist: ${found.name}`);
        return;
      }
      toast.error('لیست پخش اشتراک‌گذاری شده یافت نشد');
    } catch {
      toast.error('کد اشتراک نامعتبر یا منقضی شده است');
    }
  }, [navigate]);

  useEffect(() => {
    if (isAuthLoading) return;
    const plCode = new URLSearchParams(location.search).get('pl');
    if (plCode) {
      void openPlaylistShareCode(plCode);
      return;
    }
    const path = location.pathname;
    if (path === '/login' || path === '/register') {
      if (user) {
        navigate('/', { replace: true });
      }
      return;
    }
    // -------------------------------------------------------------------------
    // Universal Short Share Link (/s/:ref)
    // -------------------------------------------------------------------------
    if (path.startsWith('/s/')) {
      const restSegs = path.slice('/s/'.length).split('/').filter(Boolean);
      const rawRef = decodeURIComponent(restSegs[0] || '').trim();
      const lyricSubPart = restSegs[1] ? decodeURIComponent(restSegs[1]).trim() : '';
      if (rawRef) {
        fetch(`/api/share/${encodeURIComponent(rawRef)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (!data) {
              toast.error('لینک اشتراک‌گذاری یافت نشد');
              navigate('/', { replace: true });
              return;
            }
            if (data.kind === 'track' && data.track) {
              const canonicalCode = String(data.code || data.track.trackId || rawRef);
              const canonicalSlug = String(data.slug || buildTrackSeoSlug(data.track) || rawRef);
              const canonicalPath = lyricSubPart
                ? `/s/${encodeURIComponent(canonicalCode)}/${encodeURIComponent(lyricSubPart)}`
                : `/s/${encodeURIComponent(canonicalCode)}`;
              setSharedTrack({
                track: data.track,
                slug: canonicalSlug,
                artistUsername: data.artistUsername || null,
                artistStageName: data.artistStageName || null,
                artistsMeta: Array.isArray(data.artistsMeta) ? data.artistsMeta : undefined,
                lyricsSnippet: data.lyricsSnippet || null,
                lyricsText: data.lyricsText || null,
                lyricsKind: data.lyricsKind === 'synced' || data.lyricsKind === 'plain' ? data.lyricsKind : null,
                syncedLines: Array.isArray(data.syncedLines) ? data.syncedLines : null,
                hasLyrics: Boolean(data.hasLyrics),
                relatedTracks: Array.isArray(data.relatedTracks) ? data.relatedTracks : undefined,
              });
              setView('track');
              setCurrentTrack((prev) => prev?.path === data.track.path ? prev : (data.track as Track));
              if (path !== canonicalPath) {
                navigate(`${canonicalPath}${location.search}`, {
                  replace: true,
                  state: { autoPlayTrack: data.track },
                });
              } else {
                const wantAuto = new URLSearchParams(location.search).get('autoplay') === '1';
                if (wantAuto) {
                  void playTrackRef.current(data.track as Track, []);
                }
              }
              return;
            }
            if (data.kind === 'playlist' || data.kind === 'album') {
              const owner = String(
                data.owner || (data.kind === 'album' || data.scope === 'album' ? 'public-album' : 'public'),
              );
              const rawPid = String(data.playlistId || data.name || '');
              const normalizedPid =
                owner === 'public'
                  ? rawPid.replace(/^Playlists\//, '')
                  : owner === 'public-album'
                    ? rawPid.replace(/^Albums\//, '')
                    : rawPid;
              const resolvedTracks = Array.isArray(data.tracks)
                ? data.tracks
                : Array.isArray(data.playlist?.tracks)
                  ? data.playlist.tracks
                  : [];
              const plObj = {
                ...(data.playlist && typeof data.playlist === 'object' ? data.playlist : {}),
                id: normalizedPid || data.code,
                name: String(data.name || data.playlist?.name || normalizedPid || 'پلی‌لیست'),
                owner,
                cover: data.coverUrl || data.playlist?.cover || undefined,
                ...(data.curatorId || data.playlist?.curatorId
                  ? { curatorId: data.curatorId || data.playlist?.curatorId }
                  : {}),
                ...(owner === 'public' ? { path: `Playlists/${normalizedPid}` } : {}),
                ...(owner === 'public-album' ? { path: `Albums/${normalizedPid}` } : {}),
                tracks: resolvedTracks,
                sharedCode: data.code || rawRef,
              } as Playlist & { sharedCode?: string };
              setCurrentPlaylist(plObj);
              setTracks(resolvedTracks as Track[]);
              setView('playlist');
              const wantAuto = new URLSearchParams(location.search).get('autoplay') === '1';
              if (wantAuto && resolvedTracks.length > 0) {
                void playTrackRef.current(resolvedTracks[0] as Track, resolvedTracks.slice(1) as Track[]);
              }
              return;
            }
            if (data.kind === 'artist' && data.username) {
              navigate(`/artist/${encodeURIComponent(String(data.username))}`, { replace: true });
              return;
            }
            if (data.kind === 'namayeh' && data.namayehId) {
              navigate(`/namayeh?v=${encodeURIComponent(String(data.namayehId))}`, { replace: true });
              return;
            }
            navigate('/', { replace: true });
          })
          .catch(() => {
            toast.error('خطا در بارگذاری لینک اشتراک');
            navigate('/', { replace: true });
          });
      }
      return;
    }

    // -------------------------------------------------------------------------
    // Track, Lyrics & Share deep-links (/track/<slug>[/<lyricSlug>], /lyrics/<slug>[/<lyricSlug>], /music/<slug>, /share/track/<ref>)
    // -------------------------------------------------------------------------
    if (
      path.startsWith('/track/') ||
      path.startsWith('/lyrics/') ||
      path.startsWith('/music/') ||
      path.startsWith('/share/track/')
    ) {
      const restSegs = (
        path.startsWith('/share/track/')
          ? path.slice('/share/track/'.length)
          : path.startsWith('/track/')
            ? path.slice('/track/'.length)
            : path.startsWith('/lyrics/')
              ? path.slice('/lyrics/'.length)
              : path.slice('/music/'.length)
      )
        .split('/')
        .filter(Boolean);
      const rawRefPart = restSegs[0] || '';
      const lyricSubPart = restSegs[1] ? decodeURIComponent(restSegs[1]) : '';
      const rawRef = path.startsWith('/share/track/')
        ? rawRefPart
        : decodeURIComponent(rawRefPart).replace(path.startsWith('/lyrics/') ? /-lyrics$/i : /^$/i, '');
      if (rawRef) {
        fetch(`/api/share/resolve?kind=track&ref=${encodeURIComponent(rawRef)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data?.track) {
              const canonicalSlug = String(data.slug || buildTrackSeoSlug(data.track) || rawRef);
              const canonicalCode = String(data.shareCode || data.code || data.track.trackId || canonicalSlug);
              const canonicalPath = lyricSubPart
                ? `/s/${encodeURIComponent(canonicalCode)}/${encodeURIComponent(lyricSubPart)}`
                : `/s/${encodeURIComponent(canonicalCode)}`;
              setSharedTrack({
                track: data.track,
                slug: canonicalSlug,
                artistUsername: data.artistUsername || null,
                artistStageName: data.artistStageName || null,
                artistsMeta: Array.isArray(data.artistsMeta) ? data.artistsMeta : undefined,
                lyricsSnippet: data.lyricsSnippet || null,
                lyricsText: data.lyricsText || null,
                lyricsKind: data.lyricsKind === 'synced' || data.lyricsKind === 'plain' ? data.lyricsKind : null,
                syncedLines: Array.isArray(data.syncedLines) ? data.syncedLines : null,
                hasLyrics: Boolean(data.hasLyrics),
                relatedTracks: Array.isArray(data.relatedTracks) ? data.relatedTracks : undefined,
              });
              setView('track');
              setCurrentTrack((prev) => prev?.path === data.track.path ? prev : (data.track as Track));
              if (path !== canonicalPath) {
                navigate(`${canonicalPath}${location.search}`, {
                  replace: true,
                  state: { autoPlayTrack: data.track },
                });
              } else {
                const wantAuto = new URLSearchParams(location.search).get('autoplay') === '1';
                if (wantAuto) {
                  void playTrackRef.current(data.track, []);
                }
              }
            } else {
              toast.error('قطعه مورد نظر یافت نشد');
              navigate('/', { replace: true });
            }
          })
          .catch(() => {
            toast.error('خطا در بارگذاری لینک اشتراک');
            navigate('/', { replace: true });
          });
      }
      return;
    }
    if (path.startsWith('/share/playlist/')) {
      const parts = path.split('/');
      const scope = parts[3];
      const name = decodeURIComponent(parts[4] || '');
      if (scope && name) {
        const url = scope === 'album' ? '/api/albums/albums' : '/api/playlists/playlists';
        const key = scope === 'album' ? 'albums' : 'playlists';
        fetch(url).then((r) => r.json()).then((data) => {
          const list = (data && data[key]) || [];
          const found = list.find((p: any) => p.name === name || p.id === name);
          if (found) {
            const owner = scope === 'album' ? 'public-album' : 'public';
            const cover = scope === 'album'
              ? (found.cover || `/api/playlist/cover/public-album/${encodeURIComponent(found.name)}`)
              : `/api/playlist/cover/public/${encodeURIComponent(found.name)}`;
            setCurrentPlaylist({ ...found, owner, id: found.name, cover });
            setView('playlist');
            navigate(`/playlist/${owner}/${encodeURIComponent(found.name)}`, { replace: true });
          } else {
            toast.error('لیست پخش اشتراک‌گذاری شده یافت نشد');
            navigate('/', { replace: true });
          }
        }).catch(() => {
          toast.error('خطا در بارگذاری لیست پخش اشتراک‌گذاری شده');
          navigate('/', { replace: true });
        });
      }
      return;
    }

    if (path.startsWith('/album/')) {
      const albumName = decodeURIComponent(path.slice('/album/'.length).split('/')[0] || '').trim();
      if (albumName) {
        navigate(`/playlist/public-album/${encodeURIComponent(albumName)}`, { replace: true });
      }
      return;
    }

    if (path.startsWith('/playlist/')) {
      return;
    }

    if (path === '/telpat' || path === '/jam') {
      setView('jam');
      return;
    }

    if (isKhimeHomePath(path)) {
      setView('home');
      setSelectedUser(null);
    } else if (path === '/search') {
      setView('search');
    } else if (path === '/offline') {
      setView('offline');
    } else if (path === '/favorites') {
      if (!user) {
        toast.message('برای مشاهده نواهای پسندیده وارد حساب خود شوید.');
        setIsAuthModalOpen(true);
        navigate('/', { replace: true });
        return;
      }
      setView('favorites');
    } else if (path === '/stats') {
      if (!user) {
        toast.message('برای مشاهده آمار وارد حساب خود شوید.');
        setIsAuthModalOpen(true);
        navigate('/', { replace: true });
        return;
      }
      setView('stats');
    } else if (path === '/explore' || path === '/genres') {
      setActiveExploreSection('all');
      setView('genres_list');
    } else if (path === '/public-library') {
      navigate('/');
    } else if (path === '/profile') {
      if (!user) {
        toast.message('برای مشاهده پروفایل وارد حساب خود شوید.');
        setIsAuthModalOpen(true);
        navigate('/', { replace: true });
        return;
      }
      setView('profile');
    } else if (path === '/trust' || path === '/eitaa/trust') {
      setView('trust');
    } else if (path === '/namayeh' || path === '/reels') {
      setView('namayeh');
    } else if (path.startsWith('/namayeh/')) {
      const itemId = decodeURIComponent(path.split('/namayeh/')[1] || '');
      if (itemId) {
        setNamayehStartItemId(itemId);
        setView('namayeh');
        navigate('/namayeh', { replace: true });
      }
    } else if (path.startsWith('/creator/')) {
      const raw = pathnameRouteParam(path, '/creator/');
      const u = decodeProfileId(raw);
      if (u) {
        setArtistProfileId(u);
        setView('artist_profile');
        const h = safeSeoHandle(u);
        if (h) {
          navigate(`/artist/${encodeURIComponent(h)}`, { replace: true });
        } else if (!isEncodedProfileId(raw)) {
          navigate('/', { replace: true });
        }
      } else {
        setView('home');
        navigate('/', { replace: true });
      }
    } else if (path.startsWith('/genre/')) {
      const g = pathnameRouteParam(path, '/genre/');
      if (g) browseGenre(g);
    } else if (path.startsWith('/artist/')) {
      const a = pathnameRouteParam(path, '/artist/');
      if (isNavigableArtistName(a)) {
        void resolveArtistAccount(a).then((hit) => {
          const u = hit?.username?.trim();
          if (u) {
            setArtistProfileId(u);
            setView('artist_profile');
            const h = safeSeoHandle(u);
            const pid = encodeProfileId(u, hit?.id);
            const expected = h ? `/artist/${encodeURIComponent(h)}` : pid ? `/creator/${encodeURIComponent(pid)}` : '';
            if (expected && path !== expected) navigate(expected, { replace: true });
          } else {
            void browseArtist(a, { syncFromUrl: true });
          }
        });
      }
    } else if (path.startsWith('/category/')) {
      const c = pathnameRouteParam(path, '/category/');
      if (c) browseCategory(c);
    } else if (path.startsWith('/u/') || path.startsWith('/user/')) {
      const rawUserParam = decodeURIComponent(
        path.startsWith('/u/')
          ? (path.slice('/u/'.length).split('/')[0] || '')
          : (path.split('/')[2] || ''),
      );
      const username = path.startsWith('/user/') ? decodeProfileId(rawUserParam) : decodeProfileId(rawUserParam);
      if (username) {
        setView('user');
        const h = safeSeoHandle(username);
        if (path.startsWith('/user/') && h) {
          navigate(`/u/${encodeURIComponent(h)}`, { replace: true });
        }
        const foundUser = allUsers.find((u) => u.username === username);
        if (foundUser) setSelectedUser(foundUser);
        else setSelectedUser({ username, displayName: safeSeoHandle(username) || username } as User);
        void fetchUserByUsername(username)
          .then((u) => setSelectedUser((prev) => (prev ? { ...prev, ...u } : (u as User))))
          .catch(() => {
            if (!foundUser) {
              setSelectedUser(null);
              setView('home');
              navigate('/', { replace: true });
            }
          });
      }
    }
  }, [location.pathname, location.search, user, isAuthLoading, navigate, openPlaylistShareCode, allUsers]);

  // Resolves a short /playlist/pl-xxxx code → { owner, id } once, so the deep-link effect
  // can open the playlist WITHOUT redirecting (the short URL stays in the address bar).
  const [shortResolved, setShortResolved] = useState<{ code: string; owner: string; id: string } | null>(null);

  // Resolve /playlist/... deep links (re-runs when library lists load).
  useEffect(() => {
    if (isAuthLoading) return;
    const path = location.pathname;
    if (!path.startsWith('/playlist/')) return;

    const parts = path.split('/');

    // Derive (owner, playlistId) from either the canonical /playlist/<owner>/<id> form or
    // the short /playlist/pl-xxxx form. Short codes are resolved on the server (they never
    // expose the owner's username) and the short URL is KEPT — no redirect to canonical.
    let owner: string;
    let playlistId: string;
    if (parts.length === 3 && /^pl-/.test(parts[2] || '')) {
      const code = parts[2];
      if (shortResolved && shortResolved.code === code) {
        owner = shortResolved.owner;
        playlistId = shortResolved.id;
      } else {
        let cancelled = false;
        void (async () => {
          try {
            const r = await fetch(`/api/playlist/resolve/${encodeURIComponent(code)}`);
            if (!r.ok) return;
            const d = await r.json();
            if (!cancelled && d?.owner && d?.id) {
              setShortResolved({ code, owner: String(d.owner), id: String(d.id) });
            }
          } catch {
            /* ignore — leaves the view unchanged */
          }
        })();
        return () => { cancelled = true; };
      }
    } else {
      // Canonical form: parts = ['', 'playlist', owner, id].
      owner = parts[2];
      playlistId = decodeURIComponent(parts[3] || '');
    }
    if (!owner || !playlistId) return;

    setView('playlist');

    const applyPlaylistRoute = (next: Playlist) => {
      setCurrentPlaylist(next);
      if (Array.isArray(next.tracks) && next.tracks.length > 0) {
        setTracks(next.tracks as Track[]);
      }
      setView('playlist');
    };

    if (owner === NEW_RELEASES_PLAYLIST_OWNER && playlistId === NEW_RELEASES_PLAYLIST_ID) {
      void (async () => {
        try {
          const res = await fetch('/api/browse/latest-uploads?limit=50', { cache: 'no-store' });
          if (!res.ok) return;
          const data = await res.json();
          applyPlaylistRoute({
            id: NEW_RELEASES_PLAYLIST_ID,
            name: NEW_RELEASES_PLAYLIST_NAME,
            owner: NEW_RELEASES_PLAYLIST_OWNER,
            isNewReleasesSystem: true,
            isSystemPlaylist: true,
            sortable: true,
            deletable: false,
            tracks: Array.isArray(data.tracks) ? data.tracks : [],
            cover: null,
          } as Playlist);
        } catch {
          /* ignore */
        }
      })();
      return;
    }

    const openSyntheticFromApi = async () => {
      if (owner === 'khime-taste' || owner === 'khime-prefs') {
        const res = await fetch('/api/suggestions/foryou', authFetchInit());
        if (!res.ok) return;
        const data = await res.json();
        const p = data.playlist;
        if (!p) return;
        applyPlaylistRoute({
          id: p.id,
          kind: p.kind || (owner === 'khime-taste' ? 'taste' : 'preferences'),
          name: suggestionDisplayName(p.kind || (owner === 'khime-taste' ? 'taste' : 'preferences'), p.name),
          owner,
          cover: p.coverPath ? `/api/cover?file=${encodeURIComponent(p.coverPath)}` : undefined,
          coverMosaic: p.coverMosaic,
          tracks: p.tracks,
        } as Playlist);
        return;
      }
      if (owner === 'khime-daily') {
        const res = await fetch('/api/suggestions/daily', { credentials: 'include', cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const match = (data.playlists || []).find(
          (p: DailyPlaylist) =>
            p.id === playlistId ||
            p.curatorId === playlistId ||
            String(p.id || '').endsWith(`:${playlistId}`),
        );
        if (!match) return;
        applyPlaylistRoute({
          id: match.id,
          kind: 'daily',
          curatorId: match.curatorId,
          catalogRef: match.curatorId ? curatedDailyRef(match.curatorId) : undefined,
          source: match.curatorId ? 'curated-daily' : undefined,
          name: suggestionDisplayName('daily', match.name),
          owner: 'khime-daily',
          cover: match.coverPath ? `/api/cover?file=${encodeURIComponent(match.coverPath)}` : undefined,
          coverMosaic: match.coverMosaic,
          tracks: match.tracks,
        } as Playlist);
      }
    };

    const fromSaved = favoritePlaylists.find((fp) => {
      const e = enrichSavedLibraryPlaylist(fp as Record<string, unknown>) as Playlist;
      return (
        e.curatorId === playlistId ||
        e.id === playlistId ||
        e.name === playlistId ||
        (e.path && (e.path === playlistId || e.path.endsWith(`/${playlistId}`)))
      );
    });
    if (fromSaved) {
      applyPlaylistRoute(enrichSavedLibraryPlaylist(fromSaved as Record<string, unknown>) as Playlist);
      return;
    }

    if (owner === 'khime-daily' || owner === 'khime-taste' || owner === 'khime-prefs') {
      const curated = favoritePlaylists.find((fp) => {
        const e = enrichSavedLibraryPlaylist(fp as Record<string, unknown>) as Playlist;
        return (
          e.curatorId === playlistId ||
          parseCuratorIdFromCatalogRef(String(e.catalogRef || '')) === playlistId
        );
      });
      if (curated) {
        applyPlaylistRoute(enrichSavedLibraryPlaylist(curated as Record<string, unknown>) as Playlist);
        return;
      }
      void openSyntheticFromApi();
      return;
    }

    if (owner === 'khime') {
      const legacyCurated = favoritePlaylists.find((fp) => {
        const e = enrichSavedLibraryPlaylist(fp as Record<string, unknown>) as Playlist;
        return e.name === playlistId || e.id === playlistId;
      });
      if (legacyCurated) {
        applyPlaylistRoute(enrichSavedLibraryPlaylist(legacyCurated as Record<string, unknown>) as Playlist);
        return;
      }
    }

    if (owner === 'public') {
      const p = publicPlaylists.find((pl) => pl.name === playlistId || pl.id === playlistId);
      const base = p || { name: playlistId, path: `Playlists/${playlistId}`, owner: 'public' as const };
      applyPlaylistRoute(enrichSavedLibraryPlaylist(base as Record<string, unknown>) as Playlist);
      if (!p) {
        fetch('/api/playlists/playlists')
          .then((res) => res.json())
          .then((data) => {
            const found = data.playlists?.find((x: { name?: string; id?: string }) => x.name === playlistId || x.id === playlistId);
            if (found) {
              applyPlaylistRoute(
                enrichSavedLibraryPlaylist({ ...found, owner: 'public' } as Record<string, unknown>) as Playlist,
              );
            }
          })
          .catch(() => undefined);
      }
    } else if (owner === 'public-album') {
      const a = publicAlbums.find((al) => al.name === playlistId || al.id === playlistId);
      const base = a || { name: playlistId, path: `Albums/${playlistId}`, owner: 'public-album' as const };
      applyPlaylistRoute(enrichSavedLibraryPlaylist(base as Record<string, unknown>) as Playlist);
      if (!a) {
        fetch('/api/albums/albums')
          .then((res) => res.json())
          .then((data) => {
            const found = data.albums?.find((x: { name?: string; id?: string }) => x.name === playlistId || x.id === playlistId);
            if (found) {
              applyPlaylistRoute(
                enrichSavedLibraryPlaylist({ ...found, owner: 'public-album' } as Record<string, unknown>) as Playlist,
              );
            }
          })
          .catch(() => undefined);
      }
    } else if (owner === user?.username) {
      const p = userPlaylists.find((p) => p.id === playlistId || p.name === playlistId);
      if (p) {
        applyPlaylistRoute(p);
      } else {
        fetch('/api/user/playlists', authFetchInit({
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' },
        })).then((res) => res.json()).then((data) => {
          const found = data.playlists?.find((p: { id?: string; name?: string }) => p.id === playlistId || p.name === playlistId);
          if (found) applyPlaylistRoute(found);
        });
      }
    } else {
      fetch(`/api/users/${owner}/playlists`).then((res) => res.json()).then((data) => {
        const p = data.playlists?.find((p: { id?: string; name?: string }) => p.id === playlistId || p.name === playlistId);
        if (p) applyPlaylistRoute(p);
      });
    }
  }, [location.pathname, user, isAuthLoading, userPlaylists, publicPlaylists, publicAlbums, favoritePlaylists, shortResolved]);

  // Keep the address bar short: once a shareable playlist is open at its canonical
  // /playlist/<owner>/<id> URL, mint (or reuse) a pl-xxxx code and replace the URL with it.
  // Per-session cache avoids re-minting the same playlist; pre-seeding shortResolved means
  // the deep-link effect doesn't refetch the resolution after we navigate.
  const shortLinkCacheRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (!user || isAuthLoading) return;
    if (view !== 'playlist' || !currentPlaylist) return;
    const path = location.pathname;
    if (!path.startsWith('/playlist/')) return;
    const parts = path.split('/');
    if (parts.length === 3 && /^pl-/.test(parts[2] || '')) return; // already short
    if (!isShareablePlaylist(currentPlaylist)) return; // per-user/system lists keep canonical

    const owner = String((currentPlaylist as { owner?: string }).owner || 'public');
    const stableId = String(
      (currentPlaylist as { curatorId?: string }).curatorId || currentPlaylist.id || currentPlaylist.name || '',
    );
    if (!owner || !stableId) return;
    const key = `${owner}|${stableId}`;

    const applyShort = (code: string) => {
      shortLinkCacheRef.current.set(key, code);
      setShortResolved({ code, owner, id: stableId });
      navigate(`/playlist/${code}`, { replace: true });
    };

    const cached = shortLinkCacheRef.current.get(key);
    if (cached) { applyShort(cached); return; }

    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch('/api/playlist/short-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ owner, id: stableId }),
        });
        if (!r.ok) return;
        const d = await r.json();
        if (!cancelled && d?.shortId) applyShort(d.shortId);
      } catch {
        /* ignore — leaves the canonical URL */
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, currentPlaylist, location.pathname, user, isAuthLoading, navigate]);

  const khimePathPrevRef = useRef('');
  useEffect(() => {
    const p = location.pathname;
    const prev = khimePathPrevRef.current;
    khimePathPrevRef.current = p;
    if (prev.startsWith('/artist/') && !p.startsWith('/artist/')) {
      try {
        if (sessionStorage.getItem(KHIME_SESSION_REOPEN_MOBILE_PLAYER) === '1') {
          sessionStorage.removeItem(KHIME_SESSION_REOPEN_MOBILE_PLAYER);
          if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
            setIsPlayerExpanded(true);
          }
        }
      } catch {
        /* ignore */
      }
    }
  }, [location.pathname]);

  useLayoutEffect(() => {
    const prev = prevViewRef.current;
    if (prev === 'home' && view !== 'home') {
      const el = mainScrollRef.current;
      if (el) homeScrollPosRef.current = el.scrollTop;
    }
    if (view === 'home' && prev !== 'home') {
      const el = mainScrollRef.current;
      const saved = homeScrollPosRef.current;
      if (el && saved > 0) {
        el.scrollTop = saved;
        requestAnimationFrame(() => {
          if (mainScrollRef.current) mainScrollRef.current.scrollTop = saved;
        });
      }
    } else if (view !== 'home') {
      // Opening a playlist/album/artist/etc. (or switching to another one) must start at
      // the top — otherwise the container keeps the previous view's scroll offset and the
      // page appears to open "from the middle".
      const el = mainScrollRef.current;
      if (el) {
        el.scrollTop = 0;
        requestAnimationFrame(() => { if (mainScrollRef.current) mainScrollRef.current.scrollTop = 0; });
      }
    }
    prevViewRef.current = view;
  }, [view, currentPlaylist?.id]);

  const loadAdminUsers = async () => {
    const owner = sessionUserRef.current;
    if (!owner) return;
    try {
      const res = await fetch('/api/admin/users', authFetchInit());
      if (sessionUserRef.current !== owner) return;
      const data = await res.json();
      if (sessionUserRef.current !== owner) return;
      setAdminUsers(data.users || []);
    } catch (err) {
      console.error('Failed to load admin users:', err);
    }
  };

  useEffect(() => {
    if (view !== 'playlist' || !currentPlaylist) {
      setPlaylistShellLoading(false);
      return;
    }

    playlistAnchorRef.current = null;
    const gen = ++playlistLoadGenRef.current;
    const pl = currentPlaylist;
    const me = user?.username ?? null;
    const cacheKey = buildPlaylistTracksCacheKey(pl);

    const synthOwners = new Set(['khime-daily', 'khime-taste', 'khime-prefs', 'khime-system']);
    const hasEmbedded = Array.isArray(pl.tracks) && pl.tracks.length > 0;
    const ownerIsMe = Boolean(me) && pl.owner === me;
    const synthEmbedded = Boolean(pl.owner && synthOwners.has(String(pl.owner)));
    const fromShareLink = Boolean((pl as { sharedCode?: string }).sharedCode);
    const canUseEmbeddedTracks = hasEmbedded && (ownerIsMe || synthEmbedded || fromShareLink);

    const warmTracks = (list: Track[]) => {
      preloadPlaylistTracks(list.slice(0, 3).map((t) => t.path));
    };

    if (canUseEmbeddedTracks) {
      const embedded = pl.tracks as Track[];
      setCachedPlaylistTracks(cacheKey, embedded);
      setTracks(embedded);
      warmTracks(embedded);
      setPlaylistShellLoading(false);
      return;
    }

    const cached = getCachedPlaylistTracks(cacheKey);
    if (cached) {
      setTracks(cached as Track[]);
      warmTracks(cached as Track[]);
      setPlaylistShellLoading(false);
      return;
    }

    setPlaylistShellLoading(true);
    setTracks([]);

    const apply = (list: Track[]) => {
      if (playlistLoadGenRef.current !== gen) return;
      setCachedPlaylistTracks(cacheKey, list);
      setTracks(list);
      warmTracks(list);
    };
    const done = () => {
      if (playlistLoadGenRef.current === gen) setPlaylistShellLoading(false);
    };

    void (async () => {
      try {
        let list: Track[] = [];
        const enriched = enrichSavedLibraryPlaylist(pl as Record<string, unknown>) as Playlist;
        const cref = String(enriched.catalogRef || pl.catalogRef || '');

        if (synthEmbedded && !hasEmbedded) {
          const o = String(pl.owner || '');
          if (o === 'khime-taste' || o === 'khime-prefs') {
            const res = await fetch('/api/suggestions/foryou', authFetchInit());
            if (playlistLoadGenRef.current !== gen) return;
            if (res.ok) {
              const data = await res.json();
              list = Array.isArray(data.playlist?.tracks) ? data.playlist.tracks : [];
            }
          } else {
            if (sessionUserRef.current) {
              try {
                const res = await fetch(
                  `/api/user/library-playlist?catalogRef=${encodeURIComponent(cref)}`,
                  authFetchInit(),
                );
                if (playlistLoadGenRef.current !== gen) return;
                if (res.ok) {
                  const data = await res.json();
                  list = Array.isArray(data.playlist?.tracks) ? data.playlist.tracks : [];
                }
              } catch {
                /* fall through to daily */
              }
            }
            if (list.length === 0) {
              const curId =
                enriched.curatorId ||
                parseCuratorIdFromCatalogRef(cref) ||
                curatorIdFromDailyPayloadId(String(enriched.id || ''));
              const dailyRes = await fetch('/api/suggestions/daily', {
                credentials: 'include',
                cache: 'no-store',
              });
              if (playlistLoadGenRef.current !== gen) return;
              if (dailyRes.ok) {
                const daily = await dailyRes.json();
                const match = (daily.playlists || []).find(
                  (p: { curatorId?: string; id?: string }) =>
                    (curId && p.curatorId === curId) ||
                    p.id === enriched.id ||
                    (curId && String(p.id || '').endsWith(`:${curId}`)),
                );
                list = Array.isArray(match?.tracks) ? match.tracks : [];
              }
            }
          }
          apply(list);
          return;
        }

        const loadCuratedDailyTracks = async (): Promise<Track[]> => {
          if (!cref.startsWith(CURATED_DAILY_PREFIX) && enriched.source !== 'curated-daily') return [];
          if (sessionUserRef.current) {
            try {
              const res = await fetch(
                `/api/user/library-playlist?catalogRef=${encodeURIComponent(cref)}`,
                authFetchInit(),
              );
              if (playlistLoadGenRef.current !== gen) return [];
              if (res.ok) {
                const data = await res.json();
                const resolvedTracks = Array.isArray(data.playlist?.tracks) ? data.playlist.tracks : [];
                if (resolvedTracks.length > 0) return resolvedTracks;
              }
            } catch (err) {
              console.error('library-playlist curated resolve failed:', err);
            }
          }
          const curId =
            enriched.curatorId || parseCuratorIdFromCatalogRef(cref) || curatorIdFromDailyPayloadId(String(enriched.id || ''));
          if (!curId) return [];
          try {
            const dailyRes = await fetch('/api/suggestions/daily', {
              credentials: 'include',
              cache: 'no-store',
            });
            if (playlistLoadGenRef.current !== gen) return [];
            if (!dailyRes.ok) return [];
            const daily = await dailyRes.json();
            const match = (daily.playlists || []).find(
              (p: { curatorId?: string; id?: string }) =>
                p.curatorId === curId || String(p.id || '').endsWith(`:${curId}`),
            );
            return Array.isArray(match?.tracks) ? match.tracks : [];
          } catch (err) {
            console.error('daily suggestions fallback failed:', err);
            return [];
          }
        };

        const loadPublicPlaylistTracks = async (folderName: string): Promise<Track[]> =>
          fetchPlaylistTracksCached<Track[]>(`public-pl:${folderName}`, async () => {
            const res = await fetch(
              `/api/playlists/tracks?playlist=${encodeURIComponent(folderName)}`,
              { cache: 'no-store' },
            );
            if (playlistLoadGenRef.current !== gen) return [];
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            return (data.tracks || []) as Track[];
          });

        const loadPublicAlbumTracks = async (albumName: string): Promise<Track[]> =>
          fetchPlaylistTracksCached<Track[]>(`public-al:${albumName}`, async () => {
            const res = await fetch(`/api/albums/tracks?album=${encodeURIComponent(albumName)}`, {
              cache: 'no-store',
            });
            if (playlistLoadGenRef.current !== gen) return [];
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            return (data.tracks || []) as Track[];
          });

        if (cref.startsWith(CURATED_DAILY_PREFIX) || enriched.source === 'curated-daily') {
          list = await loadCuratedDailyTracks();
        } else if (cref.startsWith(PUBLIC_PLAYLIST_PREFIX) || enriched.path?.startsWith('Playlists/')) {
          const name = cref.startsWith(PUBLIC_PLAYLIST_PREFIX)
            ? cref.slice(PUBLIC_PLAYLIST_PREFIX.length).replace(/^Playlists\//, '')
            : enriched.path!.split('/')[1];
          list = await loadPublicPlaylistTracks(name);
        } else if (cref.startsWith(PUBLIC_ALBUM_PREFIX) || enriched.path?.startsWith('Albums/')) {
          const name = cref.startsWith(PUBLIC_ALBUM_PREFIX)
            ? cref.slice(PUBLIC_ALBUM_PREFIX.length).replace(/^Albums\//, '')
            : enriched.path!.split('/')[1];
          list = await loadPublicAlbumTracks(name);
        } else if (cref && sessionUserRef.current) {
          try {
            const res = await fetch(
              `/api/user/library-playlist?catalogRef=${encodeURIComponent(cref)}`,
              authFetchInit(),
            );
            if (playlistLoadGenRef.current !== gen) return;
            if (res.ok) {
              const data = await res.json();
              list = Array.isArray(data.playlist?.tracks) ? data.playlist.tracks : [];
            }
          } catch (err) {
            console.error('library-playlist resolve failed:', err);
          }
        } else if (enriched.path?.startsWith('Playlists/')) {
          list = await loadPublicPlaylistTracks(enriched.path.split('/')[1]);
        } else if (enriched.path?.startsWith('Albums/')) {
          list = await loadPublicAlbumTracks(enriched.path.split('/')[1]);
        } else if (enriched.owner === 'public') {
          list = await loadPublicPlaylistTracks(String(enriched.name || enriched.id || ''));
        } else if (enriched.owner === 'public-album') {
          list = await loadPublicAlbumTracks(String(enriched.name || enriched.id || ''));
        } else if (
          pl.owner === NEW_RELEASES_PLAYLIST_OWNER ||
          isNewReleasesSystemPlaylist(pl as Record<string, unknown>)
        ) {
          const res = await fetch('/api/browse/latest-uploads?limit=50', { cache: 'no-store' });
          if (playlistLoadGenRef.current !== gen) return;
          if (!res.ok) throw new Error(String(res.status));
          const data = await res.json();
          list = Array.isArray(data.tracks) ? data.tracks : [];
        } else if (me && pl.owner === me) {
          const id = pl.id || pl.name;
          if (!id) {
            list = [];
          } else {
            const res = await fetch(`/api/user/playlists/${encodeURIComponent(String(id))}/tracks`, authFetchInit());
            if (playlistLoadGenRef.current !== gen) return;
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            list = data.tracks || [];
          }
        } else if (pl.owner) {
          const res = await fetch(`/api/users/${encodeURIComponent(pl.owner)}/playlists`, { cache: 'no-store' });
          if (!res.ok) throw new Error(String(res.status));
          const data = await res.json();
          const found = (data.playlists || []).find(
            (x: any) => x.id === pl.id || x.name === pl.id || x.name === pl.name
          );
          list = found?.tracks || [];
        }

        apply(list);
      } catch (err) {
        console.error('Failed to load playlist tracks:', err);
        apply([]);
      } finally {
        done();
      }
    })();
  }, [view, currentPlaylist, user?.username, catalogRefreshNonce]);

  // Liked Songs: playlist context is favorites only (queue still wins in nextTrack).
  useEffect(() => {
    if (view !== 'favorites') return;
    playlistAnchorRef.current = null;
    setTracks(favorites);
  }, [view, favorites]);

  const checkAuth = useCallback(async () => {
    try {
      const hasToken = Boolean(getStoredAccessToken());
      const res = await fetch(
        hasToken ? '/api/auth/me' : '/api/auth/session?issueToken=1',
        authFetchInit(),
      );
      if (res.ok) {
        const data = await res.json();
        if (data.accessToken) setStoredAccessToken(data.accessToken);
        const profile = data.user;
        if (profile?.username) {
          setUser(profile);
          writeCachedUser(profile);
        } else if (data.authenticated === false) {
          clearStoredAccessToken();
          setUser(null);
          writeCachedUser(null);
        }
      } else if (res.status === 401 || res.status === 403) {
        clearStoredAccessToken();
        setUser(null);
        writeCachedUser(null);
      }
    } catch (err) {
      console.error('Auth check failed:', err);
      setUser((prev) => prev ?? readCachedUser());
    } finally {
      setIsAuthLoading(false);
    }
  }, []);

  const lastAuthRefreshRef = useRef(0);

  useEffect(() => {
    void checkAuth();
  }, [checkAuth]);

  // Re-sync Khime profile once EitaaShell finishes HMAC preload authentication or onboarding edits.
  useEffect(() => {
    if (eitaa.isEitaaMode && eitaa.authStatus === 'authenticated') {
      void checkAuth();
    }
  }, [checkAuth, eitaa.authStatus, eitaa.isEitaaMode]);

  useEffect(() => {
    if (!eitaa.isEitaaMode) return;
    const onEitaaProfileUpdated = () => {
      void checkAuth();
    };
    window.addEventListener('khime:eitaa-profile-updated', onEitaaProfileUpdated);
    return () => {
      window.removeEventListener('khime:eitaa-profile-updated', onEitaaProfileUpdated);
    };
  }, [checkAuth, eitaa.isEitaaMode]);

  useEffect(() => {
    const localIds = listLocalOfflineTracks().map((x) => x.trackId);
    if (!user?.username) {
      setOfflineSaved(localIds);
      return;
    }
    let cancelled = false;
    void fetchOfflineTrackIds()
      .then((ids) => {
        if (!cancelled) {
          const merged = Array.from(new Set([...localIds, ...ids]));
          setOfflineSaved(merged);
        }
      })
      .catch(() => {
        if (!cancelled) setOfflineSaved(localIds);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.username]);

  useEffect(() => {
    if (!user?.username) return;
    preparePushAlerts();
  }, [user?.username]);

  useEffect(() => {
    const refreshSession = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastAuthRefreshRef.current < 45_000) return;
      lastAuthRefreshRef.current = now;
      void checkAuth();
    };
    document.addEventListener('visibilitychange', refreshSession);
    window.addEventListener('focus', refreshSession);
    return () => {
      document.removeEventListener('visibilitychange', refreshSession);
      window.removeEventListener('focus', refreshSession);
    };
  }, [checkAuth]);

  useEffect(() => {
    if (!user?.username) return;
    const keepAlive = () => {
      const playing = !!(isPlaying && currentTrack);
      void fetch('/api/auth/session', authFetchInit());
      void fetch('/api/analytics/heartbeat', {
        ...authFetchInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            device: 'web',
            isPlaying: playing,
            trackPath: currentTrack?.path || null,
            trackTitle: currentTrack?.title || currentTrack?.name || null,
            trackArtist: currentTrack?.artist || null,
            progress: audioRef.current?.currentTime ?? null,
          }),
        }),
      }).catch(() => undefined);
    };
    keepAlive();
    const id = window.setInterval(keepAlive, 2 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [user?.username, isPlaying, currentTrack]);

  const loadPublicPlaylists = async () => {
    try {
      const res = await fetch('/api/playlists/playlists', { cache: 'no-store' });
      const data = await res.json();
      const playlists = (data.playlists || []).map((p: any) => {
        if (p.id === 'latest-new-uploads') {
          return {
            ...p,
            owner: 'khime-system',
            id: 'latest-new-uploads',
            name: NEW_RELEASES_PLAYLIST_NAME,
            isNewReleasesSystem: true,
            isSystemPlaylist: true,
            catalogRef: 'khime-system:latest-new-uploads',
            cover: p.cover || null,
          };
        }
        const path = p.path || `Playlists/${p.name}`;
        return {
          ...p,
          path,
          owner: 'public',
          id: p.id || p.name,
          catalogRef: `khime-public:${path}`,
          cover: p.cover || `/api/playlist/cover/public/${encodeURIComponent(p.name)}`,
          showOnHome: p.showOnHome !== false,
        };
      });
      setPublicPlaylists(playlists);
    } catch (err) {
      console.error('Failed to load public playlists:', err);
    }
  };

  const loadCommunityPlaylists = async () => {
    try {
      const res = await fetch('/api/public/community-playlists?limit=16', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.playlists)) {
        setCommunityPlaylists(data.playlists);
      }
    } catch {
      /* optional discovery shelf */
    }
  };

  const loadPublicAlbums = async () => {
    try {
      const res = await fetch('/api/albums/albums');
      const data = await res.json();
      const albums = (data.albums || []).map((a: any) => ({
        ...a,
        owner: 'public-album',
        id: a.name,
        cover: a.cover ?? null,
      }));
      setPublicAlbums(albums);
    } catch (err) {
      console.error('Failed to load public albums:', err);
    }
  };

  // For You + daily picks: server reads each account from the DB (session cookie).
  // Client clears suggestion state on account switch so lists never bleed across users.
  const loadForYouPlaylist = useCallback(async () => {
    const owner = sessionUserRef.current;
    if (forYouLoadingRef.current) return;

    const showLoader = !forYouRef.current;
    if (showLoader) {
      setForYouLoading(true);
    }
    forYouLoadingRef.current = true;

    try {
      const genres = owner ? preferredGenresRef.current : [];

      const applyForYouPayload = (payload: {
        date?: string;
        type?: string;
        playlist?: DailyPlaylist | null;
        message?: string;
        missing?: ForYouResponse['missing'];
      }) => {
        if (sessionUserRef.current !== owner) return false;
        if (payload.playlist?.tracks?.length) {
          const nextVal: ForYouResponse = {
            date: payload.date || '',
            type: (payload.type === 'preferences' ? 'preferences' : 'history') as ForYouResponse['type'],
            playlist: payload.playlist,
          };
          forYouRef.current = nextVal;
          setForYou(nextVal);
          return true;
        }
        return false;
      };

      const fetchByPreferences = async () => {
        const prefsRes = await fetch('/api/suggestions/by-preferences', authFetchInit());
        if (sessionUserRef.current !== owner) return false;
        if (!prefsRes.ok) return false;
        const prefs = await prefsRes.json();
        const pl = prefs.playlist;
        if (!pl?.tracks?.length) return false;
        return applyForYouPayload({
          date: prefs.date,
          type: 'preferences',
          playlist: {
            ...pl,
            kind: 'preferences',
            trackCount: pl.trackCount ?? pl.tracks.length,
          },
        });
      };

      const fetchMyTaste = async () => {
        const tasteRes = await fetch('/api/suggestions/my-taste', authFetchInit());
        if (sessionUserRef.current !== owner) return false;
        if (!tasteRes.ok) return false;
        const taste = await tasteRes.json();
        const pl = taste.playlist;
        if (!pl?.tracks?.length) return false;
        return applyForYouPayload({
          date: taste.date,
          type: 'history',
          playlist: {
            ...pl,
            kind: 'taste',
            trackCount: pl.trackCount ?? pl.tracks.length,
          },
        });
      };

      // Guests: go straight to behavior-personalized /api/suggestions/foryou
      if (!owner) {
        const guestRes = await fetch('/api/suggestions/foryou', withGuestHeader(authFetchInit()));
        if (sessionUserRef.current !== owner) return;
        if (guestRes.ok) {
          const guestData = await guestRes.json();
          if (applyForYouPayload(guestData)) return;
        }
        const dailyRes = await fetch('/api/suggestions/daily', withGuestHeader(authFetchInit()));
        if (sessionUserRef.current !== owner) return;
        if (dailyRes.ok) {
          const daily = await dailyRes.json();
          const first = (daily.playlists || []).find((p: DailyPlaylist) => p?.tracks?.length);
          if (first && applyForYouPayload({ date: daily.date, type: 'history', playlist: first })) return;
        }
        return;
      }

      // Accounts with saved genres: build from preferences first (how it worked before unified foryou).
      if (genres.length > 0) {
        if (await fetchByPreferences()) return;
      }

      const res = await fetch('/api/suggestions/foryou', withGuestHeader(authFetchInit()));
      if (sessionUserRef.current !== owner) return;
      let foryouData: ForYouResponse | null = null;
      if (res.ok) {
        foryouData = await res.json();
        if (applyForYouPayload(foryouData)) return;
        if (foryouData.type !== 'onboarding') {
          forYouRef.current = foryouData;
          setForYou(foryouData);
          return;
        }
      }

      if (await fetchByPreferences()) return;
      if (await fetchMyTaste()) return;

      const dailyRes = await fetch('/api/suggestions/daily', withGuestHeader(authFetchInit()));
      if (sessionUserRef.current !== owner) return;
      if (dailyRes.ok) {
        const daily = await dailyRes.json();
        const first = (daily.playlists || []).find((p: DailyPlaylist) => p?.tracks?.length);
        if (first && applyForYouPayload({ date: daily.date, type: 'history', playlist: first })) return;
      }

      if (sessionUserRef.current !== owner) return;
      if (genres.length > 0) {
        const nextVal: ForYouResponse = {
          date: foryouData?.date || '',
          type: 'preferences',
          playlist: null,
          message:
            foryouData?.message ||
            'Your mix is still loading. Refresh in a moment or tap Edit to update your genres.',
        };
        forYouRef.current = nextVal;
        setForYou(nextVal);
        return;
      }
      if (foryouData) {
        forYouRef.current = foryouData;
        setForYou(foryouData);
      }
    } catch (err) {
      console.error('Failed to load For You playlist:', err);
    } finally {
      forYouLoadingRef.current = false;
      if (sessionUserRef.current === owner && showLoader) {
        setForYouLoading(false);
      }
    }
  }, []);

  const loadDailySuggestions = async () => {
    const owner = sessionUserRef.current;
    try {
      const res = await fetch('/api/suggestions/daily', withGuestHeader(authFetchInit()));
      if (sessionUserRef.current !== owner) return;
      if (!res.ok) return;
      const data = await res.json();
      if (sessionUserRef.current !== owner) return;
      setDailySuggestions(Array.isArray(data.playlists) ? data.playlists : []);
    } catch (err) {
      console.error('Failed to load daily suggestions:', err);
    }
  };

  const openDailyAllModal = async () => {
    setDailyAllPlaylists([]);
    setDailyAllOpen(true);
    setDailyAllLoading(true);
    const owner = sessionUserRef.current;
    try {
      const res = await fetch(
        `/api/suggestions/daily?scope=all&_=${Date.now()}`,
        withGuestHeader({ ...authFetchInit(), cache: 'no-store' }),
      );
      if (sessionUserRef.current !== owner) return;
      if (!res.ok) {
        toast.error('بارگذاری همه پلی‌لیست‌ها ناموفق بود');
        return;
      }
      const data = await res.json();
      if (sessionUserRef.current !== owner) return;
      setDailyAllPlaylists(Array.isArray(data.playlists) ? data.playlists : []);
    } catch (err) {
      console.error('Failed to load all daily playlists:', err);
      toast.error('بارگذاری همه پلی‌لیست‌ها ناموفق بود');
    } finally {
      if (sessionUserRef.current === owner) setDailyAllLoading(false);
    }
  };

  const loadExploreCuratedAll = useCallback(async () => {
    setExploreCuratedAllLoading(true);
    const owner = sessionUserRef.current;
    try {
      const res = await fetch(
        `/api/suggestions/daily?scope=all&_=${Date.now()}`,
        { credentials: 'include', cache: 'no-store' },
      );
      if (sessionUserRef.current !== owner) return;
      if (!res.ok) return;
      const data = await res.json();
      if (sessionUserRef.current !== owner) return;
      setExploreCuratedAll(Array.isArray(data.playlists) ? data.playlists : []);
    } catch (err) {
      console.error('Failed to load explore curated playlists:', err);
    } finally {
      if (sessionUserRef.current === owner) setExploreCuratedAllLoading(false);
    }
  }, []);

  const filteredExploreCurated = useMemo(() => {
    const needle = explorePlaylistQuery.trim().toLowerCase();
    const visible = exploreCuratedAll.filter((pl) => {
      const hasCover = Boolean(
        pl.coverPath || (Array.isArray(pl.coverMosaic) && pl.coverMosaic.length > 0),
      );
      const trackCount = pl.trackCount ?? (Array.isArray(pl.tracks) ? pl.tracks.length : 0);
      return hasCover || trackCount > 0;
    });
    const base = visible;
    if (!needle) return base;
    return base.filter((pl) => {
      const name = String(pl.name || '').toLowerCase();
      const desc = String(pl.description || pl.genre || '').toLowerCase();
      return name.includes(needle) || desc.includes(needle);
    });
  }, [exploreCuratedAll, explorePlaylistQuery]);

  const goBackFromDrillDown = useCallback(() => {
    if (returnViewRef.current === 'genres_list') {
      setView('genres_list');
      navigate('/explore');
    } else {
      setView('home');
      navigate('/');
    }
    returnViewRef.current = 'home';
  }, [navigate]);

  const goBackFromPlaylist = useCallback(() => {
    const prev = prePlaylistViewRef.current;
    if (prev === 'genres_list') {
      setView('genres_list');
      navigate('/explore');
    } else if (prev === 'search') {
      setView('search');
      navigate('/search');
    } else if (prev === 'favorites') {
      setView('favorites');
      navigate('/favorites');
    } else {
      setView('home');
      navigate('/');
    }
  }, [navigate]);

  useEffect(() => {
    if (view !== 'genres_list') return;
    void loadDiscoveryData();
  }, [view]);

  useEffect(() => {
    if (view !== 'genres_list') return;
    if (activeExploreSection === 'all' || activeExploreSection === 'playlists') {
      void loadExploreCuratedAll();
    }
    if (activeExploreSection === 'artists') {
      void loadAllCatalogArtists();
    }
  }, [view, activeExploreSection, loadExploreCuratedAll, loadAllCatalogArtists]);

  const loadAvailableGenres = async () => {
    const owner = sessionUserRef.current;
    try {
      const res = await fetch('/api/suggestions/genres', authFetchInit());
      if (sessionUserRef.current !== owner) return;
      if (!res.ok) return;
      const data = await res.json();
      if (sessionUserRef.current !== owner) return;
      setAvailableGenres(Array.isArray(data.genres) ? data.genres : []);
    } catch (err) {
      console.error('Failed to load available genres:', err);
    }
  };

  const saveGenrePreferences = async (genres: string[]) => {
    const owner = sessionUserRef.current;
    if (!owner || genres.length === 0) return false;
    try {
      const res = await fetch('/api/user/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ genres }),
      });
      if (sessionUserRef.current !== owner) return false;
      if (!res.ok) return false;
      const data = await res.json();
      if (sessionUserRef.current !== owner) return false;
      const saved = data.preferences?.genres || [];
      setPreferredGenres(saved);
      preferredGenresRef.current = saved;
      await loadForYouPlaylist();
      return true;
    } catch (err) {
      console.error('Failed to save genre preferences:', err);
      return false;
    }
  };

  // Open a synthetic suggestion playlist (daily / Suggested for You / Picked for You).
  const openSuggestionPlaylist = (pl: DailyPlaylist) => {
    prePlaylistViewRef.current = view;
    const curatorId = pl.curatorId;
    const kind = pl.kind || 'preferences';
    const owner =
      kind === 'daily' ? 'khime-daily' : kind === 'taste' ? 'khime-taste' : 'khime-prefs';
    const catalogRef = curatorId && kind === 'daily' ? curatedDailyRef(curatorId) : undefined;
    const displayName = suggestionDisplayName(kind, pl.name);
    setCurrentPlaylist({
      id: pl.id,
      kind,
      curatorId,
      catalogRef,
      source: catalogRef ? 'curated-daily' : undefined,
      name: displayName,
      owner,
      cover: pl.coverPath ? `/api/cover?file=${encodeURIComponent(pl.coverPath)}` : undefined,
      coverMosaic: pl.coverMosaic,
      tracks: pl.tracks,
    } as Playlist);
    setView('playlist');
    const slug = encodeURIComponent(String(pl.id || pl.name || curatorId || ''));
    navigate(`/playlist/${owner}/${slug}`);
  };

  const openLatestUploadsPlaylist = useCallback(async () => {
    try {
      const res = await fetch('/api/browse/latest-uploads?limit=50', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const tracks = Array.isArray(data.tracks) ? data.tracks : [];
      const pl = {
        id: NEW_RELEASES_PLAYLIST_ID,
        name: NEW_RELEASES_PLAYLIST_NAME,
        owner: NEW_RELEASES_PLAYLIST_OWNER,
        isNewReleasesSystem: true,
        isSystemPlaylist: true,
        sortable: true,
        deletable: false,
        tracks,
        cover: null,
      } as Playlist;
      prePlaylistViewRef.current = view;
      setCurrentPlaylist(pl);
      setTracks(tracks);
      setView('playlist');
      navigate(`/playlist/${NEW_RELEASES_PLAYLIST_OWNER}/${NEW_RELEASES_PLAYLIST_ID}`);
    } catch {
      toast.error('بارگذاری انتشارهای جدید ناموفق بود');
    }
  }, [navigate]);

  const newReleasesSystemPlaylist = useMemo((): Playlist | null => {
    if (!latestUploadsPlaylistMeta) return null;
    return {
      id: latestUploadsPlaylistMeta.id || NEW_RELEASES_PLAYLIST_ID,
      name: latestUploadsPlaylistMeta.name || NEW_RELEASES_PLAYLIST_NAME,
      owner: NEW_RELEASES_PLAYLIST_OWNER,
      isNewReleasesSystem: true,
      isSystemPlaylist: true,
      sortable: true,
      deletable: false,
      trackCount: latestUploadsPlaylistMeta.trackCount,
      cover: null,
    } as Playlist;
  }, [latestUploadsPlaylistMeta]);

  const loadUserPlaylists = async () => {
    const owner = sessionUserRef.current;
    if (!owner) return;
    try {
      const res = await fetch('/api/user/playlists', authFetchInit({
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' },
      }));
      if (sessionUserRef.current !== owner) return;
      const data = await res.json();
      if (sessionUserRef.current !== owner) return;
      const raw = data.playlists || [];
      setUserPlaylists((prev) => {
        if (sessionUserRef.current !== owner) return prev;
        return raw.map((newP: any) => {
          const oldP = prev.find((p) => p.id === newP.id);
          const merged = { ...newP, cover: oldP?.cover || newP.cover };
          if (isUploadedMusicsPlaylist(merged)) {
            merged.isUploadedMusics = true;
            merged.name = UPLOADED_PLAYLIST_DISPLAY_NAME;
            merged.cover = null;
          }
          return merged;
        });
      });
    } catch (err) {
      console.error('Failed to fetch user playlists:', err);
    }
  };

  useEffect(() => {
    if (!currentTrack?.path || !audioRef.current) return;
    const audio = audioRef.current;
    const path = currentTrack.path;
    offlineFallbackRef.current = '';
    let cancelled = false;
    let revoke: string | null = null;
    let detach: (() => void) | undefined;

    const startWithSrc = (newSrc: string) => {
      if (cancelled) return;
      const fullSrc = newSrc.startsWith('blob:')
        ? newSrc
        : (typeof window !== 'undefined' ? window.location.origin + newSrc : newSrc);
      if (audio.src === fullSrc) return;

      setIsBuffering(true);
      const shouldPlay = isPlaying;
      audio.src = newSrc;
      audio.load();
      if (!shouldPlay) return;

      const onFail = (e: unknown) => {
        if (isBenignPlaybackError(e)) {
          setIsBuffering(false);
          return;
        }
        console.error('Playback failed:', e);
        setIsBuffering(false);
        void handleMissingTrack(path);
      };
      const onReady = () => {
        audio.removeEventListener('canplay', onReady);
        void audio.play().catch(onFail);
      };
      if (audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        void audio.play().catch(onFail);
      } else {
        audio.addEventListener('canplay', onReady);
      }
      detach = () => audio.removeEventListener('canplay', onReady);
    };

    const onlineSrc = trackStreamUrl(path);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      void offlineObjectUrl(path).then((blob) => {
        if (cancelled) {
          if (blob) URL.revokeObjectURL(blob);
          return;
        }
        revoke = blob;
        startWithSrc(blob || onlineSrc);
      });
    } else {
      startWithSrc(onlineSrc);
    }

    return () => {
      cancelled = true;
      detach?.();
      if (revoke) URL.revokeObjectURL(revoke);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- path drives source swap
  }, [currentTrack?.path, handleMissingTrack]);

  const fallbackFirstTrack = useMemo<Track | null>(() => {
    if (forYou?.playlist?.tracks?.length) return forYou.playlist.tracks[0];
    const dsWithTracks = dailySuggestions.find((ds) => ds.tracks.length > 0);
    if (dsWithTracks) return dsWithTracks.tracks[0];
    const pub = publicPlaylists.find(
      (pl) => pl?.tracks?.length && (!currentPlaylist || currentPlaylist.id !== pl.id),
    );
    return (pub?.tracks?.[0] as unknown as Track) || null;
  }, [forYou, dailySuggestions, publicPlaylists, currentPlaylist]);

  const { consumePreselectedShuffleNext } = useNextTrackPreloader({
    audioRef,
    currentTrack,
    isPlaying,
    queue,
    contextTracks: playbackContextTracksRef.current.length > 0 ? playbackContextTracksRef.current : tracks,
    anchorPath: playlistAnchorRef.current,
    isShuffle,
    repeatMode,
    fallbackFirstTrack,
  });

  useEffect(() => {
    if (audioRef.current) {
      if (isPlaying) {
        audioRef.current.play().catch(e => console.error("Playback failed:", e));
      } else {
        audioRef.current.pause();
      }
    }
  }, [isPlaying]);

  const loadFavorites = async () => {
    const owner = sessionUserRef.current;
    if (!owner) return;
    try {
      const res = await fetch('/api/user/favorites', authFetchInit());
      if (sessionUserRef.current !== owner) return;
      const data = await res.json();
      if (sessionUserRef.current !== owner) return;
      setFavorites(data.favorites || []);
      setFavoritePlaylists(data.favoritePlaylists || []);
    } catch (err) {
      console.error('Failed to load favorites:', err);
    }
  };

  const clearBrowseCaches = useCallback(() => {
    for (const key of browserCache.keys()) {
      if (
        key.startsWith('genre:') ||
        key.startsWith('artist:') ||
        key.startsWith('category:') ||
        key.startsWith('album:') ||
        key === 'explore:init:v7'
      ) {
        browserCache.delete(key);
      }
    }
    try { localStorage.removeItem(BROWSE_CACHE_KEY); } catch {}
  }, [browserCache]);

  const refreshCatalogFromServer = useCallback(async () => {
    if (!sessionUserRef.current) return;
    clearBrowseCaches();
    setCatalogRefreshNonce((n) => n + 1);
    try {
      await Promise.all([
        loadDiscoveryData(true),
        loadPublicPlaylists(),
        loadPublicAlbums(),
        loadDailySuggestions(),
        loadForYouPlaylist(),
        loadAvailableGenres(),
        loadUserPlaylists(),
        loadFavorites(),
      ]);
    } catch (err) {
      console.error('Catalog refresh failed:', err);
    }
    if (view === 'genre' && selectedGenre) await browseGenre(selectedGenre);
    if (view === 'artist' && selectedArtist) {
      await browseArtist(selectedArtist, { reloadSameView: true });
    }
    if (view === 'category' && selectedCategory) await browseCategory(selectedCategory);
  }, [
    clearBrowseCaches,
    view,
    selectedGenre,
    selectedArtist,
    selectedCategory,
  ]);

  useEffect(() => {
    if (!currentTrack?.path) return;
    const found = tracks.find((t) => t.path === currentTrack.path);
    if (!found) return;
    if (
      found.title !== currentTrack.title ||
      found.artist !== currentTrack.artist ||
      found.album !== currentTrack.album ||
      found.name !== currentTrack.name
    ) {
      setCurrentTrack((prev) => (prev ? { ...prev, ...found } : prev));
    }
  }, [tracks, currentTrack?.path]);

  useEffect(() => {
    if (!user) return;

    const pollCatalogVersion = async () => {
      try {
        const res = await fetch('/api/catalog/version', authFetchInit());
        if (!res.ok) return;
        const data = await res.json();
        const v = Number(data.version);
        if (!Number.isFinite(v)) return;
        if (catalogVersionRef.current != null && catalogVersionRef.current !== v) {
          void refreshCatalogFromServer();
        }
        catalogVersionRef.current = v;
      } catch {
        /* ignore */
      }
    };

    void pollCatalogVersion();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') void pollCatalogVersion();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [user, refreshCatalogFromServer]);

  const loadAllUsers = async () => {
    const owner = sessionUserRef.current;
    if (!owner) return;
    try {
      const res = await fetch('/api/users/list', authFetchInit());
      if (sessionUserRef.current !== owner) return;
      const data = await res.json();
      if (sessionUserRef.current !== owner) return;
      setAllUsers(data.users || []);
    } catch (err) {
      console.error('Failed to load users:', err);
    }
  };

  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAuthFormError(null);
    const formData = new FormData(e.currentTarget);
    const username = String(formData.get('username') || '');
    const password = String(formData.get('password') || '');
    const clientErr = validateAuthForm('login', { username, password, referralCode: '' });
    if (clientErr) {
      setAuthFormError(clientErr);
      return;
    }
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      if (res.ok) {
        window.location.replace('/');
        return;
      }
      const { message } = await parseAuthErrorResponse(res);
      setAuthFormError(message);
      toast.error(message);
    } catch {
      const msg = 'Could not reach the server. Check your connection and try again.';
      setAuthFormError(msg);
      toast.error(msg);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAuthFormError(null);
    const formData = new FormData(e.currentTarget);
    const username = String(formData.get('username') || '');
    const password = String(formData.get('password') || '');
    const referralCode = String(formData.get('referralCode') || '');
    const clientErr = validateAuthForm('register', { username, password, referralCode });
    if (clientErr) {
      setAuthFormError(clientErr);
      return;
    }
    setAuthSubmitting(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({
          username: username.trim().toLowerCase(),
          password,
          referralCode: referralCode.trim(),
        }),
      });
      if (res.ok) {
        try {
          localStorage.setItem('khime:afterRegister', '1');
        } catch {
          /* ignore */
        }
        window.location.replace('/');
        return;
      }
      const { message } = await parseAuthErrorResponse(res);
      setAuthFormError(message);
      toast.error(message);
    } catch {
      const msg = 'Could not reach the server. Check your connection and try again.';
      setAuthFormError(msg);
      toast.error(msg);
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      telpatSocketRef.current?.emit('jam:leave');
      telpatSocketRef.current?.disconnect();
    } catch {}
    setJamSession(null);
    setJamChatMessages([]);
    setJamChatUnreadCount(0);
    try {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
    } catch {}
    const pushUnsub = unsubscribePushAlerts().catch(() => undefined);
    const logoutCall = eitaa.isEitaaMode
      ? eitaa.logoutEitaa()
      : fetch('/api/auth/logout', authFetchInit({ method: 'POST' })).catch(() => null);
    await pushUnsub;
    clearStoredAccessToken();
    writeCachedUser(null);
    try { localStorage.clear(); } catch {}
    try { sessionStorage.clear(); } catch {}
    try {
      if (typeof indexedDB !== 'undefined' && 'databases' in indexedDB) {
        const dbs: Array<{ name?: string }> = await (indexedDB as any).databases();
        await Promise.all(dbs.filter((db) => !!db.name).map((db) => new Promise<void>((resolve) => {
          const req = indexedDB.deleteDatabase(db.name as string);
          req.onsuccess = req.onerror = req.onblocked = () => resolve();
        })));
      }
    } catch {}
    await clearKhimeCaches();
    await logoutCall;
    window.location.href = eitaa.isEitaaMode ? '/eitaa' : '/';
  };

  // Wipes every local cache (localStorage, sessionStorage, indexedDB, service
  // worker caches), logs the user out on the server, and reloads the app.
  // -------------------------------------------------------------------------
  // Share helpers — mints secure cross-platform links (/s/<code>, no raw .mp3)
  // via POST /api/share and triggers native share sheet or clipboard copy.
  // -------------------------------------------------------------------------
  const buildShareUrl = (kind: 'track' | 'playlist', payload: Track | Playlist) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    if (kind === 'track') {
      const t = payload as Track;
      const safeRef = (t as any).shareCode || t.trackId || trackPublicRef(t);
      return `${origin}/s/${encodeURIComponent(safeRef)}`;
    }
    const p = payload as Playlist;
    const scope = (p as any).owner === 'public-album' ? 'album' : 'public';
    const name = encodeURIComponent(p.name || (p as any).id || '');
    return `${origin}/share/playlist/${scope}/${name}`;
  };
  void buildShareUrl;

  const shareTrack = (track: Track) => {
    setStoryShareTarget({ kind: 'track', track });
  };
  // System-generated playlists (daily picks / Khime-Suggested / Picked-for-you)
  // are computed per-user per-day and have no stable public URL, so we don't
  // allow sharing them. Only user-owned, public, or album playlists can be
  // shared.
  const isShareablePlaylist = (playlist: Playlist | null | undefined) => {
    if (!playlist) return false;
    const kind = (playlist as any).kind;
    // Per-user, per-day computed lists have no stable URL. Admin-curated dailies do
    // (their curatorId is stable), so those stay shareable.
    if (kind === 'taste' || kind === 'preferences') return false;
    if (kind === 'daily' && !(playlist as any).curatorId) return false;
    const owner = (playlist as any).owner;
    if (owner === 'public-album') return true;
    if (owner && owner !== 'system' && owner !== '__system__') return true;
    // Treat anything else with an id but no system kind as a public playlist.
    return !!playlist.id;
  };

  const sharePlaylist = async (playlist: Playlist) => {
    if (!isShareablePlaylist(playlist)) {
      toast.message('این لیست پخش هوشمند و روزانه است و لینک ثابت ندارد.');
      return;
    }
    try {
      const owner = String(playlist.owner || 'public');
      let targetPlaylist = playlist;
      if (user?.username && owner === user.username && playlist.id && playlist.isPublic === false) {
        const visRes = await fetch(`/api/user/playlists/${encodeURIComponent(playlist.id)}/visibility`, authFetchInit({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isPublic: true }),
        }));
        if (visRes.ok) {
          targetPlaylist = { ...playlist, isPublic: true };
          setCurrentPlaylist((prev) => (prev && prev.id === playlist.id ? { ...prev, isPublic: true } : prev));
          loadUserPlaylists();
          void loadCommunityPlaylists();
          toast.success('لیست پخش برای اشتراک‌گذاری عمومی شد');
        }
      }
      // Prefer the stable curatorId for curated dailies (their id carries a per-day date);
      // fall back to id/name for user & public playlists.
      const stableId = String((targetPlaylist as any).curatorId || targetPlaylist.id || targetPlaylist.name || '');
      const systemOwners = new Set(['public', 'montify', 'khime-system', 'khime-daily', 'montify-daily', 'khime']);
      const scope = owner === 'public-album' ? 'album' : systemOwners.has(owner) ? 'public' : 'user';
      const result = await createUniversalShareLink({
        kind: 'playlist',
        owner,
        id: stableId,
        name: targetPlaylist.name || stableId,
        scope,
      });
      await triggerNativeOrClipboardShare(
        result,
        () => toast.success('لینک لیست پخش در کلیپ‌بورد کپی شد!'),
        () => toast.message(`لینک لیست پخش: ${result.shareUrl}`),
      );
    } catch {
      toast.error('خطا در کپی لینک');
    }
  };

  // -------------------------------------------------------------------------
  // Feedback — modal + submit
  // -------------------------------------------------------------------------
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [feedbackReasonCode, setFeedbackReasonCode] = useState<string>('tech_bug');
  const [feedbackMessage, setFeedbackMessage] = useState('');
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [playlistMoreOpen, setPlaylistMoreOpen] = useState(false);
  const [mobileAddToPlaylistOpen, setMobileAddToPlaylistOpen] = useState(false);
  const submitFeedback = async () => {
    const message = feedbackMessage.trim();
    if (!message) return;
    setFeedbackSending(true);
    try {
      const init = authFetchInit();
      const lang = typeof navigator !== 'undefined' ? navigator.language || 'fa' : 'fa';
      const appVersion = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APP_VERSION || '';
      const res = await fetch('/api/feedback', {
        ...init,
        method: 'POST',
        headers: { ...(init.headers as Record<string, string>), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          reasonCode: feedbackReasonCode,
          category: feedbackReasonCode,
          language: lang,
          platform: 'web',
          appVersion,
        }),
      });
      if (!res.ok) throw new Error();
      toast.success('ممنون! پیام شما با موفقیت ثبت شد.');
      setFeedbackMessage('');
      setFeedbackReasonCode('tech_bug');
      setIsFeedbackOpen(false);
    } catch {
      toast.error('خطا در ارسال بازخورد. بعداً دوباره تلاش کنید.');
    } finally {
      setFeedbackSending(false);
    }
  };

  const handleHardLogout = async () => {
    const confirmed = window.confirm('Sign out and wipe every local cache? You\'ll see the welcome tour again next time.');
    if (!confirmed) return;

    // Stop audio so the page doesn't hold media references.
    try {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
    } catch {}

    // Server-side session cleanup. Run in parallel with the local cleanups
    // but don't let a network failure block the wipe.
    const pushUnsub = unsubscribePushAlerts().catch(() => undefined);
    const logoutCall = fetch('/api/auth/logout', authFetchInit({ method: 'POST' })).catch(() => null);
    await pushUnsub;
    clearStoredAccessToken();

    try { localStorage.clear(); } catch {}
    try { sessionStorage.clear(); } catch {}

    try {
      if (typeof indexedDB !== 'undefined' && 'databases' in indexedDB) {
        // @ts-ignore — older TS lib may not type databases()
        const dbs: Array<{ name?: string }> = await indexedDB.databases();
        await Promise.all(
          dbs
            .filter((db) => !!db.name)
            .map((db) => new Promise<void>((resolve) => {
              const req = indexedDB.deleteDatabase(db.name as string);
              req.onsuccess = () => resolve();
              req.onerror = () => resolve();
              req.onblocked = () => resolve();
            })),
        );
      }
    } catch {}

    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {}

    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {}

    // Wait for the logout request so the cookie gets cleared server-side too.
    await logoutCall;

    // Use replace + a cache-buster so the browser refetches everything.
    window.location.replace(`/?fresh=${Date.now()}`);
  };

  const toggleFavorite = async (track: Track) => {
    if (!requireAuth('برای افزودن به علاقه‌مندی‌ها وارد حساب کاربری خود شوید.')) return;
    // Optimistic update
    const isLiked = favorites.some(f => f.path === track.path);
    if (isLiked) {
      setFavorites(prev => prev.filter(f => f.path !== track.path));
    } else {
      setFavorites(prev => [...prev, track]);
    }

    try {
      const res = await fetch('/api/user/favorites/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ track })
      });
      if (!res.ok) {
        // Rollback on error
        loadFavorites();
      }
    } catch (err) {
      console.error('Toggle favorite failed:', err);
      loadFavorites();
    }
  };

  const toggleFavoritePlaylist = async (playlist: Playlist) => {
    if (!requireAuth('برای ذخیره پلی‌لیست در کتابخانه وارد حساب کاربری خود شوید.')) return;
    try {
      const payload = preparePlaylistForLibrarySave(playlist as unknown as Record<string, unknown>);
      const res = await fetch('/api/user/favorites/playlists/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ playlist: payload }),
      });
      if (res.ok) {
        const data = (await res.json()) as { isFavorite?: boolean };
        await loadFavorites();
        toast.success(data.isFavorite ? 'به کتابخانه اضافه شد' : 'از کتابخانه حذف شد');
      } else {
        const data = await res.json().catch(() => ({}));
        toast.error(String((data as { error?: string }).error || 'ذخیره در کتابخانه ناموفق بود'));
      }
    } catch (err) {
      console.error('Toggle favorite playlist failed:', err);
    }
  };

  const togglePlaylistVisibility = async () => {
    if (!currentPlaylist || !currentPlaylist.id) return;
    const nextVisibility = !currentPlaylist.isPublic;
    try {
      const res = await fetch(`/api/user/playlists/${encodeURIComponent(currentPlaylist.id)}/visibility`, authFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPublic: nextVisibility }),
      }));
      if (res.ok) {
        toast.success(nextVisibility ? 'لیست پخش اکنون عمومی است و در دسترس همه قرار گرفت' : 'لیست پخش اکنون خصوصی است');
        setCurrentPlaylist(prev => prev ? { ...prev, isPublic: nextVisibility } : null);
        loadUserPlaylists();
        void loadCommunityPlaylists();
      } else {
        toast.error('خطا در به‌روزرسانی وضعیت مشاهده');
      }
    } catch {
      toast.error('خطای شبکه');
    }
  };

  const playlistIsInLibrary = (playlist: Playlist | null | undefined) =>
    Boolean(
      playlist &&
        isPlaylistInLibrary(
          playlist as unknown as Record<string, unknown>,
          favoritePlaylists as unknown as Record<string, unknown>[],
        ),
    );

  const showPlaylistLibraryActions = (playlist: Playlist | null | undefined) =>
    canSavePlaylistToLibrary(playlist as unknown as Record<string, unknown> | null | undefined, user?.username);

  const openSavedLibraryPlaylist = useCallback((playlist: Playlist) => {
    prePlaylistViewRef.current = view;
    const pl = enrichSavedLibraryPlaylist(playlist as unknown as Record<string, unknown>) as Playlist;
    playlistAnchorRef.current = null;
    setCurrentPlaylist(pl);
    setView('playlist');
  }, [view]);

  const createPlaylist = () => {
    if (!requireAuth('برای ساخت پلی‌لیست وارد حساب کاربری خود شوید.')) return;
    setIsMobileMenuOpen(false); // close the library drawer so the modal isn't trapped behind it
    setNewPlaylistName('');
    setNewPlaylistIsPublic(false);
    setIsCreatePlaylistModalOpen(true);
  };

  const handleCreatePlaylistSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;
    try {
      const res = await fetch('/api/user/playlists', authFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ name: newPlaylistName.trim(), isPublic: newPlaylistIsPublic })
      }));
      if (res.ok) {
        loadUserPlaylists();
        setIsCreatePlaylistModalOpen(false);
        toast.success('لیست پخش ایجاد شد');
      } else {
        const errData = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
        toast.error(errData?.message || errData?.error || `خطا در ایجاد لیست پخش (${res.status})`);
      }
    } catch (err) {
      console.error('Create playlist failed:', err);
      toast.error('خطا در ایجاد لیست پخش');
    }
  };

  const refreshUploadQuota = async () => {
    try {
      const res = await fetch('/api/uploads/quota', authFetchInit());
      if (!res.ok) return;
      const data = await res.json();
      setUploadQuota({
        used: Number(data.used) || 0,
        limit: Number(data.limit) || 5,
        remaining: typeof data.remaining === 'number' ? data.remaining : Math.max(0, (Number(data.limit) || 5) - (Number(data.used) || 0)),
        maxBytes: Number(data.maxBytes) || 50 * 1024 * 1024,
      });
    } catch (err) {
      console.error('Failed to load upload quota:', err);
    }
  };

  const lyricsAbortRef = useRef<AbortController | null>(null);

  // ----- Lyrics ---------------------------------------------------------
  const applyLyricsPayload = (data: LyricsPayload) => {
    setLyricsKind(data.kind);
    setLyricsSource(data.source);
    setLyricsSyncedLines(data.syncedLines ?? []);
    setLyricsText(data.text);
    setLyricsMeta({ updatedBy: data.updatedBy, updatedAt: data.updatedAt });
  };

  const openLyricsEditor = async (track: Track) => {
    if (!requireAuth('برای ویرایش متن نوا وارد شوید.')) return;
    if (!user?.isAdmin) {
      toast.error('ویرایش متن نوا فقط برای مدیران مجاز است.');
      return;
    }
    lyricsAbortRef.current?.abort();
    const ac = new AbortController();
    lyricsAbortRef.current = ac;
    const t = window.setTimeout(() => ac.abort(), 15000);
    setLyricsTarget(track);
    setLyricsText('');
    setLyricsKind('plain');
    setLyricsSource(null);
    setLyricsSyncedLines([]);
    setLyricsLoading(true);
    try {
      const data = await fetchLyricsForPath(track.path, ac.signal);
      applyLyricsPayload(data);
      if (data.rawLrc) {
        setLyricsText(data.rawLrc);
      }
    } finally {
      window.clearTimeout(t);
      setLyricsLoading(false);
    }
  };

  const openLyricsView = async (track: Track) => {
    try {
      if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
        setIsPlayerExpanded(false);
      }
    } catch {
      /* ignore */
    }
    lyricsAbortRef.current?.abort();
    const ac = new AbortController();
    lyricsAbortRef.current = ac;
    const t = window.setTimeout(() => ac.abort(), 15000);
    setLyricsView(track);
    setLyricsAutoFollow(true);
    setLyricsText('');
    setLyricsKind('plain');
    setLyricsSource(null);
    setLyricsSyncedLines([]);
    setLyricsLoading(true);
    // Reset scroll so re-opening the panel doesn't land at the old position
    requestAnimationFrame(() => {
      if (lyricsScrollRef.current) lyricsScrollRef.current.scrollTop = 0;
    });
    try {
      const data = await fetchLyricsForPath(track.path, ac.signal);
      applyLyricsPayload(data);
    } finally {
      window.clearTimeout(t);
      setLyricsLoading(false);
    }
  };

  const syncLyricsForTrack = async (track: Track) => {
    if (!requireAuth('برای همگام‌سازی شعر وارد شوید.')) return;
    if (!user?.isAdmin) {
      toast.error('همگام‌سازی متن نوا فقط برای مدیران مجاز است.');
      return;
    }
    setLyricsSyncing(true);
    setLyricsSyncPhase('در حال بررسی LRCLIB…');
    try {
      const res = await fetch('/api/lyrics/sync?stream=1', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/x-ndjson',
        },
        body: JSON.stringify({
          path: catalogPathFromLyricsClientInput(track.path),
          title: track.title || track.name,
          titleEn: track.titleEn || undefined,
          artist: track.artist || '',
          album: track.album || '',
          albumEn: track.albumEn || undefined,
          duration: track.duration,
        }),
      });

      let data: Record<string, unknown> = {};
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/x-ndjson') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const ev = JSON.parse(line) as { type?: string; message?: string };
              if (ev.type === 'phase' && ev.message) setLyricsSyncPhase(ev.message);
              if (ev.type === 'done') data = ev as Record<string, unknown>;
            } catch {
              /* ignore partial line */
            }
          }
        }
        if (buffer.trim()) {
          try {
            const ev = JSON.parse(buffer) as { type?: string; message?: string };
            if (ev.type === 'phase' && ev.message) setLyricsSyncPhase(ev.message);
            if (ev.type === 'done') data = ev as Record<string, unknown>;
          } catch {
            /* ignore */
          }
        }
      } else {
        data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        const phases = data.phases as string[] | undefined;
        if (Array.isArray(phases) && phases.length > 0) {
          setLyricsSyncPhase(phases[phases.length - 1]);
        }
      }

      if (res.status === 429) {
        toast.error(String(data.message || 'Daily sync limit reached.'));
        return;
      }
      if (!res.ok && data.type !== 'done') {
        toast.error(String(data.message || 'Could not sync lyrics.'));
        return;
      }
      if (data.ok) {
        const normalized = normalizeLyricsJson(data);
        applyLyricsPayload(normalized);
        if (lyricsTarget && normalized.rawLrc) {
          setLyricsText(normalized.rawLrc);
        }
        toast.success(String(data.message || 'متن نوا به‌روزرسانی شد'));
        if (typeof data.remaining === 'number') {
          setLyricsSyncPhase(`سهمیه امروز: ${data.remaining}`);
        } else {
          setLyricsSyncPhase('');
        }
        return;
      }
      if (data.notFound) {
        toast.message(String(data.message || 'No lyrics found for this track.'));
        return;
      }
      toast.error(String(data.message || 'Something went wrong. Try again or contact support.'));
    } catch {
      toast.error('خطا در ارتباط با سرور.');
    } finally {
      setLyricsSyncing(false);
      window.setTimeout(() => setLyricsSyncPhase(''), 8000);
    }
  };

  const saveLyrics = async () => {
    if (!requireAuth('برای ذخیره متن نوا وارد شوید.')) return;
    if (!user?.isAdmin) {
      toast.error('ویرایش متن نوا فقط برای مدیران مجاز است.');
      return;
    }
    if (!lyricsTarget) return;
    lyricsAbortRef.current?.abort();
    const ac = new AbortController();
    const t = window.setTimeout(() => ac.abort(), 20000);
    setLyricsSaving(true);
    try {
      const res = await fetch('/api/lyrics', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: catalogPathFromLyricsClientInput(lyricsTarget.path),
          text: lyricsText,
          source: lyricsSource || 'manual',
        }),
        signal: ac.signal,
      });
      if (!res.ok) {
        const t = await res.text().catch(() => '');
        console.warn('[lyrics client] PUT failed', res.status, t.slice(0, 200));
        throw new Error('save failed');
      }
      const saved = await res.json();
      applyLyricsPayload(normalizeLyricsJson(saved));
      toast.success(saved.kind === 'synced' ? 'متن همگام‌شده (Synced) ذخیره شد' : 'متن نوا ذخیره شد');
      setLyricsTarget(null);
    } catch {
      toast.error('خطا در ذخیره شعر');
    } finally {
      window.clearTimeout(t);
      setLyricsSaving(false);
    }
  };

  // Lyrics pane follows the now-playing track when the queue advances.
  useEffect(() => {
    if (!LYRICS_UI_ENABLED || !lyricsView || !currentTrack) return;
    if (lyricsView.path === currentTrack.path) return;
    void openLyricsView(currentTrack);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to transport changes
  }, [currentTrack?.path]);

  // Lazily fetch storage info for the upload modal — small payload, no auth.
  const loadStorageInfo = async () => {
    try {
      const res = await fetch('/api/storage/info', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setStorageInfo(data);
    } catch (err) {
      console.warn('Failed to load storage info:', err);
    }
  };

  const loadUploadDiskStats = async () => {
    try {
      const res = await fetch('/api/storage-info', { ...authFetchInit(), cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      setUploadDiskStats({
        total: Number(data.total) || 0,
        free: Number(data.free) || 0,
        appUsage: Number(data.appUsage) || 0,
      });
    } catch (err) {
      console.warn('Failed to load disk storage info:', err);
    }
  };

  const openArtistMusicUpload = () => {
    if (!canUseArtistStudio) {
      toast.message('فقط آرتیست‌های تأییدشده می‌توانند نوا بارگذاری کنند');
      return;
    }
    setArtistMusicOpen(true);
  };

  const openNamayehUpload = () => {
    if (!canUseArtistStudio) {
      toast.message('فقط آرتیست‌های تأییدشده می‌توانند نمایه بارگذاری کنند');
      return;
    }
    setIsNamayehUploadOpen(true);
  };

  const handleTrackUpload = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;

    if (uploadQuota && list.length > uploadQuota.remaining) {
      toast.error(`Daily limit allows only ${uploadQuota.remaining} more upload(s) today.`);
      return;
    }

    for (const file of list) {
      if (uploadQuota && uploadQuota.maxBytes && file.size > uploadQuota.maxBytes) {
        toast.error(`${file.name} is too large (max ${(uploadQuota.maxBytes / (1024 * 1024)).toFixed(0)}MB).`);
        continue;
      }

      const form = new FormData();
      form.append('file', file);

      setUploadInFlight({ name: file.name, progress: 0 });

      const success = await new Promise<boolean>((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/uploads/track');
        xhr.withCredentials = true;
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            setUploadInFlight({ name: file.name, progress: Math.round((e.loaded / e.total) * 100) });
          }
        };
        xhr.onerror = () => resolve(false);
        xhr.onload = () => {
          try {
            const data = JSON.parse(xhr.responseText || '{}');
            if (xhr.status >= 200 && xhr.status < 300) {
              toast.success(`«${data.track?.title || file.name}» بارگذاری شد`);
              const used = Number(data.used) || 0;
              const limit = Number(data.limit) || 5;
              const remaining =
                typeof data.remaining === 'number' ? data.remaining : Math.max(0, limit - used);
              const maxBytes = Number(data.maxBytes) || 50 * 1024 * 1024;
              setUploadQuota({ used, limit, remaining, maxBytes });
              resolve(true);
            } else if (xhr.status === 429) {
              toast.error('به محدودیت آپلود روزانه رسیدید.');
              resolve(false);
            } else if (xhr.status === 400 && data.error === 'invalid_format') {
              toast.error(`${file.name}: unsupported format.`);
              resolve(false);
            } else {
              toast.error(data.message || data.error || 'بارگذاری ناموفق بود.');
              resolve(false);
            }
          } catch {
            toast.error('آپلود ناموفق بود.');
            resolve(false);
          }
        };
        xhr.send(form);
      });

      setUploadInFlight(null);
      if (!success) break;
    }

    // Refresh remote state so newly uploaded tracks appear in playlists and search.
    loadPublicPlaylists();
    void loadUserPlaylists();
    void refreshUploadQuota();
    void loadStorageInfo();
    void loadUploadDiskStats();
  };

  const handleProfileUpdate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const formData = new FormData(form);
    const photo = formData.get('photo');
    if (photo instanceof File && photo.size > 0) {
      const photoErr = validateProfilePhotoFile(photo);
      if (photoErr) {
        toast.error(photoErr);
        return;
      }
    }
    setProfileUploadProgress(0);
    const prevUsername = user?.username;
    try {
      const data = await uploadUserProfileForm(formData, setProfileUploadProgress);
      setUser((prev: any) => {
        const next = prev ? { ...prev, ...data.user } : data.user;
        writeCachedUser(next as User);
        return next;
      });
      const updatedUsername = typeof data.user?.username === 'string' ? data.user.username : null;
      if (updatedUsername && prevUsername && updatedUsername !== prevUsername && view === 'artist_profile' && artistProfileId === prevUsername) {
        setArtistProfileId(updatedUsername);
        const h = safeSeoHandle(updatedUsername);
        const pid = encodeProfileId(updatedUsername, typeof data.user?.id === 'string' ? data.user.id : null);
        if (h) navigate(`/artist/${encodeURIComponent(h)}`, { replace: true });
        else if (pid) navigate(`/creator/${encodeURIComponent(pid)}`, { replace: true });
      }
      setIsProfileModalOpen(false);
      toast.success('پروفایل ذخیره شد');
      form.reset();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ذخیره پروفایل ناموفق بود';
      toast.error(msg);
      console.error('Profile update failed:', err);
    } finally {
      setProfileUploadProgress(null);
    }
  };

  const closePublicUserProfile = useCallback(() => {
    setSelectedUser(null);
    if (typeof window !== 'undefined' && window.history.length > 1) {
      navigate(-1);
    } else {
      setView('home');
      navigate('/');
    }
  }, [navigate]);

  const handleUserBannerUpload = async (file: File) => {
    setBannerUploadProgress(0);
    try {
      const data = await uploadUserBanner(file, setBannerUploadProgress);
      setUser((prev: any) => ({ ...prev, bannerUrl: data.bannerUrl }));
      toast.success('بنر به‌روز شد');
    } catch (bannerErr) {
      const msg = bannerErr instanceof Error ? bannerErr.message : 'آپلود بنر ناموفق بود';
      toast.error(msg);
      throw bannerErr;
    } finally {
      setBannerUploadProgress(null);
    }
  };

  const handleCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.[0] || !currentPlaylist) return;
    const formData = new FormData();
    formData.append('cover', e.target.files[0]);
    formData.append('playlist', currentPlaylist.path || '');
    
    setIsUploadingCover(true);
    try {
      const res = await fetch('/api/playlists/playlists/cover', {
        method: 'POST',
        body: formData
      });
      if (res.ok) {
        loadPublicPlaylists();
        // Refresh current playlist cover
        if (currentPlaylist.path) {
          const ext = e.target.files![0].name.split('.').pop();
          setCurrentPlaylist(prev => prev ? { ...prev, cover: `/api/stream?file=musics/${prev.path}/cover.${ext}` } : null);
        }
      }
    } catch (err) {
      console.error('Cover upload failed:', err);
    } finally {
      setIsUploadingCover(false);
    }
  };

  const addToPlaylist = async (playlistId: string, track: Track) => {
    if (!requireAuth('برای افزودن به لیست پخش وارد شوید.')) return;
    // Optimistic update
    setUserPlaylists(prev => prev.map(p => {
      if (p.id === playlistId) {
        return { ...p, tracks: [...(p.tracks || []), track] };
      }
      return p;
    }));

    try {
      const res = await fetch(`/api/user/playlists/${playlistId}/add`, authFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ track })
      }));
      if (res.ok) {
        toast.success('به لیست پخش اضافه شد');
      } else {
        // Rollback
        loadUserPlaylists();
        toast.error('افزودن به لیست پخش ناموفق بود');
      }
    } catch (err) {
      console.error('Add to playlist failed:', err);
      // Rollback
      loadUserPlaylists();
    }
  };

  const persistLibraryFolders = useCallback((updater: (prev: LibraryFolder[]) => LibraryFolder[]) => {
    setLibraryFolders((prev) => {
      const next = updater(prev);
      void fetch('/api/user/library/folders', authFetchInit({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folders: next }),
      })).catch(() => undefined);
      return next;
    });
  }, []);

  const handleCreateLibraryFolder = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const now = Date.now();
      const folder: LibraryFolder = {
        id: `folder-${now}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmed,
        createdAt: now,
        updatedAt: now,
        playlistIds: [],
        tracks: [],
      };
      persistLibraryFolders((prev) => [folder, ...prev]);
      toast.success(`پوشه «${trimmed}» ساخته شد`);
    },
    [persistLibraryFolders],
  );

  const handleDeleteLibraryFolder = useCallback(
    (folderId: string) => {
      persistLibraryFolders((prev) => prev.filter((f) => f.id !== folderId));
      toast.success('پوشه حذف شد');
    },
    [persistLibraryFolders],
  );

  const handleDropTrackToFolder = useCallback(
    (folderId: string, track: Track) => {
      persistLibraryFolders((prev) =>
        prev.map((f) => {
          if (f.id !== folderId) return f;
          if (f.tracks.some((t) => t.path === track.path)) return f;
          return { ...f, updatedAt: Date.now(), tracks: [track, ...f.tracks] };
        }),
      );
      toast.success(`«${track.title || track.name}» به پوشه اضافه شد`);
    },
    [persistLibraryFolders],
  );

  const handleDropPlaylistToFolder = useCallback(
    (folderId: string, playlistId: string) => {
      persistLibraryFolders((prev) =>
        prev.map((f) => {
          if (f.id !== folderId) return f;
          if (f.playlistIds.includes(playlistId)) return f;
          return { ...f, updatedAt: Date.now(), playlistIds: [playlistId, ...f.playlistIds] };
        }),
      );
      toast.success('پلی‌لیست به پوشه اضافه شد');
    },
    [persistLibraryFolders],
  );

  const handleRemoveTrackFromFolder = useCallback(
    (folderId: string, trackPath: string) => {
      persistLibraryFolders((prev) =>
        prev.map((f) =>
          f.id === folderId
            ? { ...f, updatedAt: Date.now(), tracks: f.tracks.filter((t) => t.path !== trackPath) }
            : f,
        ),
      );
    },
    [persistLibraryFolders],
  );

  const handleRemovePlaylistFromFolder = useCallback(
    (folderId: string, playlistId: string) => {
      persistLibraryFolders((prev) =>
        prev.map((f) =>
          f.id === folderId
            ? { ...f, updatedAt: Date.now(), playlistIds: f.playlistIds.filter((id) => id !== playlistId) }
            : f,
        ),
      );
    },
    [persistLibraryFolders],
  );

  const handleUserClick = async (u: User) => {
    setSelectedUser(u);
    setView('user');
    const h = safeSeoHandle(u.username);
    const pid = encodeProfileId(u.username, (u as { id?: string }).id);
    if (h) navigate(`/u/${encodeURIComponent(h)}`);
    else if (pid) navigate(`/user/${encodeURIComponent(pid)}`);
  };

  const searchDebounceRef = useRef<number | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const fetchSearchResults = async (query: string, ac: AbortController) => {
    if (query.trim().length >= 2) {
      trackBehaviorEvent({ eventType: 'search', query: query.trim() });
    }
    const [oldRes, meiliRes] = await Promise.allSettled([
      fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ac.signal }),
      fetch(`/api/search/meili?q=${encodeURIComponent(query)}&type=tracks&limit=20`, { signal: ac.signal }),
    ]);

    // If aborted while in-flight, bail silently — the new search will update state
    if (ac.signal.aborted) return;

    const oldData = oldRes.status === 'fulfilled' && oldRes.value.ok
      ? await oldRes.value.json().catch(() => ({}))
      : {};
    const meiliData = meiliRes.status === 'fulfilled' && meiliRes.value.ok
      ? await meiliRes.value.json().catch(() => ({}))
      : {};

    if (oldRes.status === 'rejected' && meiliRes.status === 'rejected') {
      throw new Error('Search failed');
    }

    // Meili hits: tracks with lyrics snippets
    const meiliTracks: Array<{ path: string; title: string; artist: string; coverUrl: string; snippet: string; matchedTimeSec?: number | null }> =
      ((meiliData.tracks || []) as Record<string, unknown>[])
        .filter((h) => h.path)
        .map((h) => ({
          path: String(h.path || ''),
          title: String(h.title || ''),
          artist: String(h.artist || ''),
          coverUrl: String(h.coverUrl || ''),
          snippet: String((h as Record<string, unknown> & { _formatted?: Record<string, unknown> })._formatted?.lyrics || ''),
          matchedTimeSec: typeof h.matchedTimeSec === 'number' && Number.isFinite(h.matchedTimeSec) ? h.matchedTimeSec : null,
        }));
    setSearchMeiliHits(meiliTracks);

    // Old-style tracks for full TrackTable display
    const oldTracks: Track[] = oldData.tracks || [];
    const meiliPathSet = new Set(meiliTracks.map((h) => h.path));
    // Append old tracks not already covered by Meili (avoids duplicate rows)
    const extraTracks = oldTracks.filter((t) => !meiliPathSet.has(t.path));
    // Convert Meili hits to minimal Track objects for unified play queue
    const meiliAsTrack: Track[] = meiliTracks.map((h) => {
      const existing = oldTracks.find((t) => t.path === h.path);
      if (existing) return existing;
      return { name: h.title || h.path, path: h.path, size: 0, modified: 0, artist: h.artist, title: h.title, hasCover: !!h.coverUrl };
    });

    setSearchResults({
      tracks: [...meiliAsTrack, ...extraTracks],
      playlists: oldData.playlists || [],
      artists: oldData.artists || [],
      users: oldData.users || [],
    });
    setView('search');
  };

  const playTrackAtVerse = (trackObj: Track, matchedTimeSec?: number | null, showLyricsAfter?: boolean) => {
    void playTrack(trackObj, []);
    if (typeof matchedTimeSec === 'number' && matchedTimeSec > 1 && audioRef.current) {
      const targetAudio = audioRef.current;
      const seekVerse = () => {
        try {
          if (trackingTrackRef.current?.path === trackObj.path) {
            targetAudio.currentTime = matchedTimeSec;
            syncPlaybackClock(matchedTimeSec);
          }
        } catch {
          /* ignore */
        }
      };
      if (targetAudio.readyState >= HTMLMediaElement.HAVE_METADATA) {
        window.setTimeout(seekVerse, 80);
      } else {
        targetAudio.addEventListener('loadedmetadata', seekVerse, { once: true });
      }
    }
    if (showLyricsAfter) {
      void openLyricsView(trackObj);
    }
  };

  const handleSearch = (query: string) => {
    setSearchQuery(query);
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
    if (!query.trim()) {
      setSearchResults({ tracks: [], playlists: [], artists: [], users: [] });
      setSearchMeiliHits([]);
      setLyricsLimit(3);
      setSearchWorking(false);
      return;
    }
    setLyricsLimit(3);
    setSearchWorking(true);
    searchDebounceRef.current = window.setTimeout(async () => {
      const ac = new AbortController();
      searchAbortRef.current = ac;
      try {
        rememberSearchQuery(query.trim());
        await fetchSearchResults(query.trim(), ac);
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return;
        console.error('Search failed:', err);
        setSearchResults({ tracks: [], playlists: [], artists: [], users: [] });
      } finally {
        if (searchAbortRef.current === ac) {
          searchAbortRef.current = null;
          setSearchWorking(false);
        }
      }
    }, 220);
  };

  /** Explicit submit (Enter / recent chip) — saves query to history. */
  const commitSearchQuery = (query?: string) => {
    const q = (query ?? searchQuery).trim();
    if (!q) return;
    if (searchDebounceRef.current) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    if (searchAbortRef.current) {
      searchAbortRef.current.abort();
      searchAbortRef.current = null;
    }
    setSearchQuery(q);
    setSearchWorking(true);
    setView('search');
    const ac = new AbortController();
    searchAbortRef.current = ac;
    void (async () => {
      try {
        await fetchSearchResults(q, ac);
        rememberSearch(q);
      } catch (err: unknown) {
        if ((err as Error)?.name === 'AbortError') return;
        console.error('Search failed:', err);
        setSearchResults({ tracks: [], playlists: [], artists: [], users: [] });
      } finally {
        if (searchAbortRef.current === ac) {
          searchAbortRef.current = null;
          setSearchWorking(false);
        }
      }
    })();
  };

  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitSearchQuery(e.currentTarget.value);
    }
  };

  const handleAdminPasswordChange = (username: string) => {
    setAdminPasswordTarget(username);
    setAdminPasswordDraft('');
  };

  const submitAdminPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    const username = adminPasswordTarget;
    const newPassword = adminPasswordDraft.trim();
    if (!username || !newPassword) return;
    setAdminPasswordBusy(true);
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(username)}/password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify({ newPassword }),
      });
      if (res.ok) {
        toast.success('رمز کاربر به‌روز شد');
        setAdminPasswordTarget(null);
        setAdminPasswordDraft('');
      } else {
        toast.error('تغییر رمز ناموفق بود');
      }
    } catch (err) {
      console.error('Admin password change failed:', err);
      toast.error('خطای شبکه هنگام تغییر رمز');
    } finally {
      setAdminPasswordBusy(false);
    }
  };

  const handleAdminUserUpdate = async (username: string, updates: any) => {
    try {
      const res = await fetch(`/api/admin/users/${username}/update`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
        cache: 'no-store',
        body: JSON.stringify(updates)
      });
      if (res.ok) {
        loadAdminUsers();
        toast.success('کاربر به‌روز شد');
      }
    } catch (err) {
      console.error('Admin user update failed:', err);
    }
  };

  const removeFromPlaylist = async (playlistId: string, trackPath: string) => {
    try {
      const res = await fetch(`/api/user/playlists/${playlistId}/remove`, authFetchInit({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ trackPath })
      }));
      if (res.ok) {
        loadUserPlaylists();
        if (currentPlaylist?.id === playlistId) {
          setCurrentPlaylist(prev => prev ? { ...prev, tracks: prev.tracks?.filter(t => t.path !== trackPath) } : null);
        }
      }
    } catch (err) {
      console.error('Remove from playlist failed:', err);
    }
  };

  const flushDuration = (isUnloading = false) => {
    const trackToFlush = trackingTrackRef.current;
    if (audioRef.current && trackToFlush) {
      const currentTime = Math.floor(audioRef.current.currentTime);
      const diff = currentTime - lastEmittedTimeRef.current;
      if (diff > 0 && diff < 3600) {
        trackAnalyticsEvent({
          event: 'playback_progress',
          entityId: trackToFlush.path,
          durationSeconds: Math.min(120, diff),
        });
      }
      if (!user) {
        if (diff > 0 && diff < 3600) lastEmittedTimeRef.current = currentTime;
        return;
      }
      if (diff > 0 && diff < 3600) { // sanity check
        console.log(`[Khime] Flushing duration: ${diff}s for ${trackToFlush.path} (Unloading: ${isUnloading})`);
        
        if (isUnloading) {
          // Use fetch with keepalive for reliable delivery during unload
          fetch('/api/music/duration', authFetchInit({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              songId: trackToFlush.path,
              duration: diff
            }),
            keepalive: true
          }));
        } else {
          // Use fetch for regular updates too for better reliability
          fetch('/api/music/duration', authFetchInit({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              songId: trackToFlush.path,
              duration: diff
            })
          })).catch(err => console.error('[Khime] Duration update failed:', err));
        }
        
        // Update local stats immediately
        setUserStats((prev: any) => {
          if (!prev) return prev;
          const newStats = JSON.parse(JSON.stringify(prev));
          
          // Update daily
          const today = new Date().toISOString().split('T')[0];
          if (!newStats.stats) newStats.stats = { daily: {} };
          if (!newStats.stats.daily) newStats.stats.daily = {};
          newStats.stats.daily[today] = Number(newStats.stats.daily[today] || 0) + Number(diff);
          
          // Update history
          if (!newStats.history) newStats.history = [];
          const song = newStats.history.find((s: any) => s.songId === trackToFlush.path);
          if (song) {
            song.totalDuration = Number(song.totalDuration || 0) + Number(diff);
          } else {
            newStats.history.push({
              songId: trackToFlush.path,
              songName: trackToFlush.title || trackToFlush.name,
              artist: trackToFlush.artist || 'Unknown Artist',
              playCount: 1,
              totalDuration: Number(diff)
            });
          }
          return newStats;
        });
      }
      lastEmittedTimeRef.current = currentTime;
    }
  };

  useEffect(() => {
    const handleUnload = () => {
      flushDuration(true);
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      // Only flush on unmount, track changes are handled by playTrack
      flushDuration();
    };
  }, [user]); // Only depend on user, not currentTrack to avoid double flushes on track change

  // `_newQueue` is preserved for backwards-compatibility with old callers
  // (TrackTable click handlers used to pass `tracks.slice(index + 1)`) but it
  // is intentionally NOT applied to the user queue anymore — the user-added
  // queue is now sacred and never overwritten by a playlist click. The
  // playlist context lives in `tracks` (set by view changes) and we resume
  // through it via `playlistAnchorRef`.
  const playbackPersistTimerRef = useRef<number | null>(null);
  const playbackRestoredRef = useRef(false);


  const persistPlaybackSession = useCallback(
    (track: Track | null, progress: number, _playing: boolean, forceClaim = false) => {
      if (track?.path) {
        const dur = audioRef.current?.duration;
        saveLastPlayedTrack(
          track,
          progress,
          Number.isFinite(dur) && (dur as number) > 0 ? (dur as number) : track.duration,
          forceClaim,
        );
      }
      return Promise.resolve(true);
    },
    [],
  );

  // Restore last played track across browser refreshes / app reopens (paused, ready to resume)
  useEffect(() => {
    if (playbackRestoredRef.current) return;
    playbackRestoredRef.current = true;
    const saved = loadLastPlayedTrack();
    if (!saved?.path) return;
    setCurrentTrack((prev) => {
      if (prev) return prev;
      return {
        path: saved.path,
        name: saved.name || saved.title || 'نوا',
        title: saved.title || saved.name,
        artist: saved.artist,
        artists: saved.artists,
        album: saved.album,
        duration: saved.duration,
        hasCover: saved.hasCover,
        trackId: saved.trackId,
        slug: saved.slug,
      } as Track;
    });
    if (saved.positionSec > 0) {
      syncPlaybackClock(saved.positionSec, saved.duration);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Flush final position right before closing tab / refreshing page
  useEffect(() => {
    const flushOnLeave = () => {
      const t = trackingTrackRef.current;
      const a = audioRef.current;
      if (t?.path) {
        const pos = a && Number.isFinite(a.currentTime) ? a.currentTime : 0;
        const dur = a && Number.isFinite(a.duration) && a.duration > 0 ? a.duration : t.duration;
        saveLastPlayedTrack(t, pos, dur, true);
      }
    };
    window.addEventListener('pagehide', flushOnLeave);
    window.addEventListener('beforeunload', flushOnLeave);
    return () => {
      window.removeEventListener('pagehide', flushOnLeave);
      window.removeEventListener('beforeunload', flushOnLeave);
    };
  }, []);

  const toggleOfflineSave = async (track: Track) => {
    if (!requireAuth('برای ذخیره نوا جهت پخش آفلاین وارد حساب کاربری خود شوید.')) return;
    const path = String(track.path || '').trim();
    if (!path || offlineBusyPath) return;
    const saved = offlineSaved.includes(path);
    const chosenQuality: OfflineAudioQuality = dataSaverActive ? 'low' : 'original';
    setOfflineBusyPath(path);
    triggerHaptic(10);
    const now = Date.now();
    const change = {
      trackId: path,
      title: track.title || track.name || '',
      artist: track.artist || '',
      album: track.album || '',
      catalogSize: Number(track.size) || 0,
      durationSeconds: Number(track.duration) || 0,
      hasCover: Boolean(track.hasCover),
      addedAt: now,
      updatedAt: now,
      removed: saved,
    };
    try {
      if (!saved) {
        const cached = await cacheTrackAudio(path, chosenQuality);
        if (!cached.ok) {
          toast.error('ذخیره فایل روی این دستگاه انجام نشد');
          return;
        }
        change.catalogSize = cached.sizeBytes || change.catalogSize;
        upsertLocalOfflineMeta({
          trackId: path,
          title: change.title,
          artist: change.artist,
          album: change.album,
          durationSeconds: change.durationSeconds,
          hasCover: change.hasCover,
          quality: cached.quality,
          sizeBytes: change.catalogSize,
          savedAt: now,
        });
      } else {
        await dropCachedTrack(path);
      }
      if (user?.username) {
        void syncOfflineChange(change);
      }
      setOfflineSaved((prev) => (saved ? prev.filter((id) => id !== path) : Array.from(new Set([...prev, path]))));
      toast.success(
        saved
          ? 'از کتابخانه آفلاین برداشته شد'
          : chosenQuality === 'low'
            ? 'با کیفیت کم‌حجم (۶۴kbps) برای پخش آفلاین ذخیره شد'
            : 'برای پخش بدون اینترنت ذخیره شد',
      );
    } catch {
      toast.error('ذخیره آفلاین ناموفق بود');
    } finally {
      setOfflineBusyPath(null);
    }
  };

  const handleStartPlaylistDownload = async (quality: OfflineAudioQuality) => {
    if (!tracks.length || playlistDownloadBusy) return;
    const ctrl = new AbortController();
    playlistDownloadAbortRef.current = ctrl;
    setPlaylistDownloadBusy(true);
    setPlaylistDownloadProgress({ done: 0, total: tracks.length, succeeded: 0, failed: 0, currentTitle: '' });
    triggerHaptic(12);
    try {
      const result = await batchCacheTracks(tracks, quality, {
        signal: ctrl.signal,
        onProgress: (info) => setPlaylistDownloadProgress(info),
        onTrackSaved: (meta) => {
          setOfflineSaved((prev) => (prev.includes(meta.trackId) ? prev : [...prev, meta.trackId]));
        },
      });
      if (result.cancelled) {
        toast.info(`دانلود متوقف شد (${result.succeeded.toLocaleString('fa-IR')} نوا ذخیره شد).`);
      } else if (result.succeeded > 0) {
        toast.success(`${result.succeeded.toLocaleString('fa-IR')} نوا برای پخش آفلاین ذخیره شد.`);
      } else {
        toast.error('ذخیره فایل‌های پلی‌لیست انجام نشد.');
      }
    } finally {
      playlistDownloadAbortRef.current = null;
      setPlaylistDownloadBusy(false);
      setPlaylistDownloadOpen(false);
      setPlaylistDownloadProgress(null);
    }
  };

  const playTrack = async (
    track: Track,
    _newQueue?: Track[],
    opts?: { allowInNamayeh?: boolean; startAtSec?: number; disableAutoResume?: boolean },
  ) => {
    if (view === 'namayeh' && !opts?.allowInNamayeh) return;

    if (currentTrack) {
      flushDuration();
    }

    const switchingTrack = currentTrack?.path !== track.path;
    if (switchingTrack) {
      setPendingPlayPath(track.path);
      setIsBuffering(true);
    }

    const prevSavedLast = switchingTrack && !opts?.disableAutoResume ? loadLastPlayedTrack() : null;
    const prevMatchingLastPos =
      prevSavedLast && prevSavedLast.path === track.path && prevSavedLast.positionSec > 2
        ? prevSavedLast.positionSec
        : null;
    const initialResumePos =
      typeof opts?.startAtSec === 'number' && Number.isFinite(opts.startAtSec) && opts.startAtSec > 0
        ? opts.startAtSec
        : (getLongTrackProgress(track)?.positionSec ?? prevMatchingLastPos ?? 0);

    setCurrentTrack(track);
    trackingTrackRef.current = track;
    if (switchingTrack) {
      trackBehaviorEvent({
        eventType: 'play',
        trackPath: track.path,
        title: track.title || track.name,
        artist: track.artist,
        genres: Array.isArray((track as { genres?: string[] }).genres) ? (track as { genres?: string[] }).genres : undefined,
      });
    }
    saveLastPlayedTrack(track, initialResumePos, track.duration, true);
    if (view === 'search' && searchResults.tracks.some((t) => t.path === track.path)) {
      setSearchPlayedTracks(rememberSearchPlayedTrack(track));
    }
    if (Array.isArray(_newQueue) && _newQueue.length > 0) {
      const hasCurrent = _newQueue.some((t) => t.path === track.path);
      playbackContextTracksRef.current = hasCurrent ? _newQueue : [track, ..._newQueue];
      playlistAnchorRef.current = track.path;
    } else if (tracks.some((t) => t.path === track.path)) {
      playbackContextTracksRef.current = tracks;
      playlistAnchorRef.current = track.path;
    } else if (!playbackContextTracksRef.current.some((t) => t.path === track.path)) {
      playbackContextTracksRef.current = [track];
      playlistAnchorRef.current = track.path;
    } else {
      playlistAnchorRef.current = track.path;
    }
    
    // Unlock iOS/Android Safari & Chrome synchronously in the click handler
    if (audioRef.current) {
      if (!switchingTrack) {
        // If it's the SAME track (not switching), we reset the timestamp so it restarts,
        // UNLESS it's resuming from Namayeh context.
        if (!opts?.allowInNamayeh) {
          try {
            audioRef.current.currentTime = 0;
            syncPlaybackClock(0);
            lastEmittedTimeRef.current = 0;
          } catch (e) {
            // Ignore InvalidStateError if media isn't ready
          }
        }
      } else {
        const newSrc = trackStreamUrl(track.path);
        const fullSrc = typeof window !== 'undefined' ? window.location.origin + newSrc : newSrc;
        if (audioRef.current.src !== fullSrc) {
          audioRef.current.src = fullSrc;
          audioRef.current.load();
        }
      }
      
      // Apply explicit start OR automatic resume from saved position (long-track progress or last-played snapshot)
      const targetStartSec = initialResumePos > 2 ? initialResumePos : null;
      if (targetStartSec != null && targetStartSec > 2 && audioRef.current) {
        const isAutoResume = opts?.startAtSec == null;
        const a = audioRef.current;
        const applySeek = () => {
          try {
            if (trackingTrackRef.current?.path === track.path) {
              a.currentTime = targetStartSec;
              syncPlaybackClock(targetStartSec);
              lastEmittedTimeRef.current = Math.floor(targetStartSec);
            }
          } catch {
            /* ignore */
          }
        };
        if (a.readyState >= HTMLMediaElement.HAVE_METADATA) {
          window.setTimeout(applySeek, 60);
        } else {
          a.addEventListener('loadedmetadata', applySeek, { once: true });
        }
        if (isAutoResume) {
          toast.message(`ادامه از ${formatResumeTime(targetStartSec)}`, {
            action: {
              label: 'از ابتدا',
              onClick: () => {
                clearLongTrackProgress(track, { authenticated: Boolean(sessionUserRef.current) });
                if (audioRef.current) {
                  audioRef.current.currentTime = 0;
                  syncPlaybackClock(0);
                  lastEmittedTimeRef.current = 0;
                }
              },
            },
          });
        }
      }

      // Attempt to unlock by calling play() immediately. 
      // If src is empty or not loaded, it will reject, but the element will be marked as user-activated!
      void audioRef.current.play().catch(() => {});
    }
    
    setIsPlaying(true);
    lastEmittedTimeRef.current = 0;

    const recentQ = consumeRecentSearchQuery();
    const isFromSearch = view === 'search' && Boolean(recentQ);
    const isFromLanding = markLandingPlayConversion();
    trackAnalyticsEvent({
      event: 'track_play_requested',
      entityId: track.path,
      entityTitle: track.title || track.name,
      artist: track.artist,
      query: isFromSearch && recentQ ? recentQ : undefined,
      fromSearch: isFromSearch,
      fromLanding: isFromLanding,
    });
    void logTrackPlay(track);
    if (!sessionUserRef.current && track.path) {
      guestPlayedPathsRef.current.add(track.path);
      if (guestPlayedPathsRef.current.size >= 2) {
        setGuestNudgeEligible(true);
      }
    }
    if (sessionUserRef.current) void logPlaylistPlay(track);
    if (!applyingRemoteJamRef.current && jamSessionRef.current && telpatSocketRef.current?.connected) {
      telpatSocketRef.current.emit('jam:control', {
        jamId: jamSessionRef.current.id,
        command: 'play_track',
        payload: { track, progress: 0, isPlaying: true },
      });
    }
  };

  playTrackRef.current = playTrack;

  useEffect(() => {
    if (!isBuffering) setPendingPlayPath(null);
  }, [isBuffering]);

  useEffect(() => {
    if (view !== 'namayeh') return;
    if (isPlaying) {
      flushDuration();
      setIsPlaying(false);
    }
  }, [view]);



  useEffect(() => {
    if (!user?.username) playbackRestoredRef.current = false;
  }, [user?.username]);

  // Clear deprecated guest playback quota key if present from an older build.
  useEffect(() => {
    try {
      window.localStorage.removeItem('khime_guest_play_skips');
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Sync canonical link and record privacy-safe view analytics (guest + authenticated).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (view === 'admin') return;
    const p = window.location.pathname || '/';
    const canonicalHref = `${window.location.origin}${p}`;
    let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = canonicalHref;

    trackPageView(p);
    if (view === 'artist' && selectedArtist) {
      trackAnalyticsEvent({ event: 'artist_viewed', entityId: selectedArtist, entityTitle: selectedArtist, path: p });
    } else if (view === 'artist_profile' && artistProfileId) {
      trackAnalyticsEvent({ event: 'artist_viewed', entityId: artistProfileId, entityTitle: artistProfileId, path: p });
    } else if (view === 'genre' && selectedGenre) {
      trackAnalyticsEvent({ event: 'occasion_viewed', entityId: selectedGenre, entityTitle: selectedGenre, path: p });
    } else if (view === 'category' && selectedCategory) {
      trackAnalyticsEvent({ event: 'occasion_viewed', entityId: selectedCategory, entityTitle: selectedCategory, path: p });
    }
  }, [view, selectedArtist, selectedGenre, selectedCategory, artistProfileId, sharedTrack?.track?.path]);

  useEffect(() => {
    if (view !== 'playlist' || !currentPlaylist?.owner) {
      setPlaylistPlayCount(null);
      return;
    }
    const playlistId = String(currentPlaylist.id || currentPlaylist.name || '').trim();
    if (!playlistId) return;
    playlistPlayLoggedRef.current = '';
    const ac = new AbortController();
    void fetch(
      `/api/playlists/play-count?owner=${encodeURIComponent(currentPlaylist.owner)}&id=${encodeURIComponent(playlistId)}`,
      { credentials: 'include', signal: ac.signal },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.playCount === 'number') setPlaylistPlayCount(data.playCount);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [view, currentPlaylist?.owner, currentPlaylist?.id, currentPlaylist?.name]);

  const autoPlayHandledRef = useRef<string | null>(null);

  // Handle autoplay of shared tracks passed in navigation state (once per path)
  useEffect(() => {
    if (isAuthLoading) return;
    const state = location.state as { autoPlayTrack?: Track; fromNamayeh?: boolean } | null;
    const track = state?.autoPlayTrack;
    if (!track?.path) return;
    const key = `${location.pathname}:${track.path}`;
    if (autoPlayHandledRef.current === key) return;
    autoPlayHandledRef.current = key;
    navigate(location.pathname + location.search, { replace: true, state: null });
    if (!location.pathname.startsWith('/playlist/') && !location.pathname.startsWith('/track/') && !location.pathname.startsWith('/s/')) {
      setView('home');
    }
    void playTrackRef.current(track, []);
    
    // Always start shared/autoplay tracks from the beginning (override session restore)
    window.setTimeout(() => {
      if (!audioRef.current) return;
      audioRef.current.currentTime = 0;
      syncPlaybackClock(0);
      lastEmittedTimeRef.current = 0;
      void audioRef.current.play().catch(() => {});
    }, 450);
  }, [location.pathname, location.search, location.state, isAuthLoading, navigate]);

  const togglePlay = () => {
    if (view === 'namayeh') return;

    if (!currentTrack && tracks.length > 0) {
      playTrack(tracks[0], tracks.slice(1));
      return;
    }

    if (!isPlaying) {
      if (audioRef.current && currentTrack) {
        const expectedSrc = typeof window !== 'undefined' ? window.location.origin + trackStreamUrl(currentTrack.path) : trackStreamUrl(currentTrack.path);
        if (!audioRef.current.src || audioRef.current.src !== expectedSrc) {
          const savedLast = loadLastPlayedTrack();
          const resumeSec =
            savedLast && savedLast.path === currentTrack.path && savedLast.positionSec > 2
              ? savedLast.positionSec
              : (getLongTrackProgress(currentTrack)?.positionSec ?? 0);
          void playTrack(currentTrack, [], resumeSec > 2 ? { startAtSec: resumeSec, disableAutoResume: true } : undefined);
          return;
        }
      }
      if (audioRef.current) void audioRef.current.play().catch(() => {});
    } else {
      if (audioRef.current) audioRef.current.pause();
    }

    const nextPlaying = !isPlaying;
    setIsPlaying(nextPlaying);
    if (!applyingRemoteJamRef.current && jamSessionRef.current && telpatSocketRef.current?.connected) {
      telpatSocketRef.current.emit('jam:control', {
        jamId: jamSessionRef.current.id,
        command: nextPlaying ? 'play' : 'pause',
      });
    }
  };
  togglePlayRef.current = togglePlay;

  useEffect(() => {
    const ignoreSpaceTarget = (target: EventTarget | null) => {
      if (!target || !(target instanceof HTMLElement)) return true;
      const el = target;
      if (el.isContentEditable) return true;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (tag === 'AUDIO' || tag === 'VIDEO') return true;
      if (tag === 'SUMMARY' || el.closest('details')) return true;
      const role = el.getAttribute('role');
      if (role === 'textbox' || role === 'combobox' || role === 'searchbox' || role === 'slider') return true;
      if (tag === 'BUTTON' || role === 'button' || role === 'menuitem' || role === 'menuitemcheckbox' || role === 'option') return true;
      if (tag === 'A' && el.getAttribute('href')) return true;
      if (el.closest('[data-skip-play-shortcut]')) return true;
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.key !== ' ') return;
      if (e.repeat) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (ignoreSpaceTarget(e.target)) return;
      e.preventDefault();
      togglePlayRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    if (progressPaintRafRef.current != null) return;
    progressPaintRafRef.current = window.requestAnimationFrame(() => {
      progressPaintRafRef.current = null;
      const a = audioRef.current;
      if (!a) return;
      const currentTime = a.currentTime;
      const dur = a.duration;
      const now = performance.now();
      if (now - progressUiLastPaintRef.current >= PROGRESS_CLOCK_MS) {
        syncPlaybackClock(
          currentTime,
          Number.isFinite(dur) && dur > 0 ? dur : undefined,
        );
      }
      const diff = Math.floor(currentTime) - lastEmittedTimeRef.current;
      if (diff >= 5) {
          flushDuration();
      } else if (diff < 0) {
          lastEmittedTimeRef.current = Math.floor(currentTime);
      }
      if (currentTrack && view !== 'namayeh') {
        persistPlaybackSession(currentTrack, currentTime, isPlaying);
        if (currentTrack.path && Number.isFinite(dur) && dur >= 180) {
          saveLongTrackProgress(currentTrack, currentTime, dur, {
            authenticated: Boolean(sessionUserRef.current),
          });
        }
        if (!sessionUserRef.current && !guestNudgeEligible && currentTrack.path) {
          const prev = guestLastTimeTrackRef.current;
          if (prev && prev.path === currentTrack.path) {
            const delta = currentTime - prev.sec;
            if (delta > 0 && delta < 3) {
              guestListenSecAccumRef.current += delta;
              if (guestListenSecAccumRef.current >= 45) {
                setGuestNudgeEligible(true);
              }
            }
          }
          guestLastTimeTrackRef.current = { path: currentTrack.path, sec: currentTime };
        }
      }
    });
  };

  const seekToTime = (time: number) => {
    if (audioRef.current) {
      flushDuration();
      audioRef.current.currentTime = time;
      syncPlaybackClock(time);
      lastEmittedTimeRef.current = Math.floor(time);
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    seekToTime(parseFloat(e.target.value));
  };

  seekToLyricsLineRef.current = (sec: number) => {
    if (!lyricsView) return;
    if (lyricsView.path !== currentTrack?.path) {
      toast.message('Play this track to seek from a line.');
      return;
    }
    if (audioRef.current) {
      flushDuration();
      audioRef.current.currentTime = sec;
      syncPlaybackClock(sec);
      lastEmittedTimeRef.current = Math.floor(sec);
    }
  };

  const seekToLyricsLine = useCallback((sec: number) => {
    seekToLyricsLineRef.current(sec);
  }, []);

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Math.min(100, Math.max(0, parseInt(e.target.value, 10) || 0));
    setVolume(val);
    setIsMuted(val === 0);
    if (audioRef.current) {
      audioRef.current.muted = val === 0;
      audioRef.current.volume = val / 100;
    }
  };

  const toggleMute = useCallback(() => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (audioRef.current) {
      audioRef.current.muted = nextMuted;
      if (!nextMuted) {
        const effective = volume > 0 ? volume : 70;
        if (volume <= 0) setVolume(effective);
        audioRef.current.volume = effective / 100;
      }
    }
  }, [isMuted, volume]);

  const handleReportCurrentTrack = (target?: Track) => {
    const trackToReport = target || currentTrack;
    if (!trackToReport) return;
    if (!requireAuth('برای گزارش باید وارد شوید')) return;
    setReportModalTrack(trackToReport);
  };

  const handleReportCurrentPlaylist = (target?: Playlist | null) => {
    const plToReport = target || currentPlaylist;
    if (!plToReport) return;
    if (!requireAuth('برای گزارش باید وارد شوید')) return;
    setReportModalPlaylist(plToReport);
  };

  const submitTrackReport = async (reason: string, structured?: StructuredReportSubmission) => {
    if (!reportModalTrack) return;
    try {
      const init = authFetchInit();
      const lang = structured?.language || (typeof navigator !== 'undefined' ? navigator.language || 'fa' : 'fa');
      const res = await fetch('/api/music/report', {
        ...init,
        method: 'POST',
        headers: { ...(init.headers as Record<string, string>), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: reportModalTrack.path,
          title: reportModalTrack.title || reportModalTrack.name,
          artist: reportModalTrack.artist || '',
          reason: structured?.reason || reason || 'other',
          reasonCode: structured?.reasonCode || 'other',
          reasonLabel: structured?.reasonLabel || '',
          details: structured?.details || '',
          ...(structured?.suggestedLyrics ? { suggestedLyrics: structured.suggestedLyrics } : {}),
          language: lang,
          sourceView: view,
          appVersion: (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APP_VERSION || '',
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      toast.success('گزارش ثبت شد — در پنل ادمین بررسی می‌شود');
    } catch {
      toast.error('ثبت گزارش ناموفق بود');
    }
  };

  const submitPlaylistReport = async (reason: string, structured?: StructuredReportSubmission) => {
    if (!reportModalPlaylist) return;
    try {
      const init = authFetchInit();
      const lang = structured?.language || (typeof navigator !== 'undefined' ? navigator.language || 'fa' : 'fa');
      const res = await fetch('/api/playlists/report', {
        ...init,
        method: 'POST',
        headers: { ...(init.headers as Record<string, string>), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playlistId: reportModalPlaylist.id || reportModalPlaylist.path || reportModalPlaylist.name,
          name: reportModalPlaylist.name,
          owner: reportModalPlaylist.owner || 'خیمه',
          reason: structured?.reason || reason || 'other',
          reasonCode: structured?.reasonCode || 'other',
          reasonLabel: structured?.reasonLabel || '',
          details: structured?.details || '',
          language: lang,
          sourceView: view,
          appVersion: (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APP_VERSION || '',
        }),
      });
      if (!res.ok) throw new Error(String(res.status));
      toast.success('گزارش لیست پخش ثبت شد — ممنون از اطلاع‌رسانی شما');
    } catch {
      toast.error('ثبت گزارش ناموفق بود');
    }
  };

  const mobilePlayerLayoutTransition = playerShellReducedMotion
    ? { duration: 0 }
    : { type: 'tween' as const, duration: 0.22, ease: [0.4, 0, 0.2, 1] };

  const toggleMobileLyricsCollapsed = useCallback(() => {
    setIsLyricsCollapsed((prev) => {
      const next = !prev;
      requestAnimationFrame(() => {
        const scroll = mobilePlayerScrollRef.current;
        if (!scroll) return;
        if (next) {
          scroll.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        const section = mobileLyricsSectionRef.current;
        if (!section) return;
        const scrollRect = scroll.getBoundingClientRect();
        const sectionRect = section.getBoundingClientRect();
        const targetTop = scroll.scrollTop + (sectionRect.top - scrollRect.top) - 12;
        scroll.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
      });
      return next;
    });
  }, []);

  const addToQueue = (track: Track) => {
    const newQueue = [...queue];
    newQueue.unshift(track);
    setQueue(newQueue);
  };

  const addToQueueEnd = (track: Track) => {
    setQueue(prev => [...prev, track]);
  };

  const removeFromQueue = (index: number) => {
    setQueue(prev => prev.filter((_, i) => i !== index));
  };

  const moveQueueItem = (index: number, direction: 'up' | 'down') => {
    const newQueue = [...queue];
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex >= 0 && targetIndex < newQueue.length) {
      [newQueue[index], newQueue[targetIndex]] = [newQueue[targetIndex], newQueue[index]];
      setQueue(newQueue);
    }
  };

  const clearQueue = () => {
    setQueue([]);
  };

  // Start endless similar-track radio seeded from any track (or top/current track)
  const startSimilarRadio = async (seedTrack?: Track | null, opts?: { replaceCurrent?: boolean }) => {
    const seed =
      seedTrack ||
      currentTrack ||
      (topTracks[0] as Track | undefined) ||
      (latestUploadsPreview[0] as Track | undefined) ||
      (dailySuggestions[0]?.tracks?.[0] as Track | undefined) ||
      null;
    if (!seed?.path) {
      toast.info('برای شروع رادیو مشابه ابتدا یک نوا پخش کنید.');
      return;
    }
    triggerHaptic(10);
    try {
      const recentPaths = history.slice(-18).map((t) => t.path).filter(Boolean);
      const exclude = Array.from(new Set([seed.path, ...recentPaths])).join('||');
      const params = new URLSearchParams({ path: seed.path, limit: '18' });
      if (exclude) params.set('exclude', exclude);
      const res = await fetch(`/api/suggestions/radio?${params.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { label?: string; tracks?: Track[] };
        const radioTracks = Array.isArray(data?.tracks) ? data.tracks.filter((t) => t?.path) : [];
        if (radioTracks.length > 0) {
          if (opts?.replaceCurrent === false) {
            setQueue(radioTracks);
          } else {
            const first = radioTracks[0];
            const rest = radioTracks.slice(1);
            setQueue(rest);
            void playTrack(first, radioTracks);
          }
          toast.message(data.label || 'رادیو هوشمند مشابه فعال شد');
          return;
        }
      }
    } catch {
      /* fallback below */
    }
    autoContinueFromLocalCandidates();
  };

  const autoContinueFromLocalCandidates = () => {
    const candidates: { tracks: Track[]; name?: string }[] = [];
    if (forYou?.playlist?.tracks?.length) {
      candidates.push({ tracks: forYou.playlist.tracks, name: forYou.playlist.name });
    }
    dailySuggestions.forEach((ds) => {
      if (ds.tracks.length > 0) {
        candidates.push({ tracks: ds.tracks, name: ds.name });
      }
    });
    for (const pl of publicPlaylists) {
      if (!pl?.tracks?.length) continue;
      if (currentPlaylist && currentPlaylist.id === pl.id) continue;
      candidates.push({ tracks: pl.tracks as unknown as Track[], name: pl.name });
    }
    const choice = candidates[0];
    if (!choice) {
      setIsPlaying(false);
      return;
    }
    const first = choice.tracks[0];
    const rest = choice.tracks.slice(1);
    setQueue(rest);
    void playTrack(first, choice.tracks);
    toast.message(choice.name ? `ادامه با ${choice.name}` : 'ادامه با موسیقی مشابه');
  };

  // Auto-continue: when the current playlist runs out, launch smart similar-track radio.
  const autoContinueFromExhaustedPlaylist = () => {
    if (!autoplayRadioEnabled) {
      setIsPlaying(false);
      return;
    }
    if (currentTrack?.path) {
      void startSimilarRadio(currentTrack, { replaceCurrent: true });
      return;
    }
    autoContinueFromLocalCandidates();
  };

  const nextTrack = () => {
    if (repeatMode === 'one' && audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.play();
      return;
    }

    // Highest priority — user-added queue. "Play Next" pushed to the front,
    // "Add to Queue" pushed to the end, but both always beat the playlist.
    if (queue.length > 0) {
      const nextFromQueue = queue[0];
      setQueue(prev => prev.slice(1));
      playTrack(nextFromQueue);
      return;
    }

    const ctxTracks = playbackContextTracksRef.current.length > 0 ? playbackContextTracksRef.current : tracks;
    if (ctxTracks.length === 0) {
      autoContinueFromExhaustedPlaylist();
      return;
    }

    // Lowest priority — the active list/context. Resume from the last anchored
    // track if the user queue carried us off-list, otherwise advance sequentially.
    const anchorPath = playlistAnchorRef.current
      || (currentTrack ? currentTrack.path : null);
    const anchorIndex = anchorPath
      ? ctxTracks.findIndex(t => t.path === anchorPath)
      : -1;
    
    let nextIndex = 0;
    if (isShuffle) {
      const preselected = consumePreselectedShuffleNext(anchorPath || '', ctxTracks);
      if (preselected) {
        playTrack(preselected, ctxTracks);
        return;
      }
      nextIndex = Math.floor(Math.random() * ctxTracks.length);
      if (nextIndex === anchorIndex && ctxTracks.length > 1) {
        nextIndex = (nextIndex + 1) % ctxTracks.length;
      }
    } else if (anchorIndex >= 0) {
      nextIndex = (anchorIndex + 1) % ctxTracks.length;
      if (nextIndex === 0 && repeatMode === 'none') {
        autoContinueFromExhaustedPlaylist();
        return;
      }
    }
    playTrack(ctxTracks[nextIndex], ctxTracks);
  };

  const prevTrack = () => {
    const ctxTracks = playbackContextTracksRef.current.length > 0 ? playbackContextTracksRef.current : tracks;
    if (ctxTracks.length === 0) return;
    let prevIndex = 0;
    if (currentTrack) {
      const currentIndex = ctxTracks.findIndex(t => t.path === currentTrack.path);
      prevIndex = currentIndex >= 0 ? (currentIndex - 1 + ctxTracks.length) % ctxTracks.length : 0;
    }
    playTrack(ctxTracks[prevIndex], ctxTracks);
  };

  const likedPathsSet = useMemo(() => new Set(favorites.map((f) => f.path)), [favorites]);

  const transferPlaybackFromRemoteTab = useCallback(() => {
    const snap = remoteTabPlayback;
    if (!snap || !tabSyncRef.current) return;
    tabSyncRef.current.requestTransferFrom(snap);
    setRemoteTabPlayback(null);
    dismissedRemoteTabKeyRef.current = null;
    const restoredTrack = snap.track as Track;
    const restoredContext = (snap.contextQueue && snap.contextQueue.length > 0
      ? snap.contextQueue
      : [snap.track]) as Track[];
    const restoredQueue = Array.isArray(snap.queue) ? (snap.queue as Track[]) : [];
    setQueue(restoredQueue);
    setIsShuffle(Boolean(snap.shuffle));
    setRepeatMode(snap.repeatMode === 'all' ? 'all' : snap.repeatMode === 'one' ? 'one' : 'none');
    playbackContextTracksRef.current = restoredContext;
    pendingTransferSeekRef.current = Math.max(0, Number(snap.currentTime || 0));
    void playTrack(restoredTrack, restoredContext);
    window.setTimeout(() => {
      const targetSec = pendingTransferSeekRef.current;
      if (targetSec != null && audioRef.current && targetSec > 0.25) {
        try {
          audioRef.current.currentTime = targetSec;
          syncPlaybackClock(targetSec);
        } catch {
          // ignore if metadata not yet loaded
        }
        pendingTransferSeekRef.current = null;
      }
    }, 650);
    toast.success('پخش به این تب منتقل شد');
  }, [remoteTabPlayback]);

  useEffect(() => {
    const coordinator = new TabPlaybackCoordinator({
      onRemotePlaybackChange: (snap) => {
        if (!snap) {
          setRemoteTabPlayback(null);
          return;
        }
        const key = `${snap.tabId}:${snap.track.path}`;
        if (dismissedRemoteTabKeyRef.current === key) return;
        setRemoteTabPlayback(snap);
      },
      onTransferRequestedByOtherTab: () => {
        if (audioRef.current && !audioRef.current.paused) {
          audioRef.current.pause();
        }
        setIsPlaying(false);
        coordinator.announcePaused();
        toast.info('پخش به تب دیگری منتقل شد');
      },
    });
    tabSyncRef.current = coordinator;
    coordinator.start();
    return () => {
      coordinator.destroy();
      tabSyncRef.current = null;
    };
  }, []);

  useEffect(() => {
    const coordinator = tabSyncRef.current;
    if (!coordinator) return;
    if (!isPlaying || !currentTrack) {
      coordinator.announcePaused();
      return;
    }
    const push = () => {
      const curSec = audioRef.current?.currentTime ?? lastEmittedTimeRef.current ?? 0;
      const durSec = audioRef.current?.duration || currentTrack.duration || 0;
      coordinator.publishHeartbeat({
        isPlaying: true,
        currentTime: curSec,
        duration: Number.isFinite(durSec) ? durSec : 0,
        track: currentTrack as unknown as CrossTabTrackSnapshot,
        queue: queue as unknown as CrossTabTrackSnapshot[],
        contextQueue: playbackContextTracksRef.current as unknown as CrossTabTrackSnapshot[],
        shuffle: isShuffle,
        repeatMode: repeatMode === 'all' ? 'all' : repeatMode === 'one' ? 'one' : 'off',
      });
    };
    push();
    const timer = window.setInterval(push, 1500);
    return () => {
      window.clearInterval(timer);
    };
  }, [isPlaying, currentTrack, queue, isShuffle, repeatMode]);

  // --- Telpat lifecycle, helpers & event bindings ---
  const isJamHost = Boolean(jamSession && user && jamSession.hostUsername === user.username);
  const canControlJam = Boolean(
    jamSession &&
      user &&
      ((jamSession.controlPolicy || 'everyone') === 'everyone' ||
        jamSession.hostUsername === user.username ||
        (jamSession.controlPolicy === 'invited' &&
          (jamSession.controllerUsernames || []).includes(user.username))),
  );

  const loadPublicTelpatsRest = useCallback(async () => {
    setTelpatLobbyLoading(true);
    setTelpatLobbyError(null);
    try {
      const res = await fetchPublicTelpats();
      setPublicTelpats(res.rooms || []);
      setPublicCeremonies(res.ceremonies || []);
      setTelpatDiscoveryEnabled(res.discoveryEnabled !== false);
      setTelpatCapacity(res.capacity || null);
      setServerActiveRoomId(res.activeRoomId || null);
    } catch (err: any) {
      setTelpatLobbyError(err?.message || 'دریافت فهرست اتاق‌ها ناموفق بود.');
    } finally {
      setTelpatLobbyLoading(false);
    }
  }, []);

  useEffect(() => {
    if (view !== 'home') return;
    let cancelled = false;
    fetchPublicTelpats()
      .then((res) => {
        if (cancelled) return;
        setPublicCeremonies(res.ceremonies || []);
        setPublicTelpats(res.rooms || []);
        if (res.activeRoomId) setServerActiveRoomId(res.activeRoomId);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [view]);

  const ensureTelpatSocket = useCallback(() => {
    if (!telpatSocketRef.current) {
      telpatSocketRef.current = createTelpatSocket();
    }
    return telpatSocketRef.current;
  }, []);

  const scrollJamChatToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = jamChatListRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const handleJamChatScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setJamChatShowJumpFab(distance > 96);
  }, []);

  const loadJamChatHistory = useCallback(
    async (jamId: string) => {
      const sock = telpatSocketRef.current;
      if (!sock?.connected) return;
      try {
        const res = await emitTelpatAck<{ messages?: JamChatMessage[] }>(sock, 'jam:chat:history', {
          jamId,
        });
        if (res.ok && Array.isArray(res.messages)) {
          setJamChatMessages(res.messages);
          window.setTimeout(() => scrollJamChatToBottom('auto'), 40);
        }
      } catch {
        // ignore transient chat fetch errors
      }
    },
    [scrollJamChatToBottom],
  );

  const leaveActiveTelpat = useCallback((opts?: { silent?: boolean }) => {
    const sock = telpatSocketRef.current;
    if (sock?.connected && jamSessionRef.current) {
      sock.emit('jam:leave');
    }
    setJamSession(null);
    setServerActiveRoomId(null);
    setJamChatMessages([]);
    setJamChatUnreadCount(0);
    setIsJamChatOpen(false);
    setJamSyncBarOpen(false);
    setJamOffsetSnapshot(null);
    if (!opts?.silent) {
      toast.info('از اتاق محفل خارج شدید.');
    }
  }, []);

  const closeActiveTelpat = useCallback(async () => {
    const sess = jamSessionRef.current;
    const sock = telpatSocketRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck(sock, 'jam:close', { jamId: sess.id });
      if (!res.ok) {
        toast.error(res.message || res.error || 'بستن اتاق ناموفق بود.');
        return;
      }
      setJamSession(null);
      setServerActiveRoomId(null);
      setJamChatMessages([]);
      setJamChatUnreadCount(0);
      setIsJamChatOpen(false);
      setJamSyncBarOpen(false);
      setJamOffsetSnapshot(null);
      setView('home');
      navigate('/');
      toast.success('اتاق محفل بسته شد.');
    } catch (err: any) {
      toast.error(err?.message || 'بستن اتاق ناموفق بود.');
    }
  }, [navigate]);

  const handleCreateTelpat = useCallback(
    async (isPublic: boolean) => {
      if (!user) {
        setIsAuthModalOpen(true);
        return;
      }
      const sock = ensureTelpatSocket();
      setTelpatCreating(true);
      try {
        if (!sock.connected) {
          sock.connect();
          await new Promise<void>((resolve, reject) => {
            const onConn = () => {
              cleanup();
              resolve();
            };
            const onErr = () => {
              cleanup();
              reject(new Error('اتصال زنده به سرور برقرار نشد.'));
            };
            const t = window.setTimeout(() => {
              cleanup();
              reject(new Error('زمان اتصال به سرور به پایان رسید.'));
            }, 8_000);
            const cleanup = () => {
              window.clearTimeout(t);
              sock.off('connect', onConn);
              sock.off('connect_error', onErr);
            };
            sock.once('connect', onConn);
            sock.once('connect_error', onErr);
          });
        }
        const res = await emitTelpatAck<{ session?: JamSession; activeRoomId?: string; code?: string }>(sock, 'jam:create', { isPublic });
        if (!res.ok || !res.session) {
          if ((res.code === 'ALREADY_IN_ROOM' || res.error === 'ALREADY_IN_ROOM') && res.activeRoomId) {
            setServerActiveRoomId(res.activeRoomId);
          }
          toast.error(res.message || res.error || 'ساخت اتاق ناموفق بود.');
          return;
        }
        setJamSession(res.session);
        setServerActiveRoomId(res.session.id);
        setJamChatMessages([]);
        setJamChatUnreadCount(0);
        setIsAvailableTelpatOpen(false);
        setView('jam');
        navigate('/telpat');
        void loadJamChatHistory(res.session.id);
        toast.success(`اتاق محفل ${res.session.id} ساخته شد.`);
      } catch (err: any) {
        toast.error(err?.message || 'خطا در ساخت اتاق محفل.');
      } finally {
        setTelpatCreating(false);
      }
    },
    [user, ensureTelpatSocket, navigate, loadJamChatHistory],
  );

  const handleJoinTelpat = useCallback(
    async (rawCode: string) => {
      const jamId = rawCode.trim().toUpperCase();
      if (!jamId) return;
      if (!user) {
        pendingInviteCodeRef.current = jamId;
        setIsAuthModalOpen(true);
        return;
      }
      const sock = ensureTelpatSocket();
      setTelpatJoiningId(jamId);
      try {
        if (!sock.connected) {
          sock.connect();
          await new Promise<void>((resolve, reject) => {
            const onConn = () => {
              cleanup();
              resolve();
            };
            const onErr = () => {
              cleanup();
              reject(new Error('اتصال زنده به سرور برقرار نشد.'));
            };
            const t = window.setTimeout(() => {
              cleanup();
              reject(new Error('زمان اتصال به سرور به پایان رسید.'));
            }, 8_000);
            const cleanup = () => {
              window.clearTimeout(t);
              sock.off('connect', onConn);
              sock.off('connect_error', onErr);
            };
            sock.once('connect', onConn);
            sock.once('connect_error', onErr);
          });
        }
        const res = await emitTelpatAck<{ session?: JamSession; activeRoomId?: string; code?: string }>(sock, 'jam:join', { jamId });
        if (!res.ok || !res.session) {
          if ((res.code === 'ALREADY_IN_ROOM' || res.error === 'ALREADY_IN_ROOM') && res.activeRoomId) {
            setServerActiveRoomId(res.activeRoomId);
          }
          toast.error(res.message || res.error || 'ورود به اتاق ناموفق بود.');
          return;
        }
        setJamSession(res.session);
        setServerActiveRoomId(res.session.id);
        setJamChatUnreadCount(0);
        setIsAvailableTelpatOpen(false);
        setView('jam');
        navigate('/telpat');
        void loadJamChatHistory(res.session.id);
        toast.success(`وارد اتاق محفل ${res.session.id} شدید.`);
      } catch (err: any) {
        toast.error(err?.message || 'خطا در ورود به اتاق محفل.');
      } finally {
        setTelpatJoiningId(null);
      }
    },
    [user, ensureTelpatSocket, navigate, loadJamChatHistory],
  );

  const emitJamSyncRoom = useCallback(async (mode: 'host' | 'slowest' | 'fastest') => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck(telpatSocketRef.current, 'jam:sync_room', {
        jamId: sess.id,
        mode,
      });
      if (!res.ok) {
        toast.error(res.error || 'همگام‌سازی انجام نشد.');
      } else {
        toast.success('زمان پخش اعضا همگام شد.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'همگام‌سازی انجام نشد.');
    }
  }, []);

  const emitJamControl = useCallback(async (command: 'play' | 'pause' | 'next' | 'prev') => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck(telpatSocketRef.current, 'jam:control', {
        jamId: sess.id,
        command,
      });
      if (!res.ok) {
        toast.error(res.error || 'فرمان پخش اجرا نشد.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'فرمان پخش اجرا نشد.');
    }
  }, []);

  const emitRemoveFromQueue = useCallback(async (index: number) => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck(telpatSocketRef.current, 'jam:remove_from_queue', {
        jamId: sess.id,
        index,
      });
      if (!res.ok) {
        toast.error(res.error || 'حذف از صف انجام نشد.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'حذف از صف انجام نشد.');
    }
  }, []);

  const emitSalawat = useCallback(async () => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck<{ salawatCount?: number }>(
        telpatSocketRef.current,
        'jam:salawat_increment',
        { jamId: sess.id },
      );
      if (!res.ok && res.error) {
        toast.error(res.error);
      }
    } catch {
      // ignore transient errors
    }
  }, []);

  const emitJamReaction = useCallback(async (kind: JamReactionKind) => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck(telpatSocketRef.current, 'jam:reaction', {
        jamId: sess.id,
        kind,
      });
      if (!res.ok && res.error) {
        toast.error(res.error);
      }
    } catch {
      // ignore transient errors
    }
  }, []);

  const emitSuggestTrack = useCallback(async (track: Track) => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck<{ mode?: 'auto' | 'pending' }>(
        telpatSocketRef.current,
        'jam:suggest_track',
        { jamId: sess.id, track },
      );
      if (!res.ok) {
        toast.error(res.error || 'ثبت پیشنهاد ناموفق بود.');
        return;
      }
      toast.success(
        res.mode === 'auto'
          ? 'نوا به صف پخش محفل اضافه شد.'
          : 'پیشنهاد شما برای تأیید میزبان و رأی جمع ثبت شد.',
      );
    } catch (err: any) {
      toast.error(err?.message || 'ثبت پیشنهاد ناموفق بود.');
    }
  }, []);

  const emitVoteSuggestion = useCallback(async (suggestionId: string) => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck(telpatSocketRef.current, 'jam:vote_suggestion', {
        jamId: sess.id,
        suggestionId,
      });
      if (!res.ok && res.error) toast.error(res.error);
    } catch {
      // ignore
    }
  }, []);

  const emitResolveSuggestion = useCallback(async (suggestionId: string, action: 'approve' | 'reject') => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck(telpatSocketRef.current, 'jam:resolve_suggestion', {
        jamId: sess.id,
        suggestionId,
        action,
      });
      if (!res.ok && res.error) toast.error(res.error);
    } catch (err: any) {
      toast.error(err?.message || 'عملیات ناموفق بود.');
    }
  }, []);

  const emitSetSuggestionPolicy = useCallback(async (policy: 'auto' | 'manual') => {
    const sess = jamSessionRef.current;
    if (!sess) return;
    try {
      const res = await emitTelpatAck(telpatSocketRef.current, 'jam:suggestion_policy:set', {
        jamId: sess.id,
        policy,
      });
      if (!res.ok && res.error) toast.error(res.error);
    } catch {
      // ignore
    }
  }, []);

  const submitJamChat = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const sess = jamSessionRef.current;
      const body = jamChatDraft.trim();
      if (!sess || !body || jamChatSending) return;
      setJamChatSending(true);
      try {
        const clientMessageId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const res = await emitTelpatAck(telpatSocketRef.current, 'jam:chat:send', {
          jamId: sess.id,
          body,
          clientMessageId,
          ...(jamReplyingTo
            ? {
                replyTo: {
                  id: jamReplyingTo.id,
                  body: jamReplyingTo.body,
                  authorDisplayName: jamReplyingTo.authorDisplayName,
                },
              }
            : {}),
        });
        if (!res.ok) {
          toast.error(res.error || 'ارسال پیام ناموفق بود.');
        } else {
          setJamChatDraft('');
          setJamReplyingTo(null);
          window.setTimeout(() => scrollJamChatToBottom('smooth'), 40);
        }
      } catch (err: any) {
        toast.error(err?.message || 'ارسال پیام ناموفق بود.');
      } finally {
        setJamChatSending(false);
      }
    },
    [jamChatDraft, jamChatSending, jamReplyingTo, scrollJamChatToBottom],
  );

  // Connect Telpat socket only when authenticated so guests stay lightweight
  useEffect(() => {
    if (!user) {
      if (telpatSocketRef.current) {
        telpatSocketRef.current.disconnect();
      }
      setTelpatConnState('disconnected');
      return;
    }

    const sock = ensureTelpatSocket();
    const onConnect = () => {
      setTelpatConnState('connected');
      sock.emit('user:online');
    };
    const onDisconnect = () => setTelpatConnState('disconnected');
    const onReconnectAttempt = () => setTelpatConnState('reconnecting');
    const onConnectError = () => setTelpatConnState('error');
    const onSession = (sess: JamSession) => setJamSession(sess);
    const onMembers = (members: any[]) =>
      setJamSession((prev) => (prev ? { ...prev, members } : prev));
    const onQueue = (queue: Track[]) =>
      setJamSession((prev) => (prev ? { ...prev, queue } : prev));
    const onPublicList = (list: TelpatPublicRoomSummary[]) => setPublicTelpats(list || []);
    const onOffsets = (snapshot: any) => setJamOffsetSnapshot(snapshot);
    const onNotification = (payload: { message?: string }) => {
      if (payload?.message) toast.message(payload.message);
    };
    const onClosing = (payload: { reason?: string }) => {
      if (payload?.reason) toast.warning(payload.reason);
    };
    const onClosed = (payload: { reason?: string }) => {
      setJamSession(null);
      setJamChatMessages([]);
      setJamChatUnreadCount(0);
      setLiveReactions([]);
      setIsJamChatOpen(false);
      toast.info(payload?.reason || 'اتاق محفل بسته شد.');
    };
    const onSalawatUpdate = (payload: { jamId?: string; salawatCount?: number }) => {
      if (typeof payload?.salawatCount !== 'number') return;
      setJamSession((prev) =>
        prev && (!payload.jamId || prev.id === payload.jamId)
          ? { ...prev, salawatCount: payload.salawatCount }
          : prev,
      );
    };
    const onSuggestionsSync = (payload: { jamId?: string; suggestedQueue?: JamSuggestedTrack[] }) => {
      if (!Array.isArray(payload?.suggestedQueue)) return;
      setJamSession((prev) =>
        prev && (!payload.jamId || prev.id === payload.jamId)
          ? { ...prev, suggestedQueue: payload.suggestedQueue }
          : prev,
      );
    };
    const onReactionBurst = (burst: JamLiveReaction) => {
      if (!burst?.id) return;
      setLiveReactions((prev) => [...prev.slice(-8), burst]);
      window.setTimeout(() => {
        setLiveReactions((prev) => prev.filter((item) => item.id !== burst.id));
      }, 4_500);
    };
    const onError = (payload: any) => {
      const msg = typeof payload === 'string' ? payload : payload?.message;
      if (msg) toast.error(msg);
    };
    const onChatMessage = (msg: JamChatMessage) => {
      setJamChatMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      if (!isJamChatOpenRef.current && msg.kind !== 'system') {
        setJamChatUnreadCount((c) => c + 1);
      } else {
        window.setTimeout(() => scrollJamChatToBottom('smooth'), 40);
      }
    };
    const onStateSync = (state: JamSession['playbackState']) => {
      setJamSession((prev) => (prev ? { ...prev, playbackState: state } : prev));
      if (!state?.track) return;
      applyingRemoteJamRef.current = true;
      try {
        const audio = audioRef.current;
        if (currentTrack?.path !== state.track.path) {
          void playTrackRef.current(state.track, []);
        } else if (audio) {
          if (state.isPlaying && audio.paused) {
            void audio.play().catch(() => {});
          } else if (!state.isPlaying && !audio.paused) {
            audio.pause();
          }
          const drift = Math.abs((audio.currentTime || 0) - Number(state.progress || 0));
          if (drift > 2.5 && Number.isFinite(state.progress)) {
            try {
              audio.currentTime = Number(state.progress);
            } catch {}
          }
        }
        setIsPlaying(Boolean(state.isPlaying));
      } finally {
        window.setTimeout(() => {
          applyingRemoteJamRef.current = false;
        }, 400);
      }
    };

    sock.on('connect', onConnect);
    sock.on('disconnect', onDisconnect);
    sock.io.on('reconnect_attempt', onReconnectAttempt);
    sock.on('connect_error', onConnectError);
    sock.on('jam:session', onSession);
    sock.on('jam:members_update', onMembers);
    sock.on('jam:queue_sync', onQueue);
    sock.on('jam:state_sync', onStateSync);
    sock.on('jam:public_list', onPublicList);
    sock.on('jam:sync_offsets', onOffsets);
    sock.on('jam:notification', onNotification);
    sock.on('jam:closing', onClosing);
    sock.on('jam:closed', onClosed);
    sock.on('jam:salawat_update', onSalawatUpdate);
    sock.on('jam:suggestions_sync', onSuggestionsSync);
    sock.on('jam:reaction_burst', onReactionBurst);
    sock.on('jam:error', onError);
    sock.on('jam:chat:message', onChatMessage);

    setTelpatConnState(sock.connected ? 'connected' : 'connecting');
    if (!sock.connected) {
      sock.connect();
    } else {
      sock.emit('user:online');
    }

    return () => {
      sock.off('connect', onConnect);
      sock.off('disconnect', onDisconnect);
      sock.io.off('reconnect_attempt', onReconnectAttempt);
      sock.off('connect_error', onConnectError);
      sock.off('jam:session', onSession);
      sock.off('jam:members_update', onMembers);
      sock.off('jam:queue_sync', onQueue);
      sock.off('jam:state_sync', onStateSync);
      sock.off('jam:public_list', onPublicList);
      sock.off('jam:sync_offsets', onOffsets);
      sock.off('jam:notification', onNotification);
      sock.off('jam:closing', onClosing);
      sock.off('jam:closed', onClosed);
      sock.off('jam:salawat_update', onSalawatUpdate);
      sock.off('jam:suggestions_sync', onSuggestionsSync);
      sock.off('jam:reaction_burst', onReactionBurst);
      sock.off('jam:error', onError);
      sock.off('jam:chat:message', onChatMessage);
    };
  }, [user, ensureTelpatSocket, scrollJamChatToBottom, currentTrack?.path]);

  // Clear unread chat count when opening chat drawer
  useEffect(() => {
    if (isJamChatOpen) {
      setJamChatUnreadCount(0);
      window.setTimeout(() => scrollJamChatToBottom('auto'), 40);
    }
  }, [isJamChatOpen, scrollJamChatToBottom]);

  // Refresh public rooms list whenever lobby modal opens
  useEffect(() => {
    if (isAvailableTelpatOpen) {
      void loadPublicTelpatsRest();
    }
  }, [isAvailableTelpatOpen, loadPublicTelpatsRest]);

  // Periodic offset reporting while inside an active room
  useEffect(() => {
    if (!jamSession) return;
    const timer = window.setInterval(() => {
      const sock = telpatSocketRef.current;
      const audio = audioRef.current;
      if (!sock?.connected || !audio || !jamSessionRef.current) return;
      sock.emit('jam:progress_report', {
        jamId: jamSessionRef.current.id,
        progress: Number(audio.currentTime || 0),
      });
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [jamSession?.id]);

  // Handle /?jam=CODE invite link
  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    const inviteCode = sp.get('jam')?.trim().toUpperCase();
    if (!inviteCode) return;
    pendingInviteCodeRef.current = inviteCode;
    setIsAvailableTelpatOpen(true);
    void loadPublicTelpatsRest();
    if (user) {
      void handleJoinTelpat(inviteCode);
      pendingInviteCodeRef.current = null;
      navigate('/', { replace: true });
    }
  }, [location.search, user, handleJoinTelpat, loadPublicTelpatsRest, navigate]);

  if (isAuthLoading) {
    return <AppLoadingSplash progress={42} stage="در حال بارگذاری…" />;
  }

  if (!user && (location.pathname === '/login' || location.pathname === '/register')) {
    return (
      <div className="min-h-[100dvh] w-full bg-background flex items-center justify-center p-4 sm:p-6 overflow-y-auto">
        <Toaster position="top-center" theme="dark" closeButton richColors />
        <div className="w-full max-w-md m-auto">
          <AuthScreen
            authMode={location.pathname === '/register' ? 'register' : authMode}
            authSubmitting={authSubmitting}
            authFormError={authFormError}
            showForgotPassword={showForgotPassword}
            onToggleForgotPassword={() => setShowForgotPassword((v) => !v)}
            onSwitchMode={() => {
              setAuthMode(authMode === 'login' ? 'register' : 'login');
              setAuthFormError(null);
              setShowForgotPassword(false);
            }}
            onLogin={handleLogin}
            onRegister={handleRegister}
            onTrustClick={() => navigate('/trust')}
            onAuthSuccess={() => {
              void checkAuth();
              navigate('/', { replace: true });
            }}
            onCloseModal={() => navigate('/', { replace: true })}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-[100dvh] max-h-[100dvh] min-h-0 bg-black text-white overflow-hidden font-sans select-none">
      <Toaster position="top-center" theme="dark" closeButton richColors />
      <PwaInstallSheet />

      <NamayehUploadModal
        open={isNamayehUploadOpen}
        artistStudio={canUseArtistStudio}
        onClose={() => setIsNamayehUploadOpen(false)}
        onUploaded={() => {
          setIsNamayehUploadOpen(false);
          if (view !== 'namayeh') {
            setView('namayeh');
            navigate('/namayeh');
          }
        }}
      />
      <ArtistStudioModals
        musicOpen={artistMusicOpen}
        artistUsername={user?.username}
        onCloseMusic={() => setArtistMusicOpen(false)}
        onUploaded={() => void refreshCatalogFromServer()}
      />
      <audio 
        ref={audioRef}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={() => {
          const a = audioRef.current;
          if (a) {
            try { a.playbackRate = playbackRate; } catch {}
            syncPlaybackClock(a.currentTime || 0, a.duration);
          }
        }}
        onEnded={handleTrackEnded}
        onLoadStart={() => setIsBuffering(true)}
        onPlay={() => {
          if (audioRef.current) {
            try { audioRef.current.playbackRate = playbackRate; } catch {}
          }
          setIsPlaying(true);
        }}
        onPause={() => {
          setIsPlaying(false);
          if (trackingTrackRef.current?.path && audioRef.current) {
            saveLastPlayedTrack(
              trackingTrackRef.current,
              audioRef.current.currentTime || 0,
              Number.isFinite(audioRef.current.duration) ? audioRef.current.duration : trackingTrackRef.current.duration,
              true,
            );
          }
        }}
        onWaiting={() => setIsBuffering(true)}
        onPlaying={() => {
          setIsBuffering(false);
          const tr = trackingTrackRef.current;
          if (tr?.path) {
            trackAnalyticsEvent({
              event: 'playback_started',
              entityId: tr.path,
              entityTitle: tr.title || tr.name,
              artist: tr.artist,
            });
          }
        }}
        onCanPlay={() => setIsBuffering(false)}
        onError={(e) => {
          setIsBuffering(false);
          const target = e.target as HTMLAudioElement;
          const code = target.error?.code;
          console.error("Audio playback error:", target.error?.message || "Unknown error", "Code:", code);
          console.error("Failed source:", target.src);
          if (code === 1 || code == null) return;
          const path = trackingTrackRef.current?.path;
          if (!path) return;
          trackAnalyticsEvent({
            event: 'playback_error',
            entityId: path,
            entityTitle: trackingTrackRef.current?.title || trackingTrackRef.current?.name,
            artist: trackingTrackRef.current?.artist,
            errorCode: `media_${code}`,
          });
          if (code === 2 && offlineFallbackRef.current !== path) {
            offlineFallbackRef.current = path;
            void offlineObjectUrl(path).then((blob) => {
              const audio = audioRef.current;
              if (!blob || !audio) return;
              audio.src = blob;
              audio.load();
              void audio.play().catch(() => {
                URL.revokeObjectURL(blob);
              });
            });
            return;
          }
          if (code === 2) return;
          void handleMissingTrack(path);
        }}
        preload="auto"
      />

      {/* Mobile Library Drawer (full-width sheet from the right) */}
      <div className={`md:hidden fixed inset-0 z-[90] transition-opacity duration-200 ${isMobileMenuOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}>
        <button
          type="button"
          aria-label="Close library"
          className="absolute inset-0 bg-black/60 backdrop-blur-sm"
          onClick={() => setIsMobileMenuOpen(false)}
        />
        <aside
          className={`absolute top-0 right-0 h-[100dvh] w-full max-w-[22rem] bg-gradient-to-b from-[#1a1a1a] to-[#0d0d0d] border-l border-white/10 shadow-2xl flex flex-col transition-transform duration-300 ease-out will-change-transform ${isMobileMenuOpen ? 'translate-x-0' : 'translate-x-full'}`}
          aria-hidden={!isMobileMenuOpen}
        >
          {/* Header — profile chip */}
          <div className="px-3 pt-[max(0.75rem,env(safe-area-inset-top,0px)+0.35rem)] pb-3">
            <div className="mx-2 mb-1 flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.04] p-3">
            <button
              type="button"
              dir="rtl"
              onClick={() => {
                setIsMobileMenuOpen(false);
                if (!user) {
                  setIsAuthModalOpen(true);
                } else {
                  setIsProfileModalOpen(true);
                }
              }}
              className="flex items-center gap-3 min-w-0 text-right hover:opacity-90 transition flex-1"
            >
              <UserAvatar
                profilePic={user?.profilePic}
                profileColor={user?.profileColor}
                className="w-12 h-12"
                iconClassName="w-[48%] h-[48%]"
              />
              <div className="min-w-0 flex-1">
                <p className="text-[10px] uppercase tracking-[0.2em] font-black text-gray-400">
                  {user ? 'کتابخانه من' : 'کاربر مهمان'}
                </p>
                <p className="text-sm font-bold truncate">
                  {user ? user.displayName : 'ورود یا ثبت‌نام'}
                </p>
                <p className="text-[10px] text-teal-400/90 font-bold">
                  {user ? 'پروفایل' : 'ذخیره پلی‌لیست‌ها و علاقه‌مندی‌ها'}
                </p>
              </div>
              <ChevronDown size={16} className="text-gray-500 shrink-0 -scale-x-100" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => setIsMobileMenuOpen(false)}
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/10 active:scale-95 transition shrink-0"
              aria-label="بستن"
            >
              <X size={20} />
            </button>
            </div>
          </div>

          {/* Search & Tabs (only for logged-in users with library items) */}
          {user ? (
            <>
              <div className="px-4 pt-3">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" size={16} />
                  <input
                    type="text"
                    value={libraryQuery}
                    onChange={(e) => setLibraryQuery(e.target.value)}
                    placeholder="جستجو در کتابخانه شما"
                    className="w-full bg-white/5 border border-white/10 rounded-xl py-2.5 pl-9 pr-9 text-sm focus:ring-1 focus:ring-white outline-none"
                  />
                  {libraryQuery ? (
                    <button
                      type="button"
                      onClick={() => setLibraryQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-gray-400 hover:text-white hover:bg-white/10"
                      aria-label="پاک کردن"
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="px-4 pt-3">
                <div className="flex items-center gap-1 bg-white/5 rounded-xl p-1 border border-white/10">
                  {([
                    { id: 'all', label: 'همه' },
                    { id: 'playlists', label: 'لیست‌پخش‌ها' },
                  ] as const).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setLibraryTab(t.id)}
                      className={`flex-1 px-2 py-2 rounded-lg text-[11px] font-black uppercase tracking-wider transition-colors ${libraryTab === t.id ? 'bg-white text-black' : 'text-gray-300'}`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : null}

          {/* Drawer Content */}
          <div className="flex-1 overflow-y-auto custom-scrollbar px-3 pt-3 pb-[calc(9.5rem+env(safe-area-inset-bottom,0px))] space-y-1" dir="rtl">
            {!user ? (
              <div className="space-y-4">
                <div className="rounded-2xl border border-teal-500/20 bg-teal-500/[0.06] p-4 space-y-3">
                  <p className="text-sm font-black text-white">به خیمه خوش آمدید</p>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    برای ذخیره نواهای پسندیده، ساخت پلی‌لیست و همگام‌سازی روی همه دستگاه‌ها وارد شوید.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      setAuthMode('login');
                      setIsAuthModalOpen(true);
                    }}
                    className="w-full min-h-[44px] rounded-xl bg-teal-500 hover:bg-teal-400 text-[#041412] text-sm font-black transition-colors cursor-pointer"
                  >
                    ورود / ثبت‌نام
                  </button>
                </div>

                <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-black text-slate-200">
                      <Wifi size={15} className={dataSaverActive ? 'text-teal-400' : 'text-slate-400'} />
                      حالت صرفه‌جویی اینترنت
                    </span>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${dataSaverActive ? 'bg-teal-500/20 text-teal-300' : 'bg-white/10 text-slate-400'}`}>
                      {dataSaverActive ? 'فعال (۶۴kbps)' : 'کیفیت اصلی'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([
                      { id: 'off', label: 'اصلی' },
                      { id: 'auto', label: 'خودکار' },
                      { id: 'on', label: '۶۴k' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleChangeDataSaverMode(opt.id)}
                        className={`min-h-[34px] rounded-xl text-[11px] font-bold transition cursor-pointer ${
                          dataSaverMode === opt.id
                            ? 'bg-teal-500 text-[#041412]'
                            : 'bg-white/[0.05] text-slate-300 hover:bg-white/10'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setView('offline');
                    navigate('/offline');
                    setIsMobileMenuOpen(false);
                  }}
                  className="w-full min-h-[46px] flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl border border-white/10 bg-white/[0.04] text-slate-200 hover:bg-white/[0.08] transition cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 text-sm font-bold">
                    <HardDrive size={18} className="text-cyan-400" aria-hidden />
                    کتابخانه آفلاین
                  </span>
                  <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                    {offlineSaved.length > 0 ? `${offlineSaved.length.toLocaleString('fa-IR')} نوا` : 'پخش بدون نت'}
                  </span>
                </button>

                {!isPwaInstalled && !eitaa.isEitaaMode ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      setIsOpenAppSheetOpen(true);
                    }}
                    className="w-full min-h-[48px] flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl border border-white/10 bg-white/[0.04] text-teal-300 hover:bg-white/[0.08] transition cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 text-sm font-bold">
                      <Smartphone size={18} aria-hidden />
                      باز کردن اپلیکیشن
                    </span>
                    <ChevronDown size={15} className="-rotate-90 rtl:rotate-90 opacity-70" aria-hidden />
                  </button>
                ) : null}

                {!eitaa.isEitaaMode && siteLinks.filter((l) => (l.placement === 'drawer' || l.placement === 'both') && l.url).length > 0 ? (
                  <nav aria-label="لینک‌های خیمه" className="pt-2 border-t border-white/10 space-y-1">
                    {siteLinks
                      .filter((l) => (l.placement === 'drawer' || l.placement === 'both') && l.url)
                      .map((item) => {
                        const isExternal = /^https?:\/\//i.test(item.url);
                        const openNew = item.openInNewTab && isExternal;
                        return (
                          <a
                            key={item.id}
                            href={item.url}
                            target={openNew ? '_blank' : undefined}
                            rel={isExternal ? 'noopener noreferrer' : undefined}
                            onClick={() => setIsMobileMenuOpen(false)}
                            className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-sm font-bold text-slate-200 hover:bg-white/5 hover:text-teal-300 transition-colors"
                          >
                            <span className="truncate">{item.label}</span>
                            {openNew ? <ExternalLink size={14} className="shrink-0 opacity-60" aria-hidden /> : null}
                          </a>
                        );
                      })}
                  </nav>
                ) : null}
              </div>
            ) : (
              <>
                {!libraryQuery && (
                  <button
                    type="button"
                    onClick={createPlaylist}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 mb-3 rounded-xl border border-dashed border-white/15 text-teal-400 hover:bg-white/5 transition active:scale-[0.99]"
                  >
                    <PlusSquare size={18} />
                    <span className="text-sm font-bold">ایجاد پلی‌لیست</span>
                  </button>
                )}
                {libraryTab === 'all' && !libraryQuery && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (!requireAuth('برای مشاهده نواهای پسندیده وارد شوید.')) return;
                        setView('favorites');
                        navigate('/favorites');
                        setIsMobileMenuOpen(false);
                      }}
                      className="w-full text-right flex flex-row items-center gap-2.5 py-1.5 px-2 rounded-lg hover:bg-white/5 transition active:scale-[0.99]"
                    >
                      <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-purple-600 to-blue-500 flex items-center justify-center shrink-0 shadow-lg">
                        <Heart size={18} fill="white" className="text-white" />
                      </div>
                      <div className="min-w-0 flex-1 text-right">
                        <p className="font-bold text-sm truncate">نواهای پسندیده</p>
                        <p className="text-[11px] text-gray-400">
                          لیست پخش • {formatNoheCountMicro(favorites.length)}{' '}
                          <span className="text-[9px] text-gray-500">نوحه / نوا</span>
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setView('offline');
                        navigate('/offline');
                        setIsMobileMenuOpen(false);
                      }}
                      className="w-full text-right flex flex-row items-center gap-2.5 py-1.5 px-2 rounded-lg hover:bg-white/5 transition active:scale-[0.99]"
                    >
                      <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-cyan-700 to-teal-600 flex items-center justify-center shrink-0 shadow-lg">
                        <HardDrive size={18} className="text-white" />
                      </div>
                      <div className="min-w-0 flex-1 text-right">
                        <p className="font-bold text-sm truncate">کتابخانه آفلاین</p>
                        <p className="text-[11px] text-gray-400 tabular-nums">
                          {offlineSaved.length > 0 ? `${offlineSaved.length.toLocaleString('fa-IR')} نوا ذخیره شده` : 'پخش بدون اینترنت'}
                        </p>
                      </div>
                    </button>
                  </>
                )}
                {favoritePlaylists
                  .filter((p) => !libraryQuery || (p.name || '').toLowerCase().includes(libraryQuery.toLowerCase()))
                  .map((playlist) => (
                    <button
                      key={`fav-${playlist.id || playlist.path || playlist.name}`}
                      type="button"
                      onClick={() => { openSavedLibraryPlaylist(playlist); setIsMobileMenuOpen(false); }}
                      className="w-full text-right flex flex-row items-center gap-2.5 py-1.5 px-2 rounded-lg hover:bg-white/5 transition active:scale-[0.99]"
                    >
                      <div className="w-10 h-10 rounded-lg bg-[#282828] overflow-hidden shrink-0">
                        <PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" iconSize={22} />
                      </div>
                      <div className="min-w-0 flex-1 text-right">
                        <p className="font-bold text-sm truncate">{playlist.name}</p>
                        <p className="text-[11px] text-gray-400 truncate">{playlistLibrarySubtitle(playlist)}</p>
                      </div>
                    </button>
                  ))}
                {privateLibraryPlaylists
                  .filter((p) => !libraryQuery || (p.name || '').toLowerCase().includes(libraryQuery.toLowerCase()))
                  .map((playlist) => (
                    <button
                      key={`mine-${playlist.id}`}
                      type="button"
                      onClick={() => { setCurrentPlaylist(playlist); setView('playlist'); navigate(`/playlist/${playlist.owner || user?.username}/${playlist.id}`); setIsMobileMenuOpen(false); }}
                      className="w-full text-right flex flex-row items-center gap-2.5 py-1.5 px-2 rounded-lg hover:bg-white/5 transition active:scale-[0.99]"
                    >
                      <div className="w-10 h-10 rounded-lg bg-[#282828] overflow-hidden shrink-0">
                        <PlaylistCoverThumb playlist={playlist} className="w-full h-full object-cover" iconSize={22} />
                      </div>
                      <div className="min-w-0 flex-1 text-right">
                        <p className="font-bold text-sm truncate">{playlist.name}</p>
                        <p className="text-[11px] text-gray-400 truncate">{playlistLibrarySubtitle(playlist, { userDisplayName: user?.displayName })}</p>
                      </div>
                    </button>
                  ))}
                {libraryQuery && (favoritePlaylists.filter((p) => (p.name || '').toLowerCase().includes(libraryQuery.toLowerCase())).length + userPlaylists.filter((p) => (p.name || '').toLowerCase().includes(libraryQuery.toLowerCase())).length) === 0 ? (
                  <div className="py-10 text-center text-gray-500 text-sm">هیچ موردی یافت نشد "{libraryQuery}"</div>
                ) : null}
                {!libraryQuery && favoritePlaylists.length === 0 && userPlaylists.length === 0 && libraryTab === 'playlists' ? (
                  <div className="py-10 text-center text-gray-500 text-sm">هنوز لیست پخشی ندارید. با استفاده از دکمه + در صفحه اصلی یکی بسازید.</div>
                ) : null}

                {!eitaa.isEitaaMode && siteLinks.filter((l) => (l.placement === 'drawer' || l.placement === 'both') && l.url).length > 0 ? (
                  <nav aria-label="لینک‌های خیمه" className="mt-4 pt-3 border-t border-white/10 space-y-1">
                    {siteLinks
                      .filter((l) => (l.placement === 'drawer' || l.placement === 'both') && l.url)
                      .map((item) => {
                        const isExternal = /^https?:\/\//i.test(item.url);
                        const openNew = item.openInNewTab && isExternal;
                        return (
                          <a
                            key={item.id}
                            href={item.url}
                            target={openNew ? '_blank' : undefined}
                            rel={isExternal ? 'noopener noreferrer' : undefined}
                            onClick={() => setIsMobileMenuOpen(false)}
                            className="w-full min-h-[40px] flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-bold text-slate-300 hover:bg-white/5 hover:text-teal-300 transition-colors"
                          >
                            <span className="truncate">{item.label}</span>
                            {openNew ? <ExternalLink size={13} className="shrink-0 opacity-60" aria-hidden /> : null}
                          </a>
                        );
                      })}
                  </nav>
                ) : null}

                <div className="mt-4 pt-3 border-t border-white/10">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-xs font-black text-slate-200">
                        <Wifi size={14} className={dataSaverActive ? 'text-teal-400' : 'text-slate-400'} />
                        صرفه‌جویی اینترنت
                      </span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${dataSaverActive ? 'bg-teal-500/20 text-teal-300' : 'bg-white/10 text-slate-400'}`}>
                        {dataSaverActive ? '۶۴kbps' : 'اصلی'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {([
                        { id: 'off', label: 'اصلی' },
                        { id: 'auto', label: 'خودکار' },
                        { id: 'on', label: '۶۴k' },
                      ] as const).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleChangeDataSaverMode(opt.id)}
                          className={`min-h-[34px] rounded-xl text-[11px] font-bold transition cursor-pointer ${
                            dataSaverMode === opt.id
                              ? 'bg-teal-500 text-[#041412]'
                              : 'bg-white/[0.05] text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>

        </aside>
      </div>

      {/* Sidebar (desktop only) */}
      <aside className="hidden md:flex md:relative z-50 w-72 lg:w-[308px] shrink-0 min-h-0 h-[100dvh] max-h-[100dvh] bg-black flex-col p-2 gap-2 border-l border-white/5 overflow-hidden">
        {user ? (
          <div className="bg-[#121212] rounded-lg p-3.5 space-y-3 shrink-0">
            <div 
              onClick={() => { setView('home'); navigate('/'); setIsMobileMenuOpen(false); }}
              className={`flex items-center gap-3.5 transition-colors px-2 py-1 cursor-pointer ${view === 'home' ? 'text-white' : 'text-gray-400 hover:text-white'}`}
            >
              <Home size={22} />
              <span className="font-bold text-sm">خانه</span>
            </div>
            <div 
              onClick={() => { setView('search'); navigate('/search'); setIsMobileMenuOpen(false); }}
              className={`flex items-center gap-3.5 transition-colors px-2 py-1 cursor-pointer ${view === 'search' ? 'text-white' : 'text-gray-400 hover:text-white'}`}
            >
              <Search size={22} />
              <span className="font-bold text-sm">جستجو</span>
            </div>
            <div 
              onClick={() => {
                setView('stats');
                navigate('/stats');
                setIsMobileMenuOpen(false);
              }}
              className={`flex items-center gap-3.5 transition-colors px-2 py-1 cursor-pointer ${view === 'stats' ? 'text-white' : 'text-gray-400 hover:text-white'}`}
            >
              <BarChart2 size={22} />
              <span className="font-bold text-sm">آمار و تحلیل</span>
            </div>
            <div 
              onClick={() => {
                setView('offline');
                navigate('/offline');
                setIsMobileMenuOpen(false);
              }}
              className={`flex items-center gap-3.5 transition-colors px-2 py-1 cursor-pointer ${view === 'offline' ? 'text-teal-400' : 'text-gray-400 hover:text-white'}`}
            >
              <HardDrive size={22} />
              <span className="font-bold text-sm flex-1">کتابخانه آفلاین</span>
              {offlineSaved.length > 0 ? (
                <span className="text-[11px] font-bold text-slate-400 tabular-nums">
                  {offlineSaved.length.toLocaleString('fa-IR')}
                </span>
              ) : null}
            </div>
            {navVisibility.explore ? (
              <div 
                onClick={() => { openExplore('all'); setIsMobileMenuOpen(false); }}
                className={`flex items-center gap-3.5 transition-colors px-2 py-1 cursor-pointer ${['genre', 'artist', 'category', 'genres_list'].includes(view) ? 'text-white' : 'text-gray-400 hover:text-white'}`}
              >
                <Compass size={22} />
                <span className="font-bold text-sm">کاوش</span>
              </div>
            ) : null}

            {navVisibility.namayeh ? (
              <div
                onClick={() => { setView('namayeh'); navigate('/namayeh'); setIsMobileMenuOpen(false); }}
                className={`flex items-center gap-3.5 transition-colors px-2 py-1 cursor-pointer ${view === 'namayeh' ? 'text-teal-400' : 'text-gray-400 hover:text-white'}`}
              >
                <Clapperboard size={22} />
                <span className="font-bold text-sm">نمایه‌ها</span>
              </div>
            ) : null}
            {navVisibility.mahfel && !eitaa.isEitaaMode ? (
              <div
                onClick={() => {
                  if (jamSession) {
                    setView('jam');
                    navigate('/telpat');
                  } else {
                    setIsAvailableTelpatOpen(true);
                  }
                  setIsMobileMenuOpen(false);
                }}
                className={`flex items-center gap-3.5 transition-colors px-2 py-1 cursor-pointer ${view === 'jam' ? 'text-[var(--kh-accent)]' : 'text-gray-400 hover:text-white'}`}
              >
                <Radio size={22} />
                <span className="font-bold text-sm flex-1">محفل</span>
                {jamSession ? (
                  <span className="w-2 h-2 rounded-full bg-[var(--kh-accent)]" aria-label="اتاق فعال" />
                ) : null}
              </div>
            ) : null}
            {donateLink && !eitaa.isEitaaMode ? (
              <div
                onClick={() => {
                  openSafeExternalUrl(donateLink.url);
                  setIsMobileMenuOpen(false);
                }}
                className="flex items-center gap-3.5 transition-colors px-2 py-1 cursor-pointer text-amber-300/90 hover:text-amber-200"
              >
                <Coffee size={22} />
                <span className="font-bold text-sm">{donateLink.label}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        <YourLibrarySidebar
          isAuthenticated={Boolean(user)}
          userDisplayName={user?.displayName}
          userUsername={user?.username}
          favoritesCount={favorites.length}
          favoritePlaylists={favoritePlaylists}
          privatePlaylists={privateLibraryPlaylists}
          followedArtists={libraryFollowedArtists}
          folders={libraryFolders}
          activeView={view}
          activePlaylistId={currentPlaylist?.id || currentPlaylist?.name || null}
          siteLinks={eitaa.isEitaaMode ? [] : siteLinks}
          hideFooterLinks={eitaa.isEitaaMode}
          onRequestAuthForCreate={() => {
            setAuthMode('login');
            setIsAuthModalOpen(true);
          }}
          onCreatePlaylist={createPlaylist}
          onCreateFolder={handleCreateLibraryFolder}
          onDeleteFolder={handleDeleteLibraryFolder}
          onDropTrackToPlaylist={(pid, tr) => void addToPlaylist(pid, tr)}
          onDropTrackToFolder={handleDropTrackToFolder}
          onDropPlaylistToFolder={handleDropPlaylistToFolder}
          onRemoveTrackFromFolder={handleRemoveTrackFromFolder}
          onRemovePlaylistFromFolder={handleRemovePlaylistFromFolder}
          onOpenFavorites={() => {
            if (!requireAuth('برای مشاهده نواهای پسندیده وارد شوید.')) return;
            setView('favorites');
            navigate('/favorites');
            setIsMobileMenuOpen(false);
          }}
          onOpenSavedPlaylist={(pl) => {
            openSavedLibraryPlaylist(pl);
            setIsMobileMenuOpen(false);
          }}
          onOpenMyPlaylist={(pl) => {
            setCurrentPlaylist(pl);
            setView('playlist');
            navigate(`/playlist/${pl.owner || user?.username}/${pl.id}`);
            setIsMobileMenuOpen(false);
          }}
          onOpenArtist={(art) => {
            if (art.username) {
              openArtistProfile(art.username);
            } else {
              goToArtistIfKnown(art.displayName || art.name);
            }
            setIsMobileMenuOpen(false);
          }}
          onPlayTrack={(tr, q) => void playTrack(tr, q)}
          onFollowArtist={(artist) => void handleFollowArtistFromDrag(artist)}
        />
      </aside>

      {/* Mobile Navigation Bar */}
      {/* Ambient background glows (lightweight static radial gradient on mobile/reduced-motion to eliminate GPU blur overdraw) */}
      <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden">
        {preferStaticAmbient ? (
          <div
            aria-hidden
            className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,_rgba(20,184,166,0.14),_transparent_55%),radial-gradient(ellipse_at_bottom_right,_rgba(6,182,212,0.11),_transparent_55%)]"
          />
        ) : (
          <>
            <motion.div
              animate={
                ambientMotionActive
                  ? {
                      scale: [1.1, 1.35, 1.1],
                      opacity: [0.06, 0.12, 0.06],
                      x: [0, 60, 0],
                      y: [0, -40, 0],
                    }
                  : { scale: 1, opacity: 0.04, x: 0, y: 0 }
              }
              transition={
                ambientMotionActive
                  ? { duration: 15, repeat: Infinity, ease: 'linear' }
                  : { duration: 0.35 }
              }
              className="absolute -top-[20%] -left-[10%] w-[60%] h-[60%] rounded-full bg-teal-500/30 blur-[130px]"
            />
            <motion.div
              animate={
                ambientMotionActive
                  ? {
                      scale: [1.1, 1.25, 1.1],
                      opacity: [0.07, 0.14, 0.07],
                      x: [0, -70, 0],
                      y: [0, 50, 0],
                    }
                  : { scale: 1, opacity: 0.04, x: 0, y: 0 }
              }
              transition={
                ambientMotionActive
                  ? { duration: 20, repeat: Infinity, ease: 'linear', delay: 2 }
                  : { duration: 0.35 }
              }
              className="absolute -bottom-[15%] -right-[5%] w-[55%] h-[55%] rounded-full bg-cyan-500/25 blur-[160px]"
            />
            <motion.div
              animate={
                ambientMotionActive
                  ? {
                      scale: [1.1, 1.4, 1.1],
                      opacity: [0, 0.08, 0],
                      x: [-60, 0, -60],
                    }
                  : { scale: 1, opacity: 0.03, x: 0 }
              }
              transition={
                ambientMotionActive
                  ? { duration: 28, repeat: Infinity, ease: 'linear', delay: 5 }
                  : { duration: 0.35 }
              }
              className="absolute top-1/4 right-1/4 w-[40%] h-[40%] rounded-full bg-teal-400/15 blur-[140px]"
            />
          </>
        )}
      </div>

      <nav
        aria-label="ناوبری موبایل"
        className={`md:hidden fixed bottom-0 left-0 right-0 z-[70] flex justify-around items-end px-2 pt-3 h-[calc(4.15rem+env(safe-area-inset-bottom,0px))] pb-[calc(0.35rem+env(safe-area-inset-bottom,0px))] bg-gradient-to-t from-black via-black/95 to-black/75 backdrop-blur-md${immersiveNamayeh ? ' hidden' : ''}`}
      >
        <button
          type="button"
          onClick={() => { setView('home'); navigate('/'); setIsMobileMenuOpen(false); }}
          className={`flex min-w-[3.5rem] min-h-[2.75rem] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${view === 'home' ? 'text-white' : 'text-white/55'}`}
        >
          <Home size={22} strokeWidth={view === 'home' ? 2.4 : 1.8} />
          <span className={`text-[10.5px] leading-none ${view === 'home' ? 'font-bold' : 'font-medium'}`}>خانه</span>
        </button>
        <button
          type="button"
          onClick={() => { setView('search'); navigate('/search'); setIsMobileMenuOpen(false); window.setTimeout(() => searchInputRef.current?.focus(), 60); }}
          className={`flex min-w-[3.5rem] min-h-[2.75rem] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${view === 'search' ? 'text-white' : 'text-white/55'}`}
        >
          <Search size={22} strokeWidth={view === 'search' ? 2.4 : 1.8} />
          <span className={`text-[10.5px] leading-none ${view === 'search' ? 'font-bold' : 'font-medium'}`}>جستجو</span>
        </button>
        {navVisibility.explore ? (
          <button
            type="button"
            onClick={() => { openExplore('all'); setIsMobileMenuOpen(false); }}
            className={`flex min-w-[3.5rem] min-h-[2.75rem] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${['genre', 'artist', 'category', 'genres_list'].includes(view) ? 'text-white' : 'text-white/55'}`}
          >
            <Compass size={22} strokeWidth={['genre', 'artist', 'category', 'genres_list'].includes(view) ? 2.4 : 1.8} />
            <span className={`text-[10.5px] leading-none ${['genre', 'artist', 'category', 'genres_list'].includes(view) ? 'font-bold' : 'font-medium'}`}>کاوش</span>
          </button>
        ) : null}
        {navVisibility.namayeh ? (
          <button
            type="button"
            onClick={() => { setView('namayeh'); navigate('/namayeh'); setIsMobileMenuOpen(false); }}
            className={`flex min-w-[3.5rem] min-h-[2.75rem] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${view === 'namayeh' ? 'text-[#14b8a6]' : 'text-white/55'}`}
          >
            <Clapperboard size={22} strokeWidth={view === 'namayeh' ? 2.4 : 1.8} />
            <span className={`text-[10.5px] leading-none ${view === 'namayeh' ? 'font-bold' : 'font-medium'}`}>نمایه‌ها</span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setIsMobileMenuOpen(true)}
          className={`flex min-w-[3.5rem] min-h-[2.75rem] flex-col items-center justify-center gap-1 transition-colors active:scale-95 ${isMobileMenuOpen ? 'text-white' : 'text-white/55'}`}
        >
          <Library size={22} strokeWidth={isMobileMenuOpen ? 2.4 : 1.8} />
          <span className={`text-[10.5px] leading-none ${isMobileMenuOpen ? 'font-bold' : 'font-medium'}`}>کتابخانه</span>
        </button>
      </nav>

      {/* Main Content */}
      <main className={`flex-1 flex flex-col min-h-0 overflow-hidden relative transition-[padding] duration-300 ${view === 'genres_list' || view === 'playlist' ? 'bg-[#121212]' : 'bg-gradient-to-b from-[#1e1e1e] to-[#121212]'} ${immersiveNamayeh ? 'pb-0' : currentTrack ? 'pb-[calc(9.6rem+env(safe-area-inset-bottom,0px))] md:pb-24' : 'pb-[calc(5rem+env(safe-area-inset-bottom,0px))] md:pb-24'}`}>
        {/* Header */}
        {!immersiveNamayeh ? (
        <header
          className={`h-[calc(3.75rem+env(safe-area-inset-top,0px))] sm:h-[calc(4.25rem+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)] shrink-0 relative flex items-center justify-between gap-2.5 sm:gap-3 px-3.5 sm:px-6 md:px-7 sticky top-0 z-20 md:backdrop-blur-xl border-b transition-all ${
            view === 'playlist' || view === 'artist' || view === 'genre' || view === 'category'
              ? 'bg-[#080808]/95 md:bg-[#080808]/92 border-white/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.55)]'
              : 'bg-[#0a0f0e]/95 md:bg-[#0a0f0e]/85 border-white/[0.07] shadow-[0_6px_24px_rgba(0,0,0,0.28)]'
          }`}
          dir="rtl"
        >
          {/* RTL Start (Right Side): Brand Logo (+ Wordmark for Guest only; Logo-only for Logged-In) */}
          <div className="flex items-center gap-2.5 shrink-0 min-w-0">
            <button
              type="button"
              onClick={() => { setView('home'); navigate('/'); }}
              className="flex items-center gap-2.5 min-w-0 hover:opacity-90 transition-opacity cursor-pointer"
              aria-label={BRAND_NAME}
            >
              <img
                src={APP_LOGO_URL}
                alt={BRAND_NAME}
                width={42}
                height={42}
                className="h-9 w-9 sm:h-10 sm:w-10 object-contain shrink-0"
                decoding="async"
              />
            </button>
          </div>

          {/* Mobile Quick Search Pill (1-tap jump to search & lyrics search) */}
          <button
            type="button"
            onClick={() => {
              setView('search');
              navigate('/search');
              window.setTimeout(() => searchInputRef.current?.focus(), 60);
            }}
            className="md:hidden flex-1 min-w-0 h-9 rounded-full bg-[#1a2020] border border-white/[0.08] px-3 flex items-center gap-2 text-right text-xs text-slate-400 hover:text-white active:scale-[0.99] transition cursor-pointer"
            aria-label="جستجوی نوا یا مصرع"
          >
            <Search size={14} className="shrink-0 text-teal-400" />
            <span className="truncate">{searchQuery.trim() ? searchQuery : 'جستجوی نوا یا مصرع...'}</span>
          </button>

          {/* Center (Desktop md+): Home Icon + Unified Search Box with Minimal Divider & Genres Icon */}
          <div className="hidden md:flex items-center justify-center flex-1 max-w-xl mx-auto px-2 min-w-0">
            <div className="flex items-center gap-2 w-full">
              {user ? (
                <button
                  type="button"
                  onClick={() => { setView('home'); navigate('/'); }}
                  aria-label="خانه"
                  title="خانه"
                  className={`w-10 h-10 rounded-full flex items-center justify-center border transition shrink-0 cursor-pointer ${
                    view === 'home'
                      ? 'bg-white/15 border-white/20 text-white'
                      : 'bg-[#1c2121] border-white/[0.08] text-slate-300 hover:text-white hover:bg-[#242a2a]'
                  }`}
                >
                  <Home size={19} />
                </button>
              ) : null}

              <div className="relative flex-1 min-w-0 flex flex-col">
                <div className="flex items-center w-full rounded-full bg-[#1f2424] border border-white/[0.08] focus-within:ring-2 focus-within:ring-teal-400/70 transition overflow-hidden">
                  <Search className="mr-3.5 text-gray-400 shrink-0 pointer-events-none" size={17} />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchQuery}
                    onFocus={() => {
                      if (view !== 'search') {
                        setView('search');
                        navigate('/search');
                      }
                    }}
                    onChange={(e) => {
                      if (view !== 'search') {
                        setView('search');
                        navigate('/search');
                      }
                      handleSearch(e.target.value);
                    }}
                    onKeyDown={onSearchKeyDown}
                    placeholder="نام نوا، مداح یا یک مصرع از شعر..."
                    className="flex-1 min-w-0 bg-transparent py-2.5 px-2.5 text-xs sm:text-sm text-white placeholder:text-slate-400 outline-none"
                    aria-busy={searchWorking}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => { handleSearch(''); searchInputRef.current?.focus(); }}
                      className="p-1.5 rounded-full text-gray-400 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
                      aria-label="پاک کردن جستجو"
                    >
                      <X size={14} />
                    </button>
                  ) : null}

                  {/* Subtle Minimal Divider + Genres Browse Icon Inside Search Box */}
                  <span className="h-5 w-px bg-white/15 mx-1.5 shrink-0" aria-hidden />
                  <button
                    type="button"
                    onClick={() => openExplore('genres')}
                    title="سبک‌ها و دسته‌بندی‌ها"
                    aria-label="سبک‌ها"
                    className={`pl-3.5 pr-2 py-2 flex items-center justify-center transition cursor-pointer shrink-0 ${
                      view === 'genres_list' && activeExploreSection === 'genres'
                        ? 'text-teal-300'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <LayoutGrid size={17} />
                  </button>
                </div>

                {view === 'search' && searchWorking ? (
                  <div className="search-progress-track w-full mt-1" role="progressbar" aria-valuetext="در حال جستجو">
                    <div className="search-progress-fill" />
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* RTL End (Left Side): Logged-In = Install App + spacing (~15px) + Notification Bell + Circular Avatar */}
          <div className="flex items-center gap-2 shrink-0">
            {user ? (
              <div className="flex items-center">
                {/* Install App Button with ~15px spacing before notification/avatar */}
                {!eitaa.isEitaaMode ? (
                  <button
                    type="button"
                    onClick={() => setIsOpenAppSheetOpen(true)}
                    className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/10 text-white text-xs font-bold px-3.5 py-2 transition cursor-pointer me-4"
                  >
                    <Smartphone size={15} className="text-teal-300 shrink-0" />
                    <span>نصب خیمه</span>
                  </button>
                ) : null}

                <div className="flex items-center gap-2.5">
                  {/* Notifications Bell */}
                  <div className="relative">
                    <button 
                      type="button"
                      onClick={() => {
                        const next = !isNotificationsOpen;
                        if (next) {
                          isNotificationsOpenRef.current = true;
                          setNotifsPanelLoading(true);
                          void loadNotifications().finally(() => setNotifsPanelLoading(false));
                        } else {
                          isNotificationsOpenRef.current = false;
                        }
                        setIsNotificationsOpen(next);
                      }}
                      className="w-9 h-9 flex items-center justify-center text-gray-300 hover:text-white transition-colors relative rounded-full hover:bg-white/10 cursor-pointer"
                      aria-expanded={isNotificationsOpen}
                      aria-haspopup="dialog"
                      aria-label="اعلان‌ها"
                    >
                      <Bell size={19} />
                      {unreadNotifications > 0 && (
                        <span className="absolute -top-0.5 -right-0.5 min-w-[1.125rem] h-[1.125rem] px-0.5 bg-red-500 text-white text-[10px] font-black rounded-full flex items-center justify-center shadow-lg border-2 border-[#121212]">
                          {unreadNotifications > 99 ? '99+' : unreadNotifications}
                        </span>
                      )}
                    </button>

                    {typeof document !== 'undefined' && isNotificationsOpen
                      ? createPortal(
                          <>
                            <div
                              className="fixed inset-0 z-[480] bg-black/75 backdrop-blur-md"
                              onClick={() => {
                                isNotificationsOpenRef.current = false;
                                setIsNotificationsOpen(false);
                              }}
                              aria-hidden
                            />
                            <div
                              className="khime-notification-ui fixed z-[481] w-[min(26rem,calc(100vw-1.5rem))] max-h-[min(34rem,82vh)] left-1/2 -translate-x-1/2 top-[max(4.75rem,calc(env(safe-area-inset-top,0px)+3.75rem))] md:left-6 md:right-auto md:translate-x-0 md:top-[4.75rem] rounded-[1.35rem] overflow-hidden flex flex-col border border-white/[0.1] bg-[#0a0a0a]/95 shadow-[0_40px_100px_rgba(0,0,0,0.85)] ring-1 ring-teal-500/10 backdrop-blur-2xl"
                              onClick={(e) => e.stopPropagation()}
                              role="dialog"
                              aria-label="اعلان‌ها"
                            >
                              <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between bg-gradient-to-r from-teal-950/40 via-black/40 to-black/60">
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-teal-500/20 border border-teal-400/25 text-teal-300 shadow-inner shrink-0">
                                    <Bell size={18} />
                                  </span>
                                  <div className="min-w-0">
                                    <h3 className="text-base font-black text-white tracking-tight">اعلان‌ها</h3>
                                    <p className="text-[11px] text-teal-200/70 font-medium truncate">اخبار و به‌روزرسانی‌ها</p>
                                  </div>
                                </div>
                                <button 
                                  type="button"
                                  onClick={() => {
                                    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
                                    setUnreadNotifications(0);
                                    if (user) {
                                      localStorage.setItem(`lastReadNotif_${user.username}`, Date.now().toString());
                                    }
                                  }}
                                  className="text-[11px] text-teal-300 hover:text-white font-black uppercase tracking-wider shrink-0 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
                                >
                                  پاک کردن همه
                                </button>
                              </div>
                              <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center gap-1.5 bg-black/30">
                                <button
                                  type="button"
                                  onClick={() => setNotifFilter('all')}
                                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                                    notifFilter === 'all' ? 'bg-teal-500/20 text-teal-200' : 'text-slate-400 hover:text-white hover:bg-white/5'
                                  }`}
                                >
                                  همه اعلان‌ها
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setNotifFilter('releases')}
                                  className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                                    notifFilter === 'releases' ? 'bg-teal-500/20 text-teal-200' : 'text-slate-400 hover:text-white hover:bg-white/5'
                                  }`}
                                >
                                  انتشارهای جدید
                                </button>
                              </div>
                              <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar bg-gradient-to-b from-black/20 to-transparent">
                                {(() => {
                                  const visibleNotifs =
                                    notifFilter === 'releases'
                                      ? notifications.filter((n) => n.category === 'release')
                                      : notifications;
                                  if (notifsPanelLoading) {
                                    return (
                                      <div className="p-3 space-y-2.5" role="status" aria-label="در حال همگام‌سازی اعلان‌ها">
                                        {Array.from({ length: 4 }).map((_, i) => (
                                          <TrackRowSkeleton key={i} />
                                        ))}
                                      </div>
                                    );
                                  }
                                  if (visibleNotifs.length > 0) {
                                    return (
                                      <div className="p-3 space-y-2.5">
                                        {visibleNotifs.map((n) => {
                                          const targetLink = n.deepLink || n.actionUrl || null;
                                          const isRelease = n.category === 'release';
                                          return (
                                            <article
                                              key={n.id}
                                              onClick={() => {
                                                if (targetLink && typeof targetLink === 'string' && targetLink.startsWith('/')) {
                                                  setIsNotificationsOpen(false);
                                                  navigate(targetLink);
                                                }
                                              }}
                                              className={`rounded-2xl border p-4 transition-colors ${
                                                targetLink ? 'cursor-pointer hover:bg-white/[0.08]' : ''
                                              } ${
                                                isRelease
                                                  ? 'border-teal-500/30 bg-teal-500/[0.06]'
                                                  : 'border-white/[0.06] bg-white/[0.03]'
                                              } ${!n.read ? 'ring-1 ring-teal-500/25' : ''}`}
                                            >
                                              <div className="flex gap-3 items-start">
                                                {n.imageUrl ? (
                                                  <img
                                                    src={n.imageUrl}
                                                    alt=""
                                                    className="w-11 h-11 rounded-xl object-cover shrink-0 bg-[#1a2222]"
                                                    onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                                  />
                                                ) : null}
                                                <div className="flex-1 min-w-0">
                                                  <p className="text-[11px] font-bold text-teal-300/90 mb-0.5">
                                                    {isRelease ? 'انتشار جدید از مداح دنبال‌شده' : 'اطلاع‌رسانی'}
                                                  </p>
                                                  <h4 className="text-[14px] font-black text-white leading-snug">{notificationDisplayTitle(n.title)}</h4>
                                                  <p className="text-[12px] text-gray-300/95 leading-relaxed mt-1">{notificationDisplayMessage(n.message)}</p>
                                                  <time className="text-[11px] text-gray-500 mt-2 block font-semibold tabular-nums">
                                                    {formatNotificationRelativeTime(n.timestamp)}
                                                  </time>
                                                </div>
                                              </div>
                                            </article>
                                          );
                                        })}
                                      </div>
                                    );
                                  }
                                  return (
                                    <div className="px-8 py-16 text-center">
                                      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/[0.04] border border-white/10">
                                        <Bell size={26} className="text-gray-500" />
                                      </div>
                                      <p className="text-base font-black text-white">
                                        {notifFilter === 'releases' ? 'هنوز انتشار جدیدی نیست' : 'مورد جدیدی نیست'}
                                      </p>
                                      <p className="text-sm text-gray-500 mt-1.5">
                                        {notifFilter === 'releases'
                                          ? 'با دنبال‌کردن مداحان، نوای جدیدشان اینجا اعلان می‌شود.'
                                          : 'وقتی خبری باشد اینجا نشان داده می‌شود.'}
                                      </p>
                                    </div>
                                  );
                                })()}
                              </div>
                            </div>
                          </>,
                          document.body,
                        )
                      : null}
                  </div>

                  {/* Circular User Profile Avatar */}
                  <button
                    type="button"
                    onClick={() => setIsAppMenuOpen((v) => !v)}
                    aria-label="حساب کاربری"
                    className="rounded-full p-0.5 hover:ring-2 hover:ring-teal-400/60 transition cursor-pointer"
                  >
                    <UserInitialAvatar
                      profilePic={user.profilePic}
                      profileColor={user.profileColor}
                      displayName={user.displayName}
                      username={user.username}
                      sizeClass="w-9 h-9"
                    />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                {!isPwaInstalled && !eitaa.isEitaaMode ? (
                  <button
                    type="button"
                    onClick={() => setIsOpenAppSheetOpen(true)}
                    className="md:hidden inline-flex items-center gap-1.5 rounded-full bg-white hover:bg-teal-300 active:scale-[0.98] text-[#041412] font-black text-xs px-3.5 py-2 min-h-[40px] transition-all cursor-pointer whitespace-nowrap"
                  >
                    <span>باز کردن اپلیکیشن</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setIsMobileMenuOpen(true)}
                  aria-label="باز کردن منو"
                  className="md:hidden flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white hover:bg-white/10 active:scale-95 transition cursor-pointer shrink-0"
                >
                  <Menu size={20} />
                </button>
                <button
                  type="button"
                  onClick={() => setIsAuthModalOpen(true)}
                  className="hidden md:inline-flex items-center gap-2 rounded-full bg-teal-500 hover:bg-teal-400 active:scale-[0.98] text-[#041412] font-black text-xs sm:text-sm px-4 sm:px-5 py-2 sm:py-2.5 transition-all shadow-lg shadow-teal-950/50 cursor-pointer whitespace-nowrap"
                >
                  <UserIcon size={16} />
                  <span>ورود / ثبت‌نام</span>
                </button>
              </div>
            )}
          </div>
        </header>
        ) : null}

        {/* App menu — comprehensive navigation drawer that lives next to the
            profile button. Click the profile chip to toggle. */}
        <AnimatePresence>
          {user && isAppMenuOpen ? (
            <>
              <div className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-sm" onClick={() => setIsAppMenuOpen(false)} aria-hidden />
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16 }}
                dir="rtl"
                className="fixed z-[91] top-[calc(env(safe-area-inset-top,0px)+3.75rem)] inset-x-3 sm:inset-x-auto sm:left-6 sm:right-auto sm:w-80 mb-4 bg-[#181818] rounded-2xl shadow-2xl border border-white/10 overflow-hidden max-h-[80vh] overflow-y-auto custom-scrollbar"
              >
                {/* Identity card */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsAppMenuOpen(false);
                    setView('profile');
                    navigate('/profile');
                  }}
                  className="w-[calc(100%-1.5rem)] mx-3 mt-3 mb-2 px-3 py-3 rounded-xl border border-white/10 bg-gradient-to-r from-teal-500/10 to-transparent hover:bg-white/[0.06] transition flex items-center gap-3 text-right cursor-pointer"
                >
                  <UserAvatar
                    profilePic={user.profilePic}
                    profileColor={user.profileColor}
                    className="w-12 h-12 shrink-0"
                    iconClassName="w-[44%] h-[44%]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-black text-white truncate">{user.displayName}</p>
                    <p className="text-[11px] text-teal-300/90 mt-0.5">مشاهده و ویرایش پروفایل</p>
                  </div>
                </button>

                {/* Navigation */}
                <div className="py-1">
                  <p className="px-4 pt-3 pb-1 text-[10px] uppercase tracking-[0.25em] font-black text-gray-500">کاوش</p>
                  {([
                    { show: navVisibility.home, icon: <Home size={16} />,       label: 'خانه',           onClick: () => { setView('home'); navigate('/'); } },
                    { show: navVisibility.search, icon: <Search size={16} />,     label: 'جستجو',         onClick: () => { setView('search'); navigate('/search'); } },
                    { show: navVisibility.namayeh, icon: <Clapperboard size={16} />, label: 'نمایه‌ها',    onClick: () => { setView('namayeh'); navigate('/namayeh'); } },
                    { show: navVisibility.mahfel && !eitaa.isEitaaMode, icon: <Radio size={16} />,        label: 'محفل (هم‌شنوی)', onClick: () => { if (jamSession) { setView('jam'); navigate('/telpat'); } else { setIsAvailableTelpatOpen(true); } } },
                  ].filter((it) => it.show)).map((item) => (
                <button 
                      key={item.label}
                      onClick={(e) => { e.stopPropagation(); setIsAppMenuOpen(false); item.onClick(); }}
                      className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-white cursor-pointer"
                    >
                      <span className="text-gray-300">{item.icon}</span> {item.label}
                    </button>
                  ))}

                  <p className="px-4 pt-4 pb-1 text-[10px] uppercase tracking-[0.25em] font-black text-gray-500">حساب</p>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsAppMenuOpen(false);
                      setView('profile');
                      navigate('/profile');
                    }}
                    className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-white cursor-pointer"
                  >
                    <UserIcon size={16} /> پروفایل
                  </button>
                  {canUseArtistStudio ? (
                    <>
                      <button onClick={(e) => { e.stopPropagation(); setIsAppMenuOpen(false); openArtistMusicUpload(); }} className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-teal-300">
                        <UploadCloud size={16} /> بارگذاری نوا
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); setIsAppMenuOpen(false); openNamayehUpload(); }} className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-violet-300">
                        <Video size={16} /> بارگذاری نمایه
                      </button>
                    </>
                  ) : null}
                  <button onClick={(e) => { e.stopPropagation(); setIsAppMenuOpen(false); setView('stats'); navigate('/stats'); }} className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-white">
                    <BarChart2 size={16} /> آمار و تحلیل
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); setIsAppMenuOpen(false); setView('offline'); navigate('/offline'); }} className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-white">
                    <HardDrive size={16} className="text-cyan-400" /> کتابخانه آفلاین
                    {offlineSaved.length > 0 ? (
                      <span className="mr-auto text-[11px] font-bold text-slate-400 tabular-nums">{offlineSaved.length.toLocaleString('fa-IR')}</span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const next = !autoplayRadioEnabled;
                      setAutoplayRadioEnabled(next);
                      try { window.localStorage.setItem('khime_autoplay_radio', next ? '1' : '0'); } catch {}
                      toast.info(next ? 'رادیو خودکار مشابه فعال شد' : 'رادیو خودکار مشابه غیرفعال شد');
                    }}
                    className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-white cursor-pointer"
                  >
                    <Radio size={16} className={autoplayRadioEnabled ? 'text-teal-400' : 'text-slate-500'} />
                    <span className="flex-1">رادیو خودکار مشابه</span>
                    <span className={`text-[10px] font-bold ${autoplayRadioEnabled ? 'text-teal-300' : 'text-slate-500'}`}>
                      {autoplayRadioEnabled ? 'روشن' : 'خاموش'}
                    </span>
                  </button>

                  <p className="px-4 pt-4 pb-1.5 text-[10px] uppercase tracking-[0.25em] font-black text-gray-500">مصرف اینترنت</p>
                  <div className="px-4 pb-2">
                    <div className="grid grid-cols-3 gap-1.5">
                      {([
                        { id: 'off', label: 'اصلی' },
                        { id: 'auto', label: 'خودکار' },
                        { id: 'on', label: '۶۴k' },
                      ] as const).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleChangeDataSaverMode(opt.id);
                          }}
                          className={`min-h-[32px] rounded-lg text-[11px] font-bold transition cursor-pointer ${
                            dataSaverMode === opt.id
                              ? 'bg-teal-500 text-[#041412]'
                              : 'bg-white/[0.06] text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <p className="px-4 pt-3 pb-1 text-[10px] uppercase tracking-[0.25em] font-black text-gray-500">راهنما</p>
                  {donateLink && !eitaa.isEitaaMode ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsAppMenuOpen(false);
                        openSafeExternalUrl(donateLink.url);
                      }}
                      className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-amber-300"
                    >
                      <Coffee size={16} /> {donateLink.label}
                    </button>
                  ) : null}
                  <button onClick={(e) => { e.stopPropagation(); setIsAppMenuOpen(false); if (!requireAuth('برای ارسال بازخورد وارد حساب کاربری خود شوید.')) return; setIsFeedbackOpen(true); }} className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-white">
                    <MessageCircle size={16} /> ارسال بازخورد
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); setIsAppMenuOpen(false); setIsSupportOpen(true); }} className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-white">
                    <HelpCircle size={16} /> پشتیبانی و تماس
                  </button>

                  <p className="px-4 pt-4 pb-1 text-[10px] uppercase tracking-[0.25em] font-black text-gray-500">حساب کاربری</p>
                  <button onClick={(e) => { e.stopPropagation(); setIsAppMenuOpen(false); handleLogout(); }} className="w-full text-right px-4 py-2.5 text-sm hover:bg-white/5 flex items-center gap-3 text-red-300">
                    <LogOut size={16} /> خروج از حساب
                  </button>
                </div>
              </motion.div>
            </>
          ) : null}
        </AnimatePresence>

        <div ref={mainScrollRef} className={`flex-1 min-h-0 relative ${immersiveNamayeh ? 'overflow-hidden flex flex-col' : 'overflow-y-auto overflow-x-hidden custom-scrollbar smooth-scroll-y'}`}>
          {/* Lyrics panel — absolute overlay so main content stays rendered; AnimatePresence gives smooth exit */}
          <AnimatePresence>
            {LYRICS_UI_ENABLED && lyricsView ? (
              <motion.div
                key={`lyrics-${lyricsView.path}`}
                className="absolute inset-0 z-20 flex flex-col bg-[#0f0f0f]"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
              >
                <LyricsMainPanel
                  audioRef={audioRef}
                  scrollRef={lyricsScrollRef}
                  programmaticScrollRef={lyricsScrollProgrammaticRef}
                  track={lyricsView}
                  currentTrackPath={currentTrack?.path}
                  lyricsKind={lyricsKind}
                  lyricsSource={lyricsSource}
                  lyricsText={lyricsText}
                  lyricsSyncedLines={lyricsSyncedLines}
                  lyricsLoading={lyricsLoading}
                  isIndexing={lyricsSyncing || isIndexingLyrics}
                  lyricsAutoFollow={lyricsAutoFollow}
                  setLyricsAutoFollow={setLyricsAutoFollow}
                  user={user}
                  onClose={() => setLyricsView(null)}
                  onArtistClick={(artist) => {
                    goToArtistIfKnown(artist);
                    setLyricsView(null);
                  }}
                  onIndexLyrics={() => {
                    if (!user?.isAdmin) return;
                    void syncLyricsForTrack(lyricsView);
                  }}
                  onEdit={() => {
                    void openLyricsEditor(lyricsView);
                    setLyricsView(null);
                  }}
                  onSeekLine={seekToLyricsLine}
                />
              </motion.div>
            ) : null}
          </AnimatePresence>
          <>
          {/* Ambient background */}
          {view === 'home' && ambientMotionActive && currentTrack ? (
            <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden>
              <span className="ambient-orb a" />
              <span className="ambient-orb b" />
              <span className="ambient-orb c" />
            </div>
          ) : null}
          {view === 'home' && !browseReady ? (
            <HomePageSkeleton />
          ) : view === 'home' ? (
            <div className="relative z-10 w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-5 sm:py-7 lg:py-8 pb-36 md:pb-44">
              <h1 className="sr-only">خیمه — برترین نواها، هنرمندان و گلچین‌های مذهبی</h1>

              {user && jamSession ? (
                <section className="mb-6 rounded-2xl border border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] p-4 sm:p-5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-black text-[var(--kh-accent)]">محفل فعال</p>
                    <p className="text-sm sm:text-base font-bold text-[var(--kh-text-primary)] truncate">
                      اتاق <span dir="ltr" className="font-mono">{jamSession.id}</span> · {jamSession.members.length.toLocaleString('fa-IR')} عضو
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setView('jam');
                      navigate('/telpat');
                    }}
                    className="relative shrink-0 min-h-[44px] px-4 rounded-xl bg-[var(--kh-accent)] text-[#061211] text-xs font-black cursor-pointer"
                  >
                    بازگشت به اتاق
                    {jamChatUnreadCount > 0 ? (
                      <span className="absolute -top-1.5 -left-1.5 inline-flex min-w-5 h-5 items-center justify-center rounded-full bg-white text-[#061211] text-[10px] font-black px-1.5 tabular-nums">
                        {jamChatUnreadCount > 99 ? '+99' : jamChatUnreadCount}
                      </span>
                    ) : null}
                  </button>
                </section>
              ) : null}

              {user && !isNotificationsOpen && view === 'home' && notifications.length > 0
                ? (() => {
                    let lr = 0;
                    try {
                      lr = parseInt(localStorage.getItem(`lastReadNotif_${user.username}`) || '0', 10);
                    } catch {
                      lr = 0;
                    }
                    const fresh = notifications.filter((n: any) => (n.timestamp || 0) > lr).slice(0, 3);
                    if (fresh.length === 0) return null;
                    return (
                      <section className="mb-6 rounded-3xl border border-teal-500/25 bg-gradient-to-br from-teal-950/35 via-[#0f1412] to-black/90 p-4 sm:p-6 shadow-2xl backdrop-blur-md ring-1 ring-white/[0.05] w-[min(90vw,480px)] md:w-[min(90vw,680px)] mx-auto max-h-[80vh] flex flex-col">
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
                            className="shrink-0 text-xs font-bold text-teal-300 hover:text-white px-3.5 py-2 rounded-xl bg-black/30 border border-teal-500/25 min-h-[36px] cursor-pointer"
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
                            isNotificationsOpenRef.current = true;
                            setNotifsPanelLoading(true);
                            setIsNotificationsOpen(true);
                            void loadNotifications().finally(() => setNotifsPanelLoading(false));
                          }}
                          className="mt-4 shrink-0 w-full py-3 rounded-2xl text-xs font-black bg-teal-500/15 hover:bg-teal-500/25 text-teal-200 border border-teal-500/30 transition-colors cursor-pointer"
                        >
                          صندوق ورودی کامل
                        </button>
                      </section>
                    );
                  })()
                : null}

              {!user && !currentTrack ? (() => {
                const guestPool =
                  (topTracks.length > 0
                    ? topTracks
                    : latestUploadsPreview.length > 0
                      ? latestUploadsPreview
                      : activeCalendarPlaylists[0]?.playlist?.tracks?.length
                        ? activeCalendarPlaylists[0].playlist.tracks
                        : dailySuggestions[0]?.tracks || []) as Track[];
                if (guestPool.length === 0) return null;
                return (
                  <GuestInstantListenHero
                    featuredTracks={guestPool}
                    onPlayInstant={() => {
                      void playTrack(guestPool[0], guestPool);
                    }}
                    onPlayShuffle={() => {
                      setIsShuffle(true);
                      const idx = Math.floor(Math.random() * guestPool.length);
                      void playTrack(guestPool[idx], guestPool);
                    }}
                    onOpenAuth={() => setIsAuthModalOpen(true)}
                  />
                );
              })() : null}

              {(() => {
                const rt = currentTrack || (searchPlayedTracks[0] as unknown as Track) || null;
                const savedLong = rt ? getLongTrackProgress(rt) : null;
                const savedLast = rt ? loadLastPlayedTrack() : null;
                const lastMatches = rt && savedLast && savedLast.path === rt.path && savedLast.positionSec > 2 ? savedLast : null;
                const resumePos = savedLong?.positionSec ?? lastMatches?.positionSec ?? null;
                const resumeDur = savedLong?.durationSec ?? lastMatches?.duration ?? rt?.duration ?? null;
                return (
                  <HomeQuickResumeSection
                    resumeTrack={rt}
                    isCurrentPlaying={Boolean(currentTrack && isPlaying)}
                    resumeProgressSec={resumePos}
                    resumeDurationSec={resumeDur}
                    offlineCount={offlineSaved.length}
                    favoritesCount={favorites.length}
                    isAuthenticated={Boolean(user)}
                    onResumePlay={() => {
                      if (currentTrack) {
                        togglePlay();
                      } else if (searchPlayedTracks[0]) {
                        void playTrack(searchPlayedTracks[0] as unknown as Track, searchPlayedTracks as unknown as Track[]);
                      }
                    }}
                    onRestartResumeTrack={() => {
                      if (!rt) return;
                      clearLongTrackProgress(rt, { authenticated: Boolean(sessionUserRef.current) });
                      void playTrack(rt, currentTrack ? undefined : (searchPlayedTracks as unknown as Track[]), {
                        disableAutoResume: true,
                      });
                    }}
                    onOpenFavorites={() => {
                      if (!requireAuth('برای مشاهده نواهای پسندیده وارد شوید.')) return;
                      setView('favorites');
                      navigate('/favorites');
                    }}
                    onOpenOffline={() => {
                      setView('offline');
                      navigate('/offline');
                    }}
                    onOpenVerseSearch={() => {
                      setView('search');
                      navigate('/search');
                      window.setTimeout(() => searchInputRef.current?.focus(), 60);
                    }}
                    onStartQuickRadio={() => void startSimilarRadio()}
                  />
                );
              })()}

              {/* Upcoming / Live Scheduled Mahfel Ceremony Banner (shown when live or within 2 hours) */}
              {(() => {
                const now = Date.now();
                const spotlight = publicCeremonies.find(
                  (c) =>
                    (c.status === 'live' && c.activeRoomId) ||
                    (c.status === 'scheduled' && c.scheduledAt > now && c.scheduledAt - now <= 2 * 3600_000),
                );
                if (!spotlight) return null;
                const isLive = spotlight.status === 'live' && Boolean(spotlight.activeRoomId);
                const minsLeft = Math.max(1, Math.round((spotlight.scheduledAt - now) / 60_000));
                return (
                  <div className="max-w-[1200px] mx-auto w-full mb-6" dir="rtl">
                    <div className="rounded-2xl border border-teal-400/25 bg-gradient-to-l from-teal-500/15 via-[#0f171a] to-[#0f171a] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-teal-400/15 border border-teal-400/30 flex items-center justify-center shrink-0">
                          <CalendarClock size={20} className="text-teal-300" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-black text-teal-300">
                              {isLive ? 'محفل زنده هیئت در حال برگزاری است' : 'مراسم محفل نزدیک است'}
                            </span>
                            <span className="text-xs font-bold text-white/60 tabular-nums">
                              {isLive
                                ? 'پخش همگانی فعال'
                                : `${minsLeft.toLocaleString('fa-IR')} دقیقه تا شروع`}
                            </span>
                          </div>
                          <h3 className="text-sm sm:text-base font-black text-white truncate mt-0.5">
                            {spotlight.title} · با نوای {spotlight.hostDisplayName}
                          </h3>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (isLive && spotlight.activeRoomId) {
                            void handleJoinTelpat(spotlight.activeRoomId);
                          } else {
                            setIsAvailableTelpatOpen(true);
                          }
                        }}
                        className="min-h-[44px] px-4 rounded-xl bg-teal-400 hover:bg-teal-300 text-[#061211] text-xs font-black shrink-0 whitespace-nowrap inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Sparkles size={14} />
                        {isLive ? 'ورود به محفل زنده' : 'مشاهده جزئیات مراسم'}
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Dynamic Calendar-Driven Occasion Spotlight (auto-shown when date/time window matches) */}
              {activeCalendarPlaylists.length > 0 ? (
                <div className="max-w-[1200px] mx-auto w-full mb-7 sm:mb-9 space-y-3" dir="rtl">
                  {activeCalendarPlaylists.slice(0, 2).map((entry) => {
                    const pl = entry.playlist;
                    const coverSrc = pl.coverPath
                      ? `/api/cover?file=${encodeURIComponent(pl.coverPath)}`
                      : pl.coverMosaic && pl.coverMosaic[0]
                        ? `/api/cover?file=${encodeURIComponent(pl.coverMosaic[0])}`
                        : null;
                    return (
                      <section
                        key={entry.calendarId}
                        className="relative overflow-hidden rounded-2xl border border-teal-400/25 bg-[#0f171a] shadow-[0_18px_50px_rgba(0,0,0,0.45)]"
                      >
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-l from-teal-500/15 via-transparent to-emerald-500/10" />
                        <div className="relative z-10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4">
                          <button
                            type="button"
                            onClick={() => openSuggestionPlaylist(pl)}
                            className="shrink-0 w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden bg-white/[0.06] border border-white/10 shadow-lg cursor-pointer"
                            aria-label={pl.name}
                          >
                            {coverSrc ? (
                              <img
                                src={coverSrc}
                                alt={pl.name}
                                className="w-full h-full object-cover"
                                loading="lazy"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-teal-300">
                                <ListMusic size={28} />
                              </div>
                            )}
                          </button>

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="text-[11px] font-bold text-teal-300 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span>پلی‌لیست ویژه مناسبت</span>
                              <span aria-hidden="true" className="text-white/25">·</span>
                              <span className="text-slate-300 font-medium">{entry.scheduleLabel || entry.window}</span>
                            </div>
                            <h2 className="text-base sm:text-xl font-black text-white leading-snug truncate">
                              {pl.name}
                            </h2>
                            <p className="text-xs sm:text-[13px] text-slate-300/90 line-clamp-2 leading-relaxed">
                              {pl.description || entry.theme}
                            </p>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {pl.tracks.length.toLocaleString('fa-IR')} نوا
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 sm:self-center">
                            <button
                              type="button"
                              onClick={() => {
                                if (pl.tracks.length > 0) {
                                  void playTrack(pl.tracks[0], pl.tracks);
                                } else {
                                  openSuggestionPlaylist(pl);
                                }
                              }}
                              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-400 hover:bg-teal-300 text-[#071316] text-xs font-black transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <Play size={15} fill="currentColor" />
                              <span>پخش اکنون</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openSuggestionPlaylist(pl)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <span>مشاهده لیست</span>
                            </button>
                          </div>
                        </div>
                      </section>
                    );
                  })}
                </div>
              ) : null}

              {/* Dynamic Admin-Ordered Home Sections */}
              <div className="space-y-8 sm:space-y-10">
                {homeSections
                  .filter((sec) => sec.visible)
                  .map((sec) => {
                    if (sec.kind === 'promo_slides') {
                      return (
                        <div key={sec.id} className="max-w-[1200px] mx-auto w-full">
                          <ForYouPromoSlider
                            forYouLoading={forYouLoading}
                            forYou={forYou}
                            preferredGenres={preferredGenres}
                            showGenreEdit={forYou?.type === 'preferences'}
                            onOpenPlaylist={(pl) => openSuggestionPlaylist(pl as DailyPlaylist)}
                            onRetry={() => void loadForYouPlaylist()}
                            onEditGenres={() => {
                              if (requireAuth('برای شخصی‌سازی سبک‌ها وارد شوید.')) {
                                setIsGenrePickerOpen(true);
                              }
                            }}
                            onNavigateInternal={handlePromoRedirect}
                          />
                        </div>
                      );
                    }

                    if (sec.kind === 'genres') {
                      if (genres.length === 0) return null;
                      return (
                        <HomeCarouselRow
                          key={sec.id}
                          id="home-genres"
                          title={sec.title || 'سبک‌ها'}
                          onShowAll={() => {
                            setActiveExploreSection('genres');
                            setView('genres_list');
                          }}
                        >
                          {genres.map((genre) => (
                            <div
                              key={`home-genre-${genre.name}`}
                              role="listitem"
                              className="snap-start shrink-0 w-[166px] sm:w-[196px] md:w-[216px]"
                            >
                              <UnifiedGenreCard
                                name={genre.name}
                                count={genre.count}
                                coverPath={genre.latestCoverPath || genre.coverMosaic?.[0] || null}
                                variant="tilted"
                                compact
                                onClick={() => {
                                  returnViewRef.current = 'home';
                                  navigate(`/genre/${encodeURIComponent(genre.name)}`);
                                }}
                              />
                            </div>
                          ))}
                        </HomeCarouselRow>
                      );
                    }

                    if (sec.kind === 'top_tracks') {
                      const listTop = topTracks.length > 0 ? topTracks : latestUploadsPreview;
                      if (listTop.length === 0) return null;
                      return (
                        <HomeCarouselRow
                          key={sec.id}
                          id="home-top-tracks"
                          title={sec.title || 'برترین نواها'}
                          onShowAll={() => void openLatestUploadsPlaylist()}
                        >
                          {listTop.map((track, idx, list) => {
                            const coverUrl = track.hasCover && track.path
                              ? `/api/thumbnail?file=${encodeURIComponent(track.path)}&size=600${track.coverBust ? `&v=${track.coverBust}` : ''}`
                              : null;
                            const title = (track.title || track.name || 'بدون عنوان').trim();
                            const artist = (track.artist || 'نامشخص').trim();
                            const isCurrent = Boolean(currentTrack?.path && track.path && currentTrack.path === track.path);
                            return (
                              <TopTrackCard
                                key={`top-track-${track.path || idx}`}
                                title={title}
                                artist={artist}
                                coverUrl={coverUrl}
                                track={track as Track}
                                isCurrent={isCurrent}
                                isPlaying={isPlaying}
                                onClick={() => void playTrack(track as Track, list as Track[])}
                              />
                            );
                          })}
                        </HomeCarouselRow>
                      );
                    }

                    if (sec.kind === 'top_artists') {
                      if (featuredArtists.length === 0) return null;
                      return (
                        <HomeCarouselRow
                          key={sec.id}
                          id="home-top-artists"
                          title={sec.title || 'برترین هنرمندان'}
                          onShowAll={() => {
                            setActiveExploreSection('artists');
                            setView('genres_list');
                            void loadAllCatalogArtists('');
                          }}
                        >
                          {featuredArtists.map((artist) => (
                            <TopArtistCard
                              key={`home-artist-${artist.username || artist.name}`}
                              name={artist.displayName || artist.name}
                              username={artist.username ?? null}
                              imageUrl={artist.image}
                              verified={Boolean(artist.verified)}
                              onClick={() => {
                                returnViewRef.current = 'home';
                                const u = (artist.username || '').trim();
                                if (u) {
                                  openArtistProfile(u);
                                  return;
                                }
                                goToArtistIfKnown(artist.name, artist.username || undefined);
                              }}
                            />
                          ))}
                        </HomeCarouselRow>
                      );
                    }

                    if (sec.kind === 'new_releases') {
                      const listNew = latestUploadsPreview;
                      if (listNew.length === 0) return null;
                      return (
                        <NewReleasesHorizontalSection
                          key={sec.id}
                          tracks={listNew}
                          currentTrackPath={currentTrack?.path}
                          isPlaying={isPlaying}
                          isBuffering={isBuffering}
                          likedPaths={likedPathsSet}
                          onPlay={(track, queueList) => void playTrack(track as Track, queueList as Track[])}
                          onOpenArtist={(name) => goToArtistIfKnown(name, null)}
                          onToggleLike={(track) => void toggleFavorite(track as Track)}
                          onAddToQueue={(track) => addToQueue(track as Track)}
                          onShare={(track) => shareTrack(track as Track)}
                          onOpenAll={() => void openLatestUploadsPlaylist()}
                        />
                      );
                    }

                    if (sec.kind === 'top_collections') {
                      const listCollections = dailySuggestions;
                      if (listCollections.length === 0) return null;
                      return (
                        <HomeCarouselRow
                          key={sec.id}
                          id="home-top-collections"
                          title={sec.title || 'برترین گلچین‌ها'}
                          onShowAll={() => void openDailyAllModal()}
                        >
                          {listCollections.map((pl) => (
                            <div
                              key={pl.id}
                              role="listitem"
                              className="snap-start shrink-0 w-[160px] sm:w-[184px] md:w-[200px]"
                            >
                              <UnifiedPlaylistCard
                                title={suggestionDisplayName(pl.kind, pl.name)}
                                subtitle={`${suggestionDisplayDescription(pl.kind, pl.description, pl.genre ? [pl.genre] : undefined) || 'گلچین روزانه'} • ${formatNoheCount(pl.trackCount ?? pl.tracks?.length ?? 0)}`}
                                onClick={() => openSuggestionPlaylist(pl)}
                                media={<CoverMosaic paths={pl.coverMosaic} fallbackCover={pl.coverPath ? `/api/cover?file=${encodeURIComponent(pl.coverPath)}` : null} />}
                              />
                            </div>
                          ))}
                        </HomeCarouselRow>
                      );
                    }

                    if (sec.kind === 'artist_albums') {
                      const listAlbums = artistAlbums;
                      if (listAlbums.length === 0) return null;
                      return (
                        <HomeCarouselRow
                          key={sec.id}
                          id="home-artist-albums"
                          title={sec.title || 'آلبوم‌های مداحان'}
                        >
                          {listAlbums.map((alb) => (
                            <div
                              key={alb.key}
                              role="listitem"
                              className="snap-start shrink-0 w-[160px] sm:w-[184px] md:w-[200px]"
                            >
                              <UnifiedPlaylistCard
                                title={alb.album}
                                subtitle={`${alb.artist} • ${formatNoheCount(alb.trackCount)}`}
                                onClick={() => {
                                  returnViewRef.current = 'home';
                                  navigate(`/playlist/public-album/${encodeURIComponent(alb.album)}`);
                                }}
                                media={
                                  alb.coverUrl ? (
                                    <img
                                      src={alb.coverUrl}
                                      alt={alb.album}
                                      loading="lazy"
                                      decoding="async"
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-full w-full items-center justify-center bg-[#182020] text-slate-500">
                                      <Music size={28} />
                                    </div>
                                  )
                                }
                              />
                            </div>
                          ))}
                        </HomeCarouselRow>
                      );
                    }

                    if (sec.kind === 'my_playlists') {
                      if (!user) return null;
                      return (
                        <div key={sec.id} className="space-y-8">
                          {favorites.length > 0 ? (
                            <HomeLikedSongsGrid
                              tracks={favorites}
                              currentTrackPath={currentTrack?.path}
                              isPlaying={isPlaying}
                              isBuffering={isBuffering}
                              onPlay={(track, queueList) => void playTrack(track as Track, queueList as Track[])}
                              onOpenArtist={(name) => goToArtistIfKnown(name, null)}
                              onToggleLike={(track) => void toggleFavorite(track as Track)}
                              onAddToQueue={(track) => addToQueue(track as Track)}
                              onOpenAll={() => {
                                setView('favorites');
                                navigate('/favorites');
                              }}
                            />
                          ) : null}

                          <HomeMyPlaylistsSection
                            playlists={privateLibraryPlaylists}
                            onOpenPlaylist={(pl) => {
                              openSavedLibraryPlaylist(pl);
                              navigate(`/playlist/${pl.owner || user?.username}/${pl.id || pl.name}`);
                            }}
                            onCreatePlaylist={createPlaylist}
                          />
                        </div>
                      );
                    }

                    if (sec.kind === 'custom_genre' && sec.customValue) {
                      const val = sec.customValue.trim();
                      const matchTracks = (topTracks.length > 0 ? topTracks : latestUploadsPreview).filter((t) =>
                        Array.isArray(t.genres) && t.genres.some((g) => String(g || '').toLowerCase().includes(val.toLowerCase())),
                      );
                      if (matchTracks.length === 0) return null;
                      return (
                        <HomeCarouselRow
                          key={sec.id}
                          id={`home-custom-genre-${sec.id}`}
                          title={sec.title || val}
                          onShowAll={() => {
                            returnViewRef.current = 'home';
                            navigate(`/genre/${encodeURIComponent(val)}`);
                          }}
                        >
                          {matchTracks.map((track, idx, list) => (
                            <TopTrackCard
                              key={`${sec.id}-${track.path || idx}`}
                              title={(track.title || track.name || 'بدون عنوان').trim()}
                              artist={(track.artist || 'نامشخص').trim()}
                              coverUrl={track.hasCover && track.path ? `/api/thumbnail?file=${encodeURIComponent(track.path)}&size=600${track.coverBust ? `&v=${track.coverBust}` : ''}` : null}
                              track={track as Track}
                              isCurrent={Boolean(currentTrack?.path && track.path === currentTrack.path)}
                              isPlaying={isPlaying}
                              onClick={() => void playTrack(track as Track, list as Track[])}
                            />
                          ))}
                        </HomeCarouselRow>
                      );
                    }

                    if (sec.kind === 'custom_artist' && sec.customValue) {
                      const val = sec.customValue.trim();
                      const matchTracks = (topTracks.length > 0 ? topTracks : latestUploadsPreview).filter((t) =>
                        String(t.artist || '').toLowerCase().includes(val.toLowerCase()),
                      );
                      if (matchTracks.length === 0) return null;
                      return (
                        <HomeCarouselRow
                          key={sec.id}
                          id={`home-custom-artist-${sec.id}`}
                          title={sec.title || val}
                          onShowAll={() => goToArtistIfKnown(val, null)}
                        >
                          {matchTracks.map((track, idx, list) => (
                            <TopTrackCard
                              key={`${sec.id}-${track.path || idx}`}
                              title={(track.title || track.name || 'بدون عنوان').trim()}
                              artist={(track.artist || 'نامشخص').trim()}
                              coverUrl={track.hasCover && track.path ? `/api/thumbnail?file=${encodeURIComponent(track.path)}&size=600${track.coverBust ? `&v=${track.coverBust}` : ''}` : null}
                              track={track as Track}
                              isCurrent={Boolean(currentTrack?.path && track.path === currentTrack.path)}
                              isPlaying={isPlaying}
                              onClick={() => void playTrack(track as Track, list as Track[])}
                            />
                          ))}
                        </HomeCarouselRow>
                      );
                    }

                    return null;
                  })}

                {communityPlaylists.length > 0 ? (
                  <HomeCarouselRow
                    id="home-community-playlists"
                    title="پلی‌لیست‌های عمومی کاربران"
                  >
                    {communityPlaylists.map((pl) => (
                      <div
                        key={`community-pl-${pl.owner}-${pl.id}`}
                        role="listitem"
                        className="snap-start shrink-0 w-[160px] sm:w-[184px] md:w-[200px]"
                      >
                        <UnifiedPlaylistCard
                          title={stripPlaylistFlairFromName(pl.name || '') || 'پلی‌لیست'}
                          subtitle={`${pl.ownerDisplayName || pl.owner} · ${formatNoheCount(pl.trackCount ?? pl.tracks?.length ?? 0)}`}
                          onClick={() => {
                            openSavedLibraryPlaylist(pl);
                            if (pl.owner && pl.id) {
                              navigate(`/playlist/${encodeURIComponent(pl.owner)}/${encodeURIComponent(pl.id)}`);
                            }
                          }}
                          media={<PlaylistCoverThumb playlist={pl} className="w-full h-full object-cover" iconSize={28} />}
                        />
                      </div>
                    ))}
                  </HomeCarouselRow>
                ) : null}
              </div>

              {!eitaa.isEitaaMode ? <SiteFooter links={siteLinks} /> : null}
            </div>
          ) : view === 'jam' ? (
            <React.Suspense fallback={<PageViewSkeleton />}>
              <JamView
                jamSession={jamSession}
                isJamHost={isJamHost}
                canControl={canControlJam}
                connectionState={telpatConnState}
                isJamChatOpen={isJamChatOpen}
                setIsJamChatOpen={setIsJamChatOpen}
                jamChatUnreadCount={jamChatUnreadCount}
                copyTelpatCode={copyTelpatCode}
                copyTelpatInviteLink={copyTelpatInviteLink}
                jamSyncBarOpen={jamSyncBarOpen}
                setJamSyncBarOpen={setJamSyncBarOpen}
                socket={telpatSocketRef.current}
                leaveActiveTelpat={leaveActiveTelpat}
                closeActiveTelpat={() => void closeActiveTelpat()}
                setView={setView}
                toast={toast}
                jamOffsetSnapshot={jamOffsetSnapshot}
                user={user}
                emitJamSyncRoom={emitJamSyncRoom}
                emitJamControl={emitJamControl}
                emitRemoveFromQueue={emitRemoveFromQueue}
                catalogTracks={tracks}
                liveReactions={liveReactions}
                onSendSalawat={() => void emitSalawat()}
                onSendReaction={(kind) => void emitJamReaction(kind)}
                onSuggestTrack={(track) => emitSuggestTrack(track)}
                onVoteSuggestion={(id) => void emitVoteSuggestion(id)}
                onResolveSuggestion={(id, action) => void emitResolveSuggestion(id, action)}
                onSetSuggestionPolicy={(policy) => void emitSetSuggestionPolicy(policy)}
                jamMobileTab={jamMobileTab}
                setJamMobileTab={setJamMobileTab}
                jamChatMobileExpanded={jamChatMobileExpanded}
                setJamChatMobileExpanded={setJamChatMobileExpanded}
                jamChatListRef={jamChatListRef}
                handleJamChatScroll={handleJamChatScroll}
                jamChatMessages={jamChatMessages}
                jamChatShowJumpFab={jamChatShowJumpFab}
                scrollJamChatToBottom={scrollJamChatToBottom}
                setJamChatShowJumpFab={setJamChatShowJumpFab}
                jamChatDraft={jamChatDraft}
                setJamChatDraft={setJamChatDraft}
                jamChatSending={jamChatSending}
                submitJamChat={submitJamChat}
                jamReplyingTo={jamReplyingTo}
                setJamReplyingTo={setJamReplyingTo}
                goToArtistIfKnown={(artist) => goToArtistIfKnown(artist, null)}
                setIsAvailableTelpatOpen={setIsAvailableTelpatOpen}
                jamChatDragStartY={jamChatDragStartY}
              />
            </React.Suspense>
          ) : view === 'namayeh' ? (
            <div className="flex-1 min-h-0 flex flex-col w-full bg-black">
              <React.Suspense fallback={<div className="flex-1 w-full bg-black flex items-center justify-center p-6"><Skeleton width="100%" height="100%" rounded="lg" className="max-w-sm max-h-[82vh]" /></div>}>
                <NamayehFeed
                  className="flex-1 min-h-0 w-full"
                  initialItemId={namayehStartItemId ?? undefined}
                  onBack={() => {
                    setView('home');
                    navigate('/');
                  }}
                  onStartLinkedTrack={(t, ctx) => {
                    setNamayehStartItemId(null);
                    openNamayehLinkedContext({
                      itemId: ctx.itemId,
                      scrollIndex: ctx.scrollIndex,
                      track: t,
                      artistUsername: ctx.artistUsername,
                    });
                  }}
                  onOpenLinkedContext={(ctx) => { setNamayehStartItemId(null); openNamayehLinkedContext(ctx); }}
                  onOpenArtist={(u) => { setNamayehStartItemId(null); openArtistProfile(u); }}
                  onOpenArtistByName={(name) => { setNamayehStartItemId(null); goToArtistIfKnown(name, null); }}
                  canUpload={canUseArtistStudio}
                  viewerUsername={user?.username}
                  onUpload={() => setIsNamayehUploadOpen(true)}
                />
              </React.Suspense>
            </div>
          ) : view === 'artist_profile' && artistProfileId ? (
            <div className="flex-1 min-h-0 flex flex-col w-full">
              <React.Suspense fallback={<ArtistProfileSkeleton />}>
                <ArtistProfilePage
                  userId={artistProfileId}
                  viewerUsername={user?.username || null}
                  isOwnProfile={Boolean(user && (user.id === artistProfileId || user.username === artistProfileId))}
                  currentTrackPath={currentTrack?.path}
                  isPlaying={isPlaying}
                  isBuffering={isBuffering}
                  likedPaths={likedPathsSet}
                  onBack={() => { setView('home'); navigate('/'); }}
                  onPlayTrack={(t, list) => void playTrack(t as Track, list as Track[] | undefined)}
                  onToggleLike={(t) => void toggleFavorite(t as Track)}
                  onAddToQueue={(t) => addToQueue(t as Track)}
                  onShareTrack={(t) => shareTrack(t as Track)}
                  onOpenNamayeh={() => { setView('namayeh'); navigate('/namayeh'); }}
                  onStartNamayehLinkedTrack={(t, ctx) => {
                    openNamayehLinkedContext({
                      itemId: ctx.itemId,
                      scrollIndex: ctx.scrollIndex,
                      track: t,
                    });
                  }}
                  onOpenNamayehLinkedContext={openNamayehLinkedContext}
                  onOpenArtist={(u) => openArtistProfile(u)}
                  onOpenArtistByName={(name) => goToArtistIfKnown(name, null)}
                  onRequireAuth={() => setIsAuthModalOpen(true)}
                  onUsernameRenamed={(newUname) => {
                    setUser((prev: any) => {
                      const next = prev ? { ...prev, username: newUname } : prev;
                      if (next) writeCachedUser(next as User);
                      return next;
                    });
                    setArtistProfileId(newUname);
                    const h = safeSeoHandle(newUname);
                    const pid = encodeProfileId(newUname, (user as { id?: string } | null)?.id);
                    if (h) navigate(`/artist/${encodeURIComponent(h)}`, { replace: true });
                    else if (pid) navigate(`/creator/${encodeURIComponent(pid)}`, { replace: true });
                  }}
                />
              </React.Suspense>
            </div>
          ) : view === 'profile' && user ? (
            <div className="flex-1 overflow-y-auto custom-scrollbar pb-36 px-4 sm:px-6 md:px-8 pt-5 sm:pt-7 max-w-4xl mx-auto w-full space-y-6" dir="rtl">
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setView('home');
                    navigate('/');
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.09] px-3.5 py-2 text-xs font-bold text-slate-200 transition cursor-pointer"
                >
                  <ArrowLeft size={16} />
                  <span>بازگشت به خانه</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsProfileModalOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-500 hover:bg-teal-400 px-4 py-2 text-xs font-black text-[#041311] transition cursor-pointer"
                >
                  <Pencil size={14} />
                  <span>ویرایش پروفایل</span>
                </button>
              </div>

              {/* Hero Profile Header */}
              <div className="rounded-3xl border border-white/[0.09] bg-gradient-to-br from-teal-950/40 via-[#121717] to-[#0f1313] p-5 sm:p-7 flex flex-col sm:flex-row items-center sm:items-start gap-5">
                <UserAvatar
                  profilePic={user.profilePic}
                  profileColor={user.profileColor}
                  className="w-24 h-24 sm:w-28 sm:h-28 rounded-full border-2 border-teal-400/35 shadow-xl shrink-0"
                  iconClassName="w-[44%] h-[44%]"
                />
                <div className="flex-1 min-w-0 text-center sm:text-right space-y-2">
                  <h1 className="text-xl sm:text-2xl font-black text-white truncate">{user.displayName}</h1>
                  {eitaa.isEitaaMode ? (
                    user.khimeCode ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (!user.khimeCode) return;
                          navigator.clipboard?.writeText(user.khimeCode)
                            .then(() => toast.success('کد خیمه کپی شد'))
                            .catch(() => toast.message(user.khimeCode!));
                        }}
                        className="inline-flex items-center gap-2 rounded-lg border border-orange-400/30 bg-orange-500/10 hover:bg-orange-500/15 px-3 py-1.5 text-xs transition cursor-pointer"
                        title="کپی کد خیمه"
                      >
                        <span className="text-[11px] font-bold text-orange-300">کد خیمه:</span>
                        <span className="font-mono font-black tracking-wider text-orange-100" dir="ltr">
                          {user.khimeCode}
                        </span>
                        {user.transitionalFromEitaa || user.khimeCodeStatus === 'claimed' ? (
                          <Check size={12} className="text-teal-300 shrink-0" />
                        ) : null}
                        <Copy size={12} className="text-orange-300 shrink-0" />
                      </button>
                    ) : null
                  ) : (
                    <p className="text-xs text-slate-400 font-mono" dir="ltr">@{user.username}</p>
                  )}
                  {user.bio ? (
                    <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-xl">{user.bio}</p>
                  ) : null}
                  <div className="pt-2 flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs">
                    <span className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-200 tabular-nums">
                      {favorites.length.toLocaleString('fa-IR')} پسندیده
                    </span>
                    <span className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-200 tabular-nums">
                      {privateLibraryPlaylists.length.toLocaleString('fa-IR')} پلی‌لیست
                    </span>
                  </div>
                </div>
              </div>

              {/* Quick Account Actions */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <button
                  type="button"
                  onClick={() => { setView('stats'); navigate('/stats'); }}
                  className="rounded-2xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] p-4 flex flex-col items-start gap-2 text-start transition cursor-pointer"
                >
                  <BarChart2 size={18} className="text-teal-300" />
                  <span className="text-xs font-black text-white">آمار و تحلیل</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!requireAuth('برای ارسال بازخورد وارد حساب کاربری خود شوید.')) return;
                    setIsFeedbackOpen(true);
                  }}
                  className="rounded-2xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] p-4 flex flex-col items-start gap-2 text-start transition cursor-pointer"
                >
                  <MessageCircle size={18} className="text-sky-300" />
                  <span className="text-xs font-black text-white">ارسال بازخورد</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsSupportOpen(true)}
                  className="rounded-2xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.07] p-4 flex flex-col items-start gap-2 text-start transition cursor-pointer"
                >
                  <HelpCircle size={18} className="text-amber-300" />
                  <span className="text-xs font-black text-white">پشتیبانی و تماس</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleLogout()}
                  className="rounded-2xl border border-red-500/20 bg-red-500/[0.07] hover:bg-red-500/15 p-4 flex flex-col items-start gap-2 text-start transition cursor-pointer"
                >
                  <LogOut size={18} className="text-red-300" />
                  <span className="text-xs font-black text-red-200">خروج از حساب</span>
                </button>
              </div>

              {/* Eitaa Mini-App settings / account linking bridge */}
              <EitaaAccountLinkCard
                isAuthenticated={Boolean(user)}
                isOtpUser={Boolean(user && (user as unknown as { signupSource?: string }).signupSource !== 'eitaa')}
                initialWriteAccess={Boolean((user as unknown as { eitaa?: { writeAccess?: boolean } })?.eitaa?.writeAccess)}
                initialKhimeCode={user.khimeCode || null}
                initialClaimed={Boolean(user.transitionalFromEitaa || user.khimeCodeStatus === 'claimed')}
                onMerged={() => void checkAuth()}
              />

              {/* Followed Artists */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#121717] p-4 sm:p-5">
                <ProfileFollowingSection
                  onOpenArtist={(username) => openArtistProfile(username)}
                />
              </div>

              {/* User Playlists */}
              {privateLibraryPlaylists.length > 0 ? (
                <HomeMyPlaylistsSection
                  playlists={privateLibraryPlaylists}
                  onOpenPlaylist={(pl) => {
                    openSavedLibraryPlaylist(pl);
                    navigate(`/playlist/${pl.owner || user?.username}/${pl.id || pl.name}`);
                  }}
                  onCreatePlaylist={createPlaylist}
                />
              ) : null}
            </div>
          ) : view === 'trust' ? (
            <div className="pb-32 px-4 sm:px-6 md:px-8 pt-6 sm:pt-8 max-w-3xl mx-auto animate-in fade-in duration-200">
              <button
                type="button"
                onClick={() => {
                  setView('home');
                  navigate('/');
                }}
                className="mb-6 inline-flex items-center gap-2 text-sm font-bold text-gray-400 hover:text-white transition-colors"
              >
                <ArrowLeft size={18} />
                برگشت
              </button>
              <TrustPageBody loading={trustLoading} err={trustErr} doc={trustDoc} />
            </div>
          ) : view === 'stats' ? (
            <React.Suspense
              fallback={
                <div className="flex min-h-[40vh] items-center justify-center text-xs font-semibold text-[var(--kh-text-secondary)]">
                  در حال بارگذاری آمار...
                </div>
              }
            >
              <StatsView
                stats={userStats}
                loading={isStatsLoading}
                user={user}
                onPlayTrack={(entry) => {
                  const p = String(entry.path || entry.songId || '').trim();
                  if (!p) return;
                  const t: Track = {
                    name: entry.songName || entry.title || p,
                    path: p,
                    title: entry.title || entry.songName,
                    artist: entry.artist,
                    artists: entry.artists,
                    album: entry.album,
                    duration: entry.duration,
                    hasCover: entry.hasCover,
                    size: 0,
                    modified: 0,
                  };
                  void playTrack(t);
                }}
              />
            </React.Suspense>
          ) : view === 'genres_list' ? (
            <div dir="rtl" className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-6 sm:py-8 pb-36 animate-in fade-in duration-200 md:duration-300">
              <div className="mb-4 sm:mb-6">
                <h1 className="text-2xl sm:text-4xl lg:text-5xl font-black tracking-tight leading-tight text-white">کاوش</h1>
                <p className="text-gray-400 text-xs font-bold mt-2 flex items-center gap-2 tabular-nums">
                  <span className="w-1.5 h-1.5 rounded-full bg-teal-400" />
                  {genres.length.toLocaleString('fa-IR')} سبک · {featuredArtists.length.toLocaleString('fa-IR')} هنرمند
                </p>
              </div>

              {/* Sticky chip filter */}
              <div className="sticky top-0 z-10 -mx-4 sm:mx-0 px-4 sm:px-0 py-2.5 bg-[#121212]/95 backdrop-blur-sm mb-6 sm:mb-8">
                <div className="flex gap-2 overflow-x-auto no-scrollbar">
                  {[
                    { id: 'all', label: 'همه', icon: <Activity size={14} /> },
                    { id: 'playlists', label: 'پلی‌لیست‌ها', icon: <ListMusic size={14} /> },
                    { id: 'genres', label: 'سبک‌ها', icon: <Music size={14} /> },
                    { id: 'artists', label: 'هنرمندان', icon: <Users size={14} /> },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setActiveExploreSection(tab.id as any);
                      if (tab.id === 'all') void loadDiscoveryData();
                      if (tab.id === 'all' || tab.id === 'playlists') void loadExploreCuratedAll();
                      if (tab.id === 'artists') void loadAllCatalogArtists('');
                    }}
                    className={`shrink-0 inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-full text-xs font-black transition-colors border cursor-pointer ${activeExploreSection === tab.id ? 'bg-teal-500 text-black border-teal-400' : 'text-gray-300 bg-white/5 border-white/10 hover:bg-white/10'}`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                ))}
                </div>
              </div>

              <div className="space-y-9 sm:space-y-12 max-md:[content-visibility:auto]">
                {activeExploreSection === 'all' && (
                  <>
                    <NewReleasesHorizontalSection
                      tracks={latestUploadsPreview}
                      currentTrackPath={currentTrack?.path}
                      onPlay={(track, queue) => playTrack(track as Track, queue as Track[])}
                      onOpenAll={() => void openLatestUploadsPlaylist()}
                      layout="grid"
                    />

                    {featuredArtists.length > 0 ? (
                      <section className="animate-in fade-in duration-300">
                        <div className="flex items-baseline justify-between gap-2 mb-3 sm:mb-4">
                          <h2 className="text-lg sm:text-2xl font-black tracking-tight">هنرمندان پرطرفدار</h2>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-[10px] font-mono text-white/40 uppercase tracking-widest hidden sm:inline">
                              {Math.min(featuredArtists.length, 12).toLocaleString('fa-IR')} مورد
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveExploreSection('artists');
                                void loadAllCatalogArtists('');
                              }}
                              className="text-[11px] font-black px-3 py-1.5 rounded-full bg-white/10 text-teal-300 border border-white/15 hover:bg-white/15"
                            >
                              همه
                            </button>
                          </div>
                        </div>
                        <div className="flex gap-3 sm:gap-4 overflow-x-auto no-scrollbar bleed-x-mobile sm:overflow-visible sm:grid sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
                          {featuredArtists.slice(0, 12).map((artist) => (
                            <button
                              key={`${artist.username || ''}-${artist.name}`}
                              type="button"
                              onClick={() => {
                                returnViewRef.current = 'genres_list';
                                const u = (artist.username || '').trim();
                                if (u) {
                                  openArtistProfile(u);
                                  return;
                                }
                                goToArtistIfKnown(artist.name, artist.username || undefined);
                              }}
                              className="shrink-0 w-[28vw] max-w-[140px] sm:w-auto sm:max-w-none min-w-0 bg-[#181818]/60 p-3 sm:p-4 rounded-2xl hover:bg-[#282828] transition active:scale-95 border border-white/5 text-center"
                            >
                              <div className="w-full aspect-square bg-[#333] rounded-full overflow-hidden mb-2 sm:mb-3 relative border border-white/5 mx-auto max-w-[140px]">
                                <UserAvatar profilePic={artist.image} className="w-full h-full" iconClassName="w-[38%] h-[38%]" />
                              </div>
                              <p className="font-black text-xs sm:text-sm leading-snug flex items-center justify-center gap-1 min-w-0 w-full">
                                <span className="truncate min-w-0">{artist.displayName || artist.name}</span>
                                {artist.verified ? <VerifiedBadge size={12} className="shrink-0" /> : null}
                              </p>
                              <p className="text-[10px] text-teal-400 tabular-nums font-bold mt-0.5">
                                {formatNoheCountMicro(artist.count)}{' '}
                                <span className="text-[8px] text-teal-400/70 font-normal">نوحه / نوا</span>
                              </p>
                            </button>
                          ))}
                        </div>
                      </section>
                    ) : null}
                  </>
                )}

                {activeExploreSection === 'playlists' ? (
                  <section>
                    <h2 className="text-lg sm:text-2xl font-black tracking-tight mb-3 sm:mb-4">تمام پلی‌لیست‌ها</h2>

                    <div className="w-full flex justify-center items-center mb-4">
                      <label className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-3 py-2 w-full max-w-md">
                        <Search size={16} className="text-gray-500 shrink-0" />
                        <input
                          type="search"
                          value={explorePlaylistQuery}
                          onChange={(e) => setExplorePlaylistQuery(e.target.value)}
                          placeholder="جستجوی نام پلی‌لیست…"
                          className="flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none"
                        />
                      </label>
                    </div>
                    {exploreCuratedAllLoading && exploreCuratedAll.length === 0 ? (
                      <ExploreGridSkeleton variant="playlists" count={8} />
                    ) : filteredExploreCurated.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                        {filteredExploreCurated.map((pl) => (
                          <UnifiedPlaylistCard
                            key={pl.id}
                            title={suggestionDisplayName(pl.kind, pl.name)}
                            subtitle={formatNoheCount(pl.trackCount ?? pl.tracks?.length ?? 0)}
                            onClick={() => openSuggestionPlaylist(pl)}
                            media={<CoverMosaic paths={pl.coverMosaic} fallbackCover={pl.coverPath ? `/api/cover?file=${encodeURIComponent(pl.coverPath)}` : null} />}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="py-10 text-center bg-white/5 rounded-2xl border border-dashed border-white/10 text-gray-500 text-sm">
                        پلی‌لیستی یافت نشد
                      </div>
                    )}
                  </section>
                ) : null}

                {(activeExploreSection === 'all' || activeExploreSection === 'genres') && (
                  <section>
                    <div className="flex items-baseline justify-between mb-3 sm:mb-4">
                      <h2 className="text-lg sm:text-2xl font-black tracking-tight">سبک‌ها</h2>
                      <span className="text-[10px] font-mono text-white/40 uppercase tracking-widest">{genres.length.toLocaleString('fa-IR')} سبک</span>
                      </div>
                    {genres.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                        {genres.map((genre) => (
                          <UnifiedGenreCard
                            key={genre.name}
                            name={genre.name}
                            count={genre.count}
                            coverPath={genre.latestCoverPath || genre.coverMosaic?.[0] || null}
                            variant="tilted"
                            onClick={() => {
                              returnViewRef.current = 'genres_list';
                              navigate(`/genre/${encodeURIComponent(genre.name)}`);
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="py-10 text-center bg-white/5 rounded-2xl border border-dashed border-white/10 text-gray-500 text-sm">سبکی یافت نشد.</div>
                    )}
                  </section>
                )}

                {activeExploreSection === 'artists' && (
                  <section>
                    <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3 sm:mb-4">
                      <h2 className="text-lg sm:text-2xl font-black tracking-tight">همه هنرمندان</h2>
                      <span className="text-[10px] font-mono text-white/40 uppercase tracking-widest">
                        {allArtistsTotal > 0
                          ? `${allCatalogArtists.length.toLocaleString('fa-IR')} از ${allArtistsTotal.toLocaleString('fa-IR')}`
                          : allCatalogArtists.length.toLocaleString('fa-IR')}{' '}
                        مورد
                      </span>
                    </div>
                    <label className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-xl px-3 py-2 w-full max-w-md mb-4">
                      <Search size={16} className="text-gray-500 shrink-0" />
                      <input
                        type="search"
                        value={allArtistsQ}
                        onChange={(e) => setAllArtistsQ(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void loadAllCatalogArtists(e.currentTarget.value);
                        }}
                        placeholder="جستجوی نام هنرمند…"
                        className="flex-1 bg-transparent text-sm text-white placeholder:text-gray-500 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void loadAllCatalogArtists(allArtistsQ)}
                        className="text-[11px] font-black text-teal-300 px-2 py-1 rounded-lg hover:bg-white/10"
                      >
                        جستجو
                      </button>
                    </label>
                    {allArtistsLoading && allCatalogArtists.length === 0 ? (
                      <ExploreGridSkeleton variant="artists" count={12} />
                    ) : allCatalogArtists.length > 0 ? (
                      <>
                      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-3 sm:gap-4">
                        {allCatalogArtists.map((artist) => (
                          <button
                            key={`${artist.username || ''}-${artist.name}`}
                            type="button"
                            onClick={() => {
                              const u = (artist.username || '').trim();
                              if (u) {
                                openArtistProfile(u);
                                return;
                              }
                              goToArtistIfKnown(artist.name, artist.username || undefined);
                            }}
                            className="min-w-0 bg-[#181818]/60 p-3 sm:p-4 rounded-2xl hover:bg-[#282828] transition active:scale-95 border border-white/5 text-center"
                          >
                            <div className="w-full aspect-square bg-[#333] rounded-full overflow-hidden mb-2 sm:mb-3 relative border border-white/5 mx-auto max-w-[140px]">
                              {artist.image ? (
                                <img
                                  src={artist.image}
                                  alt={artist.displayName || artist.name}
                                  loading="lazy"
                                  className="w-full h-full object-cover"
                                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                />
                              ) : (
                                <UserAvatar profilePic={null} className="w-full h-full" iconClassName="w-[38%] h-[38%]" />
                              )}
                            </div>
                            <p className="font-black text-xs sm:text-sm leading-snug truncate w-full min-w-0 flex items-center justify-center gap-1">
                              <span className="truncate min-w-0">{artist.displayName || artist.name}</span>
                              {artist.verified ? <VerifiedBadge size={11} className="shrink-0" /> : null}
                            </p>
                            <p className="text-[10px] text-teal-400 tabular-nums font-bold mt-0.5">
                              {formatNoheCountMicro(artist.count)}{' '}
                              <span className="text-[8px] text-teal-400/70 font-normal">نوحه / نوا</span>
                            </p>
                          </button>
                        ))}
                      </div>
                      {allArtistsHasMore ? (
                        <div className="pt-6 flex justify-center">
                          <button
                            type="button"
                            disabled={allArtistsLoading}
                            onClick={() => void loadAllCatalogArtists(undefined, { append: true })}
                            className="px-5 py-2.5 rounded-xl bg-white/10 text-white text-sm font-bold hover:bg-white/15 disabled:opacity-50 inline-flex items-center gap-2"
                          >
                            {allArtistsLoading ? <Loader2 size={16} className="animate-spin" /> : null}
                            بارگذاری بیشتر
                          </button>
                        </div>
                      ) : null}
                      </>
                    ) : (
                      <div className="py-10 text-center bg-white/5 rounded-2xl border border-dashed border-white/10 text-gray-500 text-sm">
                        هنرمندی یافت نشد.
                      </div>
                    )}
                  </section>
                )}

                {/* Library segments — hidden from users (admin-only paths). */}
              </div>
            </div>
          ) : (view === 'artist' || view === 'category' || view === 'genre') && (selectedArtist || selectedCategory || selectedGenre) ? (
            <div className="flex-1 animate-in fade-in duration-300 pb-32" dir="rtl">
              <div className="relative px-4 sm:px-8 pt-6 sm:pt-8 pb-8 sm:pb-12 overflow-hidden">
                <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-teal-900/45 via-[#0c1412]/50 to-transparent pointer-events-none" />
                <div aria-hidden className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/75 to-transparent pointer-events-none" />
                <div className="relative">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 sm:mb-8" dir="ltr">
                  <div className="flex items-center gap-3 sm:gap-4 w-full min-w-0">
                    <button 
                      type="button"
                      onClick={() => {
                        if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(KHIME_SESSION_REOPEN_MOBILE_PLAYER) === '1') {
                          try {
                            sessionStorage.removeItem(KHIME_SESSION_REOPEN_MOBILE_PLAYER);
                          } catch { /* ignore */ }
                          navigate('/');
                          setView('home');
                          if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches) {
                            setIsPlayerExpanded(true);
                          }
                          return;
                        }
                        goBackFromDrillDown();
                      }} 
                      className="w-11 h-11 sm:w-12 sm:h-12 shrink-0 flex items-center justify-center bg-black/40 hover:bg-black/60 rounded-full transition-all active:scale-90 border border-white/5"
                      aria-label="برگشت"
                    >
                      <ArrowLeft size={22} />
                    </button>
                    <div className="flex-1 min-w-0 text-right" dir="rtl">
                      <p className="text-[10px] sm:text-xs font-bold text-teal-300/90 tracking-wide mb-1">
                        {view === 'artist' ? 'هنرمند' : view === 'genre' ? 'سبک' : 'دسته'}
                      </p>
                      <h2 className="text-2xl sm:text-4xl md:text-5xl font-black tracking-tight truncate leading-tight">
                        {view === 'artist' ? selectedArtist : view === 'genre' ? selectedGenre : selectedCategory}
                      </h2>
                      <p className="text-xs sm:text-sm text-white/50 mt-1 tabular-nums">
                        {formatNoheCountMicro(tracks.length)}{' '}
                        <span className="text-[10px] text-white/40 font-normal">نوحه / نوا</span>
                      </p>
                    </div>
                  </div>
                  
                  <button 
                    type="button"
                    onClick={() => {
                        const key = `${view}:${view === 'artist' ? selectedArtist : view === 'genre' ? selectedGenre : selectedCategory}`;
                        browserCache.delete(key);
                        if (view === 'artist' && selectedArtist) browseArtist(selectedArtist, { reloadSameView: true });
                        else if (view === 'genre') browseGenre(selectedGenre!);
                        else if (view === 'category') browseCategory(selectedCategory!);
                        toast.success('لیست به‌روز شد');
                    }}
                    className="self-end sm:self-center p-3 bg-white/5 hover:bg-white/10 rounded-xl transition-all group border border-white/5 active:scale-90"
                    aria-label="به‌روزرسانی لیست"
                  >
                    <Repeat size={20} className="text-gray-400 group-hover:text-teal-500 transition-transform group-hover:rotate-180" />
                  </button>
                </div>

                {isBrowsingLoading ? (
                  <ExploreGridSkeleton variant="tracks" count={8} />
                ) : (
                  <div className="mt-2 sm:mt-4 px-0 sm:px-0">
                    <TrackTable 
                      tracks={tracks} 
                      onPlay={(t) => {
                        playTrack(t, tracks);
                      }}
                      currentTrack={currentTrack}
                      isPlaying={isPlaying}
                      isBuffering={isBuffering}
                  pendingPlayPath={pendingPlayPath}
                      favorites={favorites}
                      userPlaylists={userPlaylists}
                      view={view}
                      currentPlaylist={null}
                      user={user}
                      addToQueue={addToQueue}
                      addToQueueEnd={addToQueueEnd}
                      toggleFavorite={toggleFavorite}
                      addToPlaylist={addToPlaylist}
                      removeFromPlaylist={removeFromPlaylist}
                      shareTrack={shareTrack}
                      onCreateStory={openStoryShareForTrack}
                      goToArtistIfKnown={goToArtistIfKnown}
                    />
                  </div>
                )}
                </div>
              </div>
            </div>
          ) : view === 'search' ? (
            <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-5 sm:py-8 pb-36">
              {/* Mobile inline search bar */}
              <div className="md:hidden mb-4 flex flex-col gap-1.5">
                <div className="relative">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" size={18} />
                  <input
                    ref={searchInputRef}
                    type="text"
                    inputMode="search"
                    enterKeyHint="search"
                    autoComplete="off"
                    spellCheck={false}
                    value={searchQuery}
                    onChange={(e) => handleSearch(e.target.value)}
                    onKeyDown={onSearchKeyDown}
                    placeholder="نام نوا، مداح یا یک مصرع از شعر..."
                    className="w-full bg-[#242424] rounded-full py-3 pl-11 pr-10 text-sm focus:ring-2 focus:ring-teal-400 outline-none"
                    autoFocus
                    aria-busy={searchWorking}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      onClick={() => { handleSearch(''); searchInputRef.current?.focus(); }}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-full text-gray-400 hover:text-white hover:bg-white/10"
                      aria-label="پاک کردن جستجو"
                    >
                      <X size={16} />
                    </button>
                  ) : null}
                </div>
                {!searchQuery.trim() ? (
                  <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                    <FileText size={12} className="text-teal-400 shrink-0" />
                    <span>می‌توانید یک مصرع یا عبارت از متن شعر را تایپ کنید تا نوای موردنظر پیدا شود.</span>
                  </p>
                ) : null}
                {searchWorking ? (
                  <div className="flex items-center gap-2 text-teal-400 text-xs font-bold">
                    <Loader2 size={14} className="animate-spin shrink-0" />
                    <span>در حال جستجو…</span>
                  </div>
                ) : null}
              </div>

              {(() => {
                const matchedArtists = searchResults.artists || [];
                const matchedProfiles = searchResults.users || [];
                const searchPlaylists = searchResults.playlists || [];
                const tracks = searchResults.tracks || [];
                const hasTracks = tracks.length > 0;
                const hasArtists = matchedArtists.length > 0;
                const hasProfiles = matchedProfiles.length > 0;
                const hasPlaylists = searchPlaylists.length > 0;
                const hasMeiliHits = searchMeiliHits.some((h) => h.snippet);
                const hasAnyResults = hasTracks || hasArtists || hasProfiles || hasPlaylists || hasMeiliHits;
                const openSearchPlaylist = (pl: Playlist) => {
                  if (pl.id === 'latest-new-uploads' || pl.path === 'latest-new-uploads') {
                    void openLatestUploadsPlaylist();
                    return;
                  }
                  const path = pl.path || (pl.name ? `Playlists/${pl.name}` : '');
                  openSavedLibraryPlaylist({
                    ...pl,
                    path,
                    owner: pl.owner || 'public',
                    id: pl.id || pl.name,
                    catalogRef: pl.catalogRef || `khime-public:${path}`,
                    cover: pl.cover || (pl.name ? `/api/playlist/cover/public/${encodeURIComponent(pl.name)}` : null),
                  });
                };
                return !searchQuery.trim() ? (
                <div className="space-y-8 sm:space-y-10" dir="rtl">
                  {searchRecent.length > 0 && (
                    <section>
                      <div className="flex items-center justify-between mb-3.5">
                        <h3 className="text-sm font-black text-gray-200">جستجوهای اخیر</h3>
                        <button type="button" onClick={clearSearchRecent} className="text-xs font-bold text-gray-400 hover:text-white min-h-[36px] px-1 cursor-pointer">
                          پاک کردن
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {searchRecent.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => commitSearchQuery(s)}
                            className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[38px] rounded-full bg-white/[0.06] hover:bg-white/12 text-sm text-white border border-white/10 cursor-pointer"
                          >
                            <Search size={13} className="text-gray-400" /> {s}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  <section>
                    <h2 className="text-lg sm:text-xl font-black text-white mb-4 sm:mb-5">گشت و گذار</h2>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
                      {([
                        { show: true, label: 'سبک‌ها', desc: 'مرور موضوعی نواها', icon: <Music size={22} />, color: 'from-purple-600/90 to-indigo-800', onClick: () => { setActiveExploreSection('genres'); setView('genres_list'); } },
                        { show: true, label: 'هنرمندان', desc: 'مداحان و ذاکرین', icon: <Users size={22} />, color: 'from-blue-600/90 to-cyan-800', onClick: () => { setActiveExploreSection('artists'); setView('genres_list'); void loadAllCatalogArtists(''); } },
                        { show: navVisibility.namayeh, label: 'نمایه‌ها', desc: 'محتوای تصویری و کوتاه', icon: <Clapperboard size={22} />, color: 'from-teal-600/90 to-emerald-800', onClick: () => { setView('namayeh'); navigate('/namayeh'); } },
                        ...(user
                          ? [{ show: true, label: 'پسندیده‌ها', desc: 'نواهای نشان‌شده شما', icon: <Heart size={22} />, color: 'from-rose-600/90 to-orange-800', onClick: () => { setView('favorites'); navigate('/favorites'); } }]
                          : []),
                      ].filter((c) => c.show)).map((card) => (
                        <button
                          key={card.label}
                          type="button"
                          onClick={card.onClick}
                          className={`min-h-[112px] sm:min-h-[132px] rounded-2xl bg-gradient-to-br ${card.color} p-4 sm:p-5 flex flex-col justify-between text-start font-black text-white shadow-xl border border-white/10 hover:brightness-110 active:scale-[0.98] transition-all cursor-pointer`}
                        >
                          <span className="w-10 h-10 rounded-xl bg-black/20 flex items-center justify-center self-end">
                            {card.icon}
                          </span>
                          <div>
                            <p className="text-base sm:text-lg font-black">{card.label}</p>
                            <p className="text-xs font-medium text-white/80 mt-0.5 hidden sm:block">{card.desc}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>

                  {genres.length > 0 ? (
                    <section aria-label="سبک‌ها و ژانرها">
                      <div className="flex items-center justify-between mb-4 sm:mb-5">
                        <h2 className="text-lg sm:text-xl font-black text-white">مرور سبک‌ها</h2>
                        <button
                          type="button"
                          onClick={() => {
                            setActiveExploreSection('genres');
                            setView('genres_list');
                          }}
                          className="text-xs font-bold text-slate-400 hover:text-teal-300 min-h-[36px] px-1 cursor-pointer"
                        >
                          نمایش همه
                        </button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                        {genres.map((genre) => (
                          <UnifiedGenreCard
                            key={`search-genre-${genre.name}`}
                            name={genre.name}
                            count={genre.count}
                            coverPath={genre.latestCoverPath || genre.coverMosaic?.[0] || null}
                            variant="tilted"
                            onClick={() => {
                              returnViewRef.current = 'search';
                              navigate(`/genre/${encodeURIComponent(genre.name)}`);
                            }}
                          />
                        ))}
                      </div>
                    </section>
                  ) : null}

                  <SearchRecentPlaysSection
                    tracks={searchPlayedTracks}
                    currentTrackPath={currentTrack?.path}
                    onPlay={(t, queue) => playTrack(t, queue)}
                  />

                  {!eitaa.isEitaaMode ? <SiteFooter links={siteLinks} /> : null}
                </div>
              ) : searchWorking ? (
                <SearchResultsSkeleton />
              ) : hasAnyResults ? (
                <div className="space-y-6 sm:space-y-8" dir="rtl">
                  <style>{`mark { background: transparent; color: #00d4aa; font-weight: 600; }`}</style>

                  {/* SECTION 1 — Exact title match */}
                  {(() => {
                    const q = searchQuery.trim().toLowerCase();
                    const resultTracks = searchResults.tracks;
                    const featured = resultTracks.find(
                      (t) => (t.title || t.name || '').trim().toLowerCase() === q,
                    );
                    if (!featured) return null;
                    return (
                      <button
                        type="button"
                        dir="rtl"
                        onClick={() => playTrack(featured, resultTracks.filter((t) => t.path !== featured.path))}
                        className="w-full flex items-center gap-4 p-4 rounded-2xl bg-gradient-to-l from-teal-900/30 to-white/[0.03] border border-teal-500/20 text-right active:scale-[0.99] transition-all"
                      >
                        <div className="w-16 h-16 rounded-2xl bg-[#282828] overflow-hidden shrink-0 shadow-lg">
                          <img
                            src={`/api/cover?file=${encodeURIComponent(featured.path)}`}
                            alt=""
                            className="w-full h-full object-cover"
                            onError={(e) => { e.currentTarget.src = '/khime.png'; }}
                          />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-base font-black text-white truncate">{featured.title || featured.name}</p>
                          <p className="text-sm text-gray-400 truncate mt-0.5">{featured.artist}</p>
                        </div>
                      </button>
                    );
                  })()}

                  {/* SECTION 2 — Artists (max 3, verified first) */}
                  {hasArtists && (() => {
                    const sorted = [...matchedArtists]
                      .sort((a, b) => (b.verified ? 1 : 0) - (a.verified ? 1 : 0))
                      .slice(0, 3);
                    return (
                      <section>
                        <h3 className="text-xs sm:text-sm font-black text-gray-400 mb-3">هنرمندان</h3>
                        <div className="flex flex-col gap-2">
                          {sorted.map((u) => (
                            <button
                              key={u.username}
                              type="button"
                              dir="rtl"
                              onClick={() =>
                                u.verified
                                  ? openArtistProfile(u.username)
                                  : goToArtistIfKnown(u.displayName || u.username)
                              }
                              className="flex items-center gap-3 p-3 rounded-2xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.06] text-right active:scale-[0.99] transition-all"
                            >
                              <div className="w-11 h-11 rounded-full bg-[#282828] overflow-hidden shrink-0">
                                <UserAvatar profilePic={u.profilePic} profileColor={u.profileColor} className="w-full h-full" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-bold text-white truncate flex items-center gap-1.5">
                                  {u.displayName || u.username}
                                  {u.verified && <span className="text-[10px] font-black text-teal-300 bg-teal-500/15 px-1.5 py-0.5 rounded-md shrink-0">تأییدشده</span>}
                                </p>
                                <p className="text-[11px] text-gray-500 mt-0.5">
                                  {(u as typeof u & { trackCount?: number }).trackCount != null && (u as typeof u & { trackCount?: number }).trackCount! > 0
                                    ? `${(u as typeof u & { trackCount?: number }).trackCount!.toLocaleString('fa-IR')} نوا`
                                    : u.verified ? 'مشاهده پروفایل' : 'جستجو در نواها'}
                                </p>
                              </div>
                            </button>
                          ))}
                        </div>
                      </section>
                    );
                  })()}

                  {/* SECTION 3 — Lyrics matches */}
                  {hasMeiliHits && (() => {
                    const lyricsHits = searchMeiliHits.filter((h) => h.snippet);
                    const visible = lyricsHits.slice(0, lyricsLimit);
                    const remaining = Math.min(lyricsHits.length - lyricsLimit, 3);
                    return (
                      <section>
                        <h3 className="text-xs sm:text-sm font-black text-gray-400 mb-3">در متن نواها</h3>
                        <div className="space-y-2">
                          {visible.map((hit) => {
                            const trackObj = tracks.find((t) => t.path === hit.path) || {
                              name: hit.title || hit.path, path: hit.path, size: 0, modified: 0,
                              artist: hit.artist, title: hit.title, hasCover: !!hit.coverUrl,
                            };
                            const matchedSec = typeof hit.matchedTimeSec === 'number' && Number.isFinite(hit.matchedTimeSec) ? hit.matchedTimeSec : null;
                            const timeLabel = matchedSec !== null && matchedSec >= 0
                              ? `${Math.floor(matchedSec / 60)}:${String(Math.floor(matchedSec % 60)).padStart(2, '0')}`
                              : null;
                            return (
                              <div
                                key={hit.path}
                                role="button"
                                tabIndex={0}
                                dir="rtl"
                                onClick={() => playTrackAtVerse(trackObj as Track, matchedSec, false)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    playTrackAtVerse(trackObj as Track, matchedSec, false);
                                  }
                                }}
                                className="w-full flex items-center gap-3 p-3 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-right active:scale-[0.99] transition-all cursor-pointer"
                              >
                                <div className="w-10 h-10 rounded-xl bg-[#282828] overflow-hidden shrink-0">
                                  <img
                                    src={`/api/cover?file=${encodeURIComponent(hit.path)}`}
                                    alt=""
                                    className="w-full h-full object-cover"
                                    onError={(e) => { e.currentTarget.src = '/khime.png'; }}
                                  />
                                </div>
                                <div className="flex-1 min-w-0 text-right">
                                  <div className="flex items-center gap-2">
                                    <p className="text-sm font-bold text-white truncate">{hit.title || hit.path}</p>
                                    {timeLabel ? (
                                      <span className="shrink-0 text-[10px] font-bold text-teal-300 bg-teal-500/15 px-1.5 py-0.5 rounded tabular-nums">
                                        {timeLabel}
                                      </span>
                                    ) : null}
                                  </div>
                                  <p className="text-[11px] text-gray-400 truncate">{hit.artist}</p>
                                  <p
                                    className="text-[11px] text-gray-500 mt-0.5 line-clamp-2 leading-relaxed"
                                    dangerouslySetInnerHTML={{ __html: sanitizeHighlightHtml(hit.snippet) }}
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    playTrackAtVerse(trackObj as Track, matchedSec, true);
                                  }}
                                  className="shrink-0 min-h-[34px] px-2.5 py-1.5 rounded-xl bg-teal-500/12 hover:bg-teal-500/20 text-teal-300 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                                  title="پخش و نمایش متن کامل"
                                >
                                  <FileText size={13} />
                                  <span className="hidden sm:inline">مشاهده متن</span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                        {remaining > 0 && (
                          <button
                            type="button"
                            onClick={() => setLyricsLimit((prev) => Math.min(prev + 3, 12))}
                            className="mt-3 w-full py-2.5 rounded-xl text-xs font-bold text-teal-300 bg-teal-500/10 hover:bg-teal-500/15 border border-teal-500/20 transition-colors"
                          >
                            نمایش بیشتر ({remaining.toLocaleString('fa-IR')} نتیجه دیگر)
                          </button>
                        )}
                      </section>
                    );
                  })()}

                  {/* SECTION 4 — Track title matches (max 5) */}
                  {hasTracks && (() => {
                    const q = searchQuery.trim().toLowerCase();
                    const featuredPath = tracks.find(
                      (t) => (t.title || t.name || '').toLowerCase() === q,
                    )?.path;
                    const lyricsPathSet = new Set(searchMeiliHits.map((h) => h.path));
                    const titleTracks = tracks
                      .filter((t) => t.path !== featuredPath && !lyricsPathSet.has(t.path))
                      .slice(0, 5);
                    if (!titleTracks.length) return null;
                    return (
                      <section>
                        <h3 className="text-xs sm:text-sm font-black text-gray-400 mb-3">نواها</h3>
                        <TrackTable
                          tracks={titleTracks}
                          onPlay={(t) => {
                            playTrack(t, titleTracks);
                          }}
                          currentTrack={currentTrack}
                          isPlaying={isPlaying}
                          isBuffering={isBuffering}
                          pendingPlayPath={pendingPlayPath}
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
                          onCreateStory={openStoryShareForTrack}
                          goToArtistIfKnown={goToArtistIfKnown}
                        />
                      </section>
                    );
                  })()}

                  {/* Playlists */}
                  {hasPlaylists && (
                    <section>
                      <h3 className="text-xs sm:text-sm font-black text-gray-400 mb-3">لیست‌پخش</h3>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
                        {searchPlaylists.map((pl) => (
                          <button
                            key={pl.id || pl.path || pl.name}
                            type="button"
                            onClick={() => openSearchPlaylist(pl)}
                            className="bg-[#181818]/60 p-3 rounded-2xl hover:bg-[#282828] transition active:scale-95 border border-white/5 text-right"
                          >
                            <div className="w-full aspect-square bg-[#222] rounded-xl overflow-hidden mb-2">
                              <PlaylistCoverThumb playlist={pl} className="w-full h-full" />
                            </div>
                            <p className="font-black truncate text-xs sm:text-sm">{pl.name}</p>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                </div>
              ) : (
                <div className="flex flex-col items-center justify-center h-64 text-gray-500 text-center px-6" dir="rtl">
                  <Search size={56} className="mb-3 opacity-20" />
                  <p className="text-base sm:text-xl font-bold">نتیجه‌ای برای «{searchQuery}» پیدا نشد</p>
                  <p className="text-xs sm:text-sm text-gray-400 mt-1">کلمهٔ دیگری امتحان کنید.</p>
                </div>
              );
              })()}
            </div>
          ) : view === 'track' && sharedTrack ? (
            <SharedTrackView
              data={sharedTrack}
              currentTrack={currentTrack}
              audioRef={audioRef}
              isPlaying={isPlaying}
              isBuffering={isBuffering}
              isLiked={favorites.some((f) => f.path === sharedTrack.track.path)}
              likedPaths={likedPathsSet}
              isLoggedIn={Boolean(user)}
              onBackHome={() => {
                setView('home');
                navigate('/');
              }}
              onOpenAuth={() => setIsAuthModalOpen(true)}
              onPlayTrack={(t, q) => void playTrack(t, q)}
              onTogglePlay={togglePlay}
              onNextTrack={nextTrack}
              onPrevTrack={prevTrack}
              onSeek={seekToTime}
              onToggleLike={(t) => void toggleFavorite(t)}
              onAddToQueue={(t) => addToQueue(t)}
              onShare={shareTrack}
              onCreateStory={openStoryShareForTrack}
              onReportTrack={(t) => handleReportCurrentTrack(t)}
              onOpenFeedback={() => {
                if (!requireAuth('برای ثبت بازخورد وارد حساب کاربری خود شوید.')) return;
                setIsFeedbackOpen(true);
              }}
              onOpenArtistUsername={openArtistProfile}
              onOpenArtistByName={(name) => goToArtistIfKnown(name, null)}
              onOpenRelatedTrack={(rt) => {
                void playTrack(rt, sharedTrack.relatedTracks);
                const ref = (rt as any).shareCode || rt.trackId || rt.slug || buildTrackSeoSlug(rt);
                navigate(`/s/${encodeURIComponent(ref)}`);
              }}
              onOpenGenre={(genreName) => {
                returnViewRef.current = 'track';
                navigate(`/genre/${encodeURIComponent(genreName)}`);
              }}
              onOpenPlaylist={(pl) => {
                openSuggestionPlaylist(pl as unknown as DailyPlaylist);
              }}
              onOpenExpandedPlayer={() => {
                if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
                  setIsRightSidebarVisible(true);
                } else {
                  setIsPlayerExpanded(true);
                }
              }}
            />
          ) : view === 'user' && selectedUser ? (
            <React.Suspense fallback={<PublicUserProfileSkeleton />}>
              <PublicUserProfilePage
                username={selectedUser.username}
                initialUser={selectedUser}
                onBack={closePublicUserProfile}
                setCurrentPlaylist={setCurrentPlaylist}
                setView={setView}
              />
            </React.Suspense>
          ) : view === 'offline' ? (
            <OfflineLibraryView
              currentTrackPath={currentTrack?.path}
              isPlaying={isPlaying}
              isAuthenticated={Boolean(user)}
              onBack={() => {
                setView('home');
                navigate('/');
              }}
              onPlayTrack={(t, list) => void playTrack(t, list)}
              onTogglePlay={togglePlay}
              onTrackRemoved={(trackPath) => {
                setOfflineSaved((prev) => prev.filter((id) => id !== trackPath));
                toast.info('از کتابخانه آفلاین حذف شد');
              }}
              onAllCleared={() => {
                setOfflineSaved([]);
                toast.info('تمام فایل‌های آفلاین پاک شدند');
              }}
            />
          ) : view === 'favorites' ? (
            <div className="flex-1">
              {/* Hero — square cover, stacked on mobile */}
              <div className="px-4 sm:px-6 md:px-8 pt-4 sm:pt-6 md:pt-8 pb-6 sm:pb-8 md:pb-10 bg-gradient-to-b from-purple-900/50 to-transparent">
                <div className="flex flex-row items-end gap-4 sm:gap-6 w-full" dir="rtl">
                  <div className="aspect-square w-40 sm:w-48 md:w-52 bg-gradient-to-br from-purple-700 to-blue-500 rounded-lg md:rounded-md shadow-2xl flex items-center justify-center shrink-0">
                    <Heart size={64} fill="white" className="text-white sm:size-20" />
                  </div>
                  <div className="flex-1 min-w-0 text-right pb-1">
                    <p className="text-[10px] sm:text-xs font-bold uppercase tracking-widest mb-1 sm:mb-2 text-gray-300">لیست‌پخش</p>
                    <h1 className="text-3xl sm:text-5xl md:text-7xl font-black mb-2 sm:mb-4 md:mb-6 tracking-tighter break-words leading-none">نواهای پسندیده</h1>
                    <div className="flex items-center justify-start gap-2 text-xs sm:text-sm font-bold flex-wrap">
                      <span className="text-white">{user?.displayName || 'کاربر'}</span>
                      <span className="text-gray-400">
                        • {formatNoheCountMicro(favorites.length)}{' '}
                        <span className="text-[10px] text-gray-500 font-normal">نوحه / نوا</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="px-2 sm:px-6 md:px-8 pt-2 sm:pt-0 pb-32">
                {/* Mobile controls */}
                <div className="md:hidden flex items-center gap-3 px-2 mb-3">
                  <button
                    onClick={togglePlay}
                    className="w-12 h-12 bg-[#14b8a6] rounded-full flex items-center justify-center text-black active:scale-95 transition-transform shadow-xl"
                  >
                    {isPlaying ? <Pause fill="black" size={22} /> : <Play fill="black" size={22} className="ml-0.5" />}
                  </button>
                  <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">
                    {formatNoheCountMicro(favorites.length)}{' '}
                    <span className="text-[10px] text-gray-500 font-normal normal-case">نوحه / نوا</span>
                  </p>
                </div>
                <TrackTable 
                  tracks={favorites} 
                  onPlay={(t) => {
                    playTrack(t, favorites);
                  }}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  isBuffering={isBuffering}
                  pendingPlayPath={pendingPlayPath}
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
                  onCreateStory={openStoryShareForTrack}
                  goToArtistIfKnown={goToArtistIfKnown}
                />
              </div>
            </div>
          ) : (
            <PullToDismiss
              onDismiss={() => {
                goBackFromPlaylist();
              }}
            >
              <div className="bg-[#121212] min-h-full">
              {/* Hero Section — square cover, stacked on mobile */}
              <motion.div className="relative px-4 sm:px-6 md:px-8 pt-[14px] sm:pt-6 md:pt-8 pb-6 sm:pb-8 md:pb-10 overflow-hidden bg-[#121212]">
                <div className="md:hidden pb-2">
                  <button
                    type="button"
                    onClick={goBackFromPlaylist}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-300 hover:text-white active:opacity-70 transition"
                  >
                    <ArrowLeft size={16} />
                    برگشت
                  </button>
                </div>
                <div aria-hidden className="absolute inset-0 bg-gradient-to-b from-teal-900/50 via-[#0a1210]/55 to-transparent pointer-events-none hidden md:block" />
                <div aria-hidden className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/80 via-black/35 to-transparent pointer-events-none hidden md:block" />
                <div className="relative flex flex-row items-end gap-4 sm:gap-6 w-full" dir="rtl">
                  <div className="aspect-square w-28 sm:w-48 md:w-52 bg-[#282828] rounded-lg md:rounded-md shadow-2xl overflow-hidden relative group/cover shrink-0">
                  {(() => {
                    const pl = currentPlaylist;
                    const mosaic = pl?.coverMosaic;
                    const hasMosaic = Array.isArray(mosaic) && mosaic.length > 0;
                    const gridFallback =
                      pl?.cover ||
                      (mosaic?.[0] ? `/api/cover?file=${encodeURIComponent(mosaic[0])}` : null);
                    const canChangeCover =
                      !!user &&
                      !!pl?.path &&
                      !String(pl.path).startsWith('Albums/') &&
                      pl.owner !== 'public-album' &&
                      pl.owner !== 'khime-daily' &&
                      pl.owner !== 'khime-taste' &&
                      pl.owner !== 'khime-prefs';
                    if (isNewReleasesSystemPlaylist(pl || {})) {
                      return (
                        <PlaylistCoverThumb playlist={pl || {}} className="w-full h-full object-cover" iconSize={48} />
                      );
                    }
                    if (isUploadedMusicsPlaylist(pl || {})) {
                      return (
                        <img
                          src={UPLOADED_MUSICS_PLAYLIST_COVER_URL}
                          alt=""
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      );
                    }
                    return (
                      <>
                        {hasMosaic ? (
                          <CoverMosaic paths={mosaic} fallbackCover={gridFallback} />
                        ) : pl?.cover ? (
                          <img src={pl.cover} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                        ) : playlistUsesEmptyDefaultArt({ ...pl, tracks }) ? (
                          <img
                            src={DEFAULT_EMPTY_PLAYLIST_COVER_URL}
                            alt=""
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <img
                            key={pl?.id}
                            src={`/api/playlist/cover/${pl?.owner || user?.username}/${pl?.id}`}
                            alt=""
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.src = DEFAULT_EMPTY_PLAYLIST_COVER_URL;
                            }}
                          />
                        )}
                        {canChangeCover ? (
                          <label className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center opacity-0 group-hover/cover:opacity-100 transition-opacity cursor-pointer z-10">
                            <PlusSquare size={32} />
                            <span className="text-xs font-bold mt-2">تغییر کاور</span>
                            <input type="file" className="hidden" accept="image/*" onChange={handleCoverUpload} disabled={isUploadingCover} />
                          </label>
                        ) : null}
                      </>
                    );
                  })()}
                  </div>
                  <div className="flex-1 min-w-0 text-right pb-1">
                    <p className="text-[10px] sm:text-xs font-bold uppercase tracking-widest mb-1 sm:mb-2 text-gray-300 text-right">
                      {isNewReleasesSystemPlaylist(currentPlaylist || {})
                        ? 'لیست سیستمی'
                        : currentPlaylist?.owner === 'public-album'
                          ? 'آلبوم'
                          : 'لیست‌پخش'}
                    </p>
                    <h1 className="text-2xl sm:text-5xl md:text-7xl font-black mb-1 sm:mb-4 md:mb-6 tracking-tighter break-words leading-tight sm:leading-none text-right">
                      {isNewReleasesSystemPlaylist(currentPlaylist || {})
                        ? NEW_RELEASES_PLAYLIST_NAME
                        : isUploadedMusicsPlaylist(currentPlaylist || {})
                        ? UPLOADED_PLAYLIST_DISPLAY_NAME
                        : currentPlaylist?.owner === 'khime-daily' ||
                            currentPlaylist?.owner === 'khime-taste' ||
                            currentPlaylist?.owner === 'khime-prefs'
                          ? suggestionDisplayName(currentPlaylist.kind, currentPlaylist.name)
                          : stripPlaylistFlairFromName(currentPlaylist?.name || '') || 'یک لیست‌پخش انتخاب کنید'}
                    </h1>
                    <p className="text-xs sm:text-sm font-bold text-gray-400 text-right leading-relaxed">
                      <span className="text-white">{khimePlaylistOwnerLabel(currentPlaylist?.owner)}</span>
                      {' • '}
                      {playlistShellLoading && tracks.length === 0 ? (
                        <span className="inline-block h-3 w-16 rounded bg-white/10 animate-pulse align-middle" aria-hidden />
                      ) : (
                        <>
                          {formatNoheCountMicro(tracks.length)}{' '}
                          <span className="text-[10px] text-gray-500 font-normal">نوحه / نوا</span>
                        </>
                      )}
                      {playlistPlayCount != null && playlistPlayCount > 0 ? (
                        <>
                          {' • '}
                          {playlistPlayCount.toLocaleString('fa-IR')} پخش
                        </>
                      ) : null}
                      {currentPlaylist?.owner === user?.username ? (
                        <>
                          {' • '}
                          {currentPlaylist?.isPublic ? 'عمومی' : 'خصوصی'}
                        </>
                      ) : null}
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Controls — play, like, share, shuffle, download all, more */}
              <div className="px-2 sm:px-6 md:px-8 pb-32 bg-[#121212]">
                <div className="flex items-center justify-center md:justify-start gap-3 sm:gap-5 md:gap-6 mb-4 sm:mb-6 md:mb-8 px-2 sm:px-0">
                  <button 
                    onClick={() => {
                      if (tracks.length === 0) return;
                      const first = tracks[0];
                      // If we're already in this playlist, just toggle play/pause.
                      if (currentTrack && tracks.some(t => t.path === currentTrack.path)) {
                        togglePlay();
                      } else {
                        playTrack(first, tracks.slice(1));
                      }
                    }}
                    className="w-13 h-13 sm:w-14 sm:h-14 bg-[#14b8a6] rounded-full flex items-center justify-center text-black hover:scale-105 active:scale-95 transition-all shadow-xl shrink-0"
                    aria-label={isPlaying ? 'Pause' : 'Play playlist'}
                  >
                    {isPlaying && currentTrack && tracks.some(t => t.path === currentTrack.path)
                      ? <Pause fill="black" size={24} className="sm:size-7" />
                      : <Play fill="black" size={24} className="ml-0.5 sm:size-7" />}
                  </button>
                  {showPlaylistLibraryActions(currentPlaylist) ? (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); currentPlaylist && toggleFavoritePlaylist(currentPlaylist); }}
                      className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${playlistIsInLibrary(currentPlaylist) ? 'text-[#14b8a6]' : 'text-gray-400 hover:text-white'}`}
                      aria-label={playlistIsInLibrary(currentPlaylist) ? 'Remove from library' : 'Add to library'}
                    >
                      <Heart size={26} fill={playlistIsInLibrary(currentPlaylist) ? 'currentColor' : 'none'} />
                    </button>
                  ) : null}
                  {currentPlaylist?.owner === user?.username && currentPlaylist?.id ? (
                    <button
                      type="button"
                      onClick={() => void togglePlaylistVisibility()}
                      className={`h-10 px-3 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap cursor-pointer ${
                        currentPlaylist.isPublic
                          ? 'bg-teal-500/15 border-teal-500/35 text-teal-300 hover:bg-teal-500/25'
                          : 'bg-white/[0.06] border-white/15 text-gray-300 hover:text-white hover:bg-white/10'
                      }`}
                      aria-label={currentPlaylist.isPublic ? 'خصوصی کردن لیست پخش' : 'عمومی کردن لیست پخش'}
                      title={currentPlaylist.isPublic ? 'عمومی — برای خصوصی کردن بزنید' : 'خصوصی — برای عمومی کردن بزنید'}
                    >
                      {currentPlaylist.isPublic ? <Globe size={15} /> : <Lock size={15} />}
                      <span>{currentPlaylist.isPublic ? 'عمومی' : 'عمومی کردن'}</span>
                    </button>
                  ) : null}
                  {isShareablePlaylist(currentPlaylist) ? (
                    <>
                      <button
                        type="button"
                        onClick={() => currentPlaylist && sharePlaylist(currentPlaylist)}
                        className="w-11 h-11 rounded-full flex items-center justify-center text-gray-400 hover:text-white transition-colors"
                        aria-label="اشتراک‌گذاری لیست پخش"
                      >
                        <Share2 size={22} />
                      </button>
                      <button
                        type="button"
                        onClick={() => currentPlaylist && openStoryShareForPlaylist(currentPlaylist, tracks.length)}
                        className="w-11 h-11 rounded-full flex items-center justify-center text-teal-300 hover:text-teal-200 hover:bg-teal-500/10 transition-colors"
                        aria-label="ساخت کارت استوری اینستاگرام"
                        title="ساخت کارت استوری اینستاگرام"
                      >
                        <ImageIcon size={21} />
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      if (tracks.length === 0) return;
                      setIsShuffle(true);
                      const idx = Math.floor(Math.random() * tracks.length);
                      const first = tracks[idx];
                      playTrack(first, [...tracks.slice(0, idx), ...tracks.slice(idx + 1)]);
                    }}
                    className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${isShuffle ? 'text-[#14b8a6]' : 'text-gray-400 hover:text-white'}`}
                    aria-label="پخش تصادفی"
                  >
                    <Shuffle size={22} />
                  </button>
                  {tracks.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setPlaylistDownloadOpen(true)}
                      className="h-10 px-3 rounded-full border border-white/15 bg-white/[0.06] hover:bg-white/10 text-gray-200 hover:text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap cursor-pointer"
                      aria-label="دانلود آفلاین کل لیست پخش"
                      title="دانلود آفلاین کل لیست پخش"
                    >
                      <HardDrive size={15} className="text-cyan-300" />
                      <span className="hidden sm:inline">دانلود آفلاین</span>
                    </button>
                  ) : null}
                  {tracks.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => void startSimilarRadio(tracks[0])}
                      className="w-11 h-11 rounded-full flex items-center justify-center text-gray-400 hover:text-teal-300 transition-colors cursor-pointer"
                      aria-label="رادیو مشابه این لیست"
                      title="شروع رادیو مشابه"
                    >
                      <Radio size={21} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setPlaylistMoreOpen(true)}
                    className="w-11 h-11 rounded-full flex items-center justify-center text-gray-400 hover:text-white transition-colors"
                    aria-label="گزینه‌های بیشتر"
                  >
                    <MoreHorizontal size={24} />
                  </button>
                </div>

                {playlistShellLoading && tracks.length === 0 ? (
                  <PlaylistTrackListSkeleton
                    rows={10}
                    kind={currentPlaylist?.owner === 'public-album' ? 'album' : 'playlist'}
                  />
                ) : (
                  <TrackTable 
                    tracks={tracks} 
                    onPlay={(t) => {
                      playTrack(t, tracks);
                    }}
                    currentTrack={currentTrack}
                    isPlaying={isPlaying}
                    isBuffering={isBuffering}
                  pendingPlayPath={pendingPlayPath}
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
                    onCreateStory={openStoryShareForTrack}
                    goToArtistIfKnown={goToArtistIfKnown}
                  />
                )}
              </div>
              </div>
            </PullToDismiss>
          )}
          </>
        </div>
        
        {/* Queue — mobile bottom drawer, desktop centered modal */}
        <AnimatePresence>
          {isRightSidebarVisible && (
            <>
              {/* Backdrop closes on tap */}
              <motion.div
                key="queue-backdrop"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="fixed inset-0 z-[88] bg-black/70 backdrop-blur-sm"
                onClick={() => setIsRightSidebarVisible(false)}
                aria-hidden="true"
              />
            <motion.aside 
                key="queue-panel"
                initial={{ y: '100%', opacity: 0, scale: 1 }}
                animate={{ y: 0, opacity: 1, scale: 1 }}
                exit={{ y: '100%', opacity: 0, scale: 1 }}
                transition={{ type: 'spring', stiffness: 420, damping: 38 }}
                className={
                  // Mobile (default): bottom sheet sliding up. Sits above the
                  // mobile expanded player (z-[80]) and the mobile menu (z-[90]).
                  'fixed z-[95] left-0 right-0 bottom-0 h-[min(85vh,38rem)] max-h-[88vh] ' +
                  'rounded-t-3xl border-t border-white/10 ' +
                  // Desktop (md+): centered popup with rounded corners. Override
                  // bottom drawer positioning back to a centered modal.
                  'md:top-1/2 md:bottom-auto md:left-1/2 md:right-auto md:-translate-x-1/2 md:-translate-y-1/2 ' +
                  'md:h-[min(82vh,44rem)] md:w-[30rem] md:max-w-[92vw] ' +
                  'md:rounded-3xl md:border ' +
                  'bg-[#141414] ' +
                  'flex flex-col shadow-[0_30px_80px_-15px_rgba(0,0,0,0.85)] ' +
                  'pb-[env(safe-area-inset-bottom,0px)] md:pb-0'
                }
              >
                {/* Drag handle on mobile (visual only) */}
                <div className="md:hidden flex justify-center pt-2 pb-1">
                  <span className="block w-10 h-1 rounded-full bg-white/15" />
              </div>
                {/* Sticky header */}
                <div className="shrink-0 px-4 pt-2 md:pt-4 pb-3 border-b border-white/10 bg-[#141414] flex items-center justify-between">
                  <div className="min-w-0">
                    <p className="text-[10px] uppercase tracking-[0.25em] font-black text-teal-300">
                      'بعدی'
                    </p>
                    <h2 className="text-xl font-black tracking-tight">'صف پخش'</h2>
                      </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {queue.length > 0 ? (
                      <button onClick={clearQueue} className="text-[11px] uppercase tracking-wider font-black text-gray-300 hover:text-white px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10">
                        پاک کردن
                      </button>
                    ) : null}
                    <button onClick={() => setIsRightSidebarVisible(false)} className="w-10 h-10 rounded-full hover:bg-white/10 text-gray-300 hover:text-white flex items-center justify-center" aria-label="بستن صف">
                      <X size={18} />
                    </button>
                      </div>
                    </div>
                
              <div className="flex-1 overflow-y-auto custom-scrollbar px-3 py-3 space-y-5">
                {/* Now Playing — animated equalizer accent */}
                {currentTrack && (
                <div>
                    <h3 className="text-[10px] uppercase tracking-[0.25em] font-black text-gray-500 mb-2 px-1">در حال پخش</h3>
                    <div className="flex items-center gap-3 p-2.5 bg-gradient-to-r from-teal-500/15 to-transparent border border-teal-500/20 rounded-2xl">
                      <div className="w-14 h-14 bg-[#282828] rounded-xl overflow-hidden shrink-0 relative">
                        <Music size={20} className="text-gray-600 absolute inset-0 m-auto z-0" />
                        <img
                          key={currentTrack.path}
                          src={`/api/cover?file=${encodeURIComponent(currentTrack.path)}`}
                              alt="" 
                              className="w-full h-full object-cover absolute inset-0 z-10"
                              referrerPolicy="no-referrer"
                          onError={applyCoverImageFallback}
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                        <p className="text-sm font-black truncate text-teal-300">{currentTrack.title || currentTrack.name}</p>
                        <span className="hidden md:inline-block text-xs text-gray-400 truncate text-left max-w-full min-w-0">
                          {trackArtistsList(currentTrack).length ? (
                            trackArtistsList(currentTrack).slice(0, 4).map((a, idx) => (
                              <React.Fragment key={`${a}-${idx}`}>
                                <button
                                  type="button"
                                  className="hover:text-white hover:underline"
                                  onClick={() => goToArtistIfKnown(a)}
                                >
                                  {a}
                                </button>
                                {idx < trackArtistsList(currentTrack).length - 1 ? (
                                  <span className="text-gray-600 mx-1">·</span>
                                ) : null}
                              </React.Fragment>
                            ))
                          ) : (
                            <span>هنرمند نامشخص</span>
                          )}
                        </span>
                        <span className="md:hidden text-xs text-gray-400 truncate block w-full">
                          {trackArtistsList(currentTrack).join(' · ') || 'هنرمند نامشخص'}
                        </span>
                            </div>
                      <div className="eq-bars text-teal-400 inline-flex items-end gap-[2px] h-5" data-playing={isPlaying ? 'true' : 'false'}>
                        <span className="eq-bar h-3" style={{ animationDelay: '0s' }} />
                        <span className="eq-bar h-4" style={{ animationDelay: '0.15s' }} />
                        <span className="eq-bar h-5" style={{ animationDelay: '0.3s' }} />
                          </div>
                        </div>
                    </div>
                  )}

                <div>
                  <>
                    <h3 className="text-[10px] uppercase tracking-[0.25em] font-black text-gray-500 mb-2 px-1">
                      {'بعدی در صف'} · {queue.length.toLocaleString('fa-IR')}
                    </h3>
                    {queue.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] p-5 text-center">
                        <ListMusic size={22} className="mx-auto text-gray-600 mb-2" />
                        <p className="text-sm font-bold text-gray-400">صف خالی است</p>
                        <p className="text-[11px] text-gray-500 mt-1">
                          روی موبایل به راست بکشید یا از منو «افزودن به صف» را بزنید.
                        </p>
                      </div>
                    ) : (
                      <QueueList
                        items={queue}
                        currentTrackPath={currentTrack?.path}
                        onArtistClick={goToArtistIfKnown}
                        onAddToPlaylist={(t) => {
                          if (!requireAuth('برای افزودن به لیست پخش وارد شوید.')) return;
                          setAddToPlaylistTarget(t);
                        }}
                        onPlay={(i) => {
                          const item = queue[i];
                          if (!item) return;
                          setQueue(queue.slice(i + 1));
                          playTrack(item);
                        }}
                        onRemove={(i) => removeFromQueue(i)}
                        onReorder={(from, to) => {
                          if (from === to) return;
                          const next = queue.slice();
                          const [moved] = next.splice(from, 1);
                          next.splice(to, 0, moved);
                          setQueue(next);
                        }}
                      />
                    )}
                  </>
                </div>

                {/* Next Up (From Active Playback Context) */}
                {(playbackContextTracksRef.current.length > 0 || tracks.length > 0) && currentTrack && (
                  <div>
                    <h3 className="text-xs font-bold text-gray-500 uppercase mb-3">Next Up</h3>
                    <div className="space-y-1 opacity-60">
                      {(() => {
                        const ctxTracks = playbackContextTracksRef.current.length > 0 ? playbackContextTracksRef.current : tracks;
                        const currentIndex = ctxTracks.findIndex(t => t.path === currentTrack.path);
                        const nextUp = currentIndex >= 0 ? ctxTracks.slice(currentIndex + 1, currentIndex + 11) : ctxTracks.slice(0, 10);
                        if (nextUp.length === 0) return <p className="text-[10px] text-gray-500 italic">قطعه دیگری در لیست پخش وجود ندارد</p>;
                        return nextUp.map((track, i) => (
                          <div key={`nextup-${track.path}-${i}`} className="flex items-center gap-3 p-2 rounded-md group hover:bg-white/5 transition-colors">
                            <div className="w-8 h-8 bg-[#282828] rounded flex items-center justify-center overflow-hidden shrink-0 relative">
                               <img
                                src={`/api/cover?file=${encodeURIComponent(track.path)}`}
                                alt=""
                                className="w-full h-full object-cover"
                                referrerPolicy="no-referrer"
                                onError={applyCoverImageFallback}
                              />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-bold truncate">{track.title || track.name}</p>
                              <span className="md:hidden text-[10px] text-gray-400 truncate block w-full">
                                {trackArtistsList(track).join(' · ') || 'هنرمند نامشخص'}
                              </span>
                              <span className="hidden md:inline-block text-[10px] text-gray-400 truncate text-left max-w-full min-w-0">
                                {trackArtistsList(track).length ? (
                                  trackArtistsList(track).slice(0, 4).map((a, idx) => (
                                    <React.Fragment key={`${a}-${idx}`}>
                                      <button
                                        type="button"
                                        className="hover:text-white hover:underline"
                                        onClick={() => goToArtistIfKnown(a)}
                                      >
                                        {a}
                                      </button>
                                      {idx < trackArtistsList(track).length - 1 ? (
                                        <span className="text-gray-600 mx-1">·</span>
                                      ) : null}
                                    </React.Fragment>
                                  ))
                                ) : (
                                  <span>هنرمند نامشخص</span>
                                )}
                              </span>
                            </div>
                          </div>
                        ));
                      })()}
                    </div>
                  </div>
                )}
              </div>
            </motion.aside>
            </>
          )}
        </AnimatePresence>
      </main>

      {/* Cross-Tab Playback Detection Banner */}
      {remoteTabPlayback && !immersiveNamayeh ? (
        <div className="fixed left-0 right-0 bottom-[calc(8.75rem+env(safe-area-inset-bottom,0px))] md:bottom-[6.25rem] z-[60] pointer-events-auto">
          <CrossTabPlaybackBanner
            snapshot={remoteTabPlayback}
            onTransfer={transferPlaybackFromRemoteTab}
            onDismiss={() => {
              dismissedRemoteTabKeyRef.current = `${remoteTabPlayback.tabId}:${remoteTabPlayback.track.path}`;
              setRemoteTabPlayback(null);
            }}
          />
        </div>
      ) : null}

      {/* Desktop Bottom Player Bar + Now Playing + Floating Mini Player + Fullscreen */}
      <DesktopPlayerBar
        currentTrack={currentTrack}
        artists={currentTrack ? trackArtistsList(currentTrack) : []}
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        isShuffle={isShuffle}
        repeatMode={repeatMode}
        isFavorite={Boolean(currentTrack && favorites.some((f) => f.path === currentTrack.path))}
        isSavedToPlaylist={Boolean(
          currentTrack &&
            (privateLibraryPlaylists.some((p) => p.tracks?.some((t) => t.path === currentTrack.path)) ||
              favorites.some((f) => f.path === currentTrack.path)),
        )}
        isOfflineSaved={Boolean(currentTrack && offlineSaved.includes(currentTrack.path))}
        offlineBusy={Boolean(currentTrack && offlineBusyPath === currentTrack.path)}
        isNowPlayingOpen={isNowPlayingOpen}
        isQueueOpen={isRightSidebarVisible}
        isMiniPlayerOpen={isFloatingMiniPlayerOpen}
        isFullscreenOpen={isFullscreenPlayerOpen}
        showLyricsButton={LYRICS_UI_ENABLED}
        hidden={immersiveNamayeh || isPlayerExpanded}
        volume={volume}
        isMuted={isMuted}
        playbackRate={playbackRate}
        dataSaverMode={dataSaverMode}
        dataSaverActive={dataSaverActive}
        sleepMode={sleepMode}
        sleepRemainingSec={sleepRemainingSec}
        seekBarSlot={<PlayerSeekBar variant="desktop" onSeek={seekToTime} />}
        onToggleNowPlaying={() => {
          if (currentTrack) setIsNowPlayingOpen((v) => !v);
        }}
        onArtistClick={goToArtistIfKnown}
        onToggleFavorite={() => {
          if (currentTrack) void toggleFavorite(currentTrack);
        }}
        onAddToPlaylist={() => {
          if (!currentTrack) return;
          if (!requireAuth('برای افزودن به لیست پخش وارد شوید.')) return;
          setAddToPlaylistTarget(currentTrack);
        }}
        onToggleOffline={() => {
          if (currentTrack) void toggleOfflineSave(currentTrack);
        }}
        onToggleShuffle={() => setIsShuffle(!isShuffle)}
        onPrev={prevTrack}
        onTogglePlay={togglePlay}
        onNext={nextTrack}
        onCycleRepeat={() =>
          setRepeatMode(repeatMode === 'none' ? 'all' : repeatMode === 'all' ? 'one' : 'none')
        }
        onOpenLyrics={() => {
          if (currentTrack) openLyricsView(currentTrack);
        }}
        onToggleQueue={() => setIsRightSidebarVisible(!isRightSidebarVisible)}
        onToggleMute={toggleMute}
        onVolumeChange={handleVolumeChange}
        onChangePlaybackRate={setPlaybackRate}
        onChangeDataSaverMode={handleChangeDataSaverMode}
        onStartSleepMinutes={(min) => {
          startSleepMinutes(min);
          toast.success(`تایمر خواب برای ${min.toLocaleString('fa-IR')} دقیقه تنظیم شد.`);
        }}
        onStartSleepTrackEnd={() => {
          startSleepTrackEnd();
          toast.success('پخش پس از پایان همین نوا متوقف می‌شود.');
        }}
        onCancelSleepTimer={() => {
          cancelSleepTimer();
          toast.info('تایمر خواب لغو شد.');
        }}
        onToggleMiniPlayer={() => setIsFloatingMiniPlayerOpen((v) => !v)}
        onOpenFullscreen={() => {
          setIsFullscreenPlayerOpen(true);
          try {
            if (typeof document !== 'undefined' && document.documentElement?.requestFullscreen) {
              void document.documentElement.requestFullscreen().catch(() => undefined);
            }
          } catch {
            /* ignore */
          }
        }}
        onCoverError={applyCoverImageFallback}
      />

      {isNowPlayingOpen && currentTrack && !isFullscreenPlayerOpen && !immersiveNamayeh ? (
        <NowPlayingPanel
          track={currentTrack}
          artists={trackArtistsList(currentTrack)}
          album={currentTrack.album}
          queueTracks={queue}
          audioRef={audioRef}
          isFavorite={favorites.some((f) => f.path === currentTrack.path)}
          isSavedToAnyPlaylist={
            privateLibraryPlaylists.some((p) => p.tracks?.some((t) => t.path === currentTrack.path)) ||
            favorites.some((f) => f.path === currentTrack.path)
          }
          onClose={() => setIsNowPlayingOpen(false)}
          onArtistClick={goToArtistIfKnown}
          onToggleFavorite={() => void toggleFavorite(currentTrack)}
          onAddToPlaylist={() => {
            if (!requireAuth('برای افزودن به لیست پخش وارد شوید.')) return;
            setAddToPlaylistTarget(currentTrack);
          }}
          onOpenMiniPlayer={() => {
            setIsNowPlayingOpen(false);
            setIsFloatingMiniPlayerOpen(true);
          }}
          onOpenFullscreen={() => {
            setIsNowPlayingOpen(false);
            setIsFullscreenPlayerOpen(true);
          }}
          onShareTrack={(tr) => shareTrack(tr)}
          onCreateStory={(tr) => openStoryShareForTrack(tr)}
          onPlayQueueTrack={(tr) => void playTrack(tr, queue)}
          onSeekLine={seekToTime}
          onCoverError={applyCoverImageFallback}
        />
      ) : null}

      {isFloatingMiniPlayerOpen && currentTrack && !isFullscreenPlayerOpen && !immersiveNamayeh ? (
        <FloatingMiniPlayer
          track={currentTrack}
          artistLabel={trackArtistsList(currentTrack).join(' · ') || 'هنرمند نامشخص'}
          isPlaying={isPlaying}
          isBuffering={isBuffering}
          isFavorite={favorites.some((f) => f.path === currentTrack.path)}
          onTogglePlay={togglePlay}
          onNext={nextTrack}
          onPrev={prevTrack}
          onToggleFavorite={() => void toggleFavorite(currentTrack)}
          onExpandNowPlaying={() => {
            setIsFloatingMiniPlayerOpen(false);
            setIsNowPlayingOpen(true);
          }}
          onClose={() => setIsFloatingMiniPlayerOpen(false)}
          onCoverError={applyCoverImageFallback}
        />
      ) : null}

      {isFullscreenPlayerOpen && currentTrack && !immersiveNamayeh ? (
        <FullscreenPlayerOverlay
          track={currentTrack}
          artists={trackArtistsList(currentTrack)}
          audioRef={audioRef}
          contextLabel={currentPlaylist?.name || 'خیمه'}
          isPlaying={isPlaying}
          isBuffering={isBuffering}
          isShuffle={isShuffle}
          repeatMode={repeatMode}
          isFavorite={favorites.some((f) => f.path === currentTrack.path)}
          isSavedToPlaylist={
            privateLibraryPlaylists.some((p) => p.tracks?.some((t) => t.path === currentTrack.path)) ||
            favorites.some((f) => f.path === currentTrack.path)
          }
          isOfflineSaved={offlineSaved.includes(currentTrack.path)}
          offlineBusy={offlineBusyPath === currentTrack.path}
          isQueueOpen={isRightSidebarVisible}
          showLyricsButton={LYRICS_UI_ENABLED}
          volume={volume}
          isMuted={isMuted}
          seekBarSlot={<PlayerSeekBar variant="desktop" onSeek={seekToTime} />}
          onExit={() => {
            setIsFullscreenPlayerOpen(false);
            try {
              if (typeof document !== 'undefined' && document.fullscreenElement) {
                void document.exitFullscreen().catch(() => undefined);
              }
            } catch {
              /* ignore */
            }
          }}
          onArtistClick={goToArtistIfKnown}
          onToggleFavorite={() => void toggleFavorite(currentTrack)}
          onAddToPlaylist={() => {
            if (!requireAuth('برای افزودن به لیست پخش وارد شوید.')) return;
            setAddToPlaylistTarget(currentTrack);
          }}
          onToggleOffline={() => void toggleOfflineSave(currentTrack)}
          onToggleShuffle={() => setIsShuffle(!isShuffle)}
          onPrev={prevTrack}
          onTogglePlay={togglePlay}
          onNext={nextTrack}
          onCycleRepeat={() =>
            setRepeatMode(repeatMode === 'none' ? 'all' : repeatMode === 'all' ? 'one' : 'none')
          }
          onOpenLyrics={() => openLyricsView(currentTrack)}
          onSeekLine={seekToTime}
          onToggleQueue={() => setIsRightSidebarVisible(true)}
          onToggleMute={toggleMute}
          onVolumeChange={handleVolumeChange}
          onCoverError={applyCoverImageFallback}
        />
      ) : null}

      {/* Mobile Mini Player (Spotify-grade floating bar above bottom nav) */}
      {!isPlayerExpanded && !immersiveNamayeh && currentTrack ? (
        <MobileMiniPlayer
          track={currentTrack}
          artists={trackArtistsList(currentTrack)}
          isPlaying={isPlaying}
          isBuffering={isBuffering}
          isFavorite={favorites.some((f) => f.path === currentTrack.path)}
          onExpand={() => setIsPlayerExpanded(true)}
          onTogglePlay={togglePlay}
          onToggleFavorite={() => void toggleFavorite(currentTrack)}
          onPrev={prevTrack}
          onNext={nextTrack}
          onOpenQueue={() => setIsRightSidebarVisible(true)}
        />
      ) : null}

      {/* Mobile Expanded Player (Spotify-grade full-screen experience) */}
      <AnimatePresence>
        {isPlayerExpanded ? (
          <MobileExpandedPlayer
            track={currentTrack}
            artists={currentTrack ? trackArtistsList(currentTrack) : []}
            contextLabel={currentPlaylist?.name || 'خیمه'}
            isPlaying={isPlaying}
            isBuffering={isBuffering}
            isShuffle={isShuffle}
            repeatMode={repeatMode}
            isFavorite={Boolean(currentTrack && favorites.some((f) => f.path === currentTrack.path))}
            isOfflineSaved={Boolean(currentTrack && offlineSaved.includes(currentTrack.path))}
            offlineBusy={Boolean(currentTrack && offlineBusyPath === currentTrack.path)}
            queueCount={queue.length}
            volume={volume}
            isMuted={isMuted}
            playbackRate={playbackRate}
            dataSaverMode={dataSaverMode}
            dataSaverActive={dataSaverActive}
            sleepMode={sleepMode}
            sleepRemainingSec={sleepRemainingSec}
            reducedMotion={playerShellReducedMotion}
            audioRef={audioRef}
            scrollRef={mobilePlayerScrollRef}
            lyricsSectionRef={mobileLyricsSectionRef}
            titleMarqueeRef={mobileTitleMarqueeRef}
            artistMarqueeRef={mobileArtistMarqueeRef}
            lyricsStatus={mobileLyricsStatus}
            lyricsText={mobileLyrics}
            lyricsPayload={mobileLyricsPayload}
            onClose={closeExpandedPlayer}
            onTogglePlay={togglePlay}
            onPrev={prevTrack}
            onNext={nextTrack}
            onSeek={seekToTime}
            onToggleShuffle={() => setIsShuffle(!isShuffle)}
            onCycleRepeat={() =>
              setRepeatMode(repeatMode === 'none' ? 'all' : repeatMode === 'all' ? 'one' : 'none')
            }
            onToggleFavorite={() => currentTrack && void toggleFavorite(currentTrack)}
            onAddToPlaylist={() => {
              if (!currentTrack) return;
              if (!requireAuth('برای افزودن به لیست پخش وارد شوید.')) return;
              setMobileAddToPlaylistOpen(true);
            }}
            onToggleOffline={() => currentTrack && void toggleOfflineSave(currentTrack)}
            onOpenQueue={() => setIsRightSidebarVisible(true)}
            onOpenLyricsFull={() => currentTrack && openLyricsView(currentTrack)}
            onArtistClick={goToArtistFromMobileExpandedPlayer}
            onShareTrack={currentTrack ? () => shareTrack(currentTrack) : undefined}
            onCreateStory={currentTrack ? () => openStoryShareForTrack(currentTrack) : undefined}
            onReportTrack={() => void handleReportCurrentTrack()}
            onToggleMute={toggleMute}
            onVolumeChange={handleVolumeChange}
            onChangePlaybackRate={setPlaybackRate}
            onChangeDataSaverMode={handleChangeDataSaverMode}
            onStartSleepMinutes={(min) => {
              startSleepMinutes(min);
              toast.success(`تایمر خواب برای ${min.toLocaleString('fa-IR')} دقیقه تنظیم شد.`);
            }}
            onStartSleepTrackEnd={() => {
              startSleepTrackEnd();
              toast.success('پخش پس از پایان همین نوا متوقف می‌شود.');
            }}
            onCancelSleepTimer={() => {
              cancelSleepTimer();
              toast.info('تایمر خواب لغو شد.');
            }}
            onCoverReady={() => setMobilePlayerCoverReady(true)}
            onCoverError={applyCoverImageFallback}
          />
        ) : null}
      </AnimatePresence>

      {/* Mobile — add current track to playlist */}
      <AnimatePresence>
        {mobileAddToPlaylistOpen && currentTrack ? (
          <div
            className="md:hidden fixed inset-0 z-[95] flex items-end justify-center bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileAddToPlaylistOpen(false)}
          >
            <motion.div
              initial={{ y: 48, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 48, opacity: 0 }}
              className="w-full max-h-[70vh] bg-[#1f1f1f] rounded-t-2xl border border-white/10 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
              dir="rtl"
            >
              <div className="px-5 py-4 border-b border-white/5">
                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">افزودن به لیست‌پخش</p>
                <p className="text-sm font-bold text-white truncate mt-1">{currentTrack.title || currentTrack.name}</p>
              </div>
              <ul className="overflow-y-auto max-h-[50vh] py-2">
                {privateLibraryPlaylists.length === 0 ? (
                  <li className="px-5 py-6 text-center text-sm text-gray-500">لیست پخشی ندارید</li>
                ) : (
                  privateLibraryPlaylists.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className="w-full text-right px-5 py-3 text-sm hover:bg-white/5 flex items-center gap-3"
                        onClick={() => {
                          if (p.id) addToPlaylist(p.id, currentTrack);
                          toast.success(`به «${p.name}» اضافه شد`);
                          setMobileAddToPlaylistOpen(false);
                        }}
                      >
                        <PlusSquare size={18} className="text-teal-400 shrink-0" />
                        <span className="truncate">{p.name}</span>
                      </button>
                    </li>
                  ))
                )}
              </ul>
              <div className="px-5 py-3 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => setMobileAddToPlaylistOpen(false)}
                  className="w-full py-2.5 rounded-full text-sm font-bold text-gray-300 bg-white/5"
                >
                  بستن
                </button>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Upload Music Modal */}
      <AnimatePresence>
        {isUploadModalOpen && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => !uploadInFlight && setIsUploadModalOpen(false)}>
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0, y: 12 }}
              transition={{ duration: 0.25 }}
              className="w-full max-w-md bg-[#181818] rounded-2xl shadow-2xl relative border border-white/10 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 pt-5 pb-3 flex items-center gap-3 border-b border-white/5">
                <div className="w-10 h-10 rounded-xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center">
                  <UploadCloud size={20} className="text-teal-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] uppercase tracking-[0.25em] font-black text-teal-400">بارگذاری</p>
                  <h2 className="text-lg font-black">بارگذاری نوا</h2>
                </div>
                <button
                  type="button"
                  onClick={() => !uploadInFlight && setIsUploadModalOpen(false)}
                  className="text-gray-400 hover:text-white p-1"
                  aria-label="بستن"
                  disabled={!!uploadInFlight}
                >
                  <X size={20} />
                </button>
              </div>

              <div className="px-5 py-4 space-y-4">
                <p className="text-xs sm:text-sm text-gray-400 leading-6">
                  فایل‌هایی که اینجا بارگذاری می‌کنید در لیست‌پخش عمومی
                  <span className="text-white font-bold mx-1"> {UPLOADED_PLAYLIST_DISPLAY_NAME} </span>
                  قرار می‌گیرند و برای همه قابل پخش است. لطفاً حق نشر را رعایت کنید.
                </p>

                <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                  <div className="flex items-center justify-between text-[11px] uppercase tracking-widest font-black text-gray-400 mb-2">
                    <span>سهمیه روزانه</span>
                    <span className="text-white tabular-nums">{uploadQuota ? `${uploadQuota.used.toLocaleString('fa-IR')} / ${uploadQuota.limit.toLocaleString('fa-IR')}` : '…'}</span>
                  </div>
                  <div className="h-2 bg-black/40 rounded-full overflow-hidden player-controls-ltr">
                    <div
                      className="h-full bg-teal-500 transition-all"
                      style={{ width: uploadQuota ? `${Math.min(100, (uploadQuota.used / uploadQuota.limit) * 100)}%` : '0%' }}
                    />
                  </div>
                  <p className="text-[11px] text-gray-500 mt-2">
                    {uploadQuota
                      ? `${uploadQuota.remaining.toLocaleString('fa-IR')} بارگذاری باقی‌مانده امروز • حداکثر ${(uploadQuota.maxBytes / (1024 * 1024)).toFixed(0)} مگابایت برای هر فایل`
                      : 'در حال بارگذاری سهمیه…'}
                  </p>
                </div>

                {uploadDiskStats ? (
                  <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                    <div className="flex items-center gap-2 text-[11px] uppercase tracking-widest font-black text-gray-400 mb-1">
                      <HardDrive size={12} />
                      <span>فضای سرور</span>
                    </div>
                    <p className="text-2xl font-black text-white tabular-nums">
                      {(uploadDiskStats.total / (1024 * 1024 * 1024)).toFixed(2)} گیگابایت
                    </p>
                    <p className="text-[11px] text-gray-500 mt-1">
                      آزاد: {(uploadDiskStats.free / (1024 * 1024 * 1024)).toFixed(2)} گیگابایت
                    </p>
                    <p className="text-[10px] text-gray-600 mt-2 leading-relaxed">
                      کتابخانه روی دیسک: {(uploadDiskStats.appUsage / (1024 * 1024 * 1024)).toFixed(2)} گیگابایت
                    </p>
                  </div>
                ) : storageInfo ? (
                  <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                    <p className="text-[11px] text-gray-500">در حال بارگذاری آمار دیسک…</p>
                    <p className="text-[10px] text-gray-600 mt-2">
                      پوشه بارگذاری عمومی ~{(storageInfo.uploadsUsedBytes / (1024 * 1024)).toFixed(0)} مگابایت
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                    <p className="text-[11px] text-gray-500">در حال بارگذاری فضای ذخیره‌سازی…</p>
                  </div>
                )}

                {uploadInFlight ? (
                  <div className="rounded-xl border border-teal-500/30 bg-teal-500/10 p-4 space-y-2">
                    <p className="text-sm font-bold text-white truncate">{uploadInFlight.name}</p>
                    <div className="h-2 bg-black/40 rounded-full overflow-hidden">
                      <div className="h-full bg-teal-400 transition-all" style={{ width: `${uploadInFlight.progress}%` }} />
                    </div>
                    <p className="text-[11px] text-teal-300 font-mono">{uploadInFlight.progress}% آپلود شد...</p>
                  </div>
                ) : (
                  <label
                    htmlFor="track-upload-input"
                    className={`block rounded-2xl border-2 border-dashed border-white/15 hover:border-teal-500/50 hover:bg-teal-500/[0.04] transition-all p-6 sm:p-8 text-center cursor-pointer ${uploadQuota && uploadQuota.remaining === 0 ? 'opacity-50 pointer-events-none' : ''}`}
                  >
                    <div className="w-14 h-14 rounded-full bg-teal-500/10 border border-teal-500/30 flex items-center justify-center mx-auto mb-3">
                      <UploadCloud size={28} className="text-teal-400" />
                    </div>
                    <p className="font-black text-base">فایل صوتی را بکشید و رها کنید یا انتخاب کنید</p>
                    <p className="text-xs text-gray-400 mt-1">MP3 · WAV · FLAC · M4A · OGG · AAC</p>
                    <input
                      id="track-upload-input"
                      type="file"
                      multiple
                      accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac,.wma"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) handleTrackUpload(e.target.files);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}

                <p className="text-[10px] text-gray-500 leading-5">
                  با آپلود کردن، تایید می‌کنید که حق اشتراک‌گذاری این فایل‌ها را دارید. قطعات آپلود شده برای تمامی کاربران خیمه قابل مشاهده است.
                </p>
              </div>

              <div className="px-5 pb-5 pt-1 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsUploadModalOpen(false)}
                  disabled={!!uploadInFlight}
                  className="px-4 py-2 rounded-full text-sm font-bold text-gray-300 hover:text-white disabled:opacity-40"
                >
                  بستن
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Playlist "more" menu — share, queue all, download all (if uploads-only), like */}
      {/* Playlist "more" menu — share, queue all, download all (if uploads-only), like */}
      <AnimatePresence>
        {playlistMoreOpen && currentPlaylist ? (
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm"
            onClick={() => setPlaylistMoreOpen(false)}
          >
            <motion.div
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 40, opacity: 0 }}
              transition={{ duration: 0.22 }}
              className="w-full sm:max-w-sm bg-[#1f1f1f] rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden border border-white/10 text-right"
              dir="rtl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 pt-4 pb-3 border-b border-white/5 text-right">
                <p className="text-[10px] uppercase tracking-[0.2em] font-black text-gray-400">منوی لیست پخش</p>
                <p className="text-base font-black truncate mt-0.5">{currentPlaylist.name}</p>
              </div>
              <div className="py-1">
                {isShareablePlaylist(currentPlaylist) ? (
                  <>
                    <button
                      type="button"
                      onClick={() => { sharePlaylist(currentPlaylist); setPlaylistMoreOpen(false); }}
                      className="w-full text-right px-5 py-3 text-sm hover:bg-white/5 flex items-center gap-3 text-white"
                    >
                      <Share2 size={18} /> اشتراک‌گذاری
                    </button>
                    <button
                      type="button"
                      onClick={() => { openStoryShareForPlaylist(currentPlaylist, tracks.length); setPlaylistMoreOpen(false); }}
                      className="w-full text-right px-5 py-3 text-sm font-bold hover:bg-white/5 flex items-center gap-3 text-teal-300"
                    >
                      <ImageIcon size={18} /> ساخت کارت استوری اینستاگرام
                    </button>
                  </>
                ) : null}
                {currentPlaylist?.owner === user?.username ? (
                  <button
                    type="button"
                    onClick={() => { togglePlaylistVisibility(); setPlaylistMoreOpen(false); }}
                    className="w-full text-right px-5 py-3 text-sm hover:bg-white/5 flex items-center gap-3 text-white"
                  >
                    {currentPlaylist.isPublic ? <Lock size={18} /> : <Globe size={18} />}
                    {currentPlaylist.isPublic ? 'خصوصی کردن' : 'عمومی کردن'}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    const targetTracks = (currentPlaylist?.tracks && currentPlaylist.tracks.length > 0)
                      ? currentPlaylist.tracks
                      : tracks;
                    if (!targetTracks || targetTracks.length === 0) return;
                    targetTracks.forEach((t) => addToQueueEnd(t as any));
                    toast.success(`${targetTracks.length.toLocaleString('fa-IR')} نوحه به صف پخش اضافه شد`);
                    setPlaylistMoreOpen(false);
                  }}
                  className="w-full text-right px-5 py-3 text-sm hover:bg-white/5 flex items-center gap-3 text-white"
                >
                  <ListMusic size={18} /> افزودن همه به صف پخش
                </button>
                {showPlaylistLibraryActions(currentPlaylist) ? (
                  <button
                    type="button"
                    onClick={() => { currentPlaylist && toggleFavoritePlaylist(currentPlaylist); setPlaylistMoreOpen(false); }}
                    className="w-full text-right px-5 py-3 text-sm hover:bg-white/5 flex items-center gap-3 text-white"
                  >
                    <Heart size={18} /> {playlistIsInLibrary(currentPlaylist) ? 'حذف از کتابخانه' : 'افزودن به کتابخانه'}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => { setPlaylistMoreOpen(false); handleReportCurrentPlaylist(currentPlaylist); }}
                  className="w-full text-right px-5 py-3 text-sm hover:bg-white/5 flex items-center gap-3 text-amber-300"
                >
                  <Flag size={18} /> گزارش مشکل لیست پخش
                </button>
              </div>
              <div className="px-5 py-3 border-t border-white/5">
                <button
                  type="button"
                  onClick={() => setPlaylistMoreOpen(false)}
                  className="w-full px-4 py-2 rounded-full text-sm font-bold text-gray-300 hover:text-white bg-white/5 hover:bg-white/10"
                >
                  بستن
                </button>
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      {/* Lyrics editor — admin-only */}
      <AnimatePresence>
        {LYRICS_UI_ENABLED && user?.isAdmin && lyricsTarget && (
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md"
              onClick={() => !lyricsSaving && setLyricsTarget(null)}
            >
              <motion.div
                initial={{ scale: 0.94, opacity: 0, y: 16 }}
                animate={{ scale: 1, opacity: 1, y: 0 }}
                exit={{ scale: 0.94, opacity: 0, y: 16 }}
                transition={{ duration: 0.2 }}
                className="w-full max-w-xl bg-[#0c1914] rounded-2xl shadow-2xl relative border border-teal-500/25 overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-5 pt-5 pb-3 border-b border-teal-500/15 flex items-center gap-3 bg-teal-950/40">
                  <div className="w-10 h-10 rounded-xl bg-teal-500/15 border border-teal-400/30 flex items-center justify-center">
                    <Pencil size={18} className="text-teal-300" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[10px] uppercase tracking-[0.25em] font-black text-teal-400/90">Lyrics Editor</p>
                    <h3 className="text-lg font-black tracking-tight truncate">{lyricsTarget.title || lyricsTarget.name}</h3>
                    <span className="flex flex-wrap gap-x-1 text-[11px] text-gray-400 w-full">
                      {trackArtistsList(lyricsTarget).length ? trackArtistsList(lyricsTarget).map((a, i, arr) => (
                        <React.Fragment key={`${a}-${i}`}>
                          <button type="button" className="hover:text-white hover:underline" onClick={() => { goToArtistIfKnown(a); setLyricsTarget(null); }}>{a}</button>
                          {i < arr.length - 1 && <span className="text-gray-600">·</span>}
                        </React.Fragment>
                      )) : <span>هنرمند نامشخص</span>}
                    </span>
                  </div>
                  <button onClick={() => !lyricsSaving && setLyricsTarget(null)} className="text-gray-400 hover:text-white p-1" aria-label="بستن">
                    <X size={20} />
                  </button>
                </div>
                <div className="px-5 py-4 space-y-2 bg-[#0a1612]">
                  {lyricsLoading ? (
                    <div className="h-64 flex flex-col justify-center gap-3 px-2" role="status" aria-label="در حال بارگذاری متن نوا">
                      {['70%', '88%', '62%', '84%', '74%', '52%'].map((w, i) => (
                        <div key={i} className="w-full">
                          <Skeleton height="14px" width={w} rounded="sm" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <textarea
                      value={lyricsText}
                      onChange={(e) => setLyricsText(e.target.value.slice(0, 35000))}
                      placeholder={'متن ساده یا همگام‌شده (LRC) را اینجا وارد کنید...\nمثال:\n[00:12.50] خط اول نوا\n[00:18.20] خط دوم نوا'}
                      rows={12}
                      dir="auto"
                      className="w-full bg-[#061210] rounded-xl px-4 py-3 text-[15px] text-teal-50 placeholder:text-gray-600 focus:ring-2 focus:ring-teal-500/60 outline-none resize-y min-h-[300px] leading-relaxed border border-teal-500/15 transition-all"
                    />
                  )}
                  {!lyricsLoading && /^\s*\[\d+:\d+(?:\.\d+)?\]/m.test(lyricsText) ? (
                    <p className="text-[11px] text-teal-300/90 leading-relaxed">
                      کدهای زمانی LRC تشخیص داده شد — این متن به‌صورت همگام‌شده (Synced Lyrics) ذخیره می‌شود و با کلیک روی هر خط می‌توانید به همان زمان بپرید.
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-center gap-2 text-center">
                    <button
                      type="button"
                      disabled={!user || lyricsSyncing || lyricsLoading}
                      onClick={() => void syncLyricsForTrack(lyricsTarget)}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-teal-500/15 border border-teal-500/30 text-[11px] font-black text-teal-200 hover:bg-teal-500/25 disabled:opacity-40"
                    >
                      {lyricsSyncing ? <Loader2 size={14} className="animate-spin" /> : <CloudDownload size={14} />}
                      بررسی و دریافت از LRCLIB
                    </button>
                    <span className="text-[10px] text-gray-400 w-full sm:w-auto">
                      منبع:{' '}
                      {lyricsSource === 'lrclib'
                        ? 'LRCLIB'
                        : lyricsSource === 'lyrics.ovh'
                          ? 'lyrics.ovh'
                          : lyricsSource === 'import'
                            ? 'ایمپورت'
                            : lyricsSource === 'manual'
                              ? 'دستی'
                              : '—'}{' '}
                      · نوع: {lyricsKind === 'synced' ? 'همگام‌شده (Synced)' : 'ساده'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-bold text-teal-500/60">
                    <span>{lyricsText.length.toLocaleString('fa-IR')} / ۳۵٬۰۰۰ نویسه</span>
                    {lyricsMeta?.updatedBy ? (
                      <span>آخرین ویرایش: @{lyricsMeta.updatedBy}</span>
                    ) : (
                      <span>ورودی جدید</span>
                    )}
                  </div>
                </div>
                <div className="px-5 pb-5 pt-1 flex justify-end gap-3 bg-[#0a1612] border-t border-teal-500/10">
                  <button
                    type="button"
                    onClick={() => setLyricsTarget(null)}
                    disabled={lyricsSaving}
                    className="px-5 py-2.5 rounded-full text-sm font-black text-gray-400 hover:text-white hover:bg-white/5 active:scale-95 transition-all disabled:opacity-40"
                  >
                    انصراف
                  </button>
                  <button
                    type="button"
                    onClick={saveLyrics}
                    disabled={lyricsSaving || lyricsLoading}
                    className="px-7 py-2.5 rounded-full text-sm font-black bg-teal-500 text-black hover:bg-teal-400 shadow-lg shadow-teal-500/20 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    {lyricsSaving ? (
                      <>
                        <Loader2 size={16} className="animate-spin text-black" />
                        در حال ذخیره...
                      </>
                    ) : 'ذخیره تغییرات'}
                  </button>
                </div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>

        {dailyAllOpen ? (
          dailyAllLoading && dailyAllPlaylists.length === 0 ? (
            <div
              className="fixed inset-0 z-[180] flex items-center justify-center bg-black/70 backdrop-blur-sm p-6"
              onClick={() => setDailyAllOpen(false)}
            >
              <div className="w-full max-w-4xl rounded-3xl bg-[#0e1515] border border-white/10 p-6">
                <ExploreGridSkeleton variant="playlists" count={8} />
              </div>
            </div>
          ) : (
            <DailyPlaylistsAllModal
              playlists={dailyAllPlaylists}
              onClose={() => setDailyAllOpen(false)}
              onOpen={(pl) => openSuggestionPlaylist(pl as DailyPlaylist)}
            />
          )
        ) : null}

        {isSupportOpen ? (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => setIsSupportOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0, y: 12 }}
              transition={{ duration: 0.22 }}
              className="w-full max-w-md bg-[#181818] rounded-2xl shadow-2xl relative border border-white/10 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 pt-5 pb-3 border-b border-white/5 flex items-center gap-3" dir="rtl">
                <div className="w-10 h-10 rounded-xl bg-sky-500/10 border border-sky-500/30 flex items-center justify-center shrink-0">
                  <HelpCircle size={20} className="text-sky-300" />
                </div>
                <div className="flex-1 min-w-0 text-right">
                  <p className="text-[10px] uppercase tracking-[0.25em] font-black text-sky-300">پشتیبانی</p>
                  <h3 className="text-lg font-black tracking-tight text-white">ارتباط با پشتیبانی</h3>
                </div>
                <button onClick={() => setIsSupportOpen(false)} className="text-gray-400 hover:text-white p-1" aria-label="بستن">
                  <X size={20} />
                </button>
              </div>
              <div className="px-5 py-4 space-y-2.5 text-right" dir="rtl">
                <p className="text-xs sm:text-sm text-gray-400 leading-6">
                  برای راهنمایی، پیشنهاد یا فقط برای احوالپرسی پیام دهید. ما همه پیامها را میخوانیم.
                </p>
                {eitaa.isEitaaMode ? (
                  eitaa.config.supportUrl && eitaa.config.supportId ? (
                    <a
                      href={eitaa.config.supportUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 p-3 rounded-xl bg-orange-500/10 border border-orange-400/25 hover:bg-orange-500/15 transition-colors text-right"
                    >
                      <div className="text-[10px] font-black text-orange-300 w-24 shrink-0 text-right">پشتیبانی ایتا</div>
                      <div className="text-sm font-bold text-white truncate flex-1 text-right" dir="ltr">@{eitaa.config.supportId}</div>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setIsSupportOpen(false);
                        setIsFeedbackOpen(true);
                      }}
                      className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-white/10 border border-white/10 hover:bg-white/15 text-sm font-bold text-white transition-colors"
                    >
                      ارسال پیام مستقیم از درون برنامه
                    </button>
                  )
                ) : (
                  [
                    { label: 'بله (ایران)', value: SUPPORT.bale, href: SUPPORT.bale_url },
                    { label: 'تلگرام', value: SUPPORT.telegram, href: SUPPORT.telegram_url },
                    { label: 'گیت‌هاب', value: SUPPORT.github, href: SUPPORT.github_url },
                  ].map((row) => (
                    <a
                      key={row.label}
                      href={row.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 p-3 rounded-xl bg-white/5 border border-white/10 hover:bg-white/10 transition-colors text-right"
                    >
                      <div className="text-[10px] uppercase tracking-widest font-black text-gray-400 w-24 shrink-0 text-right">{row.label}</div>
                      <div className="text-sm font-bold text-white truncate flex-1 text-right">{row.value}</div>
                    </a>
                  ))
                )}
              </div>
            </motion.div>
          </div>
        ) : null}

        {isFeedbackOpen ? (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => !feedbackSending && setIsFeedbackOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 16 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0, y: 16 }}
              transition={{ duration: 0.22 }}
              className="w-full max-w-md bg-[#181818] rounded-2xl shadow-2xl relative border border-white/10 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 pt-5 pb-3 border-b border-white/5">
                <p className="text-[10px] uppercase tracking-[0.25em] font-black text-teal-300">به شکل‌دادن {BRAND_NAME} کمک کنید</p>
                <h3 className="text-xl font-black tracking-tight mt-0.5">ارسال بازخورد</h3>
                <p className="text-xs sm:text-sm text-gray-400 mt-1.5 leading-6">
                  بگویید چه چیزی خراب است، چه چیزی کم است، یا چه قابلیتی دوست دارید بعداً ببینید. ادمین‌ها این پیام را در داشبورد می‌بینند.
                </p>
              </div>
              <div className="px-5 py-4 space-y-3">
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-gray-300">دسته‌بندی موضوع:</p>
                  <div className="grid grid-cols-1 gap-1.5">
                    {TECHNICAL_REPORT_REASONS.map((item) => {
                      const active = feedbackReasonCode === item.code;
                      return (
                        <button
                          key={item.code}
                          type="button"
                          onClick={() => setFeedbackReasonCode(item.code)}
                          className={`w-full text-right px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
                            active
                              ? 'bg-teal-500/20 border-teal-400/50 text-teal-100'
                              : 'bg-white/[0.03] border-white/10 text-gray-300 hover:bg-white/[0.06]'
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <textarea
                  value={feedbackMessage}
                  onChange={(e) => setFeedbackMessage(e.target.value.slice(0, 4000))}
                  placeholder={
                    TECHNICAL_REPORT_REASONS.find((r) => r.code === feedbackReasonCode)?.placeholder ||
                    'پیشنهاد، انتقاد یا جزئیات مشکل فنی را اینجا بنویسید...'
                  }
                  rows={5}
                  className="w-full bg-[#2a2a2a] rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-teal-400 outline-none resize-none"
                />
                <div className="flex items-center justify-between text-[11px] text-gray-500">
                  <span>{feedbackMessage.length}/4000</span>
                  <span>از مارک‌داون پشتیبانی نمی‌شود.</span>
                </div>
              </div>
              <div className="px-5 pb-5 pt-1 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsFeedbackOpen(false)}
                  disabled={feedbackSending}
                  className="px-4 py-2 rounded-full text-sm font-bold text-gray-300 hover:text-white disabled:opacity-40"
                >
                  انصراف
                </button>
                <button
                  type="button"
                  onClick={submitFeedback}
                  disabled={feedbackSending || !feedbackMessage.trim()}
                  className="px-5 py-2 rounded-full text-sm font-black bg-teal-400 text-black hover:bg-teal-300 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {feedbackSending ? 'در حال ارسال…' : 'ارسال'}
                </button>
              </div>
            </motion.div>
          </div>
        ) : null}

      {/* Genre Preferences Picker Modal */}
      <AnimatePresence>
        {isGenrePickerOpen && (
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => setIsGenrePickerOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 12 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0, y: 12 }}
              transition={{ duration: 0.25 }}
              className="w-full max-w-lg bg-[#181818] rounded-2xl shadow-2xl relative border border-white/10 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 pt-5 pb-3 border-b border-white/5">
                <p className="text-[10px] uppercase tracking-[0.25em] font-black text-teal-300">انتخاب‌های روزانه</p>
                <h3 className="text-xl font-black tracking-tight mt-0.5">سبک‌های مورد علاقه شما</h3>
                <p className="text-xs sm:text-sm text-gray-400 mt-1.5 leading-6">
                  حداکثر ۱۲ سبک را انتخاب کنید. ما هر روز بر اساس این سبک‌ها یک لیست پخش ۲۵ قطعه‌ای جدید برای شما می‌سازیم.
                </p>
              </div>

              <div className="px-5 py-4 max-h-[60vh] overflow-y-auto">
                {availableGenres.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-6">هیچ سبکی در دسترس نیست.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {availableGenres.map((g) => {
                      const selected = genrePickerDraft.includes(g.name);
                      return (
                        <button
                          key={g.name}
                          type="button"
                          onClick={() => {
                            setGenrePickerDraft((prev) => {
                              if (prev.includes(g.name)) return prev.filter((x) => x !== g.name);
                              if (prev.length >= 12) return prev;
                              return [...prev, g.name];
                            });
                          }}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs sm:text-sm font-bold transition-all ${
                            selected
                              ? 'bg-teal-400 text-black shadow-lg'
                              : 'bg-white/5 text-gray-200 hover:bg-white/10 border border-white/10'
                          }`}
                        >
                          {selected ? <Check size={14} /> : null}
                          <span>{g.name}</span>
                          <span className={`text-[10px] ${selected ? 'text-black/60' : 'text-gray-500'}`}>{g.count}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="px-5 pb-5 pt-1 flex items-center justify-between gap-2 border-t border-white/5">
                <p className="text-[11px] text-gray-500">
                  {genrePickerDraft.length}/12 selected
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsGenrePickerOpen(false)}
                    className="px-4 py-2 rounded-full text-sm font-bold text-gray-300 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={genrePickerSaving || genrePickerDraft.length === 0}
                    onClick={async () => {
                      if (genrePickerSaving || genrePickerDraft.length === 0) return;
                      setGenrePickerSaving(true);
                      try {
                        const ok = await saveGenrePreferences([...genrePickerDraft]);
                        if (ok) {
                          setIsGenrePickerOpen(false);
                          toast.success('سبک‌ها ذخیره شدند');
                        } else {
                          toast.error('خطا در ذخیره سبک‌ها. دوباره تلاش کنید.');
                        }
                      } finally {
                        setGenrePickerSaving(false);
                      }
                    }}
                    className="px-5 py-2 rounded-full text-sm font-black bg-teal-400 text-black hover:bg-teal-300 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {genrePickerSaving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Profile Modal */}
      <AnimatePresence>
        {isCreatePlaylistModalOpen && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setIsCreatePlaylistModalOpen(false)} />
            <div className="relative w-full max-w-sm bg-card/90 backdrop-blur-xl border border-white/10 rounded-3xl shadow-2xl p-6 sm:p-8 animate-slide-up" dir="rtl">
              <h2 className="text-2xl font-black text-white mb-6 tracking-tight">ایجاد لیست پخش جدید</h2>
              <form onSubmit={handleCreatePlaylistSubmit} className="space-y-6">
                <div>
                  <label className="block text-xs font-bold text-slate-400 mb-2">نام لیست پخش</label>
                  <input
                    type="text"
                    required
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    className="w-full bg-popover/85 border border-white/10 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-teal-500 focus:bg-popover transition-all outline-none text-white placeholder:text-slate-600"
                    placeholder="نام لیست پخش را وارد کنید..."
                  />
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-white">لیست پخش عمومی</p>
                    <p className="text-xs font-medium text-slate-400">قابل مشاهده برای همه کاربران</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNewPlaylistIsPublic(!newPlaylistIsPublic)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${newPlaylistIsPublic ? 'bg-teal-500' : 'bg-slate-700'}`}
                  >
                    <span className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${newPlaylistIsPublic ? '-translate-x-5' : 'translate-x-0'}`} />
                  </button>
                </div>
                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsCreatePlaylistModalOpen(false)}
                    className="flex-1 py-3 text-sm font-bold text-slate-300 bg-white/5 hover:bg-white/10 rounded-xl transition-colors"
                  >
                    انصراف
                  </button>
                  <button
                    type="submit"
                    className="flex-1 py-3 text-sm font-bold text-black bg-teal-500 hover:bg-teal-400 rounded-xl transition-colors"
                  >
                    ایجاد
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {isProfileModalOpen && user ? (
          <UserProfileSheet
            user={user}
            onClose={() => setIsProfileModalOpen(false)}
            onSubmit={handleProfileUpdate}
            onBannerUpload={handleUserBannerUpload}
            profileUploadProgress={profileUploadProgress}
            bannerUploadProgress={bannerUploadProgress}
            preferredGenres={preferredGenres}
            onOpenGenrePicker={() => {
              setIsProfileModalOpen(false);
              setIsGenrePickerOpen(true);
            }}
            onOpenArtist={openArtistProfile}
          />
        ) : null}
        <ReportDialogModal
          open={Boolean(reportModalTrack)}
          kind="track"
          targetTitle={reportModalTrack?.title || reportModalTrack?.name}
          targetKindLabel="نوا"
          onClose={() => setReportModalTrack(null)}
          onSubmit={submitTrackReport}
        />
        <ReportDialogModal
          open={Boolean(reportModalPlaylist)}
          kind="playlist"
          targetTitle={reportModalPlaylist?.name}
          targetKindLabel="لیست پخش"
          onClose={() => setReportModalPlaylist(null)}
          onSubmit={submitPlaylistReport}
        />
        {adminPasswordTarget ? (
          <div
            className="fixed inset-0 z-[var(--kh-z-modal)] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            dir="rtl"
            role="dialog"
            aria-modal="true"
            aria-label="تغییر رمز عبور کاربر"
            onClick={() => !adminPasswordBusy && setAdminPasswordTarget(null)}
          >
            <form
              onSubmit={(e) => void submitAdminPasswordChange(e)}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] shadow-2xl overflow-hidden"
            >
              <div className="px-5 py-3.5 border-b border-[var(--kh-border-subtle)] flex items-center justify-between gap-3">
                <h3 className="text-sm font-black text-[var(--kh-text-primary)]">تغییر رمز عبور کاربر</h3>
                <button
                  type="button"
                  disabled={adminPasswordBusy}
                  onClick={() => setAdminPasswordTarget(null)}
                  className="min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-[var(--kh-text-muted)] hover:bg-[var(--kh-bg-hover)] hover:text-[var(--kh-text-primary)] transition-colors"
                  aria-label="بستن"
                >
                  <X size={18} />
                </button>
              </div>
              <div className="p-5 space-y-3">
                <label htmlFor="khime-admin-pw-draft" className="block text-xs text-[var(--kh-text-secondary)]">
                  رمز جدید برای <strong className="text-[var(--kh-text-primary)]">{adminPasswordTarget}</strong>:
                </label>
                <input
                  id="khime-admin-pw-draft"
                  type="password"
                  autoFocus
                  required
                  minLength={6}
                  value={adminPasswordDraft}
                  onChange={(e) => setAdminPasswordDraft(e.target.value)}
                  className="w-full min-h-[44px] bg-[var(--kh-bg-surface)] border border-[var(--kh-border-default)] rounded-xl px-3.5 py-2.5 text-sm text-[var(--kh-text-primary)] outline-none focus:border-[var(--kh-accent)] kh-ltr"
                  placeholder="حداقل ۶ کاراکتر"
                />
              </div>
              <div className="px-5 py-3.5 border-t border-[var(--kh-border-subtle)] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={adminPasswordBusy}
                  onClick={() => setAdminPasswordTarget(null)}
                  className="px-4 py-2 rounded-xl bg-[var(--kh-bg-surface)] hover:bg-[var(--kh-bg-hover)] text-xs font-bold text-[var(--kh-text-secondary)] min-h-[44px]"
                >
                  انصراف
                </button>
                <button
                  type="submit"
                  disabled={adminPasswordBusy || !adminPasswordDraft.trim()}
                  className="px-5 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] disabled:opacity-40 text-[var(--kh-accent-ink)] text-xs font-black min-h-[44px] inline-flex items-center gap-1.5"
                >
                  {adminPasswordBusy ? <Loader2 size={14} className="animate-spin" /> : null}
                  ذخیره رمز
                </button>
              </div>
            </form>
          </div>
        ) : null}
        {isAuthModalOpen && !user ? (
          <div
            className="fixed inset-0 z-[500] bg-black/85 backdrop-blur-md overflow-y-auto flex items-center justify-center p-4"
            onClick={() => setIsAuthModalOpen(false)}
          >
            <div className="w-full max-w-md m-auto" onClick={(e) => e.stopPropagation()}>
              <AuthScreen
                authMode={authMode}
                authSubmitting={authSubmitting}
                authFormError={authFormError}
                showForgotPassword={showForgotPassword}
                onToggleForgotPassword={() => setShowForgotPassword((v) => !v)}
                onSwitchMode={() => {
                  setAuthMode(authMode === 'login' ? 'register' : 'login');
                  setAuthFormError(null);
                  setShowForgotPassword(false);
                }}
                onLogin={handleLogin}
                onRegister={handleRegister}
                onTrustClick={() => {
                  setIsAuthModalOpen(false);
                  navigate('/trust');
                }}
                onAuthSuccess={() => {
                  setIsAuthModalOpen(false);
                  void checkAuth();
                }}
                onCloseModal={() => setIsAuthModalOpen(false)}
              />
            </div>
          </div>
        ) : null}
        {isAvailableTelpatOpen ? (
          <React.Suspense fallback={null}>
            <TelpatLobbyModal
              open={isAvailableTelpatOpen}
              onClose={() => setIsAvailableTelpatOpen(false)}
              isAuthenticated={Boolean(user)}
              onRequestAuth={() => setIsAuthModalOpen(true)}
              rooms={publicTelpats}
              ceremonies={publicCeremonies}
              discoveryEnabled={telpatDiscoveryEnabled}
              capacity={telpatCapacity}
              loading={telpatLobbyLoading}
              error={telpatLobbyError}
              connectionState={telpatConnState}
              activeRoomId={jamSession?.id || serverActiveRoomId || null}
              creating={telpatCreating}
              joiningId={telpatJoiningId}
              onRefresh={() => void loadPublicTelpatsRest()}
              onCreate={(pub) => void handleCreateTelpat(pub)}
              onJoin={(code) => void handleJoinTelpat(code)}
              onOpenActiveRoom={() => {
                setView('jam');
                navigate('/telpat');
              }}
            />
          </React.Suspense>
        ) : null}
        {!eitaa.isEitaaMode ? (
          <OpenAppSheet
            open={isOpenAppSheetOpen}
            onClose={() => setIsOpenAppSheetOpen(false)}
            appDownloads={appDownloads}
            canPromptInstall={canPwaPromptInstall}
            onTriggerPwaInstall={triggerPwaInstall}
          />
        ) : null}
        <AddToPlaylistModal
          track={addToPlaylistTarget}
          playlists={privateLibraryPlaylists}
          isFavorite={Boolean(
            addToPlaylistTarget && favorites.some((f) => f.path === addToPlaylistTarget.path),
          )}
          onClose={() => setAddToPlaylistTarget(null)}
          onToggleFavorite={(t) => void toggleFavorite(t)}
          onAddToPlaylist={(pid, t) => void addToPlaylist(pid, t)}
          onCreatePlaylist={createPlaylist}
        />
      </AnimatePresence>
      <GuestSignupNudgeBanner
        visible={Boolean(!eitaa.isEitaaMode && !user && !isAuthLoading && guestNudgeEligible && !guestNudgeDismissed && !isAuthModalOpen && !isPlayerExpanded && !immersiveNamayeh)}
        hasActivePlayer={Boolean(currentTrack)}
        onJoin={() => setIsAuthModalOpen(true)}
        onDismiss={dismissGuestNudge}
      />
      {storyShareTarget ? (
        <React.Suspense fallback={null}>
          <StoryShareModal
            target={storyShareTarget}
            onClose={() => setStoryShareTarget(null)}
          />
        </React.Suspense>
      ) : null}
      <PlaylistDownloadSheet
        open={playlistDownloadOpen}
        playlistName={stripPlaylistFlairFromName(currentPlaylist?.name || '') || 'لیست پخش'}
        trackCount={tracks.length}
        downloading={playlistDownloadBusy}
        progress={playlistDownloadProgress}
        onClose={() => {
          if (!playlistDownloadBusy) setPlaylistDownloadOpen(false);
        }}
        onStart={(quality) => void handleStartPlaylistDownload(quality)}
        onCancel={() => playlistDownloadAbortRef.current?.abort()}
      />
    </div>
  );

}

