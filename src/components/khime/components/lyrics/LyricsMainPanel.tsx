import React, { memo, useEffect, useState } from 'react';
import {
  CloudDownload,
  FileText,
  Loader2,
  Music,
  Pencil,
  PlusSquare,
  X,
} from 'lucide-react';
import type { LyricsKind, LyricsSource } from '../../../../lib/lyricsApi';
import { APP_LOGO_URL, BRAND_NAME } from '../../../../lib/brand';
import {
  DEFAULT_COVER_PALETTE,
  extractCoverAccentColor,
  type CoverColorPalette,
} from '../../../../lib/extractCoverColor';
import { LyricsBadge } from '../tracks/LyricsBadge';
import { SyncedLyricsView } from './SyncedLyricsView';
import { LyricsShimmerSkeleton } from '../../../ui/Skeleton';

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

function sourceLabelFa(source: LyricsSource, hasContent: boolean): string {
  if (source === 'gemini_ai') return 'هوش مصنوعی (Gemini)';
  if (source === 'lrclib') return 'LRCLIB';
  if (source === 'lyrics.ovh') return 'lyrics.ovh';
  if (source === 'import') return 'ایمپورت';
  if (source === 'manual') return 'دستی';
  return hasContent ? 'ثبت‌شده' : 'هیچ‌کدام';
}

