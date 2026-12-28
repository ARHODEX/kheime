import React, { useEffect, useState } from 'react';
import { UnifiedGenreCard } from './components/discovery/UnifiedGenreCard';
import { UnifiedPlaylistCard } from './components/discovery/UnifiedPlaylistCard';
import {
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  FileText,
  Flag,
  Heart,
  Image as ImageIcon,
  ListMusic,
  MessageSquare,
  Music,
  Pause,
  Play,
  Share2,
  SkipBack,
  SkipForward,
  User as UserIcon,
} from 'lucide-react';
import type { Track } from '../../features/khime/types';
import { buildLyricsSeoSlug, buildTrackSeoSlug } from '../../shared/seoSlug';
import { formatTime } from '../../features/khime/utils/format';
import { PlayerSeekBar } from './components/player/PlayerSeekBar';
import { UnifiedTrackRow } from './components/tracks/UnifiedTrackRow';
import { CoverMosaic } from '../../features/khime/components/tracks/CoverMosaic';
import { trackAnalyticsEvent } from '../../lib/analyticsClient';
import { SyncedLyricsView } from './components/lyrics/SyncedLyricsView';
import { LyricsBadge } from './components/tracks/LyricsBadge';

export type ResolvedArtistCredit = {
  name: string;
  username: string | null;
  stageName: string | null;
  verified?: boolean;
  profilePic?: string | null;
};

export type SharedGenreSummary = {
  name: string;
  trackCount: number;
};

export type SharedPlaylistSummary = {
  id: string;
  name: string;
  description?: string;
  coverPath?: string | null;
  coverMosaic?: string[];
  trackCount: number;
  kind?: string;
  genre?: string;
};

export type SharedTrackData = {
  track: Track & { lyricsSlug?: string; seoDescription?: string };
  slug: string;
  artistUsername?: string | null;
  artistStageName?: string | null;
  artistsMeta?: ResolvedArtistCredit[];
  lyricsSnippet?: string | null;
  lyricsText?: string | null;
  lyricsKind?: 'synced' | 'plain' | null;
  syncedLines?: { time: number; text: string }[] | null;
  hasLyrics?: boolean;
  relatedTracks?: Array<Track & { slug?: string }>;
  latestTracks?: Array<Track & { slug?: string }>;
  genres?: SharedGenreSummary[];
  curatedPlaylists?: SharedPlaylistSummary[];
};

type Props = {
  data: SharedTrackData;
  currentTrack: Track | null;
  audioRef?: React.RefObject<HTMLAudioElement | null> | null;
  isPlaying: boolean;
  isBuffering?: boolean;
  isLiked: boolean;
  likedPaths?: Set<string>;
  isLoggedIn: boolean;
  onBackHome: () => void;
  onOpenAuth: () => void;
  onPlayTrack: (track: Track, queue?: Track[]) => void;
  onTogglePlay: () => void;
  onNextTrack?: () => void;
  onPrevTrack?: () => void;
  onSeek: (time: number) => void;
  onToggleLike: (track: Track) => void;
  onAddToQueue?: (track: Track) => void;
  onShare: (track: Track) => void;
  onCreateStory?: (track: Track) => void;
  onReportTrack: (track: Track) => void;
  onOpenFeedback?: () => void;
  onOpenArtistUsername: (username: string) => void;
  onOpenArtistByName: (name: string) => void;
  onOpenRelatedTrack: (track: Track & { slug?: string }) => void;
  onOpenGenre?: (genreName: string) => void;
  onOpenPlaylist?: (playlist: SharedPlaylistSummary) => void;
};

