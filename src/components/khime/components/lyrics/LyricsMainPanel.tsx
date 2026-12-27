import React, { memo, useCallback } from 'react';
import { CloudDownload, FileText, Loader2, Pencil, PlusSquare, X } from 'lucide-react';
import { useLyricsPlaybackHighlight } from '../../../../hooks/useLyricsPlaybackHighlight';
import type { LyricsKind, LyricsSource } from '../../../../lib/lyricsApi';
import { APP_LOGO_URL, BRAND_NAME } from '../../../../lib/brand';

export type LyricsPanelTrack = {
  path: string;
  title?: string;
  titleEn?: string;
  name?: string;
  artist?: string | null;
};

export type LyricsMainPanelProps = {
  audioRef: React.RefObject<HTMLAudioElement | null>;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  programmaticScrollRef: React.MutableRefObject<boolean>;
  track: LyricsPanelTrack;
  currentTrackPath: string | undefined;
  lyricsKind: LyricsKind;
  lyricsSource: LyricsSource;
  lyricsText: string;
  lyricsSyncedLines: { time: number; text: string }[];
  lyricsLoading: boolean;
  isIndexing: boolean;
  lyricsAutoFollow: boolean;
  setLyricsAutoFollow: React.Dispatch<React.SetStateAction<boolean>>;
  user: { username?: string; isAdmin?: boolean } | null;
  onClose: () => void;
  onArtistClick: (artist?: string | null) => void;
  onIndexLyrics: () => void;
  onEdit: () => void;
  onSeekLine: (sec: number) => void;
};

function lyricBodyContainerClass(desktopLive: boolean) {
  return desktopLive
    ? 'pb-8 mx-auto w-full max-w-2xl md:max-w-3xl lg:max-w-4xl xl:max-w-5xl space-y-0.5 md:space-y-1.5 lg:space-y-2'
    : 'pb-8 mx-auto w-full max-w-2xl space-y-0.5';
}

function plainLineClass(desktopLive: boolean) {
  return `w-full text-center rounded-xl border border-transparent px-3 py-2.5 md:px-4 md:py-3 lg:px-5 lg:py-3.5 font-medium text-white/80 ${
    desktopLive
      ? 'text-base sm:text-lg md:text-xl lg:text-2xl md:rounded-2xl'
      : 'text-base sm:text-lg md:text-xl'
  }`;
}

const PlainLyricLines = memo(function PlainLyricLines({
  text,
  desktopLive,
}: {
  text: string;
  desktopLive: boolean;
}) {
  const lines = text.split(/\r?\n/);
  return (
    <div className={lyricBodyContainerClass(desktopLive)} dir="rtl">
      {lines.map((line, i) => (
        <div
          key={`plain-${i}`}
          dir="rtl"
          className={plainLineClass(desktopLive)}
          style={{ lineHeight: desktopLive ? 1.5 : 1.45, textAlign: 'center' }}
        >
          {line.trim() ? line : '\u00a0'}
        </div>
      ))}
    </div>
  );
});

const SyncLyricLine = memo(function SyncLyricLine({
  index,
  line,
  active,
  desktopLive,
  onSeek,
}: {
  index: number;
  line: { time: number; text: string };
  active: boolean;
  /** Wider, larger typography on md+ while this track is playing. */
  desktopLive: boolean;
  onSeek: (t: number) => void;
}) {
  const go = useCallback(() => onSeek(line.time), [line.time, onSeek]);
  return (
    <button
      id={`lyrics-line-${index}`}
      type="button"
      dir="rtl"
      onClick={go}
      className={`w-full text-center rounded-xl border border-transparent will-change-[opacity,transform] transition-[color,background-color,opacity,transform,border-color,padding] duration-700 ease-[cubic-bezier(0.33,1,0.32,1)] px-3 py-2.5 md:px-4 md:py-3 lg:px-5 lg:py-3.5 ${
        desktopLive ? 'md:rounded-2xl' : ''
      } ${
        active
          ? `text-white font-bold opacity-100 shadow-[0_0_24px_rgba(16,185,129,0.08)] bg-white/[0.08] border-white/10 ${
              desktopLive
                ? 'text-lg sm:text-xl md:text-2xl lg:text-[1.75rem] xl:text-3xl scale-[1.01] md:scale-[1.015] md:shadow-[0_0_32px_rgba(16,185,129,0.1)] md:tracking-tight'
                : 'text-lg sm:text-xl md:text-2xl scale-[1.012]'
            }`
          : `font-medium hover:text-white/65 hover:bg-white/[0.03] opacity-50 scale-100 ${
              desktopLive
                ? 'text-base sm:text-lg md:text-xl lg:text-2xl text-white/35 md:text-white/30'
                : 'text-base sm:text-lg md:text-xl text-white/40'
            }`
      }`}
      style={{ lineHeight: desktopLive ? 1.5 : 1.45 }}
    >
      {line.text}
    </button>
  );
});

