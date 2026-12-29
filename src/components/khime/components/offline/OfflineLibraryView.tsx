import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, HardDrive, Music, Pause, Play, Trash2, WifiOff } from 'lucide-react';
import type { Track } from '../../../../features/khime/types';
import {
  clearAllOfflineAudio,
  dropCachedTrack,
  estimateStorageQuota,
  getOfflineCachedBytesSum,
  listLocalOfflineTracks,
  syncOfflineChange,
  type OfflineTrackMeta,
} from '../../../../lib/offlineLibraryClient';

export interface OfflineLibraryViewProps {
  currentTrackPath?: string | null;
  isPlaying: boolean;
  isAuthenticated: boolean;
  onBack: () => void;
  onPlayTrack: (track: Track, list: Track[]) => void;
  onTogglePlay: () => void;
  onTrackRemoved: (trackPath: string) => void;
  onAllCleared: () => void;
}

function formatBytesFa(bytes: number): string {
  const b = Number(bytes) || 0;
  if (b <= 0) return '۰ مگابایت';
  const mb = b / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(b / 1024)).toLocaleString('fa-IR')} کیلوبایت`;
  if (mb >= 1024) return `${(mb / 1024).toFixed(1).replace('.', '/')} گیگابایت`;
  return `${mb.toFixed(1).replace('.', '/')} مگابایت`;
}

function formatDurationFa(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function metaToTrack(item: OfflineTrackMeta): Track {
  return {
    name: item.title || item.trackId,
    path: item.trackId,
    title: item.title || item.trackId,
    artist: item.artist || 'مداح نامشخص',
    album: item.album || '',
    duration: item.durationSeconds || 0,
    size: item.sizeBytes || 0,
    hasCover: item.hasCover,
    modified: item.savedAt || Date.now(),
  };
}

export const OfflineLibraryView: React.FC<OfflineLibraryViewProps> = ({
  currentTrackPath,
  isPlaying,
  isAuthenticated,
  onBack,
  onPlayTrack,
  onTogglePlay,
  onTrackRemoved,
  onAllCleared,
}) => {
  const [items, setItems] = useState<OfflineTrackMeta[]>(() => listLocalOfflineTracks());
  const [quota, setQuota] = useState<{ usage: number; quota: number } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    setItems(listLocalOfflineTracks());
    void estimateStorageQuota().then(setQuota);
  }, []);

  const totalBytes = useMemo(() => getOfflineCachedBytesSum(), [items]);
  const asTracks = useMemo(() => items.map(metaToTrack), [items]);
  const usagePct = quota && quota.quota > 0 ? Math.min(100, Math.round((totalBytes / quota.quota) * 100)) : 0;

  const handleRemove = async (item: OfflineTrackMeta) => {
    await dropCachedTrack(item.trackId);
    setItems(listLocalOfflineTracks());
    onTrackRemoved(item.trackId);
    if (isAuthenticated) {
      const now = Date.now();
      void syncOfflineChange({
        trackId: item.trackId,
        title: item.title,
        artist: item.artist,
        album: item.album,
        catalogSize: item.sizeBytes,
        durationSeconds: item.durationSeconds,
        hasCover: item.hasCover,
        addedAt: item.savedAt,
        updatedAt: now,
        removed: true,
      });
    }
    void estimateStorageQuota().then(setQuota);
  };

  const handleClearAll = async () => {
    const prev = [...items];
    await clearAllOfflineAudio();
    setItems([]);
    setConfirmClear(false);
    onAllCleared();
    if (isAuthenticated) {
      const now = Date.now();
      for (const item of prev) {
        void syncOfflineChange({
          trackId: item.trackId,
          title: item.title,
          artist: item.artist,
          album: item.album,
          catalogSize: item.sizeBytes,
          durationSeconds: item.durationSeconds,
          hasCover: item.hasCover,
          addedAt: item.savedAt,
          updatedAt: now,
          removed: true,
        });
      }
    }
    void estimateStorageQuota().then(setQuota);
  };

  const isPlayingFromOffline = Boolean(
    isPlaying && currentTrackPath && asTracks.some((t) => t.path === currentTrackPath),
  );

  return (
    <div className="flex-1 overflow-y-auto custom-scrollbar pb-36 md:pb-44" dir="rtl">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 md:px-8 pt-5 sm:pt-7 space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-slate-200 transition-colors cursor-pointer shrink-0"
              aria-label="بازگشت"
            >
              <ArrowRight size={20} />
            </button>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-3xl font-black text-white tracking-tight truncate">
                کتابخانه آفلاین
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-0.5 tabular-nums">
                {items.length.toLocaleString('fa-IR')} نوا ذخیره شده روی این دستگاه
                <span aria-hidden="true"> · </span>
                {formatBytesFa(totalBytes)}
              </p>
            </div>
          </div>

          {items.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                if (isPlayingFromOffline) {
                  onTogglePlay();
                } else {
                  onPlayTrack(asTracks[0], asTracks);
                }
              }}
              className="min-h-[44px] px-4 rounded-xl bg-teal-400 hover:bg-teal-300 text-[#051212] text-xs sm:text-sm font-black inline-flex items-center gap-2 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            >
              {isPlayingFromOffline ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
              <span>{isPlayingFromOffline ? 'توقف پخش' : 'پخش همه'}</span>
            </button>
          ) : null}
        </div>

        {/* Storage summary strip */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#121818] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-200">
              <HardDrive size={16} className="text-teal-400 shrink-0" />
              <span>حافظه مصرفی روی دستگاه</span>
            </div>
            <div className="text-xs text-slate-400 tabular-nums">
              {formatBytesFa(totalBytes)}
              {quota && quota.quota > 0 ? (
                <>
                  <span aria-hidden="true"> · </span>
                  از {formatBytesFa(quota.quota)}
                </>
              ) : null}
            </div>
          </div>
          <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full rounded-full bg-teal-400 transition-all duration-300"
              style={{ width: `${Math.max(items.length > 0 ? 2 : 0, usagePct)}%` }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <p className="text-[11px] sm:text-xs text-slate-400 flex items-center gap-1.5">
              <WifiOff size={13} className="text-teal-400 shrink-0" />
              <span>پخش این نواها حتی بدون اتصال اینترنت انجام می‌شود.</span>
            </p>
            {items.length > 0 ? (
              confirmClear ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleClearAll()}
                    className="min-h-[34px] px-3 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs font-bold hover:bg-rose-500/30 cursor-pointer whitespace-nowrap"
                  >
                    تأیید پاک‌سازی
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="min-h-[34px] px-2.5 rounded-lg text-xs text-slate-400 hover:text-white cursor-pointer whitespace-nowrap"
                  >
                    انصراف
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="text-xs font-bold text-rose-300/90 hover:text-rose-200 transition-colors cursor-pointer whitespace-nowrap"
                >
                  حذف همه فایل‌های آفلاین
                </button>
              )
            ) : null}
          </div>
        </section>

        {/* Track list */}
        {items.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.07] bg-[#111616] px-6 py-16 text-center space-y-3">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-white/[0.05] flex items-center justify-center text-slate-400">
              <WifiOff size={26} />
            </div>
            <p className="text-base font-black text-white">هنوز نوایی برای پخش آفلاین ذخیره نشده است</p>
            <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto leading-relaxed">
              در صفحه هر پلی‌لیست دکمه «دانلود آفلاین» را بزنید یا از منوی پلیر، نواهای دلخواه را با کیفیت اصلی یا ۶۴kbps ذخیره کنید.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] rounded-2xl border border-white/[0.07] bg-[#111616] overflow-hidden">
            {items.map((item, idx) => {
              const isCurrent = Boolean(currentTrackPath && item.trackId === currentTrackPath);
              const track = asTracks[idx];
              const durLabel = formatDurationFa(item.durationSeconds);
              return (
                <div
                  key={item.trackId}
                  role="button"
                  tabIndex={0}
                  onClick={() => onPlayTrack(track, asTracks)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onPlayTrack(track, asTracks);
                    }
                  }}
                  className={`flex items-center gap-3 px-3.5 sm:px-4 py-3 min-h-[64px] transition-colors cursor-pointer ${
                    isCurrent ? 'bg-teal-500/10' : 'hover:bg-white/[0.04]'
                  }`}
                >
                  <div className="w-11 h-11 rounded-xl bg-[#1b2323] overflow-hidden shrink-0 flex items-center justify-center">
                    {item.hasCover ? (
                      <img
                        src={`/api/thumbnail?file=${encodeURIComponent(item.trackId)}&size=160`}
                        alt={item.title || ''}
                        className="w-full h-full object-cover"
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : (
                      <Music size={18} className="text-slate-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 text-right">
                    <p className={`text-sm font-bold truncate ${isCurrent ? 'text-teal-300' : 'text-white'}`}>
                      {item.title || item.trackId}
                    </p>
                    <p className="text-[11px] sm:text-xs text-slate-400 truncate mt-0.5 tabular-nums">
                      <span>{item.artist || 'مداح نامشخص'}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{item.quality === 'low' ? '۶۴kbps' : 'اصلی'}</span>
                      {item.sizeBytes > 0 ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{formatBytesFa(item.sizeBytes)}</span>
                        </>
                      ) : null}
                      {durLabel ? (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span>{durLabel}</span>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleRemove(item);
                    }}
                    className="min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
                    aria-label="حذف از حافظه آفلاین"
                    title="حذف از حافظه آفلاین"
                  >
                    <Trash2 size={17} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
