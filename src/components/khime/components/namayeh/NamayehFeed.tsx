import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Flag, Heart, Loader2, Pause, Play, Plus, Share2, Volume2, VolumeX } from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchArtistNamayehs,
  fetchNamayehFeed,
  namayehShareUrl,
  recordNamayehView,
  reportNamayehItem,
  toggleNamayehLike,
  type NamayehFeedItem,
} from '../../../../lib/namayehApi';
import { consumeNamayehReturn } from '../../../../lib/namayehSession';
import { VerifiedBadge } from '../../../VerifiedBadge';
import { UserAvatar } from '../../../../features/khime/components/UserAvatar';
import { NamayehFloatingPlayer } from './NamayehFloatingPlayer';
import { NamayehProgressBar } from './NamayehProgressBar';
import { ReportDialogModal } from './ReportDialogModal';
import { createUniversalShareLink, triggerNativeOrClipboardShare } from '../../../../lib/shareClient';
import { Skeleton } from '../../../ui/Skeleton';

const MAX_CLIENT_DURATION_SEC = 240;
const VIDEO_PRELOAD_RADIUS = 1;
const VIDEO_LOAD_TIMEOUT_MS = 8000;

function videoHasFrame(video: HTMLVideoElement): boolean {
  return video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
}

export type NamayehLinkedTrack = {
  path: string;
  title: string;
  artist: string;
};

type Props = {
  onStartLinkedTrack: (
    track: NamayehLinkedTrack,
    ctx: { itemId: string; scrollIndex: number; artistUsername?: string },
  ) => void;
  onOpenArtist: (username: string) => void;
  /** Navigate to a catalog artist by their display name (no registered account). */
  onOpenArtistByName?: (name: string) => void;
  onOpenLinkedContext: (ctx: {
    itemId: string;
    scrollIndex: number;
    track: NamayehLinkedTrack;
    artistUsername?: string;
  }) => void;
  onBack?: () => void;
  overlay?: boolean;
  artistId?: string;
  initialStartIndex?: number;
  initialItemId?: string;
  lockArtistId?: string;
  title?: string;
  subtitle?: string;
  canUpload?: boolean;
  onUpload?: () => void;
  /** Logged-in user — for owner stats on own uploads */
  viewerUsername?: string;
  className?: string;
};

