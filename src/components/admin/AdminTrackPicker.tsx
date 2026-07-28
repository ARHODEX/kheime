import React, { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Search, FileText, ArrowUpDown } from 'lucide-react';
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

// Direction label depends on the field: for dates/counts «نزولی» = biggest/newest first,
// for text «صعودی» = الفبایی آ→ی. We spell it out so the current direction is always visible.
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

function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  try {
    return new Date(dateStr).toLocaleDateString('fa-IR', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return dateStr;
  }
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
        <div className="shrink-0 flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-teal-500/15 border border-teal-500/30">
          <span className="text-xs font-black text-teal-200 tabular-nums">
            {selectedPaths.length.toLocaleString('fa-IR')} انتخاب — در همهٔ صفحات جستجو حفظ می‌شود
          </span>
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
            className="w-full bg-[#0f172a] border border-slate-700 rounded-lg pr-7 pl-2 py-1.5 text-xs text-white"
          />
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortBy)}
            className="bg-[#0f172a] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={toggleSortOrder}
            title="تغییر جهت مرتب‌سازی"
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-[#0f172a] border border-slate-700 text-slate-300 hover:text-white whitespace-nowrap"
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
              return (
                <div
                  key={t.path}
                  className={`group flex items-stretch gap-0 rounded-2xl border transition-all duration-200 overflow-hidden ${
                    checked
                      ? 'border-teal-500/50 bg-teal-500/10 shadow-[0_0_15px_rgba(20,184,166,0.1)]'
                      : 'border-white/5 bg-white/[0.02] hover:bg-white/[0.05] hover:border-white/20'
                  }`}
                >
                  {/* Action Buttons on the Left (RTL) */}
                  <div className="flex flex-col shrink-0 border-l border-white/5 bg-black/20 group-hover:bg-black/40 transition-colors">
                    {onEditTrack ? (
                      <button
                        type="button"
                        title="ویرایش متادیتا"
                        onClick={() => onEditTrack(t)}
                        className="flex-1 flex items-center justify-center w-12 text-teal-300/70 hover:text-teal-300 hover:bg-teal-600/20 transition-all"
                      >
                        <Pencil size={16} />
                      </button>
                    ) : null}
                    {onEditLyrics ? (
                      <button
                        type="button"
                        title="افزودن/ویرایش متن شعر"
                        onClick={() => onEditLyrics(t)}
                        className="flex-1 flex items-center justify-center w-12 text-violet-300/70 hover:text-violet-300 hover:bg-violet-600/20 transition-all border-t border-white/5"
                      >
                        <FileText size={16} />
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
                    
                    <div className="w-12 h-12 rounded-lg shrink-0 overflow-hidden bg-slate-800 border border-white/10 shadow-md">
                      {t.hasCover ? (
                        <img 
                          src={`/api/cover?file=${encodeURIComponent(t.path)}`} 
                          alt="" 
                          className="w-full h-full object-cover" 
                          loading="lazy" 
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-slate-800 text-slate-600">
                           <svg width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}><path strokeLinecap="round" strokeLinejoin="round" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" /></svg>
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 py-0.5 flex flex-col justify-center">
                      <p className={`text-[15px] font-black leading-snug line-clamp-1 transition-colors ${checked ? 'text-teal-100' : 'text-slate-100'}`}>
                        {t.title || t.name}
                      </p>
                      <div className="flex items-center gap-2 mt-1">
                        <p className="text-[13px] text-slate-400 truncate">{t.artist || 'هنرمند نامشخص'}</p>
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
                         <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs font-bold tabular-nums shadow-[inset_0_0_8px_rgba(16,185,129,0.05)]">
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
