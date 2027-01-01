import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Languages,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { adminFetch } from '../../lib/adminFetch';
import { Skeleton } from '../ui/Skeleton';

type LangFilter = 'all' | 'en' | 'tr' | 'az' | 'latin';

interface NonPersianTrackRow {
  path: string;
  trackId?: string;
  title: string;
  rawName: string;
  artist: string;
  album: string;
  titleEn?: string;
  language: 'en' | 'tr' | 'az' | 'latin';
  languageLabel: string;
  confidence: 'high' | 'medium';
  reason: string;
}

interface ScanCounts {
  total: number;
  en: number;
  tr: number;
  az: number;
  latin: number;
}

const LANG_TABS: Array<{ id: LangFilter; label: string }> = [
  { id: 'all', label: 'همه' },
  { id: 'en', label: 'انگلیسی' },
  { id: 'tr', label: 'ترکی استانبولی' },
  { id: 'az', label: 'ترکی آذری' },
  { id: 'latin', label: 'لاتین / فینگلیش' },
];

const LANG_BADGE_STYLES: Record<NonPersianTrackRow['language'], string> = {
  en: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  tr: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  az: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  latin: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
};

export function AdminNonPersianTitlesPanel({ isOwner }: { isOwner: boolean }) {
  const [lang, setLang] = useState<LangFilter>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [counts, setCounts] = useState<ScanCounts>({ total: 0, en: 0, tr: 0, az: 0, latin: 0 });
  const [items, setItems] = useState<NonPersianTrackRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [suggestingPath, setSuggestingPath] = useState<string | null>(null);
  const [savingPath, setSavingPath] = useState<string | null>(null);
  const [batchSuggesting, setBatchSuggesting] = useState(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchSize, setBatchSize] = useState<number>(20);
  const [hasScanned, setHasScanned] = useState(false);

  const runScan = useCallback(async (targetLang: LangFilter = lang, targetQuery: string = query) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ lang: targetLang, limit: '200' });
      if (targetQuery.trim()) qs.set('q', targetQuery.trim());
      const res = await adminFetch(`/api/admin/ai/non-persian-titles?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'خطا در اسکن عنوان‌ها');
      setCounts(data.counts || { total: 0, en: 0, tr: 0, az: 0, latin: 0 });
      setItems(Array.isArray(data.items) ? data.items : []);
      setHasScanned(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'اسکن عنوان‌های غیرفارسی ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [lang, query]);

  useEffect(() => {
    void runScan('all', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const suggestOne = async (
    row: NonPersianTrackRow,
    silent = false,
  ): Promise<{ titleFa: string | null; error?: string }> => {
    setSuggestingPath(row.path);
    try {
      const res = await adminFetch('/api/admin/ai/non-persian-titles/suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: row.title,
          artist: row.artist,
          rawName: row.rawName,
          language: row.language,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok || !data.titleFa) {
        const msg = String(data?.message || data?.error || `پیشنهاد هوش مصنوعی دریافت نشد (کد ${res.status}).`);
        if (!silent) toast.error(msg);
        return { titleFa: null, error: msg };
      }
      setDrafts((prev) => ({ ...prev, [row.path]: String(data.titleFa) }));
      if (!silent) toast.success('پیشنهاد فارسی آماده شد.');
      return { titleFa: String(data.titleFa) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ارتباط با سرویس ترجمه برقرار نشد.';
      if (!silent) toast.error(msg);
      return { titleFa: null, error: msg };
    } finally {
      setSuggestingPath(null);
    }
  };

  const suggestBatch = async () => {
    if (!isOwner || items.length === 0 || batchSuggesting) return;
    const targets = items.filter((it) => !String(drafts[it.path] || '').trim()).slice(0, batchSize);
    if (targets.length === 0) {
      toast.info('برای همه موارد نمایش‌داده‌شده پیش‌نویس آماده است.');
      return;
    }
    setBatchSuggesting(true);
    let ok = 0;
    let firstError = '';
    try {
      for (const row of targets) {
        const res = await suggestOne(row, true);
        if (res.titleFa) {
          ok++;
        } else if (!firstError && res.error) {
          firstError = res.error;
        }
      }
      if (ok > 0) {
        toast.success(`${ok.toLocaleString('fa-IR')} عنوان فارسی پیشنهاد داده شد.`);
        if (firstError && ok < targets.length) {
          toast.info(`برخی موارد ناموفق بودند: ${firstError}`);
        }
      } else {
        toast.error(firstError || 'پیشنهادی دریافت نشد؛ وضعیت هوش مصنوعی را بررسی کنید.');
      }
    } finally {
      setBatchSuggesting(false);
    }
  };

  const saveOne = async (row: NonPersianTrackRow) => {
    const titleFa = String(drafts[row.path] || '').trim();
    if (!titleFa) {
      toast.error('ابتدا عنوان فارسی را وارد کنید.');
      return;
    }
    setSavingPath(row.path);
    try {
      const res = await adminFetch('/api/admin/ai/non-persian-titles/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: row.path, titleFa }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.appliedCount) {
        toast.error(data.message || 'ذخیره عنوان فارسی ناموفق بود.');
        return;
      }
      toast.success('عنوان فارسی ذخیره شد.');
      setItems((prev) => prev.filter((it) => it.path !== row.path));
      setCounts((prev) => ({
        ...prev,
        total: Math.max(0, prev.total - 1),
        [row.language]: Math.max(0, prev[row.language] - 1),
      }));
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[row.path];
        return next;
      });
    } catch {
      toast.error('خطا در ذخیره عنوان فارسی.');
    } finally {
      setSavingPath(null);
    }
  };

  const saveAllDrafts = async () => {
    if (!isOwner || batchSaving) return;
    const updates = items
      .map((it) => ({ path: it.path, titleFa: String(drafts[it.path] || '').trim(), language: it.language }))
      .filter((u) => u.titleFa.length > 0);
    if (updates.length === 0) {
      toast.info('هیچ پیش‌نویس آماده‌ای برای ذخیره وجود ندارد.');
      return;
    }
    setBatchSaving(true);
    try {
      const res = await adminFetch('/api/admin/ai/non-persian-titles/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates: updates.map(({ path, titleFa }) => ({ path, titleFa })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'ذخیره گروهی ناموفق بود.');
      toast.success(`${Number(data.appliedCount || 0).toLocaleString('fa-IR')} عنوان فارسی ذخیره شد.`);
      const savedSet = new Set((data.updated || []).map((u: { path: string }) => u.path));
      setItems((prev) => prev.filter((it) => !savedSet.has(it.path)));
      void runScan(lang, query);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره گروهی ناموفق بود.');
    } finally {
      setBatchSaving(false);
    }
  };

  const readyDraftCount = items.filter((it) => String(drafts[it.path] || '').trim().length > 0).length;

  return (
    <section
      className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-4"
      dir="rtl"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-500/25 flex items-center justify-center text-teal-300 shrink-0 mt-0.5">
            <Languages size={18} />
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-black text-white">
              اسکن عنوان‌های بدون معادل فارسی
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              شناسایی خودکار نواهای انگلیسی، ترکی استانبولی، ترکی آذری و لاتین برای ترجمه و فارسی‌سازی عنوان
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void runScan(lang, query)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-xs font-bold text-slate-200 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            اسکن مجدد
          </button>

          {isOwner && items.length > 0 ? (
            <div className="inline-flex items-center gap-1.5">
              <select
                value={batchSize}
                onChange={(e) => setBatchSize(Number(e.target.value))}
                disabled={batchSuggesting}
                aria-label="تعداد پیشنهاد گروهی"
                className="bg-black/30 border border-white/10 rounded-xl px-2 py-2 text-xs text-slate-200 outline-none"
              >
                <option value={8}>۸</option>
                <option value={20}>۲۰</option>
                <option value={50}>۵۰</option>
              </select>
              <button
                type="button"
                disabled={batchSuggesting}
                onClick={() => void suggestBatch()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/35 text-xs font-bold text-teal-200 disabled:opacity-50 cursor-pointer"
              >
                {batchSuggesting ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                پیشنهاد گروهی ({batchSize.toLocaleString('fa-IR')} مورد)
              </button>
            </div>
          ) : null}

          {isOwner && readyDraftCount > 0 ? (
            <button
              type="button"
              disabled={batchSaving}
              onClick={() => void saveAllDrafts()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-black text-xs font-black disabled:opacity-50 cursor-pointer"
            >
              {batchSaving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
              ذخیره همه ({readyDraftCount.toLocaleString('fa-IR')})
            </button>
          ) : null}
        </div>
      </div>

      {/* Filter tabs + search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {LANG_TABS.map((tab) => {
            const count =
              tab.id === 'all' ? counts.total : counts[tab.id];
            const active = lang === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setLang(tab.id);
                  void runScan(tab.id, query);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-teal-500 text-black border-teal-400'
                    : 'bg-white/[0.04] text-slate-300 border-white/10 hover:bg-white/[0.08]'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`tabular-nums ${active ? 'text-black/75' : 'text-slate-400'}`}>
                  {count.toLocaleString('fa-IR')}
                </span>
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runScan(lang, query);
          }}
          className="flex items-center gap-2 bg-black/25 border border-white/10 rounded-xl px-3 py-2 w-full sm:w-64"
        >
          <Search size={14} className="text-slate-400 shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="فیلتر عنوان یا مداح…"
            className="flex-1 bg-transparent text-xs text-white placeholder:text-slate-500 outline-none"
          />
        </form>
      </div>

      {/* Results list */}
      {loading ? (
        <div className="space-y-2.5 py-2" role="status" aria-label="در حال اسکن کتابخانه">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="rounded-xl border border-white/8 bg-white/[0.02] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <Skeleton height="14px" width="46%" rounded="sm" />
                <Skeleton height="22px" width="84px" rounded="full" />
              </div>
              <Skeleton height="36px" width="100%" rounded="md" />
            </div>
          ))}
        </div>
      ) : hasScanned && items.length === 0 ? (
        <div className="py-10 text-center rounded-xl border border-dashed border-white/10 bg-white/[0.02]">
          <p className="text-sm font-bold text-emerald-300">همه عنوان‌ها در این دسته دارای معادل فارسی هستند.</p>
          <p className="text-xs text-slate-500 mt-1">هیچ نوای انگلیسی، ترکی یا آذری بدون عنوان فارسی پیدا نشد.</p>
        </div>
      ) : (
        <div className="space-y-2.5 max-h-[520px] overflow-y-auto pl-1 custom-scrollbar">
          {items.map((row) => {
            const draftVal = drafts[row.path] ?? '';
            const busySuggest = suggestingPath === row.path;
            const busySave = savingPath === row.path;
            return (
              <div
                key={row.path}
                className="rounded-xl border border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.035] p-3.5 space-y-2.5 transition-colors"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-white break-words" dir="ltr" style={{ textAlign: 'right' }}>
                      {row.title}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                      {[row.artist || 'مداح ناشناس', row.album, row.reason].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${LANG_BADGE_STYLES[row.language]}`}
                  >
                    {row.languageLabel}
                  </span>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <input
                    type="text"
                    value={draftVal}
                    disabled={!isOwner}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [row.path]: e.target.value }))}
                    placeholder="عنوان فارسی را وارد کنید یا پیشنهاد هوش مصنوعی بگیرید…"
                    className="flex-1 min-h-[38px] rounded-xl bg-black/35 border border-white/10 focus:border-teal-500/60 px-3 text-xs text-white placeholder:text-slate-500 outline-none disabled:opacity-60"
                  />
                  {isOwner ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busySuggest || batchSuggesting}
                        onClick={() => void suggestOne(row)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 text-xs font-bold text-teal-300 disabled:opacity-50 cursor-pointer"
                      >
                        {busySuggest ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                        پیشنهاد
                      </button>
                      <button
                        type="button"
                        disabled={busySave || !draftVal.trim()}
                        onClick={() => void saveOne(row)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-teal-500 hover:bg-teal-400 text-black text-xs font-black disabled:opacity-40 cursor-pointer"
                      >
                        {busySave ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                        ذخیره
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
