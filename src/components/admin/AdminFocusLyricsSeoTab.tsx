import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  Lock,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';

type AdminFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

interface FocusLyricEntryRow {
  id: string;
  trackKey: string;
  trackSlug: string;
  lyricSlug: string;
  phrase: string;
  startSec?: number;
  seoTitle: string;
  seoDescription: string;
  status: 'index_self' | 'canonical_parent' | 'noindex';
  source: 'flash_lite' | 'deterministic' | 'manual';
  score: number;
  manualLocked: boolean;
  updatedAt: number;
  url: string;
}

interface FocusLyricGroupRow {
  trackKey: string;
  trackId?: string;
  shareCode?: string;
  trackSlug: string;
  trackTitle: string;
  artistName: string;
  trackUrl: string;
  updatedAt: number;
  entries: FocusLyricEntryRow[];
}

interface FocusLyricStats {
  totalGroups: number;
  totalEntries: number;
  indexSelfCount: number;
  canonicalParentCount: number;
  noindexCount: number;
  flashLiteCount: number;
  deterministicCount: number;
  lockedCount: number;
  origin: string;
}

const STATUS_META: Record<
  FocusLyricEntryRow['status'],
  { label: string; className: string }
> = {
  index_self: {
    label: 'ایندکس مستقل (Self Canonical)',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  canonical_parent: {
    label: 'ارجاع به ترک اصلی',
    className: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  noindex: {
    label: 'noindex',
    className: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
  },
};

const SOURCE_LABELS: Record<FocusLyricEntryRow['source'], string> = {
  flash_lite: 'Flash Lite',
  deterministic: 'قاعده‌محور',
  manual: 'دستی',
};

export function AdminFocusLyricsSeoTab({ adminFetch }: { adminFetch: AdminFetchFn }) {
  const [stats, setStats] = useState<FocusLyricStats | null>(null);
  const [groups, setGroups] = useState<FocusLyricGroupRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'index_self' | 'canonical_parent' | 'noindex'>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'flash_lite' | 'deterministic' | 'manual' | 'locked'>('all');
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState<'auto' | 'deterministic' | null>(null);

  const [editing, setEditing] = useState<FocusLyricEntryRow | null>(null);
  const [draftSlug, setDraftSlug] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftStatus, setDraftStatus] = useState<FocusLyricEntryRow['status']>('index_self');
  const [draftLocked, setDraftLocked] = useState(true);
  const [saving, setSaving] = useState(false);

  const [deleteConfirm, setDeleteConfirm] = useState<{
    scope: 'entry' | 'group' | 'legacy' | 'all';
    trackKey?: string;
    entryId?: string;
    label: string;
  } | null>(null);
  const [keepLockedOnDelete, setKeepLockedOnDelete] = useState(true);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(
    async (targetPage = page) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          limit: '20',
          status: statusFilter,
          source: sourceFilter,
        });
        if (query.trim()) params.set('q', query.trim());
        const res = await adminFetch(`/api/admin/seo/focus-lyrics?${params.toString()}`);
        if (!res.ok) return;
        const data = await res.json();
        setStats(data.stats || null);
        setGroups(Array.isArray(data.items) ? data.items : []);
        setTotal(Number(data.total || 0));
        setHasMore(Boolean(data.hasMore));
      } finally {
        setLoading(false);
      }
    },
    [adminFetch, page, query, sourceFilter, statusFilter],
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData(page);
    }, 180);
    return () => clearTimeout(t);
  }, [loadData, page]);

  const handleBatchGenerate = async (mode: 'auto' | 'deterministic', trackPath?: string) => {
    setGenerating(mode);
    try {
      const res = await adminFetch('/api/admin/seo/focus-lyrics/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          limit: trackPath ? 1 : 12,
          ...(trackPath ? { trackPath } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(String(data?.message || 'خطا در تولید عبارات کانونی سئو'));
        return;
      }
      const aiCount = Number(data.aiGeneratedCount || 0);
      const genCount = Number(data.generatedGroups || 0);
      const fbCount = Number(data.fallbackUsedCount || 0);
      const skipCount = Number(data.skippedExistingCount || 0);
      if (genCount === 0) {
        toast.info(String(data?.notes?.[0] || data?.message || 'مورد جدیدی برای پردازش باقی نمانده است.'));
      } else {
        const parts = [`${genCount.toLocaleString('fa-IR')} نوا پردازش شد`];
        if (aiCount > 0) parts.push(`${aiCount.toLocaleString('fa-IR')} با Flash Lite`);
        if (fbCount > 0) parts.push(`${fbCount.toLocaleString('fa-IR')} با موتور بدون AI`);
        if (skipCount > 0) parts.push(`${skipCount.toLocaleString('fa-IR')} قبلاً پردازش‌شده`);
        toast.success(parts.join(' · '));
        if (Array.isArray(data.notes) && data.notes.length > 0) {
          toast.info(String(data.notes[0]));
        }
      }
      void loadData(1);
      setPage(1);
    } catch {
      toast.error('خطا در ارتباط با سرور هنگام تولید سئو');
    } finally {
      setGenerating(null);
    }
  };

  const openEdit = (entry: FocusLyricEntryRow) => {
    setEditing(entry);
    setDraftSlug(entry.lyricSlug);
    setDraftTitle(entry.seoTitle);
    setDraftDesc(entry.seoDescription);
    setDraftStatus(entry.status);
    setDraftLocked(entry.manualLocked);
  };

  const saveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/seo/focus-lyrics', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackKey: editing.trackKey,
          entryId: editing.id,
          lyricSlug: draftSlug.trim(),
          seoTitle: draftTitle.trim(),
          seoDescription: draftDesc.trim(),
          status: draftStatus,
          manualLocked: draftLocked,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(String(data?.message || 'خطا در ذخیره عبارت کانونی'));
        return;
      }
      toast.success('تنظیمات عبارت کانونی ذخیره شد (کش و نقشه سایت تازه‌سازی شدند)');
      setEditing(null);
      void loadData(page);
    } finally {
      setSaving(false);
    }
  };

  const executeDelete = async (overrideScope?: 'legacy' | 'all') => {
    if (!deleteConfirm) return;
    const scope = overrideScope || deleteConfirm.scope;
    setDeleting(true);
    try {
      const res = await adminFetch('/api/admin/seo/focus-lyrics', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          ...(deleteConfirm.trackKey ? { trackKey: deleteConfirm.trackKey } : {}),
          ...(deleteConfirm.entryId ? { entryId: deleteConfirm.entryId } : {}),
          keepLocked: scope === 'entry' ? false : keepLockedOnDelete,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(String(data?.message || 'خطا در حذف عبارات کانونی سئو'));
        return;
      }
      const removedEntries = Number(data.deletedEntries || 0);
      const removedGroups = Number(data.deletedGroups || 0);
      if (removedEntries === 0 && removedGroups === 0) {
        toast.info('مورد منطبقی برای حذف پیدا نشد.');
      } else {
        toast.success(
          `${removedEntries.toLocaleString('fa-IR')} عبارت از ${removedGroups.toLocaleString('fa-IR')} نوا حذف شد (کش و نقشه سایت تازه‌سازی شدند).`,
        );
      }
      setDeleteConfirm(null);
      if (scope === 'all' || scope === 'legacy') {
        setPage(1);
        void loadData(1);
      } else {
        void loadData(page);
      }
    } catch {
      toast.error('خطا در ارتباط با سرور هنگام حذف');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header & Batch Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[var(--adm-bg-surface)] border border-white/10 rounded-[var(--kh-radius-lg)] p-5">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-400" />
            مدیریت سئوی عبارات کانونی لیریکس (ضد محتوای تکراری گوگل)
          </h3>
          <p className="text-xs text-zinc-400 mt-1">
            تنها ۳ تا ۶ بیت شاخص هر نوا ایندکس مستقل می‌گیرند؛ سایر URLهای بیت‌محور به‌صورت خودکار canonical به ترک اصلی می‌شوند و همه عنوان‌ها دارای «(نسخه کامل)» هستند.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/sitemap-lyric-phrases.xml"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5"
          >
            <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
            <span dir="ltr">sitemap-lyric-phrases.xml</span>
          </a>
          <button
            type="button"
            disabled={generating !== null}
            onClick={() => void handleBatchGenerate('deterministic')}
            className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-50 text-xs text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            {generating === 'deterministic' ? 'در حال تولید...' : 'تولید بدون AI'}
          </button>
          <button
            type="button"
            disabled={generating !== null || deleting || !stats || stats.totalEntries === 0}
            onClick={() => {
              setKeepLockedOnDelete(true);
              setDeleteConfirm({
                scope: 'legacy',
                label: 'پاک‌سازی عبارات کانونی (قدیمی یا همه)',
              });
            }}
            className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 disabled:opacity-40 text-xs text-rose-300 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            پاک‌سازی عبارات
          </button>
          <button
            type="button"
            disabled={generating !== null}
            onClick={() => void handleBatchGenerate('auto')}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-black font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${generating === 'auto' ? 'animate-spin' : ''}`} />
            {generating === 'auto' ? 'در حال تولید هوشمند...' : 'تولید دسته‌ای با Flash Lite'}
          </button>
        </div>
      </div>

      {/* Stats Strip */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-zinc-400">نواهای پردازش‌شده</div>
            <div className="text-2xl font-bold text-white mt-1">{stats.totalGroups.toLocaleString('fa-IR')}</div>
          </div>
          <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-zinc-400">عبارات ایندکس مستقل</div>
            <div className="text-2xl font-bold text-emerald-400 mt-1">
              {stats.indexSelfCount.toLocaleString('fa-IR')}
              <span className="text-xs text-zinc-500 font-normal mr-1">
                از {stats.totalEntries.toLocaleString('fa-IR')}
              </span>
            </div>
          </div>
          <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-zinc-400">Flash Lite / قاعده‌محور</div>
            <div className="text-2xl font-bold text-sky-400 mt-1">
              {stats.flashLiteCount.toLocaleString('fa-IR')} / {stats.deterministicCount.toLocaleString('fa-IR')}
            </div>
          </div>
          <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-zinc-400">قفل‌شده دستی</div>
            <div className="text-2xl font-bold text-amber-400 mt-1">{stats.lockedCount.toLocaleString('fa-IR')}</div>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-[var(--kh-radius-lg)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-bold text-white">
            فهرست عبارات کانونی ({total.toLocaleString('fa-IR')} نوا)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="جستجوی مصرع، عنوان یا مداح..."
                className="pr-9 pl-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white w-56"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as typeof statusFilter);
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
            >
              <option value="all">همه وضعیت‌ها</option>
              <option value="index_self">ایندکس مستقل (index_self)</option>
              <option value="canonical_parent">ارجاع به ترک اصلی</option>
              <option value="noindex">noindex</option>
            </select>
            <select
              value={sourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value as typeof sourceFilter);
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
            >
              <option value="all">همه منابع</option>
              <option value="flash_lite">Flash Lite</option>
              <option value="deterministic">قاعده‌محور (بدون AI)</option>
              <option value="manual">ویرایش دستی</option>
              <option value="locked">فقط قفل‌شده</option>
            </select>
          </div>
        </div>

        {loading && groups.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-400">در حال بارگذاری عبارات کانونی...</div>
        ) : groups.length === 0 ? (
          <div className="py-10 text-center text-xs text-zinc-500">
            هنوز عبارت کانونی‌ای ثبت نشده است. روی «تولید دسته‌ای با Flash Lite» یا «تولید بدون AI» بزنید.
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((g) => (
              <div
                key={g.trackKey}
                className="rounded-xl border border-white/10 bg-black/25 overflow-hidden"
              >
                <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-sm font-bold text-white">{g.trackTitle}</span>
                    {g.artistName ? (
                      <span className="text-xs text-zinc-400 mr-2">— {g.artistName}</span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={`/s/${encodeURIComponent(g.shareCode || g.trackId || g.trackSlug)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                      className="text-[11px] font-mono text-emerald-400 hover:underline"
                    >
                      /s/{g.shareCode || g.trackId || g.trackSlug}
                    </a>
                    <button
                      type="button"
                      disabled={generating !== null}
                      onClick={() => void handleBatchGenerate('auto', g.trackKey)}
                      className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] text-zinc-200 cursor-pointer"
                    >
                      بازتولید
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      title="حذف همه عبارات این نوا"
                      onClick={() => {
                        setKeepLockedOnDelete(false);
                        setDeleteConfirm({
                          scope: 'group',
                          trackKey: g.trackKey,
                          label: `همه عبارات نوای «${g.trackTitle}»`,
                        });
                      }}
                      className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-white/5">
                  {g.entries.map((e) => {
                    const sm = STATUS_META[e.status];
                    return (
                      <div
                        key={e.id}
                        className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-white/[0.02]"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold text-white">«{e.phrase}»</span>
                            <span className={`text-[10px] px-2 py-0.5 rounded-full border ${sm.className}`}>
                              {sm.label}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-zinc-300">
                              {SOURCE_LABELS[e.source]}
                            </span>
                            {e.manualLocked && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300">
                                <Lock className="w-3 h-3" /> قفل‌شده
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-400 truncate">{e.seoTitle}</div>
                          <a
                            href={`/s/${encodeURIComponent(g.shareCode || g.trackId || g.trackSlug)}/${encodeURIComponent(e.lyricSlug)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            dir="rtl"
                            className="inline-block text-[11px] font-medium text-zinc-400 hover:text-emerald-300"
                          >
                            <span dir="ltr" className="font-mono">/s/{g.shareCode || g.trackId || g.trackSlug}/</span>
                            {e.lyricSlug}
                          </a>
                        </div>
                        <div className="shrink-0 self-start lg:self-center flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(e)}
                            className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            ویرایش
                          </button>
                          <button
                            type="button"
                            disabled={deleting}
                            title="حذف این عبارت"
                            onClick={() =>
                              setDeleteConfirm({
                                scope: 'entry',
                                trackKey: e.trackKey,
                                entryId: e.id,
                                label: `عبارت «${e.phrase}»`,
                              })
                            }
                            className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-3 py-1.5 rounded-lg bg-white/5 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
          >
            صفحه قبل
          </button>
          <span className="text-xs text-zinc-400">صفحه {page.toLocaleString('fa-IR')}</span>
          <button
            type="button"
            disabled={!hasMore}
            onClick={() => setPage((p) => p + 1)}
            className="px-3 py-1.5 rounded-lg bg-white/5 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
          >
            صفحه بعد
          </button>
        </div>
      </div>

      {/* Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[var(--adm-bg-surface)] border border-white/10 rounded-[var(--kh-radius-lg)] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ویرایش عبارت کانونی سئو
              </h4>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2">
              «{editing.phrase}»
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">اسلاگ عبارت در URL (پشتیبانی از فارسی، عربی، ترکی و انگلیسی)</span>
              <input
                type="text"
                dir="auto"
                value={draftSlug}
                onChange={(e) => setDraftSlug(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">عنوان سئو (برچسب «(نسخه کامل)» خودکار حفظ می‌شود)</span>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">توضیحات متا اختصاصی</span>
              <textarea
                rows={3}
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="space-y-1">
                <span className="block text-xs text-zinc-300">وضعیت ایندکس گوگل</span>
                <select
                  value={draftStatus}
                  onChange={(e) => setDraftStatus(e.target.value as FocusLyricEntryRow['status'])}
                  className="px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
                >
                  <option value="index_self">ایندکس مستقل (Self Canonical)</option>
                  <option value="canonical_parent">ارجاع Canonical به ترک اصلی</option>
                  <option value="noindex">noindex (بدون ایندکس)</option>
                </select>
              </label>

              <button
                type="button"
                onClick={() => setDraftLocked((v) => !v)}
                className={`mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs cursor-pointer ${
                  draftLocked
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                    : 'bg-white/5 border-white/10 text-zinc-300'
                }`}
              >
                {draftLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                {draftLocked ? 'قفل دستی فعال (در بازتولید حفظ می‌شود)' : 'باز (قابل بازتولید)'}
              </button>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-xs text-zinc-300 cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveEdit()}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-black font-bold text-xs cursor-pointer"
              >
                {saving ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete / Cleanup Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[var(--adm-bg-surface)] border border-rose-500/25 rounded-[var(--kh-radius-lg)] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-400" />
                تأیید حذف عبارات کانونی سئو
              </h4>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteConfirm(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteConfirm.scope === 'legacy' || deleteConfirm.scope === 'all' ? (
              <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
                <p>
                  برای اینکه عبارات با ساختار جدید{' '}
                  <span dir="ltr" className="font-mono text-emerald-300">/s/کد/متن-فارسی</span>{' '}
                  بازتولید شوند، می‌توانید فقط اسلاگ‌های قدیمی (لاتین/فینگلیش) یا همه عبارات را پاک کنید.
                </p>
                <label className="flex items-center gap-2 text-zinc-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={keepLockedOnDelete}
                    onChange={(e) => setKeepLockedOnDelete(e.target.checked)}
                    className="rounded border-white/20 bg-black/40"
                  />
                  <span>حفظ موارد قفل‌شده دستی</span>
                </label>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
                <p>آیا مطمئن هستید که می‌خواهید {deleteConfirm.label} حذف شود؟</p>
                {deleteConfirm.scope === 'group' && (
                  <label className="flex items-center gap-2 text-zinc-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={keepLockedOnDelete}
                      onChange={(e) => setKeepLockedOnDelete(e.target.checked)}
                      className="rounded border-white/20 bg-black/40"
                    />
                    <span>حفظ عبارات قفل‌شده دستی</span>
                  </label>
                )}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteConfirm(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-xs text-zinc-300 cursor-pointer"
              >
                انصراف
              </button>
              {deleteConfirm.scope === 'legacy' || deleteConfirm.scope === 'all' ? (
                <>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void executeDelete('legacy')}
                    className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 disabled:opacity-50 text-amber-200 font-bold text-xs cursor-pointer"
                  >
                    {deleting ? 'در حال پاک‌سازی...' : 'فقط قدیمی‌ها (فینگلیش)'}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void executeDelete('all')}
                    className="px-3.5 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
                  >
                    {deleting ? 'در حال پاک‌سازی...' : 'پاک‌سازی همه'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void executeDelete()}
                  className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-600 disabled:opacity-50 text-white font-bold text-xs cursor-pointer"
                >
                  {deleting ? 'در حال حذف...' : 'بله، حذف شود'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