function formatLikeCount(n: number): string {
  if (n < 1) return '';
  if (n < 1000) return n.toLocaleString('fa-IR');
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

export function NamayehFeed({
  onStartLinkedTrack,
  onOpenArtist,
  onOpenArtistByName,
  onOpenLinkedContext,
  onBack,
  overlay = false,
  artistId,
  initialStartIndex = 0,
  initialItemId,
  lockArtistId,
  title = 'نمایه‌ها',
  subtitle = 'ویدیوی کوتاه · نوحهٔ مرتبط',
  canUpload,
  onUpload,
  viewerUsername,
  className = '',
}: Props) {
  const [items, setItems] = useState<NamayehFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [likeBusy, setLikeBusy] = useState<string | null>(null);
  const [videoLoading, setVideoLoading] = useState(true);
  const [videoLoadFailed, setVideoLoadFailed] = useState(false);
  const [reportModalItem, setReportModalItem] = useState<NamayehFeedItem | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const videoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const restoredRef = useRef(false);
  const initialScrollDoneRef = useRef(false);
  const loadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const syncActiveVideoLoading = useCallback((video: HTMLVideoElement | null) => {
    if (!video || video.error) {
      setVideoLoading(false);
      setVideoLoadFailed(Boolean(video?.error));
      return;
    }
    setVideoLoadFailed(false);
    setVideoLoading(!videoHasFrame(video));
  }, []);

  const clearLoadTimeout = useCallback(() => {
    if (loadTimeoutRef.current) {
      clearTimeout(loadTimeoutRef.current);
      loadTimeoutRef.current = null;
    }
  }, []);

  const scheduleLoadTimeout = useCallback(
    (video: HTMLVideoElement | null) => {
      clearLoadTimeout();
      loadTimeoutRef.current = setTimeout(() => {
        if (!video || videoHasFrame(video) || video.error) {
          setVideoLoading(false);
          return;
        }
        setVideoLoading(false);
        setVideoLoadFailed(true);
      }, VIDEO_LOAD_TIMEOUT_MS);
    },
    [clearLoadTimeout],
  );

  const load = useCallback(
    async (reset: boolean) => {
      if (reset) setLoading(true);
      else setLoadingMore(true);
      try {
        const offset = reset ? 0 : items.length;
        const data = artistId
          ? await fetchArtistNamayehs(artistId, { offset, limit: 8 })
          : await fetchNamayehFeed({ offset, limit: 8 });
        setItems((prev) => (reset ? data.items : [...prev, ...data.items]));
        setHasMore(data.hasMore);
        if (reset) {
          const idxById = initialItemId ? data.items.findIndex((i) => i.id === initialItemId) : -1;
          const start = idxById >= 0 ? idxById : Math.max(0, Math.min(initialStartIndex, Math.max(0, data.items.length - 1)));
          setActiveIndex(start);
          setPaused(false);
          restoredRef.current = false;
          initialScrollDoneRef.current = false;
        }
      } catch {
        toast.error('بارگذاری نمایه‌ها ناموفق بود');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [items.length, artistId, initialStartIndex, initialItemId],
  );

  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artistId]);

  useEffect(() => {
    if (initialScrollDoneRef.current || items.length === 0) return;
    const el = scrollRef.current;
    if (!el) return;

    const applyScroll = () => {
      const h = el.clientHeight;
      if (h < 32) return false;
      const idxById = initialItemId ? items.findIndex((i) => i.id === initialItemId) : -1;
      const target = idxById >= 0 ? idxById : Math.min(Math.max(0, initialStartIndex), items.length - 1);
      el.scrollTop = target * h;
      setActiveIndex(target);
      initialScrollDoneRef.current = true;
      return true;
    };

    if (applyScroll()) return;

    const ro = new ResizeObserver(() => {
      if (applyScroll()) ro.disconnect();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [items, initialStartIndex, initialItemId]);

  useEffect(() => {
    setVideoLoading(true);
    setVideoLoadFailed(false);
    clearLoadTimeout();
    return () => clearLoadTimeout();
  }, [activeIndex, items[activeIndex]?.id, clearLoadTimeout]);

  const retryActiveVideo = useCallback(() => {
    const active = items[activeIndex];
    if (!active) return;
    const v = videoRefs.current.get(active.id);
    if (!v) return;
    setVideoLoadFailed(false);
    setVideoLoading(true);
    scheduleLoadTimeout(v);
    try {
      v.load();
      v.muted = muted;
      void v.play().then(() => syncActiveVideoLoading(v)).catch(() => {
        setPaused(true);
        syncActiveVideoLoading(v);
      });
    } catch {
      setVideoLoadFailed(true);
      setVideoLoading(false);
    }
  }, [activeIndex, items, muted, scheduleLoadTimeout, syncActiveVideoLoading]);

  useEffect(() => {
    if (artistId || restoredRef.current || items.length === 0) return;
    const ret = consumeNamayehReturn();
    if (!ret) return;
    const idx = items.findIndex((i) => i.id === ret.itemId);
    const target = idx >= 0 ? idx : Math.min(ret.scrollIndex, items.length - 1);
    restoredRef.current = true;
    const el = scrollRef.current;
    if (!el) return;
    const h = el.clientHeight || 1;
    el.scrollTop = target * h;
    setActiveIndex(target);
    setPaused(false);
  }, [items, artistId]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const h = el.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 1);
      const idx = Math.round(el.scrollTop / h);
      if (idx !== activeIndex) {
        setActiveIndex(idx);
        setPaused(false);
      }
      if (hasMore && !loadingMore && idx >= items.length - 2) {
        void load(false);
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [activeIndex, hasMore, items.length, load, loadingMore]);

  useEffect(() => {
    const active = items[activeIndex];
    if (active?.id) {
      void recordNamayehView(active.id).then((r) => {
        if (r.viewCount > 0) {
          setItems((prev) =>
            prev.map((row) => (row.id === active.id ? { ...row, viewCount: r.viewCount } : row)),
          );
        }
      }).catch(() => undefined);
    }
  }, [activeIndex, items.length > 0 ? items[activeIndex]?.id : '']);

  const pauseVideo = useCallback((video: HTMLVideoElement) => {
    video.pause();
  }, []);

  useLayoutEffect(() => {
    const active = items[activeIndex];
    const activeId = active?.id;
    activeVideoRef.current = activeId ? videoRefs.current.get(activeId) ?? null : null;

    videoRefs.current.forEach((video, id) => {
      if (id === activeId) {
        video.muted = muted;
        syncActiveVideoLoading(video);
        scheduleLoadTimeout(video);
        if (!paused) {
          void video.play().then(() => syncActiveVideoLoading(video)).catch(() => {
            setPaused(true);
            syncActiveVideoLoading(video);
          });
        }
      } else {
        pauseVideo(video);
      }
    });
  }, [activeIndex, items, paused, muted, pauseVideo, scheduleLoadTimeout, syncActiveVideoLoading]);

  useEffect(() => {
    return () => {
      clearLoadTimeout();
      videoRefs.current.forEach((video) => pauseVideo(video));
      videoRefs.current.clear();
    };
  }, [clearLoadTimeout, pauseVideo]);

  const active = items[activeIndex];

  const togglePlayPause = () => {
    const v = active ? videoRefs.current.get(active.id) : null;
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPaused(false);
    } else {
      v.pause();
      setPaused(true);
    }
  };

  const handleLike = async (item: NamayehFeedItem) => {
    if (likeBusy) return;
    setLikeBusy(item.id);
    try {
      const result = await toggleNamayehLike(item.id);
      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id ? { ...row, likeCount: result.likeCount, likedByMe: result.liked } : row,
        ),
      );
    } catch {
      toast.error('ثبت لایک ناموفق بود');
    } finally {
      setLikeBusy(null);
    }
  };

  const handleReport = (item: NamayehFeedItem) => {
    setReportModalItem(item);
  };

  const submitNamayehReport = async (reason: string) => {
    if (!reportModalItem) return;
    try {
      await reportNamayehItem(reportModalItem.id, reason || 'other', {
        sourceView: artistId ? 'artist_namayeh' : 'namayeh_feed',
        appVersion: (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_APP_VERSION,
      });
      toast.success('گزارش ثبت شد — بررسی می‌شود');
    } catch {
      toast.error('ثبت گزارش ناموفق بود');
    }
  };

  const handleShare = async (item: NamayehFeedItem) => {
    const result = await createUniversalShareLink({
      kind: 'namayeh',
      namayehId: item.id,
      title: item.title,
    });
    void namayehShareUrl;
    await triggerNativeOrClipboardShare(
      result,
      () => toast.success('لینک نمایه کپی شد'),
      () => toast.message(`لینک نمایه: ${result.shareUrl}`),
    );
  };

  const shell = (
    <div
      className={`namayeh-feed-shell flex flex-col bg-black overflow-hidden mx-auto w-full min-h-0
        ${
          overlay
            ? `h-[100dvh] max-h-[100dvh] max-w-none rounded-none
              md:relative md:h-auto md:max-h-[min(92dvh,844px)] md:w-[min(390px,calc(100vw-2rem))] md:max-w-[390px] md:aspect-[9/16]
              md:rounded-3xl md:shadow-[0_24px_80px_rgba(0,0,0,0.65)] md:border md:border-white/10`
            : `flex-1 min-h-0 h-full w-full max-w-none
              md:max-h-[min(92dvh,844px)] md:w-[min(390px,calc(100vw-2rem))] md:max-w-[390px] md:aspect-[9/16] md:flex-none
              md:rounded-3xl md:border md:border-white/10 md:shadow-[0_24px_80px_rgba(0,0,0,0.65)]`
        } ${className}`}
      dir="rtl"
    >
      {loading && items.length === 0 ? (
        <div className="flex-1 relative min-h-0 bg-black flex flex-col justify-end p-5 gap-4" role="status" aria-label="در حال بارگذاری نمایه‌ها">
          <div className="absolute inset-0">
            <Skeleton width="100%" height="100%" rounded="sm" className="!rounded-none opacity-45" />
          </div>
          <div className="relative z-10 flex items-end justify-between gap-4">
            <div className="flex-1 space-y-2.5">
              <div className="flex items-center gap-2.5">
                <Skeleton width="40px" height="40px" rounded="full" />
                <Skeleton width="120px" height="14px" rounded="sm" />
              </div>
              <Skeleton width="82%" height="12px" rounded="sm" />
              <Skeleton width="58%" height="12px" rounded="sm" />
            </div>
            <div className="flex flex-col items-center gap-3.5 pb-1">
              <Skeleton width="40px" height="40px" rounded="full" />
              <Skeleton width="40px" height="40px" rounded="full" />
              <Skeleton width="40px" height="40px" rounded="full" />
            </div>
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-slate-500 text-sm px-8 text-center gap-2">
          <p>هنوز نمایه‌ای نیست.</p>
          {!artistId ? (
            <p className="text-xs text-slate-600">آرتیست‌های تأییدشده از منوی اپ «آپلود نمایه» اضافه می‌کنند.</p>
          ) : null}
        </div>
      ) : (
        <div className="flex-1 relative min-h-0 h-full">
          <div
            ref={scrollRef}
            className="absolute inset-0 h-full w-full overflow-y-auto snap-y snap-mandatory scroll-smooth namayeh-feed-scroll bg-black"
          >
            {items.map((item, index) => {
              const itemArtistKey = item.artistUsername;
              const artistLocked =
                lockArtistId != null && itemArtistKey === lockArtistId;
              const isActive = index === activeIndex;
              const likeLabel = formatLikeCount(item.likeCount ?? 0);
              const isLandscape = item.aspectMode === 'landscape';
              const isOwner = viewerUsername && item.artistUsername === viewerUsername;
              const shouldLoadVideo = Math.abs(index - activeIndex) <= VIDEO_PRELOAD_RADIUS;

              return (
                <section
                  key={item.id}
                  className="h-[100dvh] min-h-[100dvh] md:h-full md:min-h-full snap-start snap-always snap-stop-always relative bg-black shrink-0 overflow-hidden flex flex-col [scroll-snap-stop:always]"
                >
                  <div
                    className={`relative flex-1 min-h-0 flex items-center justify-center ${
                      isLandscape ? 'px-0 py-12' : ''
                    }`}
                  >
                    {shouldLoadVideo ? (
                      <>
                        <video
                          controlsList="nodownload noplaybackrate"
                          disablePictureInPicture
                          onContextMenu={(e) => e.preventDefault()}
                          ref={(el) => {
                            if (el) {
                              videoRefs.current.set(item.id, el);
                              if (index === activeIndex) {
                                activeVideoRef.current = el;
                                syncActiveVideoLoading(el);
                                scheduleLoadTimeout(el);
                                if (!paused) {
                                  void el.play().then(() => syncActiveVideoLoading(el)).catch(() => {
                                    setPaused(true);
                                    syncActiveVideoLoading(el);
                                  });
                                }
                              }
                            } else {
                              videoRefs.current.delete(item.id);
                            }
                          }}
                          src={item.videoUrl}
                          poster={
                            item.linkedTrackPath
                              ? `/api/cover?file=${encodeURIComponent(item.linkedTrackPath)}`
                              : undefined
                          }
                          className={
                            isLandscape
                              ? 'w-full max-h-[min(52vh,420px)] object-contain bg-black'
                              : 'absolute inset-0 w-full h-full object-cover'
                          }
                          playsInline
                          loop
                          muted={muted}
                          preload={isActive ? 'auto' : 'metadata'}
                          onClick={isActive ? togglePlayPause : undefined}
                          onLoadedData={(e) => {
                            if (index === activeIndex) syncActiveVideoLoading(e.currentTarget);
                          }}
                          onCanPlay={(e) => {
                            if (index === activeIndex) syncActiveVideoLoading(e.currentTarget);
                          }}
                          onPlaying={(e) => {
                            if (index === activeIndex) syncActiveVideoLoading(e.currentTarget);
                          }}
                          onError={() => {
                            if (index !== activeIndex) return;
                            clearLoadTimeout();
                            setVideoLoading(false);
                            setVideoLoadFailed(true);
                          }}
                          onLoadedMetadata={(e) => {
                            const v = e.currentTarget;
                            if (v.duration > MAX_CLIENT_DURATION_SEC) {
                              toast.error('ویدیو بیش از ۴ دقیقه مجاز نیست');
                            }
                          }}
                        />
                        {isActive && videoLoading && !videoLoadFailed ? (
                          <div className="absolute inset-0 z-[8] flex flex-col items-center justify-center gap-3 bg-black/50 pointer-events-none">
                            <Loader2 size={36} className="animate-spin text-teal-400" />
                            <p className="text-xs font-bold text-gray-300">در حال بارگذاری ویدیو…</p>
                          </div>
                        ) : null}
                        {isActive && videoLoadFailed ? (
                          <div className="absolute inset-0 z-[8] flex flex-col items-center justify-center gap-3 bg-black/75 px-6">
                            <p className="text-sm font-bold text-gray-300 text-center">ویدیو لود نشد</p>
                            <button
                              type="button"
                              onClick={retryActiveVideo}
                              className="px-4 py-2 rounded-full bg-teal-500 text-black text-xs font-black"
                            >
                              تلاش دوباره
                            </button>
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <div className="absolute inset-0 bg-[#141414] animate-pulse" aria-hidden />
                    )}
                  </div>

                  {isActive && paused ? (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none bg-black/20 z-[5]">
                      <div className="w-16 h-16 rounded-full bg-white/20 backdrop-blur flex items-center justify-center">
                        <Play size={32} className="text-white ml-1" fill="white" />
                      </div>
                    </div>
                  ) : null}

                  {/* Top bar — back, title, mute, upload */}
                  <div className="absolute inset-x-0 top-0 z-20 flex items-center gap-2 px-3 pt-[max(0.65rem,env(safe-area-inset-top))] pb-3 bg-gradient-to-b from-black/75 via-black/40 to-transparent pointer-events-none">
                    {onBack ? (
                      <button
                        type="button"
                        onClick={onBack}
                        className="pointer-events-auto w-10 h-10 shrink-0 rounded-full bg-black/45 border border-white/15 flex items-center justify-center text-white hover:bg-black/60 active:scale-95 transition-transform"
                        aria-label="برگشت"
                      >
                        <ArrowRight size={20} />
                      </button>
                    ) : (
                      <span className="w-10 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1 text-right pointer-events-none">
                      <h1 className="text-sm font-black text-white truncate drop-shadow">{title}</h1>
                      <p className="text-[10px] text-teal-300/95 font-bold truncate">{subtitle}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      className="pointer-events-auto w-10 h-10 shrink-0 rounded-full bg-black/45 border border-white/15 flex items-center justify-center text-white"
                      aria-label={muted ? 'صدا روشن' : 'بی‌صدا'}
                    >
                      {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
                    </button>
                    {canUpload && onUpload ? (
                      <button
                        type="button"
                        onClick={onUpload}
                        className="pointer-events-auto p-2.5 shrink-0 rounded-full bg-teal-600 text-white shadow-lg shadow-teal-600/30"
                        aria-label="آپلود نمایه"
                      >
                        <Plus size={18} />
                      </button>
                    ) : null}
                    {isActive ? (
                      <button
                        type="button"
                        onClick={() => void handleReport(item)}
                        className="pointer-events-auto w-10 h-10 shrink-0 rounded-full bg-black/45 border border-white/15 flex items-center justify-center text-white/80"
                        aria-label="گزارش"
                      >
                        <Flag size={16} />
                      </button>
                    ) : null}
                  </div>

                  {/* Left rail — like + share */}
                  {isActive ? (
                    <div className="absolute left-3 bottom-[calc(11.5rem+env(safe-area-inset-bottom,0px))] z-20 flex flex-col items-center gap-4 pointer-events-none">
                      <button
                        type="button"
                        disabled={likeBusy === item.id}
                        onClick={() => void handleLike(item)}
                        className="pointer-events-auto flex flex-col items-center gap-1"
                        aria-label={item.likedByMe ? 'حذف لایک' : 'لایک'}
                      >
                        <span
                          className={`w-11 h-11 rounded-full flex items-center justify-center border shadow-lg ${
                            item.likedByMe
                              ? 'bg-teal-500/30 border-teal-400/60 text-teal-300'
                              : 'bg-black/50 border-white/15 text-white'
                          }`}
                        >
                          <Heart size={22} fill={item.likedByMe ? 'currentColor' : 'none'} />
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleShare(item)}
                        className="pointer-events-auto flex flex-col items-center gap-1"
                        aria-label="اشتراک"
                      >
                        <span className="w-11 h-11 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white shadow-lg">
                          <Share2 size={20} />
                        </span>
                      </button>
                    </div>
                  ) : null}

                  <div className="absolute inset-x-0 bottom-0 px-3 pb-[calc(0.35rem+env(safe-area-inset-bottom,0px)+3px)] pt-16 bg-gradient-to-t from-black via-black/90 to-transparent z-10 pointer-events-none">
                    <div className="pointer-events-auto flex items-end gap-3 mb-2.5">
                      {artistLocked ? (
                        <div className="w-12 h-12 shrink-0 rounded-full overflow-hidden border-2 border-white/25 shadow-lg bg-[#282828]">
                          <UserAvatar profilePic={item.artistProfilePic} className="w-full h-full" iconClassName="w-1/2 h-1/2" />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenArtist(itemArtistKey)}
                          className="w-12 h-12 shrink-0 rounded-full overflow-hidden border-2 border-white/25 shadow-lg bg-[#282828] active:scale-95 transition-transform"
                          aria-label={`پروفایل ${item.artistDisplayName}`}
                        >
                          <UserAvatar profilePic={item.artistProfilePic} className="w-full h-full" iconClassName="w-1/2 h-1/2" />
                        </button>
                      )}

                      <div className="flex-1 min-w-0 text-right" dir="rtl">
                      {artistLocked ? (
                        <div className="text-right w-full block min-w-0">
                          <p className="text-xs font-bold text-teal-300 text-right w-full block min-w-0">
                            <span className="inline-flex items-center gap-1 max-w-full">
                              <span className="truncate">{item.artistDisplayName}</span>
                              {item.artistVerified ? <VerifiedBadge size={13} className="shrink-0" /> : null}
                            </span>
                          </p>
                          <p className="text-lg sm:text-xl font-black text-white mt-0.5 leading-snug truncate text-right w-full block">{item.title}</p>
                          {item.description ? (
                            <p className="text-xs text-slate-300 mt-1.5 line-clamp-2 leading-relaxed">{item.description}</p>
                          ) : null}
                          {/* viewCount and likeCount hidden per design */}
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="text-right w-full min-w-0 block"
                          dir="rtl"
                          onClick={() => onOpenArtist(itemArtistKey)}
                        >
                          <p className="text-xs font-bold text-teal-300 text-right w-full block min-w-0">
                            <span className="inline-flex items-center gap-1 max-w-full">
                              <span className="truncate">{item.artistDisplayName}</span>
                              {item.artistVerified ? <VerifiedBadge size={13} className="shrink-0" /> : null}
                            </span>
                          </p>
                          <p className="text-lg sm:text-xl font-black text-white mt-0.5 leading-snug truncate text-right w-full block">{item.title}</p>
                          {item.description ? (
                            <p className="text-xs text-slate-300 mt-1.5 line-clamp-2 leading-relaxed">{item.description}</p>
                          ) : null}
                          {/* viewCount and likeCount hidden per design */}
                        </button>
                      )}
                    </div>
                    </div>

                    {isActive ? (
                      <div className="pointer-events-auto space-y-2">
                        <NamayehProgressBar
                          videoRef={activeVideoRef}
                          active
                          fallbackDurationSec={item.durationSec}
                          className="pointer-events-auto"
                        />
                        <NamayehFloatingPlayer
                          track={{
                            path: item.linkedTrackPath,
                            title: item.linkedTrackTitle,
                            artist: item.linkedTrackArtist,
                          }}
                          discSpinning={!paused}
                          onArtistClick={item.linkedTrackArtist ? () => {
                            if (onOpenArtistByName) onOpenArtistByName(item.linkedTrackArtist);
                            else onOpenArtist(item.linkedTrackArtist);
                          } : undefined}
                          onDiscPlay={() =>
                            onStartLinkedTrack(
                              {
                                path: item.linkedTrackPath,
                                title: item.linkedTrackTitle,
                                artist: item.linkedTrackArtist,
                              },
                              { itemId: item.id, scrollIndex: index, artistUsername: itemArtistKey },
                            )
                          }
                          onOpenContext={() =>
                            onOpenLinkedContext({
                              itemId: item.id,
                              scrollIndex: index,
                              track: {
                                path: item.linkedTrackPath,
                                title: item.linkedTrackTitle,
                                artist: item.linkedTrackArtist,
                              },
                              artistUsername: itemArtistKey,
                            })
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                </section>
              );
            })}
            {loadingMore ? (
              <div className="h-24 flex items-center justify-center snap-start">
                <Loader2 className="animate-spin text-teal-400" size={28} />
              </div>
            ) : null}
          </div>
        </div>
      )}

      <ReportDialogModal
        open={Boolean(reportModalItem)}
        kind="namayeh"
        targetTitle={reportModalItem?.title}
        targetKindLabel="نمایه"
        onClose={() => setReportModalItem(null)}
        onSubmit={submitNamayehReport}
      />
    </div>
  );

  if (overlay) {
    return (
      <div className="fixed inset-0 z-[130] flex items-center justify-center bg-black/92 p-0 md:p-4" dir="rtl">
        {shell}
      </div>
    );
  }

  return shell;
}
