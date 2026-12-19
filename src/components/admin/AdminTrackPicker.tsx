import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Search, FileText, ArrowUpDown, Play, Pause, Square, Volume2 } from 'lucide-react';
import { searchCatalogTracks, type CatalogGenreRow, type CatalogTrack } from '../../lib/adminCatalogApi';
import { AdminGenreBadges, AdminGenreSelect } from './AdminGenreSelect';

const PAGE_SIZE = 36;

type SortBy = 'modified' | 'created_date' | 'title' | 'artist' | 'playCount';
type SortOrder = 'asc' | 'desc';

const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: 'created_date', label: 'تاریخ انتشار' },
  { value: 'modified', label: 'آخرین تغییر' },
  { value: 'playCount', label: 'تعداد پخش' },
  { value: 'title', label: 'عنوان' },
  { value: 'artist', label: 'مداح' },
];

function sortDirectionLabel(sortBy: SortBy, sortOrder: SortOrder): string {
  const isText = sortBy === 'title' || sortBy === 'artist';
  if (isText) {
    return sortOrder === 'asc' ? 'آ→ی (صعودی)' : 'ی→آ (نزولی)';
  }
  return sortOrder === 'desc' ? 'جدید/بیشتر اول (نزولی)' : 'قدیم/کمتر اول (صعودی)';
}

function trackGenreLabels(t: CatalogTrack): string[] {
  return Array.isArray(t.genres) ? t.genres.map((g) => String(g).trim()).filter(Boolean) : [];
}

