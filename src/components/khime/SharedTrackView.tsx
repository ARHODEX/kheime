import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  FileText,
  Flag,
  Heart,
  ListMusic,
  Music,
  Pause,
  Play,
  Share2,
  User as UserIcon,
} from 'lucide-react';
import type { Track } from '../../features/khime/types';
import { buildLyricsSeoSlug, buildTrackSeoSlug } from '../../shared/seoSlug';
import { formatTime } from '../../features/khime/utils/format';
import { PlayerSeekBar } from './components/player/PlayerSeekBar';
import { trackAnalyticsEvent } from '../../lib/analyticsClient';

export type ResolvedArtistCredit = {
  name: string;
  username: string | null;
  stageName: string | null;
  verified?: boolean;
  profilePic?: string | null;
};

export type SharedTrackData = {
  track: Track & { lyricsSlug?: string; seoDescription?: string };
  slug: string;
  artistUsername?: string | null;
  artistStageName?: string | null;
  artistsMeta?: ResolvedArtistCredit[];
  lyricsSnippet?: string | null;
  lyricsText?: string | null;
  hasLyrics?: boolean;
  relatedTracks?: Array<Track & { slug?: string }>;
};

type Props = {
  data: SharedTrackData;
  currentTrack: Track | null;
  isPlaying: boolean;
  isLiked: boolean;
  isLoggedIn: boolean;
  onBackHome: () => void;
  onOpenAuth: () => void;
  onPlayTrack: (track: Track, queue?: Track[]) => void;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  onToggleLike: (track: Track) => void;
  onShare: (track: Track) => void;
  onReportTrack: (track: Track) => void;
  onOpenArtistUsername: (username: string) => void;
  onOpenArtistByName: (name: string) => void;
  onOpenRelatedTrack: (track: Track & { slug?: string }) => void;
};

