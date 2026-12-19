import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Camera, Disc3, Loader2, Music2, Pencil, Save, Share2, Video } from 'lucide-react';
import { encodeProfileId } from '../../../../features/khime/utils/artistNavigation';
import { toast } from 'sonner';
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
import { applyCoverImageFallback, trackCoverSrc } from '../../../../lib/coverFallback';
import { publicSafeUsername } from '../../../../lib/publicUser';
import { normalizeUsernameInput, validateCustomUsername } from '../../../../shared/usernameValidation';

import { safeSeoHandle } from '../../../../shared/seoSlug';

type TrackLike = {
  path: string;
  title?: string;
  name?: string;
  artist?: string;
  duration?: number;
  hasCover?: boolean;
};

type Props = {
  userId: string;
  viewerUsername?: string | null;
  isOwnProfile: boolean;
  onBack: () => void;
  onPlayTrack: (track: TrackLike) => void;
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
  onBack,
  onPlayTrack,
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
  const [filterAlbum, setFilterAlbum] = useState<string | null>(null);
  const [topTracks, setTopTracks] = useState<TrackLike[]>([]);
  const [albums, setAlbums] = useState<Array<{ name: string; coverUrl: string | null; trackCount: number }>>([]);
  const [selectedAlbum, setSelectedAlbum] = useState<string | null>(null);
  const [trackLimit, setTrackLimit] = useState(10);
  const [followBusy, setFollowBusy] = useState(false);
  const [followState, setFollowState] = useState<{ followerCount: number; isFollowing: boolean } | null>(null);
  const [form, setForm] = useState({ username: '', stageName: '', headline: '', bio: '' });
  const [usernameStatus, setUsernameStatus] = useState<{ state: 'idle' | 'checking' | 'ok' | 'error'; text?: string }>({ state: 'idle' });
  const bannerInputRef = useRef<HTMLInputElement>(null);
  const albumOverlayRef = useRef<HTMLDivElement>(null);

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
    const tid = setTimeout(() => { setLoading(false); setError(true); }, 8000);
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

  useEffect(() => { setTrackLimit(10); }, [userId]);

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
            <button type="button" onClick={() => { setError(false); void reload(); }} className="text-teal-400 font-bold text-sm">
              تلاش مجدد
            </button>
          )}
          <button type="button" onClick={onBack} className="text-gray-500 font-bold text-sm">
            بازگشت
          </button>
        </div>
      </div>
    );
  }

  const stage = (data.artistProfile.stageName || data.displayName || 'کاربر').trim();
  const displayHandle = publicSafeUsername(data.username);
  const showVerified = Boolean(data.verified);

  // Share clean SEO handle URL (/artist/:handle) and fall back to opaque token if no safe handle exists.
  const shareProfile = async () => {
    const seoHandle = safeSeoHandle(displayHandle || data.username || userId);
    const url = seoHandle
      ? `${window.location.origin}/artist/${encodeURIComponent(seoHandle)}`
      : `${window.location.origin}/creator/${encodeProfileId(userId)}`;
    const title = `${stage} · خیمه`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title, url });
        return;
      }
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success('لینک پروفایل کپی شد');
    } catch {
      toast.message(`لینک پروفایل: ${url}`);
    }
  };

  const shareButton = (
    <button
      type="button"
      onClick={() => void shareProfile()}
      title="اشتراک‌گذاری پروفایل"
      aria-label="اشتراک‌گذاری پروفایل"
      className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-full text-xs sm:text-sm font-black bg-white/5 text-white border border-white/15 hover:bg-white/10 transition shrink-0"
    >
      <Share2 size={15} />
      اشتراک
    </button>
  );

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
            .catch(() => toast.error('عملیات فالو ناموفق بود'))
            .finally(() => setFollowBusy(false));
        }}
        className={`inline-flex items-center justify-center px-3 py-1.5 rounded-full text-xs sm:text-sm font-black border transition shrink-0 ${
          followState?.isFollowing
            ? 'bg-white/5 text-white border-white/15 hover:bg-white/10'
            : 'bg-teal-600 text-white border-teal-400/20 hover:bg-teal-500'
        } disabled:opacity-50`}
      >
        {followState?.isFollowing ? 'دنبال میکنی' : 'دنبال کردن'}
      </button>
    ) : isOwnProfile ? (
      <button
        type="button"
        onClick={() => (editing ? void save() : setEditing(true))}
        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/10 text-xs sm:text-sm font-bold text-white border border-white/10 shrink-0"
      >
        {editing ? <Save size={16} /> : <Pencil size={16} />}
        {editing ? 'ذخیره' : 'ویرایش'}
      </button>
    ) : null;

  return (
    <div className="w-full min-h-full pb-32 animate-in fade-in relative" dir="rtl">
      {/* Banner keeps the 3:1 aspect of the uploaded image (1200×400) so it shows
          proportionally like a YouTube channel banner instead of being cropped by a
          fixed height. max-h caps it on very wide screens. */}
      <div className="relative w-full aspect-[3/1] max-h-56 bg-gradient-to-br from-teal-900/50 to-[#081210]/80 overflow-hidden">
        {data.artistProfile.bannerUrl ? (
          <img
            src={data.artistProfile.bannerUrl}
            alt=""
            className="w-full h-full object-cover"
            referrerPolicy="no-referrer"
          />
        ) : null}
        {isOwnProfile ? (
          <>
            <button
              type="button"
              disabled={bannerUploading}
              onClick={() => bannerInputRef.current?.click()}
              className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/55 text-white text-xs font-bold border border-white/20"
            >
              {bannerUploading ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
              بنر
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
        <button
          type="button"
          onClick={onBack}
          className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/50 flex items-center justify-center text-white"
        >
          <ArrowRight size={20} />
        </button>
      </div>

      <div className="px-3 sm:px-8 -mt-12 relative z-10 w-full max-w-3xl mx-auto min-w-0">
        <div className="flex items-end gap-3 sm:gap-4">
          <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full border-4 border-[#121212] overflow-hidden shrink-0">
            <UserAvatar
              profilePic={data.profilePic}
              profileColor={data.profileColor}
              className="w-full h-full"
              iconClassName="w-[40%] h-[40%]"
            />
          </div>
          <div className="min-w-0 flex-1 pb-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <h1 className="text-xl sm:text-3xl font-black text-white truncate max-w-full">{stage}</h1>
              {showVerified ? <VerifiedBadge size={20} className="shrink-0" /> : null}
              {followButton}
              {shareButton}
            </div>
            {data.artistProfile.headline ? (
              <p className="text-sm text-slate-400 mt-1 line-clamp-2">{data.artistProfile.headline}</p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-slate-500">
              {displayHandle ? (
                <span dir="ltr" className="font-mono text-teal-400/80">
                  @{displayHandle}
                </span>
              ) : null}
              {followState ? (
                <span>{followState.followerCount.toLocaleString('fa-IR')} دنبال‌کننده</span>
              ) : null}
            </div>
          </div>
        </div>

        {editing ? (
          <div className="mt-4 space-y-3 bg-[#1e1e1e] rounded-2xl border border-white/10 p-3 sm:p-4 min-w-0">
            <label className="block text-xs text-slate-500 min-w-0">
              نام کاربری (انگلیسی)
              <div className="relative mt-1" dir="ltr">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-500 font-bold select-none">@</span>
                <input
                  className="w-full min-w-0 box-border bg-black/40 border border-white/10 rounded-lg pl-7 pr-3 py-2.5 text-sm text-white font-mono text-left"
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
            <label className="block text-xs text-slate-500 min-w-0">
              نام هنری (نمایش عمومی)
              <input
                className="mt-1 w-full min-w-0 box-border bg-black/40 border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                value={form.stageName}
                onChange={(e) => setForm((f) => ({ ...f, stageName: e.target.value }))}
              />
            </label>
            <label className="block text-xs text-slate-500 min-w-0">
              تیتر کوتاه
              <input
                className="mt-1 w-full min-w-0 box-border bg-black/40 border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white"
                value={form.headline}
                onChange={(e) => setForm((f) => ({ ...f, headline: e.target.value }))}
              />
            </label>
            <label className="block text-xs text-slate-500 min-w-0">
              درباره
              <textarea
                className="mt-1 w-full min-w-0 box-border bg-black/40 border border-white/10 rounded-lg px-3 py-2.5 text-sm text-white min-h-[5rem] max-h-[40vh] resize-y"
                value={form.bio}
                onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))}
              />
            </label>
          </div>
        ) : data.artistProfile.bio ? (
          <p className="mt-4 text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">{data.artistProfile.bio}</p>
        ) : null}

        {/* Stats row */}
        <div className="mt-3 flex items-center gap-4 text-xs text-slate-500">
          {data.trackCount > 0 && <span className="flex items-center gap-1"><Music2 size={12} className="text-teal-500" />{data.trackCount.toLocaleString('fa-IR')} نوا</span>}
          {namayehs.length > 0 && <span className="flex items-center gap-1"><Video size={12} className="text-teal-500" />{namayehs.length.toLocaleString('fa-IR')} نمایه</span>}
        </div>

        {/* SECTION 1 — نمایه‌ها (horizontal scroll of square 130×130 thumbnails) */}
        {(namayehs.length > 0 || namayehsHasMore) && (
          <section className="mt-6">
            <h2 className="text-sm font-black text-white mb-3">نمایه‌ها</h2>
            <div className="flex gap-3 overflow-x-auto pb-2 -mx-3 px-3 namayeh-feed-scroll">
              {namayehs.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => { setNamayehStart(index); setNamayehOpen(true); }}
                  className="w-[130px] h-[130px] shrink-0 rounded-[12px] bg-[#1a1a1a] overflow-hidden relative border border-white/8 hover:border-teal-500/40 active:scale-95 transition-all"
                >
                  <Video size={20} className="text-gray-700 absolute inset-0 m-auto z-0" />
                  <video
                    src={item.videoUrl}
                    className="w-full h-full object-cover relative z-10"
                    muted
                    playsInline
                    preload="metadata"
                  />
                  <div className="absolute inset-0 z-20 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                  <div className="absolute bottom-0 inset-x-0 z-30 p-1.5">
                    <p className="text-[10px] text-white font-semibold truncate leading-tight">{item.title}</p>
                    {item.likeCount > 0 && (
                      <p className="text-[9px] text-teal-400 mt-0.5">{item.likeCount.toLocaleString('fa-IR')} ♥</p>
                    )}
                  </div>
                  {item.likedByMe && (
                    <div className="absolute top-1.5 left-1.5 z-30 w-4 h-4 rounded-full bg-teal-500/80 flex items-center justify-center">
                      <span className="text-[8px] text-white">♥</span>
                    </div>
                  )}
                </button>
              ))}
            </div>
            {namayehsHasMore && (
              <button type="button" onClick={() => void loadNamayehs(false)} className="mt-2 text-xs font-bold text-teal-400 px-3 hover:text-teal-300 transition-colors">
                نمایش بیشتر
              </button>
            )}
          </section>
        )}

        {/* SECTION 2 — پرطرفدارترین نواها (top tracks by playCount DESC) */}
        {topTracks.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-black text-white mb-3">پرطرفدارترین نواها</h2>
            <ul className="space-y-1">
              {(showTopAll ? topTracks.slice(0, 10) : topTracks.slice(0, 5)).map((t, i) => (
                <li key={t.path}>
                  <button type="button" onClick={() => onPlayTrack(t)} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/5 text-right">
                    <span className="text-xs text-slate-600 w-5 shrink-0 text-center tabular-nums">{i + 1}</span>
                    <div className="w-10 h-10 rounded-lg bg-white/10 overflow-hidden relative shrink-0 flex items-center justify-center">
                      <Music2 size={14} className="text-teal-400 absolute z-0" />
                      <img src={trackCoverSrc(t.path)} alt="" className="w-full h-full object-cover relative z-10" referrerPolicy="no-referrer" onError={applyCoverImageFallback} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-white text-sm truncate">{t.title || t.name}</p>
                      <p className="text-xs text-slate-500">
                        {t.duration ? `${Math.floor(t.duration / 60)}:${String(Math.floor(t.duration % 60)).padStart(2, '0')}` : ''}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            {!showTopAll && topTracks.length > 5 && (
              <button type="button" onClick={() => setShowTopAll(true)} className="mt-2 text-xs font-bold text-teal-400 px-3">نمایش بیشتر</button>
            )}
          </section>
        )}

        {/* SECTION 3 — آلبوم‌ها (horizontal scroll, 160×160 square cards) */}
        {albums.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-black text-white mb-3">آلبوم‌ها</h2>
            <div className="flex gap-3 overflow-x-auto pb-2 -mx-3 px-3">
              {albums.map((album) => (
                <button
                  key={album.name}
                  type="button"
                  onClick={() => setSelectedAlbum(album.name)}
                  className="flex flex-col items-start shrink-0 w-40 transition-transform hover:scale-[1.03] duration-150"
                >
                  <div className="w-40 h-40 rounded-[12px] overflow-hidden bg-[#1a1a1a] relative border border-white/8">
                    {album.coverUrl ? (
                      <img src={album.coverUrl} alt={album.name} className="w-full h-full object-cover" onError={applyCoverImageFallback} />
                    ) : <Disc3 size={40} className="text-teal-400/30 absolute inset-0 m-auto" />}
                  </div>
                  <p className="text-xs font-bold text-white truncate w-full mt-1.5">{album.name}</p>
                  <p className="text-[10px] text-slate-500">{album.trackCount.toLocaleString('fa-IR')} نوا</p>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* SECTION 4 — همه نواها (newest first, paginated) */}
        <section className="mt-8">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-black text-white">همه نواها</h2>
            {data.trackCount > 0 && <span className="text-xs text-slate-500">{data.trackCount.toLocaleString('fa-IR')} نوا</span>}
          </div>
          {tracks.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">هنوز نوحه‌ای ثبت نشده.</p>
          ) : (
            <>
              <ul className="space-y-1">
                {tracks.slice(0, trackLimit).map((t) => (
                  <li key={t.path}>
                    <button type="button" onClick={() => onPlayTrack(t)} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/5 text-right">
                      <div className="w-10 h-10 rounded-lg bg-white/10 overflow-hidden relative shrink-0 flex items-center justify-center">
                        <Music2 size={14} className="text-teal-400 absolute z-0" />
                        <img src={trackCoverSrc(t.path)} alt="" className="w-full h-full object-cover relative z-10" referrerPolicy="no-referrer" onError={applyCoverImageFallback} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-white text-sm truncate">{t.title || t.name}</p>
                        {(t as TrackLike & { album?: string }).album && (
                          <span className="text-[10px] text-teal-400/70">{(t as TrackLike & { album?: string }).album}</span>
                        )}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
              {trackLimit < tracks.length && (
                <button type="button" onClick={() => setTrackLimit((p) => p + 10)}
                  className="mt-3 w-full py-2 rounded-xl text-sm font-bold text-teal-400 bg-teal-500/10 border border-teal-500/20"
                >
                  نمایش ۱۰ نوا دیگر ({tracks.length - trackLimit} باقیمانده)
                </button>
              )}
              {trackLimit >= tracks.length && tracksHasMore && (
                <button type="button" onClick={() => void loadMoreTracks()} disabled={loadingMoreTracks}
                  className="mt-3 w-full py-2 rounded-xl text-sm font-bold text-teal-400 bg-teal-500/10 border border-teal-500/20"
                >
                  {loadingMoreTracks ? 'در حال بارگذاری…' : 'نمایش بیشتر از سرور'}
                </button>
              )}
            </>
          )}
        </section>
      </div>

      {/* Album page overlay */}
      {selectedAlbum && (
        <div ref={albumOverlayRef} className="absolute inset-0 z-10 bg-[#0a0a0a] overflow-y-auto" dir="rtl">
          <AlbumView
            albumName={selectedAlbum}
            artistName={data.displayName || userId}
            artistId={userId}
            onBack={() => setSelectedAlbum(null)}
            onPlayTrack={onPlayTrack}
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
  onBack: () => void;
  onPlayTrack: (track: TrackLike) => void;
};

function AlbumView({ albumName, artistName, onBack, onPlayTrack }: AlbumViewProps) {
  const [data, setData] = useState<{ name: string; coverUrl: string | null; artistName: string; trackCount: number } | null>(null);
  const [tracks, setTracks] = useState<TrackLike[]>([]);
  const [loading, setLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);

  useEffect(() => {
    setLoading(true);
    fetchAlbumTracks(albumName, artistName)
      .then((r) => { setData(r.album); setTracks(r.tracks as TrackLike[]); })
      .catch(() => {})
      .finally(() => setLoading(false));
    // Check if already saved
    fetch(`/api/user/favorites/albums`, { credentials: 'include' })
      .then((r) => r.json())
      .then((d) => {
        const list = Array.isArray(d.savedAlbums) ? d.savedAlbums as Array<{ name: string; artistName: string }> : [];
        setSaved(list.some((a) => a.name === albumName && a.artistName === artistName));
      })
      .catch(() => {});
  }, [albumName, artistName]);

  const toggleSave = async () => {
    if (saveBusy) return;
    setSaveBusy(true);
    const next = !saved;
    setSaved(next); // optimistic
    try {
      const r = await fetch('/api/user/favorites/albums/toggle', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ albumName, artistName }),
      });
      const d = await r.json() as { saved?: boolean };
      setSaved(Boolean(d.saved));
      toast.success(d.saved ? 'آلبوم به کتابخانه اضافه شد' : 'از کتابخانه حذف شد');
    } catch {
      setSaved(!next); // revert
      toast.error('خطا');
    } finally { setSaveBusy(false); }
  };

  return (
    <div className="w-full pb-32 animate-in fade-in">
      <div className="px-4 pt-4 pb-2 flex items-center gap-3">
        <button type="button" onClick={onBack} className="w-9 h-9 rounded-full bg-white/8 flex items-center justify-center text-white shrink-0">
          <ArrowRight size={18} />
        </button>
        <h2 className="text-base font-black text-white truncate">{albumName}</h2>
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="animate-spin text-teal-400" size={32} /></div>
      ) : (
        <div className="px-4 sm:px-8 max-w-2xl mx-auto">
          {/* Album hero */}
          <div className="flex flex-col items-center gap-4 py-6">
            <div className="w-48 h-48 rounded-2xl bg-[#1a1a1a] overflow-hidden border border-white/8 shadow-2xl">
              {data?.coverUrl ? (
                <img
                  key={data.coverUrl}
                  src={data.coverUrl.includes('?') ? data.coverUrl : `${data.coverUrl}?t=${Date.now()}`}
                  alt={albumName}
                  className="w-full h-full object-cover"
                />
              ) : <Disc3 size={64} className="text-teal-400/30 m-auto mt-16" />}
            </div>
            <div className="text-center">
              <h1 className="text-xl font-black text-white">{albumName}</h1>
              <p className="text-sm text-slate-400 mt-1">{data?.artistName ?? artistName}</p>
              <p className="text-xs text-slate-500 mt-0.5">{tracks.length.toLocaleString('fa-IR')} نوا</p>
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => tracks[0] && onPlayTrack(tracks[0])}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-teal-500 text-black font-black text-sm"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                پخش همه
              </button>
              <button
                type="button"
                onClick={() => { const r = [...tracks].sort(() => Math.random() - 0.5); if (r[0]) onPlayTrack(r[0]); }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/8 text-white font-black text-sm border border-white/10"
              >
                تصادفی
              </button>
              <button
                type="button"
                onClick={() => void toggleSave()}
                disabled={saveBusy}
                className={`w-10 h-10 rounded-full flex items-center justify-center border transition-colors ${saved ? 'bg-teal-500/20 border-teal-500/50 text-teal-400' : 'bg-white/8 border-white/10 text-slate-400 hover:text-white'}`}
                aria-label={saved ? 'از کتابخانه حذف شود' : 'افزودن به کتابخانه'}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill={saved ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
                  <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z"/>
                </svg>
              </button>
            </div>
          </div>

          {/* Track list */}
          <ul className="space-y-1">
            {tracks.map((t, i) => (
              <li key={t.path}>
                <button type="button" onClick={() => onPlayTrack(t)} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl hover:bg-white/5 text-right">
                  <span className="text-xs text-slate-600 w-5 shrink-0 text-center tabular-nums">{i + 1}</span>
                  <div className="w-10 h-10 rounded-lg bg-white/10 overflow-hidden relative shrink-0 flex items-center justify-center">
                    <Music2 size={14} className="text-teal-400 absolute z-0" />
                    <img src={trackCoverSrc(t.path)} alt="" className="w-full h-full object-cover relative z-10" referrerPolicy="no-referrer" onError={applyCoverImageFallback} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-white text-sm truncate">{t.title || t.name}</p>
                    <p className="text-xs text-slate-500">{t.artist}</p>
                  </div>
                  {t.duration ? (
                    <span className="text-xs text-slate-600 shrink-0">{Math.floor(t.duration / 60)}:{String(Math.floor(t.duration % 60)).padStart(2, '0')}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