export function SharedTrackView({
  data,
  currentTrack,
  audioRef,
  isPlaying,
  isBuffering = false,
  isLiked,
  likedPaths,
  isLoggedIn,
  onBackHome,
  onOpenAuth,
  onPlayTrack,
  onTogglePlay,
  onNextTrack,
  onPrevTrack,
  onSeek,
  onToggleLike,
  onAddToQueue,
  onShare,
  onCreateStory,
  onReportTrack,
  onOpenFeedback,
  onOpenArtistUsername,
  onOpenArtistByName,
  onOpenRelatedTrack,
  onOpenGenre,
  onOpenPlaylist,
}: Props) {
  const { track } = data;
  const [coverBroken, setCoverBroken] = useState(false);
  const [lyricsExpanded, setLyricsExpanded] = useState(false);

  const realLyricsText = String(data.lyricsText || '').trim();
  const syncedLines = Array.isArray(data.syncedLines) ? data.syncedLines : [];
  const isSyncedLyrics = (data.lyricsKind === 'synced' || syncedLines.length > 0) && syncedLines.length > 0;
  const hasRealLyrics = isSyncedLyrics || realLyricsText.length > 0;

  useEffect(() => {
    setCoverBroken(false);
    setLyricsExpanded(false);
    if (hasRealLyrics && track.path) {
      trackAnalyticsEvent({
        event: 'lyrics_viewed',
        entityId: track.path,
        entityTitle: track.title || track.name,
        artist: track.artist,
      });
    }
  }, [track.path, hasRealLyrics, track.title, track.name, track.artist]);

  const isCurrentActive = currentTrack?.path === track.path;
  const coverUrl = `/api/cover?file=${encodeURIComponent(track.path)}${(track as { coverBust?: number }).coverBust ? `&t=${(track as { coverBust?: number }).coverBust}` : ''}`;

  const artistCredits: ResolvedArtistCredit[] =
    Array.isArray(data.artistsMeta) && data.artistsMeta.length > 0
      ? data.artistsMeta
      : (() => {
          const list = Array.isArray(track.artists) && track.artists.length > 0
            ? track.artists
            : track.artist
              ? track.artist.split(/[،,]+/).map((s) => s.trim()).filter(Boolean)
              : [];
          return list.map((name, idx) => ({
            name,
            username: idx === 0 ? data.artistUsername || null : null,
            stageName: idx === 0 ? data.artistStageName || name : name,
            verified: false,
            profilePic: null,
          }));
        })();

  const genres = Array.isArray(track.genres) ? track.genres.filter(Boolean) : [];
  const lyricsSlug = track.lyricsSlug || buildLyricsSeoSlug(track);
  const related = Array.isArray(data.relatedTracks) ? data.relatedTracks : [];
  const latest = Array.isArray(data.latestTracks) ? data.latestTracks : [];
  const browseGenres = Array.isArray(data.genres) ? data.genres : [];
  const curatedPlaylists = Array.isArray(data.curatedPlaylists) ? data.curatedPlaylists : [];

  const lyricsLines = hasRealLyrics ? realLyricsText.split('\n') : [];
  const isLongLyrics = lyricsLines.length > 14;
  const displayedLyrics =
    lyricsExpanded || !isLongLyrics
      ? realLyricsText
      : lyricsLines.slice(0, 14).join('\n');

  const fullHeroQueue: Track[] = [track, ...related];

  return (
    <div className="relative flex-1 min-h-full overflow-x-hidden pb-36" dir="rtl">
      {/* Ambient Blurred Cover Backdrop */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[440px] overflow-hidden opacity-40">
        {!coverBroken ? (
          <img
            src={coverUrl}
            alt=""
            aria-hidden
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover scale-125 blur-3xl opacity-50"
            onError={() => setCoverBroken(true)}
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-b from-teal-900/35 via-[var(--kh-bg-elevated)] to-[var(--kh-bg-canvas)]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-[var(--kh-bg-canvas)]/85 to-[var(--kh-bg-canvas)]" />
      </div>

      <div className="relative z-10 max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 pt-6 sm:pt-8 space-y-9 sm:space-y-12">
        {/* Top Navigation Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 rounded-xl bg-white/8 hover:bg-white/14 border border-white/10 px-4 py-2.5 text-xs sm:text-sm font-bold text-gray-100 transition-colors min-h-[44px] cursor-pointer"
          >
            <ArrowRight size={16} />
            <span>بازگشت به خانه</span>
          </button>

          <div className="flex items-center gap-2">
            {onOpenFeedback ? (
              <button
                type="button"
                onClick={onOpenFeedback}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 px-3.5 py-2.5 text-xs font-bold text-gray-200 hover:text-teal-300 transition-colors min-h-[44px] cursor-pointer"
              >
                <MessageSquare size={14} />
                <span>ثبت بازخورد</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => onReportTrack(track)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 px-3.5 py-2.5 text-xs font-bold text-gray-200 hover:text-amber-300 transition-colors min-h-[44px] cursor-pointer"
              title="گزارش مشکل در نوا"
            >
              <Flag size={14} />
              <span>گزارش مشکل</span>
            </button>

            {!isLoggedIn ? (
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-500 hover:bg-teal-400 px-4 py-2.5 text-xs sm:text-sm font-black text-black transition-colors min-h-[44px] cursor-pointer"
              >
                <UserIcon size={15} />
                <span>ورود / ثبت‌نام</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Breadcrumb */}
        <nav aria-label="مسیر صفحه" className="flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
          <button type="button" onClick={onBackHome} className="hover:text-teal-300 transition-colors cursor-pointer">
            خیمه
          </button>
          <span className="text-gray-600">/</span>
          {artistCredits[0] ? (
            <>
              <button
                type="button"
                onClick={() => {
                  const first = artistCredits[0];
                  if (first.username) onOpenArtistUsername(first.username);
                  else onOpenArtistByName(first.name);
                }}
                className="hover:text-teal-300 transition-colors cursor-pointer"
              >
                {artistCredits[0].stageName || artistCredits[0].name}
              </button>
              <span className="text-gray-600">/</span>
            </>
          ) : null}
          <span className="text-gray-200 truncate max-w-[260px]" aria-current="page">
            {track.title || track.name}
          </span>
        </nav>

        {/* Main Hero Track Card */}
        <section className="rounded-3xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/92 backdrop-blur-xl p-5 sm:p-8 shadow-2xl">
          <div className="flex flex-col md:flex-row items-center md:items-stretch gap-6 sm:gap-8">
            <div className="w-56 h-56 sm:w-64 sm:h-64 rounded-2xl overflow-hidden bg-[var(--kh-bg-surface)] border border-[var(--kh-border-default)] shadow-[0_24px_60px_rgba(0,0,0,0.55)] shrink-0 aspect-square flex items-center justify-center">
              {!coverBroken ? (
                <img
                  src={coverUrl}
                  alt={track.title || track.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  onError={() => setCoverBroken(true)}
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center text-teal-400/70 bg-gradient-to-br from-teal-950/60 to-slate-900">
                  <Music size={56} />
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 flex flex-col justify-between text-center md:text-right">
              <div className="space-y-3">
                <p className="text-xs font-bold text-teal-300">نوای اشتراک‌گذاری‌شده</p>
                <h1 className="text-2xl sm:text-4xl font-black text-white leading-tight break-words">
                  {track.title || track.name}
                </h1>

                <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-2 gap-y-1 text-sm sm:text-base font-bold">
                  {artistCredits.length > 0 ? (
                    artistCredits.map((credit, idx) => (
                      <React.Fragment key={`${credit.name}-${idx}`}>
                        {idx > 0 ? <span className="text-gray-600">·</span> : null}
                        <button
                          type="button"
                          onClick={() => {
                            if (credit.username) onOpenArtistUsername(credit.username);
                            else onOpenArtistByName(credit.name);
                          }}
                          className="inline-flex items-center gap-1 text-teal-300 hover:text-teal-200 hover:underline underline-offset-4 transition-colors cursor-pointer"
                        >
                          <span>{credit.stageName || credit.name}</span>
                          {credit.verified ? <BadgeCheck size={15} className="text-teal-400 shrink-0" /> : null}
                        </button>
                      </React.Fragment>
                    ))
                  ) : (
                    <span className="text-gray-400">مداح ناشناس</span>
                  )}
                </div>

                {(track.album || genres.length > 0 || track.duration) ? (
                  <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-2.5 gap-y-1 text-xs text-gray-400">
                    {track.album ? (
                      <span>
                        آلبوم: <strong className="text-gray-200 font-bold">{track.album}</strong>
                      </span>
                    ) : null}
                    {track.album && genres.length > 0 ? <span className="text-gray-600">·</span> : null}
                    {genres.length > 0 ? <span className="text-gray-300">{genres.join('، ')}</span> : null}
                    {(track.album || genres.length > 0) && track.duration ? (
                      <span className="text-gray-600">·</span>
                    ) : null}
                    {track.duration ? (
                      <span className="tabular-nums font-mono" dir="ltr">
                        {formatTime(track.duration)}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="mt-6 space-y-4">
                <div className="rounded-2xl bg-black/35 border border-white/8 p-3.5 space-y-3">
                  <div className="flex items-center gap-2 sm:gap-3">
                    {onPrevTrack ? (
                      <button
                        type="button"
                        onClick={onPrevTrack}
                        aria-label="نوای قبلی"
                        className="w-10 h-10 rounded-xl bg-white/8 hover:bg-white/15 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                      >
                        <SkipForward size={17} />
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => {
                        if (isCurrentActive) onTogglePlay();
                        else onPlayTrack(track, fullHeroQueue);
                      }}
                      className="w-12 h-12 rounded-xl bg-teal-500 hover:bg-teal-400 text-black flex items-center justify-center shadow-lg transition-transform active:scale-95 shrink-0 cursor-pointer"
                      aria-label={isCurrentActive && isPlaying ? 'توقف پخش' : 'پخش نوا'}
                    >
                      {isCurrentActive && isPlaying ? (
                        <Pause size={22} fill="black" />
                      ) : (
                        <Play size={22} fill="black" className="mr-0.5" />
                      )}
                    </button>

                    {onNextTrack ? (
                      <button
                        type="button"
                        onClick={onNextTrack}
                        aria-label="نوای بعدی"
                        className="w-10 h-10 rounded-xl bg-white/8 hover:bg-white/15 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                      >
                        <SkipBack size={17} />
                      </button>
                    ) : null}

                    <div className="flex-1 min-w-0">
                      {isCurrentActive ? (
                        <PlayerSeekBar variant="desktop" onSeek={onSeek} />
                      ) : (
                        <button
                          type="button"
                          onClick={() => onPlayTrack(track, fullHeroQueue)}
                          className="w-full text-right group cursor-pointer"
                        >
                          <div className="flex items-center justify-between text-xs text-gray-300 mb-1.5">
                            <span className="font-bold group-hover:text-teal-300 transition-colors">
                              برای شروع پخش کلیک کنید
                            </span>
                            {track.duration ? (
                              <span className="tabular-nums font-mono text-gray-400" dir="ltr">
                                0:00 / {formatTime(track.duration)}
                              </span>
                            ) : null}
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                            <div className="h-full w-0 bg-teal-500" />
                          </div>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-center md:justify-start gap-2.5">
                  <button
                    type="button"
                    onClick={() => onToggleLike(track)}
                    className={`inline-flex items-center gap-2 rounded-xl border font-bold text-xs sm:text-sm px-4 py-2.5 transition-colors min-h-[44px] cursor-pointer ${
                      isLiked
                        ? 'bg-teal-500/15 border-teal-400/40 text-teal-200'
                        : 'bg-white/6 hover:bg-white/12 border-white/10 text-white'
                    }`}
                  >
                    <Heart size={16} className={isLiked ? 'text-teal-400 fill-teal-400' : 'text-gray-300'} />
                    <span>{isLiked ? 'پسندیده شده' : 'پسندیدن'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onShare(track)}
                    className="inline-flex items-center gap-2 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-white font-bold text-xs sm:text-sm px-4 py-2.5 transition-colors min-h-[44px] cursor-pointer"
                  >
                    <Share2 size={16} />
                    <span>اشتراک‌گذاری</span>
                  </button>

                  {onCreateStory ? (
                    <button
                      type="button"
                      onClick={() => onCreateStory(track)}
                      className="inline-flex items-center gap-2 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/35 text-teal-200 font-bold text-xs sm:text-sm px-4 py-2.5 transition-colors min-h-[44px] cursor-pointer"
                    >
                      <ImageIcon size={16} />
                      <span>کارت استوری اینستاگرام</span>
                    </button>
                  ) : null}

                  {hasRealLyrics ? (
                    <a
                      href={`/lyrics/${encodeURIComponent(lyricsSlug)}`}
                      className="inline-flex items-center gap-2 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-gray-200 font-bold text-xs sm:text-sm px-4 py-2.5 transition-colors min-h-[44px]"
                    >
                      <FileText size={16} />
                      <span>صفحه اختصاصی متن نوا</span>
                    </a>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Strict Conditional Lyrics Viewer — Synced live with playback when timestamped */}
        {hasRealLyrics ? (
          <section className="rounded-3xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/90 p-5 sm:p-7 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-white/8 pb-3">
              <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                <FileText size={18} className="text-teal-400" />
                <span>متن نوا</span>
                <LyricsBadge kind={isSyncedLyrics ? 'synced' : 'plain'} />
              </h2>
              <a
                href={`/lyrics/${encodeURIComponent(lyricsSlug)}`}
                className="text-xs font-bold text-teal-300 hover:text-teal-200 hover:underline underline-offset-4"
              >
                نسخه قابل چاپ و ایندکس
              </a>
            </div>
            {isSyncedLyrics ? (
              <SyncedLyricsView
                audioRef={audioRef}
                kind="synced"
                text={realLyricsText}
                syncedLines={syncedLines}
                matchPlaying={isCurrentActive}
                variant="inline"
                onSeekLine={(sec) => {
                  if (!isCurrentActive) onPlayTrack(track, fullHeroQueue);
                  onSeek(sec);
                }}
              />
            ) : (
              <>
                <div className="text-sm sm:text-base text-gray-200 leading-8 whitespace-pre-wrap break-words font-normal">
                  {displayedLyrics}
                </div>
                {isLongLyrics ? (
                  <button
                    type="button"
                    onClick={() => setLyricsExpanded((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-black text-teal-300 hover:text-teal-200 pt-1 min-h-[40px] cursor-pointer"
                  >
                    {lyricsExpanded ? (
                      <>
                        <ChevronUp size={15} />
                        <span>نمایش کمتر</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown size={15} />
                        <span>مشاهده کامل متن ({lyricsLines.length.toLocaleString('fa-IR')} خط)</span>
                      </>
                    )}
                  </button>
                ) : null}
              </>
            )}
          </section>
        ) : null}

        {/* 1. Related Tracks */}
        {related.length > 0 ? (
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg sm:text-xl font-black text-white flex items-center gap-2">
                <ListMusic size={18} className="text-teal-400" />
                مرتبط‌ترین نواها
              </h2>
              <span className="text-xs text-gray-400 tabular-nums">
                {related.length.toLocaleString('fa-IR')} قطعه
              </span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2.5 sm:gap-3">
              {related.map((rt, idx) => (
                <UnifiedTrackRow
                  key={rt.path}
                  track={rt}
                  index={idx}
                  variant="card"
                  isCurrent={currentTrack?.path === rt.path}
                  isPlaying={isPlaying}
                  isBuffering={isBuffering}
                  isLiked={likedPaths?.has(rt.path)}
                  onPlay={() => onPlayTrack(rt, related)}
                  onOpenTitle={() => onOpenRelatedTrack({ ...rt, slug: rt.slug || buildTrackSeoSlug(rt) })}
                  onOpenArtist={onOpenArtistByName}
                  onToggleLike={() => onToggleLike(rt)}
                  onAddToQueue={onAddToQueue ? () => onAddToQueue(rt) : undefined}
                  onShare={() => onShare(rt)}
                />
              ))}
            </div>
          </section>
        ) : null}

        {/* 2. Latest Releases */}
        {latest.length > 0 ? (
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg sm:text-xl font-black text-white flex items-center gap-2">
                <Clock size={18} className="text-teal-400" />
                جدیدترین‌ها
              </h2>
              <span className="text-xs text-gray-400 tabular-nums">
                {latest.length.toLocaleString('fa-IR')} قطعه
              </span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2.5 sm:gap-3">
              {latest.map((lt, idx) => (
                <UnifiedTrackRow
                  key={lt.path}
                  track={lt}
                  index={idx}
                  variant="card"
                  isCurrent={currentTrack?.path === lt.path}
                  isPlaying={isPlaying}
                  isBuffering={isBuffering}
                  isLiked={likedPaths?.has(lt.path)}
                  onPlay={() => onPlayTrack(lt, latest)}
                  onOpenTitle={() => onOpenRelatedTrack({ ...lt, slug: lt.slug || buildTrackSeoSlug(lt) })}
                  onOpenArtist={onOpenArtistByName}
                  onToggleLike={() => onToggleLike(lt)}
                  onAddToQueue={onAddToQueue ? () => onAddToQueue(lt) : undefined}
                  onShare={() => onShare(lt)}
                />
              ))}
            </div>
          </section>
        ) : null}

        {/* 3. Genres */}
        {browseGenres.length > 0 ? (
          <section className="space-y-4">
            <h2 className="text-lg sm:text-xl font-black text-white flex items-center gap-2">
              <Compass size={18} className="text-teal-400" />
              سبک‌ها
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
              {browseGenres.map((g) => (
                <UnifiedGenreCard
                  key={g.name}
                  name={g.name}
                  count={g.trackCount}
                  compact
                  onClick={() => onOpenGenre?.(g.name)}
                />
              ))}
            </div>
          </section>
        ) : null}

        {/* 4. Curated / Seasonal Playlists */}
        {curatedPlaylists.length > 0 ? (
          <section className="space-y-4">
            <h2 className="text-lg sm:text-xl font-black text-white">گلچین‌های مناسبتی و پلی‌لیست‌ها</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 sm:gap-4">
              {curatedPlaylists.map((pl) => (
                <UnifiedPlaylistCard
                  key={pl.id}
                  title={pl.name}
                  subtitle={`${pl.trackCount.toLocaleString('fa-IR')} نوا`}
                  onClick={() => onOpenPlaylist?.(pl)}
                  media={
                    <CoverMosaic
                      paths={pl.coverMosaic}
                      fallbackCover={pl.coverPath ? `/api/cover?file=${encodeURIComponent(pl.coverPath)}` : null}
                    />
                  }
                />
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
