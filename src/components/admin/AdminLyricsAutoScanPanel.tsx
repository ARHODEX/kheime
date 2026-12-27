import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  Loader2,
  Music,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { LyricsBadge } from '../khime/components/tracks/LyricsBadge';
import { CatalogLyricsModal } from './AdminCatalogModals';
import type { CatalogTrack } from '../../lib/adminCatalogApi';

type ScanMode = 'missing_only' | 'missing_and_plain' | 'all';
type ScanResultStatus = 'synced' | 'plain' | 'not_found' | 'no_english_title' | 'skipped' | 'error';

type CatalogStats = {
  totalTracks: number;
  syncedCount: number;
  plainCount: number;
  missingCount: number;
  withTitleEnCount: number;
};

type ScanResultItem = {
  path: string;
  title: string;
  titleEn: string;
  artist: string;
  status: ScanResultStatus;
  matchedTitle?: string;
  matchedArtist?: string;
  message?: string;
  timestamp: number;
};

type ScanJob = {
  status: 'idle' | 'running' | 'paused' | 'completed' | 'stopped';
  mode: ScanMode;
  allowPlainFallback: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  total: number;
  processed: number;
  foundSynced: number;
  foundPlain: number;
  notFound: number;
  noEnglishTitle: number;
  skipped: number;
  errors: number;
  currentTrack: { path: string; title: string; titleEn: string; artist: string } | null;
  results: ScanResultItem[];
};

type OverviewTrack = {
  path: string;
  title: string;
  titleEn: string;
  hasEnglishTitle: boolean;
  artist: string;
  album: string;
  albumEn: string;
  duration: number;
  hasCover: boolean;
  hasLyrics: boolean;
  lyricsKind: 'synced' | 'plain' | null;
  source: string | null;
  updatedAt: number | null;
  updatedBy: string | null;
};

function adminFetch(input: string, init?: RequestInit) {
  return fetch(input, { ...init, credentials: 'include', cache: 'no-store' });
}

function fmtDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '—';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function sourceLabel(src: string | null): string {
  if (src === 'lrclib') return 'LRCLIB';
  if (src === 'lyrics.ovh') return 'lyrics.ovh';
  if (src === 'import') return 'ایمپورت';
  if (src === 'manual') return 'دستی';
  return '—';
}

const STATUS_META: Record<ScanResultStatus, { label: string; className: string }> = {
  synced: { label: 'زمان‌دار (E)', className: 'text-teal-300' },
  plain: { label: 'ساده (T)', className: 'text-slate-200' },
  not_found: { label: 'پیدا نشد', className: 'text-amber-300' },
  no_english_title: { label: 'بدون عنوان انگلیسی', className: 'text-slate-400' },
  skipped: { label: 'رد شد', className: 'text-slate-400' },
  error: { label: 'خطا', className: 'text-rose-300' },
};