function trackArtistsText(t: CatalogTrack): string {
  if (Array.isArray(t.artists) && t.artists.length > 0) {
    const joined = t.artists.map((a) => String(a).trim()).filter(Boolean).join('، ');
    if (joined) return joined;
  }
  return String(t.artist || '').trim() || 'مداح نامشخص';
}

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  try {
    return new Date(dateStr).toLocaleDateString('fa-IR', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return dateStr;
  }
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, '0')}`;
}

type Props = {
  selectedPaths: string[];
  onChangeSelected: (paths: string[]) => void;
  filterGenre?: string;
  onGenreFilterChange?: (genre: string | undefined) => void;
  catalogGenres?: CatalogGenreRow[];
  onEditTrack?: (track: CatalogTrack) => void;
  onEditLyrics?: (track: CatalogTrack) => void;
  className?: string;
  maxHeightClass?: string;
  defaultSortBy?: SortBy;
};

export function AdminTrackPicker({
  selectedPaths,
  onChangeSelected,
  filterGenre,
  onGenreFilterChange,
  catalogGenres = [],
  onEditTrack,
  onEditLyrics,
  className = '',
  maxHeightClass = 'max-h-[min(78vh,52rem)]',
  defaultSortBy = 'created_date',
}: Props) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [tracks, setTracks] = useState<CatalogTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [sortBy, setSortBy] = useState<SortBy>(defaultSortBy);
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');

  // Inline audio preview player
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingTrack, setPlayingTrack] = useState<CatalogTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [durTime, setDurTime] = useState(0);

  const stopPreview = useCallback(() => {
    const a = audioRef.current;
    if (a) {
      a.pause();
      a.removeAttribute('src');
      a.load();
    }
    setIsPlaying(false);
    setPlayingTrack(null);
    setCurTime(0);
    setDurTime(0);
  }, []);

  useEffect(() => {
    return () => {
      const a = audioRef.current;
      if (a) {
        a.pause();
        a.removeAttribute('src');
      }
    };
  }, []);

  const togglePreviewTrack = (t: CatalogTrack) => {
    if (!audioRef.current) {
      const a = new Audio();
      a.preload = 'metadata';
      a.addEventListener('timeupdate', () => setCurTime(a.currentTime || 0));
      a.addEventListener('loadedmetadata', () => setDurTime(Number.isFinite(a.duration) ? a.duration : 0));
      a.addEventListener('durationchange', () => setDurTime(Number.isFinite(a.duration) ? a.duration : 0));
      a.addEventListener('ended', () => setIsPlaying(false));
      a.addEventListener('pause', () => setIsPlaying(false));
      a.addEventListener('play', () => setIsPlaying(true));
      audioRef.current = a;
    }
    const a = audioRef.current;
    if (playingTrack?.path === t.path) {
      if (a.paused) {
        void a.play().catch(() => undefined);
      } else {
        a.pause();
      }
      return;
    }
    setPlayingTrack(t);
    setCurTime(0);
    setDurTime(t.duration || 0);
    a.src = `/api/stream?file=${encodeURIComponent(t.path)}`;
    a.currentTime = 0;
    void a.play().catch(() => undefined);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const loadPage = useCallback(
    async (pageIndex: number, query: string, sb: SortBy, so: SortOrder) => {
      setLoading(true);
      try {
        const data = await searchCatalogTracks(query, PAGE_SIZE, pageIndex * PAGE_SIZE, {
          genre: filterGenre,
          sortBy: sb,
          sortOrder: so,
        });
        setTracks(data.tracks);
        setTotal(data.total);
      } finally {
        setLoading(false);
      }
    },
    [filterGenre],
  );

  useEffect(() => {
    setPage(0);
  }, [q, filterGenre, sortBy, sortOrder]);

  useEffect(() => {
    void loadPage(page, q, sortBy, sortOrder);
  }, [page, q, sortBy, sortOrder, loadPage]);

  const toggle = (path: string) => {
    const set = new Set(selectedPaths);
    if (set.has(path)) set.delete(path);
    else set.add(path);
    onChangeSelected(Array.from(set));
  };

  const selectedSet = new Set(selectedPaths);

  const toggleSortOrder = () => setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'));

  return (
    <div className={`flex flex-col gap-2 font-sans min-h-0 flex-1 ${className}`} dir="rtl">
      {onGenreFilterChange && catalogGenres.length > 0 ? (
        <div className="shrink-0 space-y-1">
          <p className="text-[10px] font-bold text-slate-500">فیلتر سبک</p>
          <div className="max-h-28 overflow-y-auto custom-scrollbar pr-0.5">
            <AdminGenreSelect
              compact
              genres={catalogGenres}
              value={filterGenre ?? null}
              onChange={(name) => onGenreFilterChange(name ?? undefined)}
            />
          </div>
        </div>
      ) : null}

      {selectedPaths.length > 0 ? (
        <div className="shrink-0 flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)]">
          <span className="text-xs font-black text-teal-200 tabular-nums">
            {selectedPaths.length.toLocaleString('fa-IR')} انتخاب — در همهٔ صفحات جستجو حفظ می‌شود
          </span>
        </div>
      ) : null}

      {playingTrack ? (
        <div className="shrink-0 flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)]">
          <button
            type="button"
            onClick={() => togglePreviewTrack(playingTrack)}
            className="w-8 h-8 rounded-lg bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] flex items-center justify-center shrink-0"
            title={isPlaying ? 'توقف موقت' : 'ادامه پخش'}
          >
            {isPlaying ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-black text-white truncate flex items-center gap-1.5">
                <Volume2 size={12} className="text-[var(--kh-accent-hover)] shrink-0" />
                <span className="truncate">{playingTrack.title || playingTrack.name}</span>
                <span className="text-[11px] font-normal text-slate-400 truncate">
                  — {trackArtistsText(playingTrack)}
                </span>
              </p>
              <span className="text-[11px] font-mono text-slate-300 tabular-nums shrink-0" dir="ltr">
                {formatSec(curTime)} / {formatSec(durTime || playingTrack.duration || 0)}
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(1, durTime || playingTrack.duration || 100)}
              step={0.5}
              value={Math.min(curTime, Math.max(1, durTime || playingTrack.duration || 100))}
              onChange={(e) => {
                const sec = Number(e.target.value);
                if (audioRef.current) audioRef.current.currentTime = sec;
                setCurTime(sec);
              }}
              dir="ltr"
              className="w-full h-1.5 accent-violet-500 cursor-pointer"
            />
          </div>
          <button
            type="button"
            onClick={stopPreview}
            className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 shrink-0"
            title="بستن پیش‌نمایش صوتی"
          >
            <Square size={12} />
          </button>
        </div>
      ) : null}

      {/* Search + Sort bar */}
      <div className="flex flex-wrap gap-2 items-center shrink-0">
        <div className="relative flex-1 min-w-[120px]">
          <Search size={12} className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="جستجو…"
            className="w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg pr-7 pl-2 py-1.5 text-xs text-white"
          />
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortBy)}
            className="bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-2 py-1.5 text-xs text-white"
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={toggleSortOrder}
            title="تغییر جهت مرتب‌سازی"
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] text-slate-300 hover:text-white whitespace-nowrap"
          >
            <ArrowUpDown size={12} className={sortOrder === 'asc' ? 'rotate-180' : ''} />
            <span className="text-[11px] font-bold">{sortDirectionLabel(sortBy, sortOrder)}</span>
          </button>
        </div>
        <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
          {total.toLocaleString('fa-IR')} · {page + 1}/{totalPages}
        </span>
      </div>

      <div
        className={`overflow-y-auto custom-scrollbar rounded-xl border border-white/10 bg-black/20 p-2 flex-1 min-h-0 ${maxHeightClass}`}
      >
        {loading ? (
          <p className="text-center text-slate-500 py-16 text-sm">در حال بارگذاری…</p>
        ) : tracks.length === 0 ? (
          <p className="text-center text-slate-500 py-16 text-sm">نوحه‌ای یافت نشد.</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 p-1">
            {tracks.map((t) => {
              const checked = selectedSet.has(t.path);
              const genres = trackGenreLabels(t);
              const isRowPlaying = playingTrack?.path === t.path && isPlaying;
              return (
                <div
                  key={t.path}
                  className={`group flex items-stretch gap-0 rounded-[var(--kh-radius-lg)] border transition-all duration-200 overflow-hidden ${
                    checked
                      ? 'border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] '
                      : 'border-white/5 bg-white/[0.02] hover:bg-white/[0.05] hover:border-white/20'
                  }`}
                >
                  {/* Action Buttons on the Left (RTL) */}
                  <div className="flex flex-col shrink-0 border-l border-white/5 bg-black/20 group-hover:bg-black/40 transition-colors">
                    <button
                      type="button"
                      title={isRowPlaying ? 'توقف پیش‌نمایش' : 'پخش پیش‌نمایش'}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        togglePreviewTrack(t);
                      }}
                      className={`flex-1 flex items-center justify-center w-12 transition-all ${
                        isRowPlaying
                          ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                          : 'text-[var(--kh-accent-hover)]/80 hover:text-white hover:bg-[var(--kh-accent-soft)]'
                      }`}
                    >
                      {isRowPlaying ? <Pause size={16} /> : <Play size={16} />}
                    </button>
                    {onEditTrack ? (
                      <button
                        type="button"
                        title="ویرایش متادیتا"
                        onClick={() => onEditTrack(t)}
                        className="flex-1 flex items-center justify-center w-12 text-teal-300/70 hover:text-teal-300 hover:bg-teal-600/20 transition-all border-t border-white/5"
                      >
                        <Pencil size={15} />
                      </button>
                    ) : null}
                    {onEditLyrics ? (
                      <button
                        type="button"
                        title="افزودن/ویرایش متن شعر"
                        onClick={() => onEditLyrics(t)}
                        className="flex-1 flex items-center justify-center w-12 text-[var(--kh-accent-hover)]/70 hover:text-[var(--kh-accent-hover)] hover:bg-[var(--kh-accent-soft)] transition-all border-t border-white/5"
                      >
                        <FileText size={15} />
                      </button>
                    ) : null}
                  </div>

                  <label className="flex items-center gap-3 px-3 py-3 flex-1 min-w-0 cursor-pointer">
                    <div className="flex items-center justify-center relative shrink-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggle(t.path)}
                        className="peer relative z-10 w-5 h-5 opacity-0 cursor-pointer"
                      />
                      <div className={`absolute inset-0 rounded-md border-2 transition-all flex items-center justify-center ${checked ? 'border-teal-500 bg-teal-500' : 'border-slate-600 bg-transparent peer-hover:border-slate-400'}`}>
                        {checked && <svg className="w-3.5 h-3.5 text-black" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
                      </div>
                    </div>

                    <div className="w-12 h-12 rounded-lg shrink-0 overflow-hidden bg-[var(--adm-bg-surface-2)] border border-white/10 shadow-md">
                      {t.hasCover ? (
                        <img
                          src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                          alt=""
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-[var(--adm-bg-surface-2)] text-slate-600">
                          <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" /></svg>
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 py-0.5 flex flex-col justify-center">
                      <p className={`text-[15px] font-black leading-snug line-clamp-1 transition-colors ${checked ? 'text-teal-100' : 'text-slate-100'}`}>
                        {t.title || t.name}
                      </p>
                      <div className="flex items-center gap-2 mt-1">
                        <p className="text-[13px] text-slate-400 truncate">{trackArtistsText(t)}</p>
                        {genres.length > 0 ? (
                          <div className="scale-90 origin-right flex items-center shrink-0">
                            <AdminGenreBadges genres={genres} />
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {t.created_date ? (
                      <div className="shrink-0 flex flex-col items-end justify-center self-stretch border-r border-white/5 pr-3">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1">تاریخ انتشار</span>
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs font-bold tabular-nums ">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                          {formatDate(t.created_date)}
                        </span>
                      </div>
                    ) : null}
                  </label>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          disabled={page <= 0 || loading}
          onClick={() => setPage((p) => Math.max(0, p - 1))}
          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-white/5 text-xs font-bold text-white disabled:opacity-40"
        >
          <ChevronRight size={14} /> قبلی
        </button>
        <span className="text-[10px] text-slate-500">
          {selectedPaths.length.toLocaleString('fa-IR')} انتخاب
        </span>
        <button
          type="button"
          disabled={page >= totalPages - 1 || loading}
          onClick={() => setPage((p) => p + 1)}
          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-white/5 text-xs font-bold text-white disabled:opacity-40"
        >
          بعدی <ChevronLeft size={14} />
        </button>
      </div>
    </div>
  );
}

