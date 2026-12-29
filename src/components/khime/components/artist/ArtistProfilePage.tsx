import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Camera,
  Disc3,
  Heart,
  Loader2,
  Music2,
  Pencil,
  Play,
  Save,
  Share2,
  Shuffle,
  Video,
} from 'lucide-react';
import { toast } from 'sonner';
const ArtistAnalyticsPanel = React.lazy(() =>
  import('./ArtistAnalyticsPanel').then((m) => ({ default: m.ArtistAnalyticsPanel })),
);
import {
  checkUsernameAvailability,
  fetchAlbumTracks,
  fetchArtistAlbums,
  fetchArtistNamayehs,
  fetchArtistProfile,
  fetchArtistTopTracks,
  fetchArtistTracks,
  patchArtistProfile,
  toggleArtistFollow,
  uploadArtistBanner,
  type ArtistProfileSummary,
  type NamayehFeedItem,
} from '../../../../lib/namayehApi';
import { NamayehFeed, type NamayehLinkedTrack } from '../namayeh/NamayehFeed';
import { VerifiedBadge } from '../../../VerifiedBadge';
import { UserAvatar } from '../../../../features/khime/components/UserAvatar';
import { applyCoverImageFallback } from '../../../../lib/coverFallback';
import { publicSafeUsername } from '../../../../lib/publicUser';
import { normalizeUsernameInput, validateCustomUsername } from '../../../../shared/usernameValidation';
import { safeSeoHandle } from '../../../../shared/seoSlug';
import { createUniversalShareLink, triggerNativeOrClipboardShare } from '../../../../lib/shareClient';
import { UnifiedTrackRow } from '../tracks/UnifiedTrackRow';

type TrackLike = {
  path: string;
  title?: string;
  name?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  duration?: number;
  hasCover?: boolean;
  genres?: string[];
  slug?: string;
};

type Props = {
  userId: string;
  viewerUsername?: string | null;
  isOwnProfile: boolean;
  currentTrackPath?: string | null;
  isPlaying?: boolean;
  isBuffering?: boolean;
  likedPaths?: Set<string>;
  onBack: () => void;
  onPlayTrack: (track: TrackLike, queue?: TrackLike[]) => void;
  onToggleLike?: (track: TrackLike) => void;
  onAddToQueue?: (track: TrackLike) => void;
  onShareTrack?: (track: TrackLike) => void;
  onOpenNamayeh?: () => void;
  onStartNamayehLinkedTrack?: (track: NamayehLinkedTrack, ctx: { itemId: string; scrollIndex: number }) => void;
  onOpenNamayehLinkedContext?: (ctx: { itemId: string; scrollIndex: number; track: NamayehLinkedTrack }) => void;
  onOpenArtist?: (username: string) => void;
  onOpenArtistByName?: (name: string) => void;
  onUsernameRenamed?: (newUsername: string) => void;
  onRequireAuth?: () => void;
};