export function SharedTrackView({
  data,
  currentTrack,
  isPlaying,
  isLiked,
  isLoggedIn,
  onBackHome,
  onOpenAuth,
  onPlayTrack,
  onTogglePlay,
  onSeek,
  onToggleLike,
  onShare,
  onReportTrack,
  onOpenArtistUsername,
  onOpenArtistByName,
  onOpenRelatedTrack,
}: Props) {
  const { track } = data;
  const [coverBroken, setCoverBroken] = useState(false);
  const [lyricsExpanded, setLyricsExpanded] = useState(false);

  useEffect(() => {
    setCoverBroken(false);
    setLyricsExpanded(false);
    if (data.hasLyrics && track.path) {
      trackAnalyticsEvent({
        event: 'lyrics_viewed',
        entityId: track.path,
        entityTitle: track.title || track.name,
        artist: track.artist,
      });
    }
  }, [track.path, data.hasLyrics, track.title, track.name, track.artist]);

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
  const lyricsLines = (data.lyricsText || '').split('\n');
  const isLongLyrics = lyricsLines.length > 14;
  const displayedLyrics =
    lyricsExpanded || !isLongLyrics
      ? data.lyricsText || ''
      : lyricsLines.slice(0, 14).join('\n');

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

      <div className="relative z-10 max-w-5xl mx-auto px-4 sm:px-8 pt-5 sm:pt-8 space-y-8">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 rounded-xl bg-white/8 hover:bg-white/14 border border-white/10 px-4 py-2.5 text-xs sm:text-sm font-bold text-gray-100 transition-colors min-h-[44px]"
          >
            <ArrowRight size={16} />
            <span>بازگشت به خانه</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onReportTrack(track)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 px-3.5 py-2.5 text-xs font-bold text-gray-300 hover:text-amber-300 transition-colors min-h-[44px]"
              title="گزارش خطا در نوا"
            >
              <Flag size={14} />
              <span>گزارش</span>
            </button>

            {!isLoggedIn ? (
              <button
                type="button"
                onClick={onOpenAuth}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-500 hover:bg-teal-400 px-4 py-2.5 text-xs sm:text-sm font-black text-black transition-colors min-h-[44px]"
              >
                <UserIcon size={15} />
                <span>ورود / ثبت‌نام</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Accessible Breadcrumb */}
        <nav aria-label="مسیر صفحه" className="flex flex-wrap items-center gap-1.5 text-[11px] text-gray-400">
          <button
            type="button"
            onClick={onBackHome}
            className="hover:text-teal-300 transition-colors"
          >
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
                className="hover:text-teal-300 transition-colors"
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

        {/* Main Hero Player Card */}
        <section className="rounded-3xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/92 backdrop-blur-xl p-5 sm:p-8 shadow-2xl">
          <div className="flex flex-col md:flex-row items-center md:items-stretch gap-6 sm:gap-8">
            {/* Crisp Artwork */}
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

            {/* Metadata + Player Controls */}
            <div className="flex-1 min-w-0 flex flex-col justify-between text-center md:text-right">
              <div className="space-y-3">
                <p className="text-[11px] font-black tracking-wider text-teal-300">
                  نوای اشتراک‌گذاری‌شده
                </p>

                <h1 className="text-2xl sm:text-4xl font-black text-white leading-tight break-words">
                  {track.title || track.name}
                </h1>

                {/* Clickable Multi-Artist Credits */}
                <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-2 gap-y-1 text-sm sm:text-base font-bold">
                  {artistCredits.length > 0 ? (
                    artistCredits.map((credit, idx) => (
                      <React.Fragment key={`${credit.name}-${idx}`}>
                        {idx > 0 ? <span className="text-gray-600">·</span> : null}
                        <button
                          type="button"
                          onClick={() => {
                            if (credit.username) {
                              onOpenArtistUsername(credit.username);
                            } else {
                              onOpenArtistByName(credit.name);
                            }
                          }}
                          className="inline-flex items-center gap-1 text-teal-300 hover:text-teal-200 hover:underline underline-offset-4 transition-colors"
                        >
                          <span>{credit.stageName || credit.name}</span>
                          {credit.verified ? (
                            <BadgeCheck size={15} className="text-teal-400 shrink-0" />
                          ) : null}
                        </button>
                      </React.Fragment>
                    ))
                  ) : (
                    <span className="text-gray-400">مداح ناشناس</span>
                  )}
                </div>

                {/* Metadata row separated by dots (zero pills) */}
                {(track.album || genres.length > 0 || track.duration) ? (
                  <div className="flex flex-wrap items-center justify-center md:justify-start gap-x-2.5 gap-y-1 text-xs text-gray-400">
                    {track.album ? (
                      <span>
                        آلبوم: <strong className="text-gray-200 font-bold">{track.album}</strong>
                      </span>
                    ) : null}
                    {track.album && genres.length > 0 ? <span className="text-gray-600">·</span> : null}
                    {genres.length > 0 ? (
                      <span className="text-gray-300">{genres.join('، ')}</span>
                    ) : null}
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

              {/* Interactive Audio Bar + Buttons */}
              <div className="mt-6 space-y-4">
                <div className="rounded-2xl bg-black/35 border border-white/8 p-3.5 space-y-3">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (isCurrentActive) {
                          onTogglePlay();
                        } else {
                          onPlayTrack(track, related);
                        }
                      }}
                      className="w-12 h-12 rounded-xl bg-teal-500 hover:bg-teal-400 text-black flex items-center justify-center shadow-lg transition-transform active:scale-95 shrink-0"
                      aria-label={isCurrentActive && isPlaying ? 'توقف پخش' : 'پخش نوا'}
                    >
                      {isCurrentActive && isPlaying ? (
                        <Pause size={22} fill="black" />
                      ) : (
                        <Play size={22} fill="black" className="mr-0.5" />
                      )}
                    </button>

                    <div className="flex-1 min-w-0">
                      {isCurrentActive ? (
                        <PlayerSeekBar variant="desktop" onSeek={onSeek} />
                      ) : (
                        <button
                          type="button"
                          onClick={() => onPlayTrack(track, related)}
                          className="w-full text-right group"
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
                    className={`inline-flex items-center gap-2 rounded-xl border font-bold text-xs sm:text-sm px-4 py-2.5 transition-colors min-h-[44px] ${
                      isLiked
                        ? 'bg-teal-500/15 border-teal-400/40 text-teal-200'
                        : 'bg-white/6 hover:bg-white/12 border-white/10 text-white'
                    }`}
                  >
                    <Heart
                      size={16}
                      className={isLiked ? 'text-teal-400 fill-teal-400' : 'text-gray-300'}
                    />
                    <span>{isLiked ? 'پسندیده شده' : 'پسندیدن'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onShare(track)}
                    className="inline-flex items-center gap-2 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-white font-bold text-xs sm:text-sm px-4 py-2.5 transition-colors min-h-[44px]"
                  >
                    <Share2 size={16} />
                    <span>اشتراک‌گذاری</span>
                  </button>

                  {data.hasLyrics ? (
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

        {/* Full Inline Lyrics Viewer */}
        {data.lyricsText ? (
          <section className="rounded-3xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/90 p-5 sm:p-7 space-y-4">
            <div className="flex items-center justify-between gap-3 border-b border-white/8 pb-3">
              <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                <FileText size={18} className="text-teal-400" />
                متن نوا
              </h2>
              <a
                href={`/lyrics/${encodeURIComponent(lyricsSlug)}`}
                className="text-xs font-bold text-teal-300 hover:text-teal-200 hover:underline underline-offset-4"
              >
                نسخه قابل چاپ و ایندکس
              </a>
            </div>
            <div className="text-sm sm:text-base text-gray-200 leading-8 whitespace-pre-wrap break-words font-normal">
              {displayedLyrics}
            </div>
            {isLongLyrics ? (
              <button
                type="button"
                onClick={() => setLyricsExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-black text-teal-300 hover:text-teal-200 pt-1 min-h-[40px]"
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
          </section>
        ) : null}

        {/* Related Tracks Queue */}
        {related.length > 0 ? (
          <section className="rounded-3xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/90 p-5 sm:p-7 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                <ListMusic size={18} className="text-teal-400" />
                نواهای مرتبط
              </h2>
              <span className="text-xs text-gray-400 tabular-nums">
                {related.length.toLocaleString('fa-IR')} قطعه
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {related.map((rt) => {
                const rtPlaying = currentTrack?.path === rt.path && isPlaying;
                const rtArtist =
                  Array.isArray(rt.artists) && rt.artists.length > 0
                    ? rt.artists.join('، ')
                    : rt.artist || 'مداح ناشناس';
                const targetSlug = rt.slug || buildTrackSeoSlug(rt);
                return (
                  <div
                    key={rt.path}
                    className={`group flex items-center gap-3 p-2.5 rounded-2xl border transition-colors ${
                      rtPlaying
                        ? 'bg-teal-500/12 border-teal-500/35'
                        : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/6'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onPlayTrack(rt, related)}
                      className="relative w-12 h-12 rounded-xl overflow-hidden bg-black/50 shrink-0 flex items-center justify-center border border-white/10"
                      aria-label={`پخش ${rt.title || rt.name}`}
                    >
                      <img
                        src={`/api/cover?file=${encodeURIComponent(rt.path)}`}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                      <span
                        className={`absolute inset-0 flex items-center justify-center transition-opacity ${
                          rtPlaying ? 'bg-black/60 opacity-100' : 'bg-black/50 opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {rtPlaying ? (
                          <Pause size={18} className="text-teal-300" />
                        ) : (
                          <Play size={18} className="text-white" />
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenRelatedTrack({ ...rt, slug: targetSlug })}
                      className="flex-1 min-w-0 text-right py-1"
                    >
                      <p className="text-sm font-bold text-white truncate group-hover:text-teal-300 transition-colors">
                        {rt.title || rt.name}
                      </p>
                      <p className="text-xs text-gray-400 truncate mt-0.5">{rtArtist}</p>
                    </button>

                    {rt.duration ? (
                      <span className="text-[11px] font-mono text-gray-500 tabular-nums shrink-0 pl-1" dir="ltr">
                        {formatTime(rt.duration)}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