/**
 * Full-screen (main-column) lyrics experience with adaptive cover-art backdrop,
 * editorial typography, live auto-scrolling synced lyrics, and admin LRCLIB controls.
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
  const hasContent = syncedMode || Boolean(lyricsText.trim());
  const coverUrl = `/api/cover?file=${encodeURIComponent(track.path)}`;

  const [palette, setPalette] = useState<CoverColorPalette>(DEFAULT_COVER_PALETTE);
  const [coverBroken, setCoverBroken] = useState(false);

  useEffect(() => {
    setCoverBroken(false);
    let active = true;
    void extractCoverAccentColor(coverUrl).then((res) => {
      if (active) setPalette(res);
    });
    return () => {
      active = false;
    };
  }, [coverUrl]);

  return (
    <div
      dir="rtl"
      className="relative flex flex-col flex-1 min-h-0 overflow-hidden bg-[#070a0a] text-white"
    >
      {/* Adaptive Cover-Art Ambient Backdrop */}
      <div
        className="pointer-events-none absolute inset-0 transition-all duration-700"
        style={{ background: palette.topGradient }}
        aria-hidden
      />
      <div
        className="pointer-events-none absolute inset-0 transition-all duration-700"
        style={{ background: palette.bottomGradient, opacity: 0.78 }}
        aria-hidden
      />
      {!coverBroken ? (
        <img
          src={coverUrl}
          alt=""
          aria-hidden
          referrerPolicy="no-referrer"
          onError={() => setCoverBroken(true)}
          className="pointer-events-none absolute inset-0 w-full h-full object-cover scale-125 blur-[90px] opacity-[0.16]"
        />
      ) : null}
      <div className="pointer-events-none absolute inset-0 bg-[#060909]/45" aria-hidden />

      {/* Header Toolbar */}
      <header className="relative z-10 shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 lg:px-8 py-3 border-b border-white/[0.08] bg-black/25 backdrop-blur-xl">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full flex items-center justify-center text-gray-200 hover:bg-white/12 hover:text-white shrink-0 transition-colors cursor-pointer"
            aria-label="بستن متن نوا"
          >
            <X size={20} />
          </button>

          <div className="hidden sm:flex w-11 h-11 rounded-xl overflow-hidden bg-white/[0.06] border border-white/10 shrink-0 items-center justify-center relative shadow-lg">
            <Music size={18} className="text-white/40" />
            {!coverBroken ? (
              <img
                src={coverUrl}
                alt={track.title || track.name || ''}
                referrerPolicy="no-referrer"
                onError={() => setCoverBroken(true)}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : null}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="font-black text-white text-sm sm:text-base lg:text-lg truncate leading-tight">
                {track.title || track.name}
              </h2>
              {hasContent ? <LyricsBadge kind={syncedMode ? 'synced' : 'plain'} /> : null}
            </div>
            <div className="flex items-center gap-2 text-xs text-white/65 truncate mt-0.5">
              <button
                type="button"
                className="truncate hover:text-white hover:underline cursor-pointer"
                onClick={() => {
                  const artistStr = String(track.artist || '');
                  const firstArtist = artistStr.split(/[,&،]+/).map((s) => s.trim()).filter(Boolean)[0];
                  onArtistClick(firstArtist || track.artist);
                  onClose();
                }}
              >
                {track.artist || 'هنرمند ناشناس'}
              </button>
              <span aria-hidden="true" className="text-white/30">·</span>
              <span className="shrink-0">
                {syncedMode ? 'همگام‌شده' : hasContent ? 'متن ساده' : 'بدون متن'}
              </span>
              {hasContent ? (
                <>
                  <span aria-hidden="true" className="hidden md:inline text-white/30">·</span>
                  <span className="hidden md:inline shrink-0 text-white/50">
                    {sourceLabelFa(lyricsSource, hasContent)}
                  </span>
                </>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {syncedMode && matchPlaying ? (
            <button
              type="button"
              onClick={() => setLyricsAutoFollow((v) => !v)}
              className={`h-9 px-3 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                lyricsAutoFollow
                  ? 'bg-teal-500/20 border-teal-400/45 text-teal-200'
                  : 'bg-white/[0.06] border-white/15 text-gray-200 hover:bg-white/[0.12]'
              }`}
            >
              {lyricsAutoFollow ? 'اسکرول خودکار' : 'اسکرول دستی'}
            </button>
          ) : null}

          {user?.isAdmin ? (
            <button
              type="button"
              disabled={isIndexing}
              onClick={onIndexLyrics}
              className="h-9 px-3 rounded-lg flex items-center justify-center gap-1.5 bg-white/[0.08] text-teal-200 hover:bg-white/[0.14] border border-white/15 text-xs font-bold disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              title="بررسی و دریافت خودکار از LRCLIB بر اساس عنوان انگلیسی"
            >
              {isIndexing ? (
                <Loader2 size={14} className="animate-spin shrink-0" />
              ) : (
                <CloudDownload size={14} className="shrink-0" />
              )}
              <span className="hidden sm:inline">دریافت از LRCLIB</span>
            </button>
          ) : null}

          {user?.isAdmin ? (
            <button
              type="button"
              onClick={onEdit}
              className="w-9 h-9 rounded-lg flex items-center justify-center bg-white/[0.08] text-white/85 hover:text-white hover:bg-white/[0.14] border border-white/15 shrink-0 cursor-pointer transition-colors"
              title="ویرایش متن نوا"
              aria-label="ویرایش متن نوا"
            >
              <Pencil size={16} />
            </button>
          ) : null}
        </div>
      </header>

      {/* Main Responsive Lyrics Body */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        {lyricsLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-5 px-6 max-w-lg mx-auto w-full">
            <img
              src={APP_LOGO_URL}
              alt={BRAND_NAME}
              width={56}
              height={56}
              className="w-14 h-14 rounded-2xl object-cover opacity-85 ring-1 ring-white/15"
              decoding="async"
            />
            <LyricsShimmerSkeleton lines={8} className="w-full" />
          </div>
        ) : hasContent ? (
          <SyncedLyricsView
            audioRef={audioRef}
            kind={lyricsKind}
            text={lyricsText}
            syncedLines={lyricsSyncedLines}
            matchPlaying={matchPlaying}
            variant="fullscreen"
            autoFollow={lyricsAutoFollow}
            onAutoFollowChange={setLyricsAutoFollow}
            onSeekLine={onSeekLine}
            scrollRefExternal={scrollRef}
            programmaticScrollRefExternal={programmaticScrollRef}
          />
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16">
            <div className="w-16 h-16 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center mb-5">
              <FileText size={28} className="text-teal-300/75" />
            </div>
            <h3 className="text-xl font-black text-white mb-2">هنوز متن شعری ثبت نشده است</h3>
            <p className="text-sm text-white/60 max-w-md mb-7 leading-relaxed">
              می‌توانید متن زمان‌دار را به‌صورت خودکار از LRCLIB دریافت کنید یا دستی وارد نمایید.
            </p>
            {user?.isAdmin ? (
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  disabled={isIndexing}
                  onClick={onIndexLyrics}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-[#051412] text-sm font-black disabled:opacity-40 cursor-pointer transition-colors"
                >
                  {isIndexing ? <Loader2 size={15} className="animate-spin" /> : <CloudDownload size={15} />}
                  دریافت خودکار از LRCLIB
                </button>
                <button
                  type="button"
                  onClick={onEdit}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border border-white/15 bg-white/[0.08] text-sm font-bold text-white hover:bg-white/[0.14] cursor-pointer transition-colors"
                >
                  <PlusSquare size={15} /> افزودن دستی
                </button>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
});