export function ArtistProfilePage({
  userId,
  viewerUsername,
  isOwnProfile,
  currentTrackPath,
  isPlaying = false,
  isBuffering = false,
  likedPaths,
  onBack,
  onPlayTrack,
  onToggleLike,
  onAddToQueue,
  onShareTrack,
  onStartNamayehLinkedTrack,
  onOpenNamayehLinkedContext,
  onOpenArtist,
  onOpenArtistByName,
  onUsernameRenamed,
  onRequireAuth,
}: Props) {
  const [data, setData] = useState<ArtistProfileSummary | null>(null);
  const [tracks, setTracks] = useState<TrackLike[]>([]);
  const [namayehs, setNamayehs] = useState<NamayehFeedItem[]>([]);
  const [tracksHasMore, setTracksHasMore] = useState(false);
  const [namayehsHasMore, setNamayehsHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [loadingMoreTracks, setLoadingMoreTracks] = useState(false);
  const [editing, setEditing] = useState(false);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [namayehOpen, setNamayehOpen] = useState(false);
  const [namayehStart, setNamayehStart] = useState(0);
  const [showTopAll, setShowTopAll] = useState(false);
  const [topTracks, setTopTracks] = useState<TrackLike[]>([]);
  const [albums, setAlbums] = useState<Array<{ name: string; coverUrl: string | null; trackCount: number }>>([]);
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [trackLimit, setTrackLimit] = useState(12);
  const [followBusy, setFollowBusy] = useState(false);
  const [followState, setFollowState] = useState<{ followerCount: number; isFollowing: boolean } | null>(null);
  const [form, setForm] = useState({ username: '', stageName: '', headline: '', bio: '' });
  const [usernameStatus, setUsernameStatus] = useState<{ state: 'idle' | 'checking' | 'ok' | 'error'; text?: string }>({ state: 'idle' });
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const albumOverlayRef = useRef<HTMLDivElement>(null);
  const previewVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const [previewIndex, setPreviewIndex] = useState(0);
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [hoveredNamayehId, setHoveredNamayehId] = useState<string | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (reducedMotion || namayehOpen || namayehs.length === 0 || hoveredNamayehId) return;
    const activeId = namayehs[previewIndex % namayehs.length]?.id;
    (Object.entries(previewVideoRefs.current) as Array<[string, HTMLVideoElement | null]>).forEach(([id, el]) => {
      if (!el) return;
      if (id === activeId) {
        try {
          el.currentTime = 0;
          const p = el.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          /* ignore autoplay block */
        }
      } else {
        try {
          el.pause();
          el.currentTime = 0;
        } catch {
          /* ignore */
        }
      }
    });
    if (namayehs.length <= 1) return;
    const timer = window.setInterval(() => {
      setPreviewIndex((prev) => (prev + 1) % namayehs.length);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [namayehs, previewIndex, reducedMotion, namayehOpen, hoveredNamayehId]);

  useEffect(() => {
    if (!hoveredNamayehId || reducedMotion || namayehOpen) return;
    (Object.entries(previewVideoRefs.current) as Array<[string, HTMLVideoElement | null]>).forEach(([id, el]) => {
      if (!el) return;
      if (id === hoveredNamayehId) {
        try {
          el.currentTime = 0;
          const p = el.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          /* ignore */
        }
      } else {
        try {
          el.pause();
        } catch {
          /* ignore */
        }
      }
    });
  }, [hoveredNamayehId, reducedMotion, namayehOpen]);

  useEffect(() => {
    if (selectedAlbum) albumOverlayRef.current?.scrollTo({ top: 0, behavior: 'instant' });
  }, [selectedAlbum]);

  const loadTracks = useCallback(
    async (reset: boolean) => {
      const offset = reset ? 0 : tracks.length;
      const page = await fetchArtistTracks(userId, { offset, limit: 50 });
      const items = Array.isArray(page.items) ? (page.items as TrackLike[]) : [];
      setTracks((prev) => (reset ? items : [...prev, ...items]));
      setTracksHasMore(page.hasMore);
    },
    [userId, tracks.length],
  );

  const loadNamayehs = useCallback(
    async (reset: boolean) => {
      const offset = reset ? 0 : namayehs.length;
      const page = await fetchArtistNamayehs(userId, { offset, limit: 24 });
      const items = Array.isArray(page.items) ? page.items : [];
      setNamayehs((prev) => (reset ? items : [...prev, ...items]));
      setNamayehsHasMore(page.hasMore);
    },
    [userId, namayehs.length],
  );

  const reload = async () => {
    setLoading(true);
    setError(false);
    const tid = setTimeout(() => {
      setLoading(false);
      setError(true);
    }, 8000);
    try {
      const p = await fetchArtistProfile(userId);
      clearTimeout(tid);
      setData(p);
      setFollowState({
        followerCount: Number(p.followerCount ?? 0),
        isFollowing: Boolean(p.isFollowing),
      });
      setForm({
        username: publicSafeUsername(p.username) || '',
        stageName: p.artistProfile.stageName,
        headline: p.artistProfile.headline,
        bio: p.artistProfile.bio,
      });
      setUsernameStatus({ state: 'idle' });
      const [, , topRes, albumRes] = await Promise.all([
        loadTracks(true),
        loadNamayehs(true),
        fetchArtistTopTracks(userId, 10),
        fetchArtistAlbums(userId),
      ]);
      setTopTracks((topRes.tracks as TrackLike[]) ?? []);
      setAlbums(albumRes.albums ?? []);
    } catch (err) {
      clearTimeout(tid);
      console.error('[ArtistProfilePage] load error:', err);
      setError(true);
      toast.error('بارگذاری پروفایل ناموفق بود');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    setTrackLimit(12);
  }, [userId]);

  const currentSafeUsername = publicSafeUsername(data?.username) || '';

  useEffect(() => {
    if (!editing) {
      setUsernameStatus({ state: 'idle' });
      return;
    }
    const normalized = normalizeUsernameInput(form.username);
    if (!normalized || normalized === currentSafeUsername) {
      setUsernameStatus({ state: 'idle' });
      return;
    }
    const v = validateCustomUsername(normalized);
    if ('message' in v) {
      setUsernameStatus({ state: 'error', text: v.message });
      return;
    }
    setUsernameStatus({ state: 'checking', text: 'در حال بررسی…' });
    let cancelled = false;
    const tid = setTimeout(() => {
      void checkUsernameAvailability(normalized).then((res) => {
        if (cancelled) return;
        if (res.available) {
          setUsernameStatus({ state: 'ok', text: 'قابل انتخاب است' });
        } else {
          setUsernameStatus({ state: 'error', text: res.message || 'این نام کاربری قبلاً انتخاب شده است' });
        }
      });
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(tid);
    };
  }, [editing, form.username, currentSafeUsername]);

  const save = async () => {
    if (usernameStatus.state === 'error') {
      toast.error(usernameStatus.text || 'نام کاربری نامعتبر است');
      return;
    }
    try {
      const normalized = normalizeUsernameInput(form.username);
      const payload: { username?: string; stageName: string; headline: string; bio: string } = {
        stageName: form.stageName,
        headline: form.headline,
        bio: form.bio,
      };
      if (normalized && normalized !== currentSafeUsername) {
        payload.username = normalized;
      }
      const res = await patchArtistProfile(payload);
      toast.success('پروفایل ذخیره شد');
      setEditing(false);
      if (res.username && res.username !== userId && res.username !== data?.username) {
        onUsernameRenamed?.(res.username);
      } else {
        await reload();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره ناموفق بود');
    }
  };

  const onBannerPick = async (file: File) => {
    setBannerUploading(true);
    try {
      const { bannerUrl } = await uploadArtistBanner(file);
      await patchArtistProfile({ bannerUrl });
      toast.success('بنر به‌روز شد');
      await reload();
    } catch {
      toast.error('آپلود بنر ناموفق بود');
    } finally {
      setBannerUploading(false);
    }
  };

  const loadMoreTracks = async () => {
    if (!tracksHasMore || loadingMoreTracks) return;
    setLoadingMoreTracks(true);
    try {
      await loadTracks(false);
    } finally {
      setLoadingMoreTracks(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 flex items-center justify-center py-24">
        <Loader2 className="animate-spin text-teal-400" size={36} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-4 py-20 text-slate-400">
        <p>{error ? 'خطا در بارگذاری پروفایل' : 'پروفایل یافت نشد'}</p>
        <div className="flex gap-3">
          {error && (
            <button
              type="button"
              onClick={() => {
                setError(false);
                void reload();
              }}
              className="h-10 px-4 rounded-xl bg-teal-500/15 text-teal-300 font-bold text-sm cursor-pointer"
            >
              تلاش مجدد
            </button>
          )}
          <button
            type="button"
            onClick={onBack}
            className="h-10 px-4 rounded-xl bg-white/5 text-slate-300 font-bold text-sm cursor-pointer"
          >
            بازگشت
          </button>
        </div>
      </div>
    );
  }

  const stage = (data.artistProfile.stageName || data.displayName || 'کاربر').trim();
  const displayHandle = publicSafeUsername(data.username);
  const showVerified = Boolean(data.verified);
  const primaryList = topTracks.length > 0 ? topTracks : tracks;
  const visibleTop = showTopAll ? topTracks.slice(0, 10) : topTracks.slice(0, 5);
  const visibleTracks = tracks.slice(0, trackLimit);

  const shareProfile = async () => {
    const seoHandle = safeSeoHandle(displayHandle || data.username || userId);
    const result = await createUniversalShareLink({
      kind: 'artist',
      username: seoHandle || data.username || userId,
      displayName: stage,
    });
    await triggerNativeOrClipboardShare(
      result,
      () => toast.success('لینک پروفایل کپی شد'),
      () => toast.message(`لینک پروفایل: ${result.shareUrl}`),
    );
  };

  const handlePlayAll = () => {
    if (!primaryList.length) return;
    onPlayTrack(primaryList[0], primaryList);
  };

  const handleShufflePlay = () => {
    if (!primaryList.length) return;
    const shuffled = [...primaryList];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    onPlayTrack(shuffled[0], shuffled);
  };

  const followButton =
    !isOwnProfile && (viewerUsername || onRequireAuth) ? (
      <button
        type="button"
        disabled={followBusy}
        onClick={() => {
          if (!viewerUsername) {
            onRequireAuth?.();
            return;
          }
          if (followBusy) return;
          setFollowBusy(true);
          const next = !(followState?.isFollowing);
          void toggleArtistFollow(userId, next)
            .then((d) => {
              setFollowState({ followerCount: d.followerCount, isFollowing: d.isFollowing });
            })
            .catch(() => toast.error('عملیات دنبال کردن ناموفق بود'))
            .finally(() => setFollowBusy(false));
        }}
        className={`inline-flex items-center justify-center h-11 px-5 rounded-xl text-sm font-black border transition shrink-0 cursor-pointer ${
          followState?.isFollowing
            ? 'bg-white/8 text-white border-white/15 hover:bg-white/14'
            : 'bg-white/10 text-teal-200 border-teal-400/35 hover:bg-teal-500/20'
        } disabled:opacity-50`}
      >
        {followState?.isFollowing ? 'دنبال می‌کنید' : 'دنبال کردن'}
      </button>
    ) : isOwnProfile ? (
      <button
        type="button"
        onClick={() => (editing ? void save() : setEditing(true))}
        className="inline-flex items-center gap-1.5 h-11 px-5 rounded-xl bg-white/10 hover:bg-white/15 text-sm font-bold text-white border border-white/15 transition shrink-0 cursor-pointer"
      >
        {editing ? <Save size={16} /> : <Pencil size={16} />}
        {editing ? 'ذخیره تغییرات' : 'ویرایش پروفایل'}
      </button>
    ) : null;

  return (
    <div className="w-full min-h-full pb-36 animate-in fade-in relative bg-[#0b0f0f]" dir="rtl">
      {/* Editorial Hero Showcase */}
      <div className="relative w-full overflow-hidden border-b border-white/[0.06]">
        <div className="relative w-full aspect-[3/1] min-h-[168px] max-h-[280px] bg-gradient-to-br from-[#0e302c] via-[#0d1817] to-[#0b0f0f]">
          {data.artistProfile.bannerUrl ? (
            <img
              src={data.artistProfile.bannerUrl}
              alt={stage}
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(20,184,166,0.28),transparent_60%),radial-gradient(ellipse_at_bottom_left,rgba(15,118,110,0.2),transparent_55%)]" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b0f0f] via-[#0b0f0f]/45 to-black/25" />

          <button
            type="button"
            onClick={onBack}
            aria-label="بازگشت"
            className="absolute top-4 right-4 z-10 w-10 h-10 rounded-xl bg-black/55 hover:bg-black/75 border border-white/15 flex items-center justify-center text-white backdrop-blur-md transition cursor-pointer"
          >
            <ArrowRight size={20} />
          </button>

          {isOwnProfile ? (
            <>
              <button
                type="button"
                disabled={bannerUploading}
                onClick={() => bannerInputRef.current?.click()}
                className="absolute bottom-4 left-4 z-10 inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-black/60 hover:bg-black/80 text-white text-xs font-bold border border-white/20 backdrop-blur-md transition cursor-pointer"
              >
                {bannerUploading ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                تغییر بنر
              </button>
              <input
                ref={bannerInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void onBannerPick(f);
                  e.target.value = '';
                }}
              />
            </>
          ) : null}
        </div>

        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 -mt-14 sm:-mt-16 pb-7 relative z-10">
          <div className="flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-6">
            <div className="w-24 h-24 sm:w-32 sm:h-32 rounded-full border-4 border-[#0b0f0f] bg-[#141a19] overflow-hidden shadow-2xl shadow-black/60 shrink-0">
              <UserAvatar
                profilePic={data.profilePic}
                profileColor={data.profileColor}
                className="w-full h-full"
                iconClassName="w-[40%] h-[40%]"
              />
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl sm:text-4xl lg:text-[42px] font-black text-white tracking-tight leading-tight">
                  {stage}
                </h1>
                {showVerified ? <VerifiedBadge size={24} className="shrink-0" /> : null}
              </div>

              {data.artistProfile.headline ? (
                <p className="text-sm sm:text-base text-slate-300 max-w-2xl line-clamp-2">
                  {data.artistProfile.headline}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-slate-400">
                {displayHandle ? (
                  <span dir="ltr" className="font-mono text-teal-400">
                    @{displayHandle}
                  </span>
                ) : null}
                {followState ? (
                  <span className="tabular-nums">
                    {followState.followerCount.toLocaleString('fa-IR')} دنبال‌کننده
                  </span>
                ) : null}
                {data.trackCount > 0 ? (
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Music2 size={13} className="text-teal-400" />
                    {data.trackCount.toLocaleString('fa-IR')} نوا
                  </span>
                ) : null}
                {albums.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Disc3 size={13} className="text-teal-400" />
                    {albums.length.toLocaleString('fa-IR')} آلبوم
                  </span>
                ) : null}
                {namayehs.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Video size={13} className="text-teal-400" />
                    {namayehs.length.toLocaleString('fa-IR')} نمایه
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Primary Action Bar */}
          <div className="mt-6 flex flex-wrap items-center gap-2.5 sm:gap-3">
            {primaryList.length > 0 ? (
              <>
                <button
                  type="button"
                  onClick={handlePlayAll}
                  className="inline-flex items-center justify-center gap-2 h-11 px-6 rounded-xl bg-teal-500 hover:bg-teal-400 active:scale-[0.98] text-[#041413] font-black text-sm transition cursor-pointer"
                >
                  <Play size={16} fill="currentColor" />
                  پخش همه
                </button>
                <button
                  type="button"
                  onClick={handleShufflePlay}
                  className="inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-white/8 hover:bg-white/14 text-white border border-white/12 font-bold text-sm transition cursor-pointer"
                >
                  <Shuffle size={16} />
                  پخش تصادفی
                </button>
              </>
            ) : null}
            {followButton}
            {isOwnProfile ? (
              <button
                type="button"
                onClick={() => setShowAnalytics((v) => !v)}
                className={`inline-flex items-center justify-center gap-1.5 h-11 px-4 rounded-xl border text-sm font-bold transition cursor-pointer ${
                  showAnalytics
                    ? 'bg-teal-400 text-[#051412] border-teal-300'
                    : 'bg-teal-500/12 hover:bg-teal-500/20 text-teal-200 border-teal-400/30'
                }`}
              >
                <BarChart3 size={15} />
                آمار من
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void shareProfile()}
              title="اشتراک‌گذاری پروفایل"
              aria-label="اشتراک‌گذاری پروفایل"
              className="inline-flex items-center justify-center gap-1.5 h-11 px-4 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 border border-white/12 text-sm font-bold transition cursor-pointer"
            >
              <Share2 size={15} />
              اشتراک
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-10">
        {isOwnProfile && showAnalytics ? (
          <React.Suspense
            fallback={
              <div className="rounded-2xl border border-white/10 bg-[#0f1616] py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 size={16} className="animate-spin text-teal-400" />
                در حال بارگذاری آمار شنیداری...
              </div>
            }
          >
            <ArtistAnalyticsPanel username={data.username || userId} />
          </React.Suspense>
        ) : null}
        {editing ? (
          <div className="max-w-2xl space-y-3 bg-[#141919] rounded-2xl border border-white/10 p-4 sm:p-5 min-w-0">
            <label className="block text-xs text-slate-400 min-w-0">
              نام کاربری (انگلیسی)
              <div className="relative mt-1.5" dir="ltr">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-500 font-bold select-none">
                  @
                </span>
                <input
                  className="w-full min-w-0 box-border bg-black/40 border border-white/10 rounded-xl pl-7 pr-3 py-2.5 text-sm text-white font-mono text-left focus:border-teal-500/60 focus:outline-none"
                  value={form.username}
                  maxLength={32}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      username: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''),
                    }))
                  }
                />
              </div>
              {usernameStatus.state !== 'idle' && usernameStatus.text ? (
                <span
                  className={`block mt-1 text-[11px] font-bold ${
                    usernameStatus.state === 'ok'
                      ? 'text-teal-400'
                      : usernameStatus.state === 'checking'
                        ? 'text-slate-400'
                        : 'text-red-400'
                  }`}
                >
                  {usernameStatus.text}
                </span>
              ) : null}
            </label>
            <label className="block text-xs text-slate-400 min-w-0">
              نام هنری (نمایش عمومی)
              <input
                className="mt-1.5 w-full min-w-0 box-border bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:border-teal-500/60 focus:outline-none"
                value={form.stageName}
                onChange={(e) => setForm((f) => ({ ...f, stageName: e.target.value }))}
              />
            </label>
            <label className="block text-xs text-slate-400 min-w-0">
              تیتر کوتاه
              <input
                className="mt-1.5 w-full min-w-0 box-border bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white focus:border-teal-500/60 focus:outline-none"
                value={form.headline}
                onChange={(e) => setForm((f) => ({ ...f, headline: e.target.value }))}
              />
            </label>
            <label className="block text-xs text-slate-400 min-w-0">
              درباره
              <textarea
                className="mt-1.5 w-full min-w-0 box-border bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white min-h-[5.5rem] max-h-[40vh] resize-y focus:border-teal-500/60 focus:outline-none"
                value={form.bio}
                onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))}
              />
            </label>
          </div>
        ) : data.artistProfile.bio ? (
          <section className="max-w-3xl">
            <h2 className="text-sm font-black text-slate-300 mb-2">درباره {stage}</h2>
            <p className="text-sm sm:text-[15px] text-slate-300/90 leading-relaxed whitespace-pre-wrap">
              {data.artistProfile.bio}
            </p>
          </section>
        ) : null}

        {/* Popular Tracks */}
        {topTracks.length > 0 && (
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg sm:text-xl font-black text-white">پرطرفدارترین نواها</h2>
              {topTracks.length > 5 ? (
                <button
                  type="button"
                  onClick={() => setShowTopAll((v) => !v)}
                  className="h-10 px-3 rounded-lg text-xs font-bold text-teal-400 hover:bg-teal-500/10 transition cursor-pointer"
                >
                  {showTopAll ? 'نمایش کمتر' : 'نمایش همه'}
                </button>
              ) : null}
            </div>
            <div className="space-y-1.5">
              {visibleTop.map((t, i) => (
                <UnifiedTrackRow
                  key={t.path}
                  track={t}
                  index={i + 1}
                  variant="list"
                  isCurrent={currentTrackPath === t.path}
                  isPlaying={isPlaying && currentTrackPath === t.path}
                  isBuffering={isBuffering && currentTrackPath === t.path}
                  isLiked={Boolean(likedPaths?.has(t.path))}
                  onPlay={() => onPlayTrack(t, topTracks)}
                  onOpenArtist={onOpenArtistByName || onOpenArtist}
                  onToggleLike={onToggleLike ? () => onToggleLike(t) : undefined}
                  onAddToQueue={onAddToQueue ? () => onAddToQueue(t) : undefined}
                  onShare={onShareTrack ? () => onShareTrack(t) : undefined}
                />
              ))}
            </div>
          </section>
        )}

        {/* Albums */}
        {albums.length > 0 && (
          <section>
            <h2 className="text-lg sm:text-xl font-black text-white mb-4">آلبوم‌ها و مجموعه‌ها</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {albums.map((album) => {
                const displayName = album.album || album.albumEn || album.name;
                return (
                  <button
                    key={album.name}
                    type="button"
                    onClick={() => setSelectedAlbum(album.name)}
                    className="group flex flex-col items-start text-right rounded-2xl p-2.5 bg-[#121717] hover:bg-[#172020] border border-white/[0.06] hover:border-teal-500/35 transition cursor-pointer"
                  >
                    <div className="w-full aspect-square rounded-xl overflow-hidden bg-[#1a1f1f] relative border border-white/5">
                      {album.coverUrl ? (
                        <img
                          src={album.coverUrl}
                          alt={displayName}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          onError={applyCoverImageFallback}
                        />
                      ) : (
                        <Disc3 size={44} className="text-teal-400/30 absolute inset-0 m-auto" />
                      )}
                    </div>
                    <p
                      className="text-sm font-bold text-white truncate w-full mt-2.5"
                      title={[album.album, album.albumEn].filter(Boolean).join(' | ') || displayName}
                    >
                      {displayName}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                      {album.trackCount.toLocaleString('fa-IR')} نوا
                    </p>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Namayehs */}
        {(namayehs.length > 0 || namayehsHasMore) && (
          <section>
            <div className="flex items-baseline justify-between gap-2 mb-3">
              <h2 className="text-lg sm:text-xl font-black text-white">نمایه‌ها</h2>
              <span className="text-[11px] text-teal-300/80 font-semibold">پیش‌نمایش ۳ ثانیه‌ای · برای تماشای کامل بزنید</span>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-2 namayeh-feed-scroll">
              {namayehs.map((item, index) => {
                const isActivePreview =
                  !reducedMotion &&
                  !namayehOpen &&
                  (hoveredNamayehId ? hoveredNamayehId === item.id : previewIndex % namayehs.length === index);
                const isLinkedOnly = Boolean((item as NamayehFeedItem & { isLinkedOnly?: boolean }).isLinkedOnly);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => {
                      setHoveredNamayehId(item.id);
                      setPreviewIndex(index);
                    }}
                    onMouseLeave={() => setHoveredNamayehId(null)}
                    onClick={() => {
                      setNamayehStart(index);
                      setNamayehOpen(true);
                    }}
                    className={`w-[158px] h-[208px] shrink-0 rounded-2xl bg-[#151a1a] overflow-hidden relative border active:scale-[0.98] transition-all cursor-pointer ${
                      isActivePreview
                        ? 'border-teal-400/70 shadow-lg shadow-teal-950/50'
                        : 'border-white/10 hover:border-teal-500/50'
                    }`}
                  >
                    <Video size={22} className="text-slate-600 absolute inset-0 m-auto z-0" />
                    <video
                      ref={(el) => {
                        previewVideoRefs.current[item.id] = el;
                      }}
                      src={item.videoUrl}
                      poster={(item as NamayehFeedItem & { thumbnailUrl?: string }).thumbnailUrl || undefined}
                      className="w-full h-full object-cover relative z-10"
                      muted
                      loop
                      playsInline
                      preload={isActivePreview ? 'auto' : 'metadata'}
                    />
                    <div className="absolute inset-0 z-20 bg-gradient-to-t from-black/90 via-black/20 to-black/20" />
                    {isLinkedOnly ? (
                      <span className="absolute top-2 right-2 z-30 rounded-lg bg-black/65 backdrop-blur-sm border border-teal-400/30 px-1.5 py-0.5 text-[9px] font-bold text-teal-200">
                        با اثر مداح
                      </span>
                    ) : null}
                    <div className="absolute bottom-0 inset-x-0 z-30 p-2.5 text-right">
                      <p className="text-xs text-white font-bold truncate leading-snug">{item.title}</p>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        {item.likeCount > 0 ? (
                          <p className="text-[10px] text-teal-300 tabular-nums">
                            {item.likeCount.toLocaleString('fa-IR')} پسند
                          </p>
                        ) : (
                          <span className="text-[10px] text-slate-400">نمایه</span>
                        )}
                        <Play size={11} className="text-white/80 shrink-0" />
                      </div>
                      {isActivePreview ? (
                        <div className="mt-1.5 h-0.5 w-full rounded-full bg-white/20 overflow-hidden">
                          <div
                            key={`${item.id}-${previewIndex}`}
                            className="h-full bg-teal-400 rounded-full"
                            style={{ animation: 'kh-progress-3s 3s linear forwards' }}
                          />
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
            <style>{`@keyframes kh-progress-3s { from { width: 0%; } to { width: 100%; } }`}</style>
            {namayehsHasMore && (
              <button
                type="button"
                onClick={() => void loadNamayehs(false)}
                className="mt-2 h-10 px-4 rounded-xl text-xs font-bold text-teal-400 bg-teal-500/10 hover:bg-teal-500/15 transition cursor-pointer"
              >
                نمایش نمایه‌های بیشتر
              </button>
            )}
          </section>
        )}

        {/* All Tracks */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg sm:text-xl font-black text-white">همه نواها</h2>
            {data.trackCount > 0 ? (
              <span className="text-xs text-slate-400 tabular-nums">
                {data.trackCount.toLocaleString('fa-IR')} نوا
              </span>
            ) : null}
          </div>
          {tracks.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center rounded-2xl border border-white/[0.06] bg-[#111515]">
              هنوز نوایی ثبت نشده است.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                {visibleTracks.map((t, i) => (
                  <UnifiedTrackRow
                    key={t.path}
                    track={t}
                    index={i + 1}
                    variant="card"
                    metaText={t.album || (t as { albumEn?: string }).albumEn || undefined}
                    isCurrent={currentTrackPath === t.path}
                    isPlaying={isPlaying && currentTrackPath === t.path}
                    isBuffering={isBuffering && currentTrackPath === t.path}
                    isLiked={Boolean(likedPaths?.has(t.path))}
                    onPlay={() => onPlayTrack(t, tracks)}
                    onOpenArtist={onOpenArtistByName || onOpenArtist}
                    onToggleLike={onToggleLike ? () => onToggleLike(t) : undefined}
                    onAddToQueue={onAddToQueue ? () => onAddToQueue(t) : undefined}
                    onShare={onShareTrack ? () => onShareTrack(t) : undefined}
                  />
                ))}
              </div>
              {trackLimit < tracks.length && (
                <button
                  type="button"
                  onClick={() => setTrackLimit((p) => p + 12)}
                  className="mt-4 w-full sm:w-auto h-11 px-6 rounded-xl text-sm font-bold text-teal-300 bg-teal-500/10 hover:bg-teal-500/15 border border-teal-500/25 transition cursor-pointer tabular-nums"
                >
                  نمایش بیشتر ({(tracks.length - trackLimit).toLocaleString('fa-IR')} باقیمانده)
                </button>
              )}
              {trackLimit >= tracks.length && tracksHasMore && (
                <button
                  type="button"
                  onClick={() => void loadMoreTracks()}
                  disabled={loadingMoreTracks}
                  className="mt-4 w-full sm:w-auto h-11 px-6 rounded-xl text-sm font-bold text-teal-300 bg-teal-500/10 hover:bg-teal-500/15 border border-teal-500/25 transition cursor-pointer"
                >
                  {loadingMoreTracks ? 'در حال بارگذاری…' : 'بارگذاری نواهای بیشتر'}
                </button>
              )}
            </>
          )}
        </section>
      </div>

      {/* Album page overlay */}
      {selectedAlbum && (
        <div ref={albumOverlayRef} className="absolute inset-0 z-20 bg-[#0b0f0f] overflow-y-auto" dir="rtl">
          <AlbumView
            albumName={selectedAlbum}
            artistName={data.displayName || userId}
            artistId={userId}
            currentTrackPath={currentTrackPath}
            isPlaying={isPlaying}
            isBuffering={isBuffering}
            likedPaths={likedPaths}
            onBack={() => setSelectedAlbum(null)}
            onPlayTrack={onPlayTrack}
            onOpenArtist={onOpenArtistByName || onOpenArtist}
            onToggleLike={onToggleLike}
            onAddToQueue={onAddToQueue}
            onShareTrack={onShareTrack}
          />
        </div>
      )}

      {namayehOpen && onStartNamayehLinkedTrack && onOpenNamayehLinkedContext ? (
        <NamayehFeed
          overlay
          artistId={userId}
          initialStartIndex={namayehStart}
          lockArtistId={userId}
          title={stage}
          subtitle="نمایه‌های این هنرمند"
          onBack={() => setNamayehOpen(false)}
          onStartLinkedTrack={onStartNamayehLinkedTrack}
          onOpenLinkedContext={onOpenNamayehLinkedContext}
          onOpenArtist={(u) => onOpenArtist?.(u)}
          onOpenArtistByName={onOpenArtistByName}
        />
      ) : null}
    </div>
  );
}

// ─── AlbumView ────────────────────────────────────────────────────────────────

type AlbumViewProps = {
  albumName: string;
  artistName: string;
  artistId: string;
  currentTrackPath?: string | null;
  isPlaying?: boolean;
  isBuffering?: boolean;
  likedPaths?: Set<string>;
  onBack: () => void;
  onPlayTrack: (track: TrackLike, queue?: TrackLike[]) => void;
  onOpenArtist?: (name: string) => void;
  onToggleLike?: (track: TrackLike) => void;
  onAddToQueue?: (track: TrackLike) => void;
  onShareTrack?: (track: TrackLike) => void;
};

function AlbumView({
  albumName,
  artistName,
  currentTrackPath,
  isPlaying = false,
  isBuffering = false,
  likedPaths,
  onBack,
  onPlayTrack,
  onOpenArtist,
  onToggleLike,
  onAddToQueue,
  onShareTrack,
}: AlbumViewProps) {
  const [data, setData] = useState<{ name: string; album?: string; albumEn?: string; coverUrl: string | null; artistName: string; trackCount: number } | null>(null);
  const [tracks, setTracks] = useState<TrackLike[]>([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);

  useEffect(() => {
    setLoading(true);
    fetchAlbumTracks(albumName, artistName)
      .then((r) => {
        setData(r.album);
        setTracks(r.tracks as TrackLike[]);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
    fetch(`/api/user/favorites/albums`, { credentials: 'include' })
      .then((r) => r.json())
      .then((d) => {
        const list = Array.isArray(d.savedAlbums) ? (d.savedAlbums as Array<{ name: string; artistName: string }>) : [];
        setSaved(list.some((a) => a.name === albumName && a.artistName === artistName));
      })
      .catch(() => {});
  }, [albumName, artistName]);

  const toggleSave = async () => {
    if (saveBusy) return;
    setSaveBusy(true);
    const next = !saved;
    setSaved(next);
    try {
      const r = await fetch('/api/user/favorites/albums/toggle', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ albumName, artistName }),
      });
      const d = (await r.json()) as { saved?: boolean };
      setSaved(Boolean(d.saved));
      toast.success(d.saved ? 'آلبوم به کتابخانه اضافه شد' : 'از کتابخانه حذف شد');
    } catch {
      setSaved(!next);
      toast.error('خطا در ذخیره آلبوم');
    } finally {
      setSaveBusy(false);
    }
  };

  return (
    <div className="w-full pb-36 animate-in fade-in">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-5 pb-3 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="بازگشت"
          className="w-10 h-10 rounded-xl bg-white/8 hover:bg-white/14 flex items-center justify-center text-white shrink-0 transition cursor-pointer"
        >
          <ArrowRight size={18} />
        </button>
        <h2 className="text-base font-black text-white truncate">
          {data?.album || data?.albumEn || data?.name || albumName}
        </h2>
      </div>

      {loading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="animate-spin text-teal-400" size={32} />
        </div>
      ) : (
        <div className="px-4 sm:px-6 max-w-4xl mx-auto">
          {/* Album Hero */}
          <div className="flex flex-col sm:flex-row items-center sm:items-end gap-6 py-6 border-b border-white/[0.06]">
            <div className="w-44 h-44 sm:w-52 sm:h-52 rounded-2xl bg-[#161b1b] overflow-hidden border border-white/10 shadow-2xl shrink-0 relative">
              {data?.coverUrl ? (
                <img
                  key={data.coverUrl}
                  src={data.coverUrl}
                  alt={data?.album || data?.albumEn || data?.name || albumName}
                  className="w-full h-full object-cover"
                  onError={applyCoverImageFallback}
                />
              ) : (
                <Disc3 size={64} className="text-teal-400/30 absolute inset-0 m-auto" />
              )}
            </div>
            <div className="text-center sm:text-right min-w-0 flex-1 space-y-2">
              <p className="text-xs font-bold text-teal-400">آلبوم</p>
              <h1 className="text-2xl sm:text-3xl font-black text-white">
                {data?.album || data?.albumEn || data?.name || albumName}
              </h1>
              {data?.album && data?.albumEn ? (
                <p className="text-xs text-slate-400 font-medium" dir="ltr">
                  {data.albumEn}
                </p>
              ) : null}
              <p className="text-sm text-slate-300">{data?.artistName ?? artistName}</p>
              <p className="text-xs text-slate-400 tabular-nums">
                {tracks.length.toLocaleString('fa-IR')} نوا
              </p>
              <div className="pt-2 flex flex-wrap justify-center sm:justify-start items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => tracks[0] && onPlayTrack(tracks[0], tracks)}
                  className="inline-flex items-center gap-2 h-11 px-6 rounded-xl bg-teal-500 hover:bg-teal-400 text-[#041413] font-black text-sm transition cursor-pointer"
                >
                  <Play size={15} fill="currentColor" />
                  پخش همه
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!tracks.length) return;
                    const shuffled = [...tracks];
                    for (let i = shuffled.length - 1; i > 0; i -= 1) {
                      const j = Math.floor(Math.random() * (i + 1));
                      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
                    }
                    onPlayTrack(shuffled[0], shuffled);
                  }}
                  className="inline-flex items-center gap-2 h-11 px-5 rounded-xl bg-white/8 hover:bg-white/14 text-white font-bold text-sm border border-white/12 transition cursor-pointer"
                >
                  <Shuffle size={15} />
                  تصادفی
                </button>
                <button
                  type="button"
                  onClick={() => void toggleSave()}
                  disabled={saveBusy}
                  className={`w-11 h-11 rounded-xl flex items-center justify-center border transition cursor-pointer ${
                    saved
                      ? 'bg-teal-500/20 border-teal-500/50 text-teal-300'
                      : 'bg-white/8 border-white/12 text-slate-300 hover:text-white'
                  }`}
                  aria-label={saved ? 'حذف از کتابخانه' : 'افزودن به کتابخانه'}
                >
                  <Heart size={18} fill={saved ? 'currentColor' : 'none'} />
                </button>
              </div>
            </div>
          </div>

          {/* Track List */}
          <div className="mt-5 space-y-1.5">
            {tracks.map((t, i) => (
              <UnifiedTrackRow
                key={t.path}
                track={t}
                index={i + 1}
                variant="list"
                isCurrent={currentTrackPath === t.path}
                isPlaying={isPlaying && currentTrackPath === t.path}
                isBuffering={isBuffering && currentTrackPath === t.path}
                isLiked={Boolean(likedPaths?.has(t.path))}
                onPlay={() => onPlayTrack(t, tracks)}
                onOpenArtist={onOpenArtist}
                onToggleLike={onToggleLike ? () => onToggleLike(t) : undefined}
                onAddToQueue={onAddToQueue ? () => onAddToQueue(t) : undefined}
                onShare={onShareTrack ? () => onShareTrack(t) : undefined}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
