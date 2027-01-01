import React, { useEffect, useState, useCallback } from 'react';
import {
  Globe,
  RefreshCw,
  Save,
  ExternalLink,
  Search,
  CheckCircle2,
  FileText,
  Sparkles,
  Link2,
  Edit3,
  X,
  Eye,
  Copy,
} from 'lucide-react';
import { toast } from 'sonner';
import { AdminFocusLyricsSeoTab } from './AdminFocusLyricsSeoTab';

interface SeoSettings {
  siteName: string;
  siteUrl: string;
  defaultTitle: string;
  defaultDescription: string;
  defaultKeywords: string;
  defaultOgImage: string;
  titleTemplate: string;
  lyricsTitleTemplate: string;
  lyricsDescriptionTemplate: string;
  trackTitleTemplate: string;
  trackDescriptionTemplate: string;
  artistTitleTemplate: string;
  artistDescriptionTemplate: string;
  robotsDisallowPaths: string[];
  googleSiteVerification: string;
  bingSiteVerification: string;
  indexTracksInSitemap: boolean;
  indexArtistsInSitemap: boolean;
  indexLyricsInSitemap: boolean;
}

interface SeoOverviewItem {
  path: string;
  shareCode?: string | null;
  title: string;
  artist: string;
  artists?: string[];
  album: string;
  hasCover: boolean;
  hasLyrics: boolean;
  customSlug: string;
  effectiveSlug: string;
  lyricsSlug: string;
  seoDescription: string;
  trackUrl: string;
  lyricsUrl: string | null;
}

interface SeoStats {
  totalTracks: number;
  tracksWithLyrics: number;
  lyricsHtmlFiles: number;
  customSlugCount: number;
  customDescCount: number;
  origin: string;
}

type AdminFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export function AdminSeoPanel({ adminFetch }: { adminFetch: AdminFetchFn }) {
  const [activeTab, setActiveTab] = useState<'general' | 'focus_lyrics'>('general');
  const [settings, setSettings] = useState<SeoSettings | null>(null);
  const [disallowText, setDisallowText] = useState('');
  const [effectiveOrigin, setEffectiveOrigin] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  const [stats, setStats] = useState<SeoStats | null>(null);
  const [items, setItems] = useState<SeoOverviewItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'with_lyrics' | 'missing_lyrics' | 'custom_seo'>('all');
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [regenerating, setRegenerating] = useState(false);

  const [editingRow, setEditingRow] = useState<SeoOverviewItem | null>(null);
  const [draftSlug, setDraftSlug] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [savingRow, setSavingRow] = useState(false);

  const [previewDoc, setPreviewDoc] = useState<{ path: string; title: string; content: string } | null>(null);
  const [previewLoading, setPreviewLoading] = useState<string | null>(null);

  const openSeoFilePreview = async (filePath: string, title: string) => {
    setPreviewLoading(filePath);
    try {
      const res = await fetch(`${filePath}?_=${Date.now()}`, { cache: 'no-store' });
      const text = await res.text();
      if (!res.ok) {
        toast.error(`خطا در خواندن ${title} (HTTP ${res.status})`);
        return;
      }
      setPreviewDoc({ path: filePath, title, content: text });
    } catch {
      toast.error(`دریافت ${title} ناموفق بود`);
    } finally {
      setPreviewLoading(null);
    }
  };

  const loadSettings = useCallback(async () => {
    try {
      const res = await adminFetch('/api/admin/seo/settings');
      if (!res.ok) return;
      const data = await res.json();
      if (data.settings) {
        setSettings(data.settings);
        setDisallowText(
          Array.isArray(data.settings.robotsDisallowPaths)
            ? data.settings.robotsDisallowPaths.join('\n')
            : '',
        );
      }
      if (data.effectiveOrigin) setEffectiveOrigin(data.effectiveOrigin);
    } catch {
      /* noop */
    }
  }, [adminFetch]);

  const loadOverview = useCallback(
    async (targetPage = page) => {
      setLoadingOverview(true);
      try {
        const params = new URLSearchParams({
          page: String(targetPage),
          limit: '30',
          filter,
        });
        if (query.trim()) params.set('q', query.trim());
        const res = await adminFetch(`/api/admin/seo/overview?${params.toString()}`);
        if (!res.ok) return;
        const data = await res.json();
        setStats(data.stats || null);
        setItems(Array.isArray(data.items) ? data.items : []);
        setTotal(Number(data.total || 0));
        setHasMore(Boolean(data.hasMore));
      } finally {
        setLoadingOverview(false);
      }
    },
    [adminFetch, filter, page, query],
  );

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadOverview(page);
    }, 180);
    return () => clearTimeout(t);
  }, [loadOverview, page]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    try {
      const payload = {
        ...settings,
        robotsDisallowPaths: disallowText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
      };
      const res = await adminFetch('/api/admin/seo/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.message || 'خطا در ذخیره تنظیمات سئو');
        return;
      }
      if (data.settings) setSettings(data.settings);
      if (data.effectiveOrigin) setEffectiveOrigin(data.effectiveOrigin);
      toast.success('تنظیمات سئو ذخیره و نقشه سایت به‌روزرسانی شد');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRegenerateAllLyrics = async () => {
    setRegenerating(true);
    try {
      const res = await adminFetch('/api/admin/seo/regenerate-lyrics', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(String(data?.message || data?.error || 'خطا در بازتولید صفحات متن نواها'));
        return;
      }
      toast.success(`${Number(data.generated || 0).toLocaleString('fa-IR')} صفحه سئوشده متن نواها بازتولید شد`);
      void loadOverview(page);
    } catch {
      toast.error('ارتباط با سرور هنگام بازتولید برقرار نشد');
    } finally {
      setRegenerating(false);
    }
  };

  const openEditRow = (row: SeoOverviewItem) => {
    setEditingRow(row);
    setDraftSlug(row.customSlug || '');
    setDraftDesc(row.seoDescription || '');
  };

  const saveEditRow = async () => {
    if (!editingRow) return;
    setSavingRow(true);
    try {
      const res = await adminFetch('/api/admin/seo/track', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: editingRow.path,
          customSlug: draftSlug.trim(),
          seoDescription: draftDesc.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.message || 'خطا در ذخیره اسلاگ/توضیحات سئو');
        return;
      }
      toast.success('آدرس و متای سئوی نوای انتخاب‌شده ذخیره شد');
      setEditingRow(null);
      void loadOverview(page);
    } finally {
      setSavingRow(false);
    }
  };

  const baseOrigin = effectiveOrigin || stats?.origin || window.location.origin;

  return (
    <div className="space-y-6 text-right" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[var(--adm-bg-surface)] border border-white/10 rounded-[var(--kh-radius-lg)] p-5">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Globe className="w-5 h-5 text-emerald-400" />
            زیرساخت سئو، گوگل و صفحات متن نواها
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            مدیریت عنوان‌های متا، اسلاگ‌های تمیز انگلیسی، نقشه سایت XML، فایل robots.txt و لندینگ‌های ایندکس‌پذیر متن نواها
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {[
            { path: '/sitemap.xml', label: 'sitemap.xml' },
            { path: '/sitemap-lyrics.xml', label: 'sitemap-lyrics.xml' },
            { path: '/sitemap-lyric-phrases.xml', label: 'sitemap-lyric-phrases.xml' },
            { path: '/robots.txt', label: 'robots.txt' },
          ].map((doc) => (
            <div key={doc.path} className="inline-flex items-center rounded-xl bg-white/5 border border-white/10 overflow-hidden">
              <button
                type="button"
                onClick={() => void openSeoFilePreview(doc.path, doc.label)}
                disabled={previewLoading === doc.path}
                className="px-3 py-2 hover:bg-white/10 text-xs text-zinc-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                title={`پیش‌نمایش ${doc.label}`}
              >
                <Eye className="w-3.5 h-3.5 text-emerald-400" />
                <span>{doc.label}</span>
              </button>
              <a
                href={doc.path}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2 py-2 border-r border-white/10 hover:bg-white/10 text-zinc-400 hover:text-white"
                title={`باز کردن مستقیم ${doc.label}`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          ))}
          <button
            type="button"
            onClick={handleRegenerateAllLyrics}
            disabled={regenerating}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-black font-bold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
            {regenerating ? 'در حال بازتولید...' : 'بازتولید صفحات متن گوگل'}
          </button>
        </div>
      </div>

      {/* Sub-navigation between General SEO & Focus Lyric Phrases */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('general')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
            activeTab === 'general'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'text-zinc-400 hover:text-white border border-transparent'
          }`}
        >
          تنظیمات کلی و صفحات نوا
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('focus_lyrics')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'focus_lyrics'
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'text-zinc-400 hover:text-white border border-transparent'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          عبارات کانونی لیریکس (ضد تکرار گوگل)
        </button>
      </div>

      {activeTab === 'focus_lyrics' ? (
        <AdminFocusLyricsSeoTab adminFetch={adminFetch} />
      ) : (
        <>

      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-zinc-400">کل نواهای قابل ایندکس</div>
            <div className="text-2xl font-bold text-white mt-1">{stats.totalTracks.toLocaleString('fa-IR')}</div>
          </div>
          <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-zinc-400">نواهای دارای متن (لیریکس)</div>
            <div className="text-2xl font-bold text-emerald-400 mt-1">{stats.tracksWithLyrics.toLocaleString('fa-IR')}</div>
          </div>
          <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-zinc-400">صفحات HTML آماده گوگل</div>
            <div className="text-2xl font-bold text-sky-400 mt-1">{stats.lyricsHtmlFiles.toLocaleString('fa-IR')}</div>
          </div>
          <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl p-4">
            <div className="text-xs text-zinc-400">اسلاگ / متای اختصاصی</div>
            <div className="text-2xl font-bold text-amber-400 mt-1">
              {stats.customSlugCount.toLocaleString('fa-IR')} / {stats.customDescCount.toLocaleString('fa-IR')}
            </div>
          </div>
        </div>
      )}

      {settings && (
        <form onSubmit={handleSaveSettings} className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-[var(--kh-radius-lg)] p-5 space-y-5">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400" />
              تنظیمات سراسری سئو و متاتگ‌ها
            </h3>
            <span className="text-[11px] text-zinc-400" dir="ltr">
              Origin: {baseOrigin}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">نام برند / سایت</span>
              <input
                type="text"
                value={settings.siteName}
                onChange={(e) => setSettings({ ...settings, siteName: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">دامنه رسمی سایت (Canonical Site URL — خالی بماند خودکار از هاست خوانده می‌شود)</span>
              <input
                type="url"
                dir="ltr"
                placeholder="https://khime.app"
                value={settings.siteUrl}
                onChange={(e) => setSettings({ ...settings, siteUrl: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>

            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs text-zinc-300">عنوان پیش‌فرض صفحه اصلی (Title)</span>
              <input
                type="text"
                value={settings.defaultTitle}
                onChange={(e) => setSettings({ ...settings, defaultTitle: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>

            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs text-zinc-300">توضیحات پیش‌فرض متا (Meta Description)</span>
              <textarea
                rows={2}
                value={settings.defaultDescription}
                onChange={(e) => setSettings({ ...settings, defaultDescription: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>

            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs text-zinc-300">کلمات کلیدی پیش‌فرض (Keywords با ویرگول جدا شود)</span>
              <input
                type="text"
                value={settings.defaultKeywords}
                onChange={(e) => setSettings({ ...settings, defaultKeywords: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">الگوی عنوان صفحات نوا ({'{trackName}'}, {'{artistName}'}, {'{siteName}'})</span>
              <input
                type="text"
                value={settings.trackTitleTemplate}
                onChange={(e) => setSettings({ ...settings, trackTitleTemplate: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">الگوی عنوان صفحات متن نوا ({'{trackName}'}, {'{artistName}'}, {'{siteName}'})</span>
              <input
                type="text"
                value={settings.lyricsTitleTemplate}
                onChange={(e) => setSettings({ ...settings, lyricsTitleTemplate: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">الگوی عنوان صفحه مداح/هنرمند ({'{artistName}'}, {'{handle}'}, {'{siteName}'})</span>
              <input
                type="text"
                value={settings.artistTitleTemplate}
                onChange={(e) => setSettings({ ...settings, artistTitleTemplate: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">کد تایید Google Search Console (اختیاری)</span>
              <input
                type="text"
                dir="ltr"
                value={settings.googleSiteVerification}
                onChange={(e) => setSettings({ ...settings, googleSiteVerification: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm text-white"
              />
            </label>

            <label className="block space-y-1.5 md:col-span-2">
              <span className="text-xs text-zinc-300">مسیرهای مسدود شده در robots.txt (هر مسیر در یک خط)</span>
              <textarea
                rows={3}
                dir="ltr"
                value={disallowText}
                onChange={(e) => setDisallowText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-zinc-200 font-mono"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-1">
            <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.indexLyricsInSitemap}
                onChange={(e) => setSettings({ ...settings, indexLyricsInSitemap: e.target.checked })}
                className="accent-emerald-500"
              />
              ثبت صفحات متن نوا در Sitemap
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.indexTracksInSitemap}
                onChange={(e) => setSettings({ ...settings, indexTracksInSitemap: e.target.checked })}
                className="accent-emerald-500"
              />
              ثبت صفحات پخش نوا (/s/...) در Sitemap
            </label>
            <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.indexArtistsInSitemap}
                onChange={(e) => setSettings({ ...settings, indexArtistsInSitemap: e.target.checked })}
                className="accent-emerald-500"
              />
              ثبت پروفایل مداحان و کاربران عمومی در Sitemap
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 text-black font-bold text-xs flex items-center gap-2 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {savingSettings ? 'در حال ذخیره...' : 'ذخیره تنظیمات سئو'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-[var(--adm-bg-surface)] border border-white/10 rounded-[var(--kh-radius-lg)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Link2 className="w-4 h-4 text-emerald-400" />
            مدیریت آدرس‌ها (URL Slug) و متای نواها ({total.toLocaleString('fa-IR')})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="جستجوی عنوان، مداح یا اسلاگ..."
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                className="pr-9 pl-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white w-56"
              />
            </div>
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as any);
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
            >
              <option value="all">همه نواها</option>
              <option value="with_lyrics">فقط دارای متن (لیریکس)</option>
              <option value="missing_lyrics">بدون متن</option>
              <option value="custom_seo">دارای تنظیمات سئو اختصاصی</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-zinc-400 border-b border-white/10">
                <th className="py-2.5 px-3 text-right">عنوان و مداح</th>
                <th className="py-2.5 px-3 text-left" dir="ltr">Canonical Track URL</th>
                <th className="py-2.5 px-3 text-center">متن گوگل</th>
                <th className="py-2.5 px-3 text-left">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {loadingOverview && items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-zinc-400">
                    در حال بارگذاری لیست سئو...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-zinc-500">
                    موردی یافت نشد.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.path} className="hover:bg-white/5">
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-white">{row.title}</div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">
                        {Array.isArray(row.artists) && row.artists.length > 0
                          ? row.artists.join('، ')
                          : row.artist || 'نامشخص'}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-left" dir="ltr">
                      <a
                        href={row.trackUrl || `/s/${encodeURIComponent(row.shareCode || row.effectiveSlug)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-emerald-400 hover:underline font-mono text-[11px]"
                      >
                        /s/{row.shareCode || row.effectiveSlug}
                      </a>
                      {row.customSlug && (
                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                          سفارشی
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {row.hasLyrics && row.lyricsUrl ? (
                        <a
                          href={row.lyricsUrl || row.trackUrl || `/s/${encodeURIComponent(row.shareCode || row.effectiveSlug)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)] hover:bg-[var(--kh-accent)]/25"
                        >
                          <FileText className="w-3 h-3" />
                          مشاهده
                        </a>
                      ) : (
                        <span className="text-zinc-500">ندارد</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-left">
                      <button
                        type="button"
                        onClick={() => openEditRow(row)}
                        className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        ویرایش سئو
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between pt-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-3 py-1.5 rounded-lg bg-white/5 disabled:opacity-40 text-xs text-[var(--kh-accent-ink)] cursor-pointer"
          >
            صفحه قبل
          </button>
          <span className="text-xs text-zinc-400">صفحه {page.toLocaleString('fa-IR')}</span>
          <button
            type="button"
            disabled={!hasMore}
            onClick={() => setPage((p) => p + 1)}
            className="px-3 py-1.5 rounded-lg bg-white/5 disabled:opacity-40 text-xs text-white cursor-pointer"
          >
            صفحه بعد
          </button>
        </div>
      </div>

        </>
      )}

      {editingRow && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[var(--adm-bg-surface)] border border-white/10 rounded-[var(--kh-radius-lg)] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                ویرایش سئو: {editingRow.title}
              </h4>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">اسلاگ اختصاصی آدرس (انگلیسی با خط تیره — خالی بماند خودکار ساخته می‌شود)</span>
              <input
                type="text"
                dir="ltr"
                placeholder={editingRow.effectiveSlug}
                value={draftSlug}
                onChange={(e) => setDraftSlug(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white font-mono"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs text-zinc-300">توضیحات متا اختصاصی گوگل (Meta Description — حداکثر ۳۲۰ کاراکتر)</span>
              <textarea
                rows={3}
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-xs text-zinc-300 cursor-pointer"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={savingRow}
                onClick={saveEditRow}
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-50 text-black font-bold text-xs cursor-pointer"
              >
                {savingRow ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
              </button>
            </div>
          </div>
        </div>
      )}

      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreviewDoc(null)}
        >
          <div
            className="w-full max-w-4xl max-h-[85vh] bg-[var(--adm-bg-surface)] border border-white/12 rounded-[var(--kh-radius-lg)] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Globe className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="text-sm font-bold text-white font-mono" dir="ltr">
                  {previewDoc.title}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(previewDoc.content);
                    toast.success('محتوا کپی شد');
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-zinc-200 inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  کپی
                </button>
                <a
                  href={previewDoc.path}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-xs text-emerald-300 inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  تب جدید
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-zinc-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <pre
              dir="ltr"
              className="flex-1 overflow-auto p-4 text-xs font-mono text-emerald-100/90 bg-[var(--adm-bg-canvas)] leading-relaxed whitespace-pre-wrap break-all custom-scrollbar"
            >
              {previewDoc.content}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