/**
 * Full-screen (main-column) lyrics experience: toolbar, meta strip, synced or plain body.
 * Playback highlight + auto-scroll are isolated in `useLyricsPlaybackHighlight` to limit re-renders.
 */
export const LyricsMainPanel = memo(function LyricsMainPanel({
  audioRef,
  scrollRef,
  programmaticScrollRef,
  track,
  currentTrackPath,
  lyricsKind,
  lyricsSource,
  lyricsText,
  lyricsSyncedLines,
  lyricsLoading,
  isIndexing,
  lyricsAutoFollow,
  setLyricsAutoFollow,
  user,
  onClose,
  onArtistClick,
  onIndexLyrics,
  onEdit,
  onSeekLine,
}: LyricsMainPanelProps) {
  const matchPlaying = track.path === currentTrackPath;
  const syncedMode = lyricsKind === 'synced' && lyricsSyncedLines.length > 0;
  const highlightEnabled = matchPlaying && syncedMode;
  /** md+ layout boost while the open track is the one playing. */
  const desktopLive = matchPlaying;

  const activeLine = useLyricsPlaybackHighlight({
    audioRef,
    scrollRef,
    programmaticRef: programmaticScrollRef,
    lines: lyricsSyncedLines,
    matchPlaying: highlightEnabled,
    autoFollow: lyricsAutoFollow && highlightEnabled,
  });

  const seek = useCallback((t: number) => onSeekLine(t), [onSeekLine]);

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-gradient-to-b from-[#141414] to-[#0a0a0a]">
      <div className="shrink-0 flex items-center gap-2 px-3 sm:px-4 py-2.5 border-b border-white/10 bg-black/30">
        <button
          type="button"
          onClick={onClose}
          className="w-9 h-9 rounded-full flex items-center justify-center text-gray-300 hover:bg-white/10 hover:text-white shrink-0"
          aria-label="بستن شعر"
        >
          <X size={20} />
        </button>
        <div className="flex-1 min-w-0">
          <p className="text-[10px] md:text-[11px] uppercase tracking-[0.2em] font-black text-teal-400/90">متن شعر</p>
          <p
            className={`font-black text-white truncate ${
              desktopLive ? 'text-sm md:text-lg lg:text-xl' : 'text-sm'
            }`}
          >
            {track.title || track.name}
          </p>
          <button
            type="button"
            className="text-[11px] text-gray-400 truncate text-center inline-block max-w-full min-w-0 hover:text-white hover:underline"
            onClick={() => {
              const artistStr = String(track.artist || '');
              const firstArtist = artistStr.split(/[,&،]+/).map((s) => s.trim()).filter(Boolean)[0];
              onArtistClick(firstArtist || track.artist);
              onClose();
            }}
          >
            {track.artist || 'هنرمند ناشناس'}
          </button>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
          {syncedMode && matchPlaying ? (
            <button
              type="button"
              onClick={() => setLyricsAutoFollow((v) => !v)}
              className={`h-8 px-2.5 rounded-full text-[10px] font-black uppercase tracking-wide border transition-colors ${
                lyricsAutoFollow
                  ? 'bg-teal-500/20 border-teal-500/40 text-teal-200'
                  : 'bg-white/5 border-white/15 text-gray-300 hover:bg-white/10'
              }`}
            >
              {lyricsAutoFollow ? 'دنبال کردن' : 'دستی'}
            </button>
          ) : null}
          {user?.isAdmin && (
            <button
              type="button"
              disabled={isIndexing}
              onClick={onIndexLyrics}
              className="h-9 px-2.5 rounded-full flex items-center justify-center gap-1 bg-violet-500/15 text-violet-300 hover:bg-violet-500/25 border border-violet-500/30 text-[10px] font-black uppercase tracking-wide disabled:opacity-40"
              title="بررسی و دریافت لیریکس از LRCLIB"
            >
              {isIndexing ? <Loader2 size={14} className="animate-spin shrink-0" /> : <CloudDownload size={14} className="shrink-0" />}
              <span className="hidden sm:inline">بررسی لیریکس (LRCLIB)</span>
            </button>
          )}
          {user?.isAdmin && (
            <button
              type="button"
              onClick={onEdit}
              className="w-9 h-9 rounded-full flex items-center justify-center bg-white/5 text-teal-400 hover:bg-white/10 border border-white/10"
              title="ویرایش متن"
              aria-label="ویرایش متن"
            >
              <Pencil size={17} />
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 px-3 sm:px-4 py-1.5 border-b border-white/5 bg-black/20 text-[10px] text-gray-500 text-center">
        <span className="font-bold text-gray-400">منبع</span>{' '}
        <span className="text-gray-200">
          {lyricsSource === 'lrclib'
            ? 'LRCLIB'
            : lyricsSource === 'lyrics.ovh'
              ? 'lyrics.ovh'
              : lyricsSource === 'import'
                ? 'ایمپورت'
                : lyricsSource === 'manual'
                  ? 'دستی'
                  : lyricsText.trim()
                    ? '—'
                    : 'هیچ‌کدام'}
        </span>
        <span className="mx-2 text-gray-600">·</span>
        <span className="font-bold text-gray-400">نوع</span>{' '}
        <span className={lyricsKind === 'synced' ? 'text-teal-300 font-bold' : 'text-gray-200'}>
          {lyricsKind === 'synced' ? 'همگام‌شده (Synced)' : 'ساده'}
        </span>
      </div>
      <div
        ref={scrollRef}
        dir="rtl"
        className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden custom-scrollbar w-full [contain:content] text-center py-4 sm:px-8 ${
          desktopLive
            ? 'px-5 sm:px-8 md:px-12 lg:px-16 md:py-6 lg:py-8'
            : 'px-4 max-w-2xl mx-auto'
        }`}
        onScroll={() => {
          if (programmaticScrollRef.current) return;
          setLyricsAutoFollow(false);
        }}
      >
        {lyricsLoading ? (
          <div className="flex flex-col items-center justify-center py-24 gap-4">
            <img
              src={APP_LOGO_URL}
              alt={BRAND_NAME}
              width={56}
              height={56}
              className="w-14 h-14 rounded-xl object-cover opacity-90 ring-1 ring-white/10"
              decoding="async"
            />
            <Loader2 className="animate-spin text-teal-500" size={28} />
            <p className="text-[11px] font-mono text-gray-500 uppercase tracking-widest">در حال بارگذاری متن شعر...</p>
          </div>
        ) : syncedMode ? (
          <div className={lyricBodyContainerClass(desktopLive)}>
            {!matchPlaying ? (
              <p className="text-center text-[11px] md:text-xs text-amber-200/90 mb-4 px-2">
                این نوا را پخش کنید تا هایلایت زنده و حالت دنبال کردن فعال شود.
              </p>
            ) : null}
            {lyricsSyncedLines.map((line, i) => (
              <SyncLyricLine
                key={`${line.time}-${i}`}
                index={i}
                line={line}
                active={i === activeLine && matchPlaying}
                desktopLive={desktopLive}
                onSeek={seek}
              />
            ))}
          </div>
        ) : lyricsText.trim() ? (
          <PlainLyricLines text={lyricsText} desktopLive={desktopLive} />
        ) : (
          <div className="text-center py-20">
            <FileText size={40} className="mx-auto text-teal-500/30 mb-4" />
            <h3 className="text-lg font-black text-white mb-2">هنوز متن شعری وجود ندارد</h3>
            <p className="text-xs text-gray-500 max-w-sm mx-auto mb-6 px-2">
              از وب همگام‌سازی کنید یا به صورت دستی اضافه کنید. تا زمانی که متن شعر جدید پیدا نشود، چیزی حذف نمی‌شود.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {user?.isAdmin && (
                <button
                  type="button"
                  disabled={isIndexing}
                  onClick={onIndexLyrics}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-violet-500 text-white text-xs font-black hover:bg-violet-400 disabled:opacity-40"
                >
                  {isIndexing ? <Loader2 size={14} className="animate-spin" /> : <CloudDownload size={14} />}
                  بررسی لیریکس (LRCLIB)
                </button>
              )}
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-white/15 bg-white/5 text-xs font-black text-white hover:bg-white/10"
              >
                <PlusSquare size={14} /> افزودن دستی
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