export function AdminLyricsAutoScanPanel({ onCatalogChanged }: { onCatalogChanged?: () => void }) {
  const [subTab, setSubTab] = useState<'catalog' | 'results'>('catalog');
  const [mode, setMode] = useState<ScanMode>('missing_only');
  const [allowPlainFallback, setAllowPlainFallback] = useState(true);

  const [job, setJob] = useState<ScanJob | null>(null);
  const [stats, setStats] = useState<CatalogStats>({
    totalTracks: 0,
    syncedCount: 0,
    plainCount: 0,
    missingCount: 0,
    withTitleEnCount: 0,
  });
  const [starting, setStarting] = useState(false);

  // Overview table state
  const [filter, setFilter] = useState<'all' | 'synced' | 'plain' | 'missing' | 'with_en'>('all');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalRows, setTotalRows] = useState(0);
  const [items, setItems] = useState<OverviewTrack[]>([]);
  const [loadingRows, setLoadingRows] = useState(false);

  // Scan log filter
  const [resultFilter, setResultFilter] = useState<'all' | ScanResultStatus>('all');

  // Row actions
  const [fetchingPath, setFetchingPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);
  const [editingTrack, setEditingTrack] = useState<CatalogTrack | null>(null);

  const prevJobStatusRef = useRef<string>('idle');

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 260);
    return () => window.clearTimeout(t);
  }, [query]);

  const loadOverview = useCallback(async () => {
    setLoadingRows(true);
    try {
      const qs = new URLSearchParams({
        filter,
        page: String(page),
        pageSize: '25',
      });
      if (debouncedQuery) qs.set('q', debouncedQuery);
      const res = await adminFetch(`/api/admin/lyrics/overview?${qs.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      setItems(Array.isArray(data.items) ? data.items : []);
      setTotalPages(Number(data.totalPages) || 1);
      setTotalRows(Number(data.total) || 0);
      if (data.stats) setStats(data.stats);
    } catch {
      /* ignore */
    } finally {
      setLoadingRows(false);
    }
  }, [filter, page, debouncedQuery]);

  const loadScanStatus = useCallback(async () => {
    try {
      const res = await adminFetch(`/api/admin/lyrics/scan-status?resultStatus=${encodeURIComponent(resultFilter)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.job) {
        const nextStatus = String(data.job.status || 'idle');
        setJob(data.job as ScanJob);
        if (prevJobStatusRef.current === 'running' && (nextStatus === 'completed' || nextStatus === 'stopped')) {
          void loadOverview();
          onCatalogChanged?.();
          if (nextStatus === 'completed') {
            toast.success('اسکن خودکار لیریکس تمام شد.');
          }
        }
        prevJobStatusRef.current = nextStatus;
      }
      if (data.stats) setStats(data.stats);
    } catch {
      /* ignore */
    }
  }, [resultFilter, loadOverview, onCatalogChanged]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadScanStatus();
  }, [loadScanStatus]);

  const isRunning = job?.status === 'running';
  const isPaused = job?.status === 'paused';
  const isBusy = isRunning || isPaused;

  useEffect(() => {
    if (!isBusy) return;
    const id = window.setInterval(() => {
      void loadScanStatus();
    }, 1500);
    return () => window.clearInterval(id);
  }, [isBusy, loadScanStatus]);

  const startScan = async (overridePaths?: string[]) => {
    setStarting(true);
    try {
      const res = await adminFetch('/api/admin/lyrics/scan-start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          allowPlainFallback,
          ...(overridePaths?.length ? { paths: overridePaths } : {}),
        }),
      });
      const data = await res.json().catch(() => ({} as { message?: string; started?: boolean; total?: number }));
      if (!res.ok) {
        toast.error(data.message || 'خطا در شروع اسکن خودکار.');
        return;
      }
      if (!data.started) {
        toast.message(data.message || 'نوایی برای اسکن باقی نمانده است.');
      } else {
        toast.success(`اسکن خودکار برای ${(data.total ?? 0).toLocaleString('fa-IR')} نوا شروع شد.`);
        setSubTab('results');
      }
      await loadScanStatus();
    } catch {
      toast.error('خطا در ارتباط با سرور.');
    } finally {
      setStarting(false);
    }
  };

  const controlScan = async (action: 'pause' | 'resume' | 'stop') => {
    try {
      await adminFetch(`/api/admin/lyrics/scan-${action}`, { method: 'POST' });
      await loadScanStatus();
      if (action === 'stop') {
        void loadOverview();
        onCatalogChanged?.();
      }
    } catch {
      toast.error('خطا در ارسال فرمان.');
    }
  };

  const handleAutoFetchOne = async (row: OverviewTrack) => {
    setFetchingPath(row.path);
    try {
      const res = await adminFetch('/api/admin/lyrics/auto-fetch-one', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: row.path, allowPlainFallback }),
      });
      const data = await res.json().catch(() => ({} as { success?: boolean; message?: string }));
      if (data.success) {
        toast.success(data.message || 'لیریکس ذخیره شد.');
        await loadOverview();
        onCatalogChanged?.();
      } else {
        toast.message(data.message || 'متن مناسبی پیدا نشد.');
      }
    } catch {
      toast.error('خطا در ارتباط با LRCLIB.');
    } finally {
      setFetchingPath(null);
    }
  };

  const handleDeleteLyrics = async (path: string) => {
    setDeletingPath(path);
    try {
      const res = await adminFetch(`/api/admin/lyrics/entry?path=${encodeURIComponent(path)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('delete_failed');
      toast.success('متن نوا حذف شد.');
      setConfirmDeletePath(null);
      await loadOverview();
      onCatalogChanged?.();
    } catch {
      toast.error('خطا در حذف متن.');
    } finally {
      setDeletingPath(null);
    }
  };

  const progressPct = useMemo(() => {
    if (!job || !job.total) return 0;
    return Math.min(100, Math.round((job.processed / job.total) * 100));
  }, [job]);

  const retryableErrorPaths = useMemo(() => {
    if (!job?.results?.length) return [];
    return job.results.filter((r) => r.status === 'error').map((r) => r.path);
  }, [job]);

  const openEditorForTrack = (row: {
    path: string;
    title: string;
    titleEn?: string;
    artist: string;
    album?: string;
    albumEn?: string;
    duration?: number;
    hasCover?: boolean;
    hasLyrics?: boolean;
    lyricsKind?: 'synced' | 'plain' | null;
  }) => {
    setEditingTrack({
      path: row.path,
      name: row.title,
      title: row.title,
      titleEn: row.titleEn || undefined,
      artist: row.artist,
      album: row.album || undefined,
      albumEn: row.albumEn || undefined,
      duration: row.duration || 0,
      hasCover: Boolean(row.hasCover),
      hasLyrics: Boolean(row.hasLyrics),
      lyricsKind: row.lyricsKind ?? null,
    } as CatalogTrack);
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* Live Summary Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          { label: 'کل نواها', value: stats.totalTracks, tone: 'text-white' },
          { label: 'زمان‌دار (E)', value: stats.syncedCount, tone: 'text-teal-300', badge: 'synced' as const },
          { label: 'ساده (T)', value: stats.plainCount, tone: 'text-slate-200', badge: 'plain' as const },
          { label: 'بدون متن', value: stats.missingCount, tone: 'text-amber-300' },
          { label: 'دارای عنوان انگلیسی', value: stats.withTitleEnCount, tone: 'text-sky-300' },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-white/[0.08] bg-[var(--adm-bg-surface)] px-4 py-3.5"
          >
            <div className="flex items-center gap-1.5 text-xs text-slate-400 font-medium">
              {item.badge ? <LyricsBadge kind={item.badge} /> : null}
              <span>{item.label}</span>
            </div>
            <p className={`mt-1.5 text-2xl font-black tabular-nums ${item.tone}`}>
              {item.value.toLocaleString('fa-IR')}
            </p>
          </div>
        ))}
      </div>

      {/* Bulk Auto-Scan Control Surface */}
      <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <h4 className="text-base sm:text-lg font-black text-white">
              اسکن خودکار لیریکس همه نواها
            </h4>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              برنامه به‌صورت خودکار با عنوان انگلیسی متادیتا در LRCLIB جستجو می‌کند، بهترین نسخه هماهنگ با زمان نوا را انتخاب و ذخیره می‌کند و در اولویت اول دنبال متن زمان‌دار (<strong className="text-teal-300">E</strong>) می‌گردد.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isBusy ? (
              <button
                type="button"
                disabled={starting}
                onClick={() => void startScan()}
                className="inline-flex items-center gap-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] px-5 py-2.5 text-sm font-black disabled:opacity-50 cursor-pointer transition-colors whitespace-nowrap"
              >
                {starting ? <Loader2 size={16} className="animate-spin" /> : <CloudDownload size={16} />}
                <span>شروع اسکن خودکار</span>
              </button>
            ) : (
              <>
                {isRunning ? (
                  <button
                    type="button"
                    onClick={() => void controlScan('pause')}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-white px-4 py-2.5 text-xs font-bold cursor-pointer whitespace-nowrap"
                  >
                    <Pause size={15} />
                    <span>مکث</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void controlScan('resume')}
                    className="inline-flex items-center gap-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] px-4 py-2.5 text-xs font-black cursor-pointer whitespace-nowrap"
                  >
                    <Play size={15} />
                    <span>ادامه</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void controlScan('stop')}
                  className="inline-flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/12 hover:bg-rose-500/20 text-rose-200 px-4 py-2.5 text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Square size={14} />
                  <span>توقف</span>
                </button>
              </>
            )}

            {!isBusy && retryableErrorPaths.length > 0 ? (
              <button
                type="button"
                onClick={() => void startScan(retryableErrorPaths)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 px-3.5 py-2.5 text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                <RotateCcw size={14} />
                <span>تلاش مجدد خطاها ({retryableErrorPaths.length.toLocaleString('fa-IR')})</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Mode & Options Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-4 border-t border-white/[0.06]">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-black/30 border border-white/[0.06]">
            {([
              { id: 'missing_only', label: 'فقط بدون متن' },
              { id: 'missing_and_plain', label: 'ارتقای ساده به زمان‌دار (E)' },
              { id: 'all', label: 'اسکن مجدد همه' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={isBusy}
                onClick={() => setMode(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  mode === opt.id
                    ? 'bg-white/15 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              disabled={isBusy}
              checked={allowPlainFallback}
              onChange={(e) => setAllowPlainFallback(e.target.checked)}
              className="rounded accent-teal-500"
            />
            <span>در صورت نبود متن زمان‌دار (E)، متن ساده (T) هم ذخیره شود</span>
          </label>
        </div>

        {/* Progress Bar & Live Counters */}
        {job && (job.total > 0 || job.status !== 'idle') ? (
          <div className="space-y-3 pt-4 border-t border-white/[0.06]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                {isRunning ? <Loader2 size={14} className="animate-spin text-teal-400 shrink-0" /> : null}
                {job.status === 'completed' ? <CheckCircle2 size={14} className="text-teal-400 shrink-0" /> : null}
                <span className="font-bold text-white">
                  {isRunning
                    ? 'در حال اسکن:'
                    : isPaused
                      ? 'متوقف موقت:'
                      : job.status === 'completed'
                        ? 'اسکن کامل شد'
                        : 'اسکن متوقف شد'}
                </span>
                {job.currentTrack ? (
                  <span className="text-slate-300 truncate max-w-[260px] sm:max-w-[420px]">
                    {job.currentTrack.title}
                    {job.currentTrack.titleEn ? ` (${job.currentTrack.titleEn})` : ''}
                  </span>
                ) : null}
              </div>
              <span className="font-mono tabular-nums text-slate-300 shrink-0" dir="ltr">
                {job.processed} / {job.total} ({progressPct}%)
              </span>
            </div>

            <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-teal-400 transition-[width] duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 tabular-nums">
              <span className="text-teal-300 font-bold">
                زمان‌دار (E): {job.foundSynced.toLocaleString('fa-IR')}
              </span>
              <span className="text-slate-200 font-bold">
                ساده (T): {job.foundPlain.toLocaleString('fa-IR')}
              </span>
              <span className="text-amber-300">
                یافت نشد: {job.notFound.toLocaleString('fa-IR')}
              </span>
              <span>
                بدون عنوان انگلیسی: {job.noEnglishTitle.toLocaleString('fa-IR')}
              </span>
              {job.errors > 0 ? (
                <span className="text-rose-300">
                  خطا: {job.errors.toLocaleString('fa-IR')}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </section>

      {/* Sub-navigation: Catalog Management vs Recent Scan Results */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.06]">
          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'catalog' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            مدیریت متن نواها
          </button>
          <button
            type="button"
            onClick={() => setSubTab('results')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
              subTab === 'results' ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            نتایج اسکن اخیر
            {job?.results?.length ? (
              <span className="mr-1.5 text-teal-300 tabular-nums">
                ({job.results.length.toLocaleString('fa-IR')})
              </span>
            ) : null}
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            void loadOverview();
            void loadScanStatus();
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-slate-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
        >
          <RefreshCw size={13} />
          <span>بروزرسانی</span>
        </button>
      </div>

      {subTab === 'catalog' ? (
        <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] overflow-hidden">
          {/* Toolbar */}
          <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-white/[0.06]">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-black/25 border border-white/[0.06]">
              {([
                { id: 'all', label: 'همه' },
                { id: 'synced', label: 'زمان‌دار (E)' },
                { id: 'plain', label: 'ساده (T)' },
                { id: 'missing', label: 'بدون متن' },
                { id: 'with_en', label: 'بدون متن با عنوان انگلیسی' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFilter(f.id);
                    setPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    filter === f.id ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full lg:w-72">
              <Search size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="جستجو در عنوان، مداح یا عنوان انگلیسی…"
                className="w-full rounded-xl bg-black/30 border border-white/10 pr-9 pl-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400/60"
              />
            </div>
          </div>

          {/* Data Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="border-b border-white/[0.06] text-slate-400 font-bold bg-black/20">
                <tr>
                  <th className="py-3 px-4">نوا</th>
                  <th className="py-3 px-3 hidden md:table-cell">عنوان انگلیسی (LRCLIB)</th>
                  <th className="py-3 px-3">وضعیت</th>
                  <th className="py-3 px-3 hidden sm:table-cell">منبع</th>
                  <th className="py-3 px-3 hidden lg:table-cell">مدت</th>
                  <th className="py-3 px-4 text-left">مدیریت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {loadingRows && items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-14 text-center text-slate-400">
                      <Loader2 size={22} className="animate-spin mx-auto mb-2 text-teal-400" />
                      در حال بارگذاری کاتالوگ…
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-14 text-center text-slate-500">
                      نوایی مطابق با این فیلتر پیدا نشد.
                    </td>
                  </tr>
                ) : (
                  items.map((row) => (
                    <tr key={row.path} className="hover:bg-white/[0.03] transition-colors">
                      <td className="py-2.5 px-4 max-w-[260px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-white/[0.06] border border-white/[0.08] overflow-hidden shrink-0 relative flex items-center justify-center">
                            <Music size={14} className="text-slate-500" />
                            {row.hasCover ? (
                              <img
                                src={`/api/cover?file=${encodeURIComponent(row.path)}`}
                                alt=""
                                referrerPolicy="no-referrer"
                                className="absolute inset-0 w-full h-full object-cover"
                              />
                            ) : null}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-bold text-white truncate">{row.title}</span>
                              {row.hasLyrics ? <LyricsBadge kind={row.lyricsKind} /> : null}
                            </div>
                            <p className="text-[11px] text-slate-400 truncate">{row.artist || 'مداح ناشناس'}</p>
                          </div>
                        </div>
                      </td>

                      <td className="py-2.5 px-3 hidden md:table-cell max-w-[200px]">
                        {row.titleEn ? (
                          <span dir="ltr" className="block truncate text-slate-300 font-mono text-[11px]">
                            {row.titleEn}
                          </span>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {row.lyricsKind === 'synced' ? (
                          <span className="inline-flex items-center gap-1.5 text-teal-300 font-bold">
                            <LyricsBadge kind="synced" />
                            <span>زمان‌دار</span>
                          </span>
                        ) : row.lyricsKind === 'plain' ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-200 font-bold">
                            <LyricsBadge kind="plain" />
                            <span>ساده</span>
                          </span>
                        ) : (
                          <span className="text-slate-500">بدون متن</span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 hidden sm:table-cell text-slate-400 whitespace-nowrap">
                        {sourceLabel(row.source)}
                      </td>

                      <td className="py-2.5 px-3 hidden lg:table-cell font-mono tabular-nums text-slate-400 whitespace-nowrap" dir="ltr">
                        {fmtDuration(row.duration)}
                      </td>

                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={fetchingPath === row.path || !row.hasEnglishTitle}
                            onClick={() => void handleAutoFetchOne(row)}
                            title={
                              row.hasEnglishTitle
                                ? 'اسکن و انتخاب خودکار از LRCLIB'
                                : 'عنوان انگلیسی ثبت نشده است'
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-teal-500/20 text-teal-300 text-[11px] font-bold disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                          >
                            {fetchingPath === row.path ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <CloudDownload size={13} />
                            )}
                            <span className="hidden xl:inline">اسکن خودکار</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditorForTrack(row)}
                            title="ویرایش دستی یا انتخاب از LRCLIB"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 text-[11px] font-bold cursor-pointer transition-colors"
                          >
                            <Pencil size={13} />
                            <span className="hidden xl:inline">ویرایش</span>
                          </button>

                          {row.hasLyrics ? (
                            confirmDeletePath === row.path ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={deletingPath === row.path}
                                  onClick={() => void handleDeleteLyrics(row.path)}
                                  className="px-2 py-1.5 rounded-lg bg-rose-500/25 text-rose-200 text-[11px] font-bold cursor-pointer"
                                >
                                  تأیید حذف
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeletePath(null)}
                                  className="px-2 py-1.5 rounded-lg bg-white/[0.06] text-slate-300 text-[11px] cursor-pointer"
                                >
                                  لغو
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePath(row.path)}
                                title="حذف متن نوا"
                                aria-label="حذف متن نوا"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer transition-colors"
                              >
                                <Trash2 size={14} />
                              </button>
                            )
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="px-4 py-3 border-t border-white/[0.06] flex items-center justify-between gap-3 text-xs text-slate-400">
            <span className="tabular-nums">
              {totalRows.toLocaleString('fa-IR')} نوا · صفحه {page.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="w-8 h-8 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.1] flex items-center justify-center disabled:opacity-35 cursor-pointer"
                aria-label="صفحه قبل"
              >
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="w-8 h-8 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.1] flex items-center justify-center disabled:opacity-35 cursor-pointer"
                aria-label="صفحه بعد"
              >
                <ChevronLeft size={15} />
              </button>
            </div>
          </div>
        </section>
      ) : (
        <section className="rounded-2xl border border-white/[0.08] bg-[var(--adm-bg-surface)] overflow-hidden">
          <div className="p-4 flex flex-wrap items-center gap-1 border-b border-white/[0.06]">
            {([
              { id: 'all', label: 'همه' },
              { id: 'synced', label: 'زمان‌دار (E)' },
              { id: 'plain', label: 'ساده (T)' },
              { id: 'not_found', label: 'پیدا نشد' },
              { id: 'no_english_title', label: 'بدون عنوان انگلیسی' },
              { id: 'error', label: 'خطا' },
            ] as const).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setResultFilter(f.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  resultFilter === f.id ? 'bg-white/15 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="max-h-[460px] overflow-y-auto custom-scrollbar divide-y divide-white/[0.05]">
            {!job?.results?.length ? (
              <div className="py-14 text-center text-sm text-slate-500">
                هنوز نتیجه‌ای از اسکن ثبت نشده است. برای شروع، دکمه «شروع اسکن خودکار» را بزنید.
              </div>
            ) : (
              job.results.map((r, i) => {
                const meta = STATUS_META[r.status];
                return (
                  <div
                    key={`${r.path}-${r.timestamp}-${i}`}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-white/[0.02]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        {r.status === 'synced' || r.status === 'plain' ? (
                          <LyricsBadge kind={r.status} />
                        ) : null}
                        <span className="font-bold text-white truncate">{r.title}</span>
                        <span className="text-slate-500 truncate">· {r.artist || 'مداح ناشناس'}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {r.matchedTitle ? `تطبیق: ${r.matchedTitle}${r.matchedArtist ? ` — ${r.matchedArtist}` : ''}` : r.message || r.titleEn || '—'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`font-bold ${meta.className}`}>{meta.label}</span>
                      <button
                        type="button"
                        onClick={() =>
                          openEditorForTrack({
                            path: r.path,
                            title: r.title,
                            titleEn: r.titleEn,
                            artist: r.artist,
                            hasLyrics: r.status === 'synced' || r.status === 'plain',
                            lyricsKind: r.status === 'synced' || r.status === 'plain' ? r.status : null,
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 font-bold cursor-pointer"
                      >
                        ویرایش
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      {editingTrack ? (
        <CatalogLyricsModal
          track={editingTrack}
          onClose={() => setEditingTrack(null)}
          onSaved={async () => {
            setEditingTrack(null);
            await loadOverview();
            onCatalogChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}
