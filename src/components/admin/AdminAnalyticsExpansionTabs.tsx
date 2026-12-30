import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Headphones,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ProductAnalyticsOverviewReport } from '../../shared/analyticsEvents';
import { AdminIntelligenceTab } from './AdminIntelligenceTab';
import { AdminTrafficAnalyticsTab } from './AdminTrafficAnalyticsTab';
const AdminDeepListeningTab = React.lazy(() =>
  import('./AdminDeepListeningTab').then((m) => ({ default: m.AdminDeepListeningTab })),
);

export type AnalyticsSubTab =
  | 'overview'
  | 'traffic'
  | 'google'
  | 'audience'
  | 'listening'
  | 'deep_listening'
  | 'intelligence'
  | 'search'
  | 'content'
  | 'conversion';

type GoogleStatus = {
  credentialsConfigured: boolean;
  authMode: 'service_account' | 'oauth_refresh' | 'none';
  missingEnv: string[];
  gscSiteUrl: string;
  ga4PropertyId: string;
  ga4MeasurementId: string;
  gscConnected: boolean;
  ga4Connected: boolean;
  syncEnabled: boolean;
  lastSyncAt: number | null;
  lastSyncError: string | null;
  hasCachedGsc: boolean;
  hasCachedGa4: boolean;
};

type GoogleReportPayload = {
  status: GoogleStatus;
  gsc: {
    fetchedAt: number;
    from: string;
    to: string;
    totals: { clicks: number; impressions: number; ctr: number; position: number };
    topQueries: Array<{ query: string; clicks: number; impressions: number; ctr: number; position: number }>;
    topPages: Array<{ page: string; clicks: number; impressions: number; ctr: number; position: number }>;
    daily: Array<{ date: string; clicks: number; impressions: number }>;
  } | null;
  ga4: {
    fetchedAt: number;
    from: string;
    to: string;
    totals: { sessions: number; activeUsers: number; newUsers: number; screenPageViews: number; engagementRate: number };
    topSources: Array<{ channel: string; sessions: number; users: number }>;
    topCountries: Array<{ country: string; users: number }>;
  } | null;
};

type SearchReportPayload = {
  range: { from: string; to: string; days: number };
  summary: {
    totalSearches: number;
    uniqueQueries: number;
    zeroResultSearches: number;
    zeroResultRatePct: number;
    searchToPlays: number;
    conversionPct: number;
    abandonmentPct: number;
  };
  total: number;
  page: number;
  limit: number;
  items: Array<{
    q: string;
    count: number;
    zeroResults: number;
    zeroRatePct: number;
    resultPlays: number;
    conversionPct: number;
    abandonmentPct: number;
  }>;
};

type ContentReportPayload = {
  range: { from: string; to: string; days: number };
  summary: {
    totalTracks: number;
    totalArtists: number;
    totalAlbums: number;
    totalCategories: number;
    withLyrics: number;
    withoutLyrics: number;
    lyricsCoveragePct: number;
    recentlyPublishedCount: number;
    highTrafficLowPlayCount: number;
    topOccasions: Array<{ name: string; views: number }>;
  };
  total: number;
  page: number;
  limit: number;
  items: Array<{
    path: string;
    title: string;
    artist: string;
    album: string;
    hasLyrics: boolean;
    createdDate: number | null;
    lifetimePlays: number;
    rangeStarts: number;
    rangeViews: number;
    rangeListenSeconds: number;
    rangeErrors: number;
  }>;
};

const faNum = (n?: number | null) => Number(n || 0).toLocaleString('fa-IR');

const fmtSec = (sec?: number | null) => {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  if (s < 60) return `${faNum(s)} ثانیه`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${faNum(m)} دقیقه`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm > 0 ? `${faNum(h)} ساعت و ${faNum(rm)} دقیقه` : `${faNum(h)} ساعت`;
};

const SOURCE_LABELS: Record<string, string> = {
  google: 'گوگل (ارگانیک)',
  direct: 'مستقیم',
  social: 'شبکه‌های اجتماعی',
  search_other: 'سایر موتورهای جستجو',
  referral: 'ارجاع از سایت دیگر',
};

const DEVICE_LABELS: Record<string, string> = {
  web: 'وب',
  ios: 'iOS',
  android: 'اندروید',
  unknown: 'نامشخص',
};

const BROWSER_LABELS: Record<string, string> = {
  chrome: 'کروم',
  safari: 'سافاری',
  firefox: 'فایرفاکس',
  edge: 'اج',
  samsung: 'سامسونگ',
  opera: 'اپرا',
  webview: 'مرورگر داخلی اپ‌ها',
  other: 'سایر',
};

const Card: React.FC<{ title: string; subtitle?: string; action?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  subtitle,
  action,
  children,
}) => (
  <div className="rounded-xl border border-white/[0.07] bg-[var(--adm-bg-surface)] p-4 sm:p-5">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-sm font-bold text-white">{title}</h3>
        {subtitle ? <p className="mt-0.5 text-[11px] text-slate-400">{subtitle}</p> : null}
      </div>
      {action}
    </div>
    {children}
  </div>
);

const StatBox: React.FC<{ label: string; value: string; hint?: string; deltaPct?: number | null; tone?: 'teal' | 'sky' | 'gold' | 'rose' | 'slate' }> = ({
  label,
  value,
  hint,
  deltaPct,
  tone = 'slate',
}) => {
  const toneBorder =
    tone === 'teal'
      ? 'border-t-teal-400/70'
      : tone === 'sky'
        ? 'border-t-sky-400/70'
        : tone === 'gold'
          ? 'border-t-[#d4af78]/80'
          : tone === 'rose'
            ? 'border-t-rose-400/70'
            : 'border-t-slate-500/40';
  return (
    <div className={`rounded-xl border border-white/[0.07] border-t-2 ${toneBorder} bg-[var(--adm-bg-surface-2)] p-3.5`}>
      <p className="text-[11px] font-medium text-slate-400">{label}</p>
      <div className="mt-1.5 flex items-baseline justify-between gap-2">
        <p className="text-xl font-black text-white tabular-nums">{value}</p>
        {typeof deltaPct === 'number' ? (
          <span
            className={`inline-flex items-center gap-0.5 text-[11px] font-bold tabular-nums ${
              deltaPct >= 0 ? 'text-teal-300' : 'text-rose-300'
            }`}
          >
            {deltaPct >= 0 ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
            {faNum(Math.abs(deltaPct))}٪
          </span>
        ) : null}
      </div>
      {hint ? <p className="mt-1 text-[10px] text-slate-500 tabular-nums">{hint}</p> : null}
    </div>
  );
};

export const ANALYTICS_SUB_TABS: Array<{ id: AnalyticsSubTab; label: string }> = [
  { id: 'overview', label: 'نمای کلی' },
  { id: 'traffic', label: 'آنالیتیکس ترافیک و خطاها' },
  { id: 'google', label: 'گوگل و سئو' },
  { id: 'audience', label: 'مخاطبان' },
  { id: 'listening', label: 'پخش و شنیدن' },
  { id: 'deep_listening', label: 'ماندگاری و ریزش' },
  { id: 'intelligence', label: 'هوش شنیداری و علایق' },
  { id: 'search', label: 'جستجو' },
  { id: 'content', label: 'محتوا و متن' },
  { id: 'conversion', label: 'تبدیل' },
];

export function ProductAnalyticsOverviewStrip({
  report,
  onNavigate,
}: {
  report: ProductAnalyticsOverviewReport | null;
  onNavigate: (tab: AnalyticsSubTab) => void;
}) {
  if (!report) return null;
  const ov = report.overview;
  return (
    <div className="rounded-xl border border-[var(--kh-border-accent)] bg-[var(--adm-bg-surface-2)] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles size={14} className="text-teal-300" />
          <h3 className="text-xs font-bold text-slate-100">هوش محصول و مخاطبان (مهمان + عضو)</h3>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('audience')}
          className="text-[11px] font-semibold text-teal-300 hover:text-teal-200"
        >
          مشاهده تفکیک کامل
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <StatBox
          label="بازدیدکننده یکتا"
          value={faNum(ov.uniqueVisitors.current)}
          hint={`${faNum(ov.newVisitors)} جدید · ${faNum(ov.returningVisitors)} بازگشتی`}
          deltaPct={ov.uniqueVisitors.deltaPct}
          tone="teal"
        />
        <StatBox
          label="شنونده یکتا"
          value={faNum(ov.uniqueListeners.current)}
          hint={`${faNum(ov.guestListeners)} مهمان · ${faNum(ov.authListeners)} عضو`}
          deltaPct={ov.uniqueListeners.deltaPct}
          tone="sky"
        />
        <StatBox
          label="شروع پخش"
          value={faNum(ov.playbackStarts.current)}
          hint={`نرخ تکمیل ${faNum(ov.completionRatePct)}٪`}
          deltaPct={ov.playbackStarts.deltaPct}
          tone="teal"
        />
        <StatBox
          label="میانگین زمان پخش"
          value={fmtSec(ov.avgListenSecondsPerStart)}
          hint={`کل ${fmtSec(ov.totalListenSeconds.current)}`}
          tone="gold"
        />
        <StatBox
          label="جستجوها"
          value={faNum(ov.searches.current)}
          hint={`${faNum(ov.zeroResultSearches)} بدون نتیجه`}
          deltaPct={ov.searches.deltaPct}
          tone="slate"
        />
        <StatBox
          label="خطای پخش"
          value={faNum(ov.playbackErrors)}
          hint={`${faNum(ov.lyricsViews)} بازدید متن نوا`}
          tone={ov.playbackErrors > 0 ? 'rose' : 'slate'}
        />
      </div>
    </div>
  );
}

export function AdminAnalyticsExpansionView({
  tab,
  adminFetch,
  rangeQueryString,
  productReport,
  productLoading,
  onDownloadExport,
}: {
  tab: Exclude<AnalyticsSubTab, 'overview'>;
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  rangeQueryString: string;
  productReport: ProductAnalyticsOverviewReport | null;
  productLoading: boolean;
  onDownloadExport: (kind: 'product' | 'search' | 'content' | 'traffic', format?: 'csv' | 'json') => void;
}) {
  const [searchRep, setSearchRep] = useState<SearchReportPayload | null>(null);
  const [searchFilter, setSearchFilter] = useState('');
  const [searchZeroOnly, setSearchZeroOnly] = useState(false);
  const [searchPage, setSearchPage] = useState(1);
  const [searchLoading, setSearchLoading] = useState(false);

  const [contentRep, setContentRep] = useState<ContentReportPayload | null>(null);
  const [contentFilter, setContentFilter] = useState<'all' | 'missing_lyrics' | 'with_lyrics' | 'high_traffic_low_play' | 'recent' | 'errors'>('all');
  const [contentQ, setContentQ] = useState('');
  const [contentPage, setContentPage] = useState(1);
  const [contentLoading, setContentLoading] = useState(false);

  const [googleRep, setGoogleRep] = useState<GoogleReportPayload | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleSyncing, setGoogleSyncing] = useState(false);
  const [googleMsg, setGoogleMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [gscSiteUrl, setGscSiteUrl] = useState('');
  const [ga4PropertyId, setGa4PropertyId] = useState('');
  const [ga4MeasurementId, setGa4MeasurementId] = useState('');
  const [showGoogleSettings, setShowGoogleSettings] = useState(false);

  const loadSearch = useCallback(async () => {
    setSearchLoading(true);
    try {
      const p = new URLSearchParams(rangeQueryString);
      if (searchFilter.trim()) p.set('q', searchFilter.trim());
      if (searchZeroOnly) p.set('zeroOnly', '1');
      p.set('page', String(searchPage));
      p.set('limit', '20');
      const res = await adminFetch(`/api/admin/analytics/search?${p}`);
      if (res.ok) setSearchRep(await res.json());
    } finally {
      setSearchLoading(false);
    }
  }, [adminFetch, rangeQueryString, searchFilter, searchZeroOnly, searchPage]);

  const loadContent = useCallback(async () => {
    setContentLoading(true);
    try {
      const p = new URLSearchParams(rangeQueryString);
      p.set('filter', contentFilter);
      if (contentQ.trim()) p.set('q', contentQ.trim());
      p.set('page', String(contentPage));
      p.set('limit', '20');
      const res = await adminFetch(`/api/admin/analytics/content?${p}`);
      if (res.ok) setContentRep(await res.json());
    } finally {
      setContentLoading(false);
    }
  }, [adminFetch, rangeQueryString, contentFilter, contentQ, contentPage]);

  const loadGoogle = useCallback(async () => {
    setGoogleLoading(true);
    try {
      const res = await adminFetch('/api/admin/analytics/google/report');
      if (res.ok) {
        const data = (await res.json()) as GoogleReportPayload;
        setGoogleRep(data);
        setGscSiteUrl(data.status.gscSiteUrl || '');
        setGa4PropertyId(data.status.ga4PropertyId || '');
        setGa4MeasurementId(data.status.ga4MeasurementId || '');
      }
    } finally {
      setGoogleLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    if (tab === 'search') void loadSearch();
  }, [tab, loadSearch]);

  useEffect(() => {
    if (tab === 'content') void loadContent();
  }, [tab, loadContent]);

  useEffect(() => {
    if (tab === 'google') void loadGoogle();
  }, [tab, loadGoogle]);

  const handleSaveGoogle = async () => {
    setGoogleMsg(null);
    const res = await adminFetch('/api/admin/analytics/google/config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gscSiteUrl, ga4PropertyId, ga4MeasurementId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setGoogleMsg({ kind: 'err', text: `ذخیره تنظیمات ناموفق بود: ${data.error || 'خطای ورودی'}` });
      return;
    }
    setGoogleMsg({ kind: 'ok', text: 'تنظیمات اتصال گوگل ذخیره شد.' });
    await loadGoogle();
  };

  const handleSyncGoogle = async () => {
    setGoogleSyncing(true);
    setGoogleMsg(null);
    try {
      const res = await adminFetch('/api/admin/analytics/google/sync?days=28', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data.ok) {
        setGoogleMsg({ kind: 'ok', text: 'همگام‌سازی Search Console و GA4 انجام شد.' });
      } else if (data.reason === 'missing_credentials') {
        setGoogleMsg({ kind: 'err', text: 'اطلاعات احراز هویت سرور (env) هنوز تنظیم نشده است.' });
      } else {
        setGoogleMsg({ kind: 'err', text: (data.errors || []).join(' · ') || 'همگام‌سازی انجام نشد.' });
      }
      await loadGoogle();
    } finally {
      setGoogleSyncing(false);
    }
  };

  if (tab === 'traffic') {
    return (
      <AdminTrafficAnalyticsTab
        adminFetch={adminFetch}
        onDownloadExport={onDownloadExport}
      />
    );
  }

  if (tab === 'deep_listening') {
    return (
      <React.Suspense
        fallback={
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
            <Loader2 size={16} className="animate-spin text-teal-400" />
            در حال بارگذاری تحلیل ماندگاری...
          </div>
        }
      >
        <AdminDeepListeningTab adminFetch={adminFetch} />
      </React.Suspense>
    );
  }

  if (tab === 'intelligence') {
    return <AdminIntelligenceTab adminFetch={adminFetch} />;
  }

  if (tab === 'google') {
    const st = googleRep?.status;
    return (
      <div className="space-y-4">
        <Card
          title="اتصال Google Search Console و GA4"
          subtitle="داده‌ها فقط از API رسمی گوگل با کلیدهای سمت سرور خوانده می‌شوند و هیچ آمار ساختگی نمایش داده نمی‌شود."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowGoogleSettings((v) => !v)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 text-xs font-semibold text-slate-200 hover:bg-white/[0.08]"
              >
                <Settings2 size={13} />
                تنظیمات
              </button>
              <button
                type="button"
                onClick={() => void handleSyncGoogle()}
                disabled={googleSyncing || googleLoading}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--kh-accent)] px-3 text-xs font-bold text-slate-950 hover:bg-[var(--kh-accent-hover)] disabled:opacity-60"
              >
                {googleSyncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                همگام‌سازی
              </button>
            </div>
          }
        >
          {googleLoading && !st ? (
            <div className="flex items-center justify-center py-10 text-xs text-slate-400">
              <Loader2 size={16} className="ml-2 animate-spin" />
              در حال بررسی وضعیت اتصال…
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-white/[0.07] bg-[var(--adm-bg-canvas)] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-300">احراز هویت سرور</span>
                    {st?.credentialsConfigured ? (
                      <CheckCircle2 size={15} className="text-teal-400" />
                    ) : (
                      <AlertTriangle size={15} className="text-amber-400" />
                    )}
                  </div>
                  <p className="mt-1.5 text-sm font-bold text-[var(--kh-accent-ink)]">
                    {st?.credentialsConfigured
                      ? st.authMode === 'service_account'
                        ? 'Service Account فعال'
                        : 'OAuth Refresh فعال'
                      : 'تنظیم نشده'}
                  </p>
                  <p className="mt-1 text-[10px] text-slate-500">
                    کلیدها صرفاً در متغیرهای محیطی سرور نگهداری می‌شوند.
                  </p>
                </div>

                <div className="rounded-xl border border-white/[0.07] bg-[var(--adm-bg-canvas)] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-300">Search Console</span>
                    {st?.gscConnected ? (
                      <CheckCircle2 size={15} className="text-teal-400" />
                    ) : (
                      <Globe size={15} className="text-slate-500" />
                    )}
                  </div>
                  <p className="mt-1.5 truncate text-sm font-bold text-white" dir="ltr">
                    {st?.gscSiteUrl || 'متصل نیست'}
                  </p>
                  <p className="mt-1 text-[10px] text-slate-500">
                    {st?.lastSyncAt
                      ? `آخرین همگام‌سازی: ${new Date(st.lastSyncAt).toLocaleString('fa-IR')}`
                      : 'هنوز همگام‌سازی نشده'}
                  </p>
                </div>

                <div className="rounded-xl border border-white/[0.07] bg-[var(--adm-bg-canvas)] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-300">Google Analytics 4</span>
                    {st?.ga4Connected ? (
                      <CheckCircle2 size={15} className="text-teal-400" />
                    ) : (
                      <Link2 size={15} className="text-slate-500" />
                    )}
                  </div>
                  <p className="mt-1.5 truncate text-sm font-bold text-white" dir="ltr">
                    {st?.ga4PropertyId ? `Property ${st.ga4PropertyId}` : 'متصل نیست'}
                  </p>
                  <p className="mt-1 text-[10px] text-slate-500" dir="ltr">
                    {st?.ga4MeasurementId || 'Measurement ID تنظیم نشده'}
                  </p>
                </div>
              </div>

              {googleMsg ? (
                <div
                  className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                    googleMsg.kind === 'ok'
                      ? 'border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] text-teal-200'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  {googleMsg.text}
                </div>
              ) : null}

              {st?.lastSyncError ? (
                <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200" dir="ltr">
                  Last error: {st.lastSyncError}
                </div>
              ) : null}

              {!st?.credentialsConfigured ? (
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-4 text-xs leading-6 text-slate-200">
                  <p className="font-bold text-amber-200">برای فعال‌سازی گزارش‌های رسمی گوگل:</p>
                  <ol className="mt-2 list-decimal space-y-1 pr-5 text-slate-300">
                    <li>
                      یک Service Account در Google Cloud بسازید و آن را با دسترسی Read-only به Google Search Console و GA4 اضافه کنید.
                    </li>
                    <li>
                      یکی از دو روش زیر را فقط در متغیرهای محیطی سرور (<code className="font-mono text-amber-200">.env</code>) تعریف کنید:
                      <div className="mt-1 rounded-lg bg-[var(--adm-bg-input)] p-2 font-mono text-[11px] text-slate-300" dir="ltr">
                        GOOGLE_SERVICE_ACCOUNT_JSON=&#123;...&#125;
                        <br />
                        # یا: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN
                      </div>
                    </li>
                    <li>سپس از دکمه «تنظیمات» نشانی سایت Search Console و شناسه GA4 Property را ذخیره و «همگام‌سازی» را بزنید.</li>
                  </ol>
                </div>
              ) : null}

              {showGoogleSettings ? (
                <div className="space-y-3 rounded-xl border border-white/10 bg-[var(--adm-bg-canvas)] p-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="block text-[11px] text-slate-300">
                      نشانی سایت در Search Console
                      <input
                        type="text"
                        dir="ltr"
                        value={gscSiteUrl}
                        onChange={(e) => setGscSiteUrl(e.target.value)}
                        placeholder="sc-domain:example.com"
                        className="mt-1 w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-3 py-2 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
                      />
                    </label>
                    <label className="block text-[11px] text-slate-300">
                      شناسه GA4 Property
                      <input
                        type="text"
                        dir="ltr"
                        value={ga4PropertyId}
                        onChange={(e) => setGa4PropertyId(e.target.value)}
                        placeholder="123456789"
                        className="mt-1 w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-3 py-2 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
                      />
                    </label>
                    <label className="block text-[11px] text-slate-300">
                      شناسه GA4 Measurement (اختیاری)
                      <input
                        type="text"
                        dir="ltr"
                        value={ga4MeasurementId}
                        onChange={(e) => setGa4MeasurementId(e.target.value)}
                        placeholder="G-XXXXXXXXXX"
                        className="mt-1 w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] px-3 py-2 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
                      />
                    </label>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSaveGoogle()}
                      className="rounded-lg bg-teal-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-teal-400"
                    >
                      ذخیره تنظیمات
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </Card>

        {googleRep?.gsc ? (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatBox label="کلیک گوگل" value={faNum(googleRep.gsc.totals.clicks)} tone="teal" />
              <StatBox label="نمایش (Impressions)" value={faNum(googleRep.gsc.totals.impressions)} tone="sky" />
              <StatBox label="میانگین CTR" value={`${faNum(googleRep.gsc.totals.ctr)}٪`} tone="gold" />
              <StatBox label="میانگین رتبه" value={faNum(googleRep.gsc.totals.position)} tone="slate" />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card title="برترین عبارت‌های گوگل">
                <div className="max-h-80 overflow-y-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="border-b border-white/[0.06] text-[11px] text-slate-500">
                      <tr>
                        <th className="py-2 font-medium">عبارت</th>
                        <th className="py-2 font-medium">کلیک</th>
                        <th className="py-2 font-medium">نمایش</th>
                        <th className="py-2 font-medium">رتبه</th>
                      </tr>
                    </thead>
                    <tbody>
                      {googleRep.gsc.topQueries.map((row) => (
                        <tr key={row.query} className="border-b border-white/[0.04] last:border-0">
                          <td className="py-2 text-slate-200">{row.query}</td>
                          <td className="py-2 tabular-nums text-teal-300">{faNum(row.clicks)}</td>
                          <td className="py-2 tabular-nums text-slate-400">{faNum(row.impressions)}</td>
                          <td className="py-2 tabular-nums text-slate-300">{faNum(row.position)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
              <Card title="برترین صفحات در نتایج گوگل">
                <div className="max-h-80 overflow-y-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="border-b border-white/[0.06] text-[11px] text-slate-500">
                      <tr>
                        <th className="py-2 font-medium">صفحه</th>
                        <th className="py-2 font-medium">کلیک</th>
                        <th className="py-2 font-medium">CTR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {googleRep.gsc.topPages.map((row) => (
                        <tr key={row.page} className="border-b border-white/[0.04] last:border-0">
                          <td className="max-w-[240px] truncate py-2 font-mono text-[11px] text-slate-300" dir="ltr">
                            {row.page}
                          </td>
                          <td className="py-2 tabular-nums text-teal-300">{faNum(row.clicks)}</td>
                          <td className="py-2 tabular-nums text-slate-400">{faNum(row.ctr)}٪</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </>
        ) : null}

        {googleRep?.ga4 ? (
          <Card title="خلاصه Google Analytics 4" subtitle={`${googleRep.ga4.from} تا ${googleRep.ga4.to}`}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <StatBox label="نشست‌ها" value={faNum(googleRep.ga4.totals.sessions)} tone="teal" />
              <StatBox label="کاربران فعال" value={faNum(googleRep.ga4.totals.activeUsers)} tone="sky" />
              <StatBox label="کاربران جدید" value={faNum(googleRep.ga4.totals.newUsers)} tone="gold" />
              <StatBox label="بازدید صفحات" value={faNum(googleRep.ga4.totals.screenPageViews)} tone="slate" />
              <StatBox label="نرخ تعامل" value={`${faNum(googleRep.ga4.totals.engagementRate)}٪`} tone="teal" />
            </div>
          </Card>
        ) : null}

        <Card title="فایل‌های فنی سئو" subtitle="بررسی سریع دسترس‌پذیری نقشه سایت و فایل robots.txt">
          <div className="flex flex-wrap gap-3 text-xs">
            {[
              { href: '/robots.txt', label: 'robots.txt' },
              { href: '/sitemap.xml', label: 'sitemap.xml' },
              { href: '/sitemap-core.xml', label: 'sitemap-core.xml' },
              { href: '/sitemap-lyrics.xml', label: 'sitemap-lyrics.xml' },
              { href: '/sitemap-tracks.xml', label: 'sitemap-tracks.xml' },
              { href: '/sitemap-artists.xml', label: 'sitemap-artists.xml' },
            ].map((item) => (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 font-mono text-[11px] text-slate-200 hover:border-teal-400/40 hover:text-teal-200"
                dir="ltr"
              >
                <ExternalLink size={12} />
                {item.label}
              </a>
            ))}
          </div>
        </Card>
      </div>
    );
  }

  if (tab === 'search') {
    const sm = searchRep?.summary;
    const totalPages = Math.max(1, Math.ceil((searchRep?.total || 0) / 20));
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatBox label="کل جستجوها" value={faNum(sm?.totalSearches)} hint={`${faNum(sm?.uniqueQueries)} عبارت یکتا`} tone="teal" />
          <StatBox label="بدون نتیجه" value={faNum(sm?.zeroResultSearches)} hint={`${faNum(sm?.zeroResultRatePct)}٪ از جستجوها`} tone="rose" />
          <StatBox label="تبدیل جستجو به پخش" value={`${faNum(sm?.conversionPct)}٪`} hint={`${faNum(sm?.searchToPlays)} پخش`} tone="sky" />
          <StatBox label="رهاسازی جستجو" value={`${faNum(sm?.abandonmentPct)}٪`} tone="gold" />
        </div>

        <Card
          title="گزارش عبارت‌های جستجو شده"
          subtitle="شناسایی نیاز کاربران و عبارت‌هایی که نتیجه‌ای نداشته‌اند"
          action={
            <button
              type="button"
              onClick={() => onDownloadExport('search', 'csv')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.08]"
            >
              <Download size={13} />
              خروجی CSV
            </button>
          }
        >
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[200px] flex-1">
              <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
              <input
                type="text"
                value={searchFilter}
                onChange={(e) => {
                  setSearchFilter(e.target.value);
                  setSearchPage(1);
                }}
                placeholder="فیلتر عبارت جستجو…"
                className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setSearchZeroOnly((v) => !v);
                setSearchPage(1);
              }}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                searchZeroOnly
                  ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:text-white'
              }`}
            >
              فقط بدون نتیجه
            </button>
          </div>

          {searchLoading && !searchRep ? (
            <div className="py-10 text-center text-xs text-slate-400">در حال بارگذاری…</div>
          ) : !searchRep || searchRep.items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              هنوز داده جستجویی برای این بازه ثبت نشده است.
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="border-b border-white/[0.07] text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2 font-medium">عبارت</th>
                      <th className="py-2 font-medium">تکرار</th>
                      <th className="py-2 font-medium">بدون نتیجه</th>
                      <th className="py-2 font-medium">پخش از نتیجه</th>
                      <th className="py-2 font-medium">نرخ تبدیل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {searchRep.items.map((item) => (
                      <tr key={item.q} className="border-b border-white/[0.04] last:border-0">
                        <td className="py-2.5 font-semibold text-slate-100">{item.q}</td>
                        <td className="py-2.5 tabular-nums text-slate-200">{faNum(item.count)}</td>
                        <td className="py-2.5 tabular-nums text-rose-300">{faNum(item.zeroResults)}</td>
                        <td className="py-2.5 tabular-nums text-teal-300">{faNum(item.resultPlays)}</td>
                        <td className="py-2.5 tabular-nums text-slate-300">{faNum(item.conversionPct)}٪</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 ? (
                <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    صفحه {faNum(searchPage)} از {faNum(totalPages)}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={searchPage <= 1}
                      onClick={() => setSearchPage((p) => Math.max(1, p - 1))}
                      className="rounded-md border border-white/10 px-3 py-1 disabled:opacity-40"
                    >
                      قبلی
                    </button>
                    <button
                      type="button"
                      disabled={searchPage >= totalPages}
                      onClick={() => setSearchPage((p) => Math.min(totalPages, p + 1))}
                      className="rounded-md border border-white/10 px-3 py-1 disabled:opacity-40"
                    >
                      بعدی
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </Card>
      </div>
    );
  }

  if (tab === 'content') {
    const sm = contentRep?.summary;
    const totalPages = Math.max(1, Math.ceil((contentRep?.total || 0) / 20));
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatBox label="کل نواها" value={faNum(sm?.totalTracks)} hint={`${faNum(sm?.totalArtists)} مداح`} tone="teal" />
          <StatBox label="آلبوم‌ها" value={faNum(sm?.totalAlbums)} hint={`${faNum(sm?.totalCategories)} سبک/مناسبت`} tone="sky" />
          <StatBox label="دارای متن نوا" value={faNum(sm?.withLyrics)} hint={`پوشش ${faNum(sm?.lyricsCoveragePct)}٪`} tone="gold" />
          <StatBox label="فاقد متن نوا" value={faNum(sm?.withoutLyrics)} hint="فرصت رشد سئو" tone="rose" />
          <StatBox label="تازه‌منتشر در بازه" value={faNum(sm?.recentlyPublishedCount)} hint={`${faNum(sm?.highTrafficLowPlayCount)} پربازدید کم‌پخش`} tone="slate" />
        </div>

        <Card
          title="سلامت و عملکرد محتوا و متن نواها"
          subtitle="اولویت‌بندی تکمیل متن نواها و بررسی قطعات پربازدید یا دارای خطا"
          action={
            <button
              type="button"
              onClick={() => onDownloadExport('content', 'csv')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/[0.08]"
            >
              <Download size={13} />
              خروجی CSV
            </button>
          }
        >
          <div className="mb-3 flex flex-wrap gap-1.5">
            {[
              { id: 'all', label: 'همه' },
              { id: 'missing_lyrics', label: 'بدون متن' },
              { id: 'with_lyrics', label: 'با متن' },
              { id: 'high_traffic_low_play', label: 'پربازدید کم‌پخش' },
              { id: 'recent', label: 'تازه‌منتشر' },
              { id: 'errors', label: 'دارای خطا' },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setContentFilter(f.id as typeof contentFilter);
                  setContentPage(1);
                }}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                  contentFilter === f.id
                    ? 'bg-[var(--kh-accent)]/20 text-[var(--kh-accent-hover)] ring-1 ring-inset ring-[var(--kh-accent)]/40'
                    : 'border border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="relative mb-3">
            <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
            <input
              type="text"
              value={contentQ}
              onChange={(e) => {
                setContentQ(e.target.value);
                setContentPage(1);
              }}
              placeholder="جستجو عنوان نوا، مداح یا آلبوم…"
              className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
            />
          </div>

          {contentLoading && !contentRep ? (
            <div className="py-10 text-center text-xs text-slate-400">در حال بارگذاری…</div>
          ) : !contentRep || contentRep.items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">موردی با این فیلتر یافت نشد.</div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="border-b border-white/[0.07] text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2 font-medium">نوا / مداح</th>
                      <th className="py-2 font-medium">متن</th>
                      <th className="py-2 font-medium">بازدید متن</th>
                      <th className="py-2 font-medium">پخش بازه</th>
                      <th className="py-2 font-medium">خطا</th>
                      <th className="py-2 font-medium">پخش کل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contentRep.items.map((row) => (
                      <tr key={row.path} className="border-b border-white/[0.04] last:border-0">
                        <td className="py-2.5">
                          <div className="font-semibold text-slate-100">{row.title}</div>
                          <div className="text-[10px] text-slate-500">{row.artist || '—'}</div>
                        </td>
                        <td className="py-2.5">
                          <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${row.hasLyrics ? 'text-teal-300' : 'text-amber-300'}`}>
                            <FileText size={12} />
                            {row.hasLyrics ? 'دارد' : 'ندارد'}
                          </span>
                        </td>
                        <td className="py-2.5 tabular-nums text-slate-300">{faNum(row.rangeViews)}</td>
                        <td className="py-2.5 tabular-nums text-teal-300">{faNum(row.rangeStarts)}</td>
                        <td className="py-2.5 tabular-nums text-rose-300">{faNum(row.rangeErrors)}</td>
                        <td className="py-2.5 tabular-nums text-slate-400">{faNum(row.lifetimePlays)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 ? (
                <div className="mt-4 flex items-center justify-between text-xs text-slate-400">
                  <span>
                    صفحه {faNum(contentPage)} از {faNum(totalPages)}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={contentPage <= 1}
                      onClick={() => setContentPage((p) => Math.max(1, p - 1))}
                      className="rounded-md border border-white/10 px-3 py-1 disabled:opacity-40"
                    >
                      قبلی
                    </button>
                    <button
                      type="button"
                      disabled={contentPage >= totalPages}
                      onClick={() => setContentPage((p) => Math.min(totalPages, p + 1))}
                      className="rounded-md border border-white/10 px-3 py-1 disabled:opacity-40"
                    >
                      بعدی
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </Card>
      </div>
    );
  }

  if (productLoading && !productReport) {
    return (
      <div className="flex items-center justify-center rounded-xl border border-white/[0.07] bg-[var(--adm-bg-surface)] py-16 text-xs text-slate-400">
        <Loader2 size={16} className="ml-2 animate-spin" />
        در حال بارگذاری داده‌های تحلیلی…
      </div>
    );
  }

  if (!productReport) {
    return (
      <div className="rounded-xl border border-white/[0.07] bg-[var(--adm-bg-surface)] py-14 text-center text-xs text-slate-400">
        داده‌ای برای نمایش در دسترس نیست.
      </div>
    );
  }

  if (tab === 'audience') {
    const a = productReport.audience;
    const ov = productReport.overview;
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatBox label="مهمان‌ها" value={faNum(ov.guestListeners)} hint="بدون محدودیت پخش" tone="teal" />
          <StatBox label="کاربران واردشده" value={faNum(ov.authListeners)} tone="sky" />
          <StatBox label="بازدیدکننده جدید" value={faNum(ov.newVisitors)} tone="gold" />
          <StatBox label="بازدیدکننده بازگشتی" value={faNum(ov.returningVisitors)} tone="slate" />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="منابع ورودی ترافیک">
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={a.byTrafficSource.map((s) => ({ name: SOURCE_LABELS[s.key] || s.key, count: s.count }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="name" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                  <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                  <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: 'rgba(255,255,255,0.1)', fontSize: 12 }} />
                  <Bar dataKey="count" name="بازدید" fill="#2dd4bf" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card title="دستگاه‌ها و مرورگرها">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-slate-400">دستگاه</p>
                {a.byDevice.length === 0 ? (
                  <p className="text-xs text-slate-500">داده‌ای ثبت نشده</p>
                ) : (
                  a.byDevice.map((d) => (
                    <div key={d.key} className="flex items-center justify-between border-b border-white/[0.04] pb-1.5 text-xs">
                      <span className="text-slate-200">{DEVICE_LABELS[d.key] || d.key}</span>
                      <span className="tabular-nums text-slate-400">
                        {faNum(d.visitors)} کاربر · {faNum(d.plays)} پخش
                      </span>
                    </div>
                  ))
                )}
              </div>
              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-slate-400">مرورگر</p>
                {a.byBrowser.length === 0 ? (
                  <p className="text-xs text-slate-500">داده‌ای ثبت نشده</p>
                ) : (
                  a.byBrowser.map((b) => (
                    <div key={b.key} className="flex items-center justify-between border-b border-white/[0.04] pb-1.5 text-xs">
                      <span className="text-slate-200">{BROWSER_LABELS[b.key] || b.key}</span>
                      <span className="tabular-nums text-teal-300">{faNum(b.count)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="صفحات ورودی (Entry Pages)" subtitle="نخستین صفحه‌ای که کاربران باز کرده‌اند">
            {a.entryPages.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">داده‌ای ثبت نشده</p>
            ) : (
              <div className="space-y-2">
                {a.entryPages.map((ep) => (
                  <div key={ep.path} className="flex items-center justify-between border-b border-white/[0.04] pb-1.5 text-xs">
                    <span className="max-w-[260px] truncate font-mono text-[11px] text-slate-300" dir="ltr">
                      {ep.path}
                    </span>
                    <span className="tabular-nums text-slate-400">
                      {faNum(ep.count)} ورود · {faNum(ep.playConversions)} پخش
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="ارجاع‌دهنده‌ها و مناطق">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-slate-400">دامنه ارجاع</p>
                {a.topReferrers.length === 0 ? (
                  <p className="text-xs text-slate-500">ارجاع خارجی ثبت نشده</p>
                ) : (
                  a.topReferrers.map((r) => (
                    <div key={r.host} className="flex items-center justify-between border-b border-white/[0.04] pb-1.5 text-xs">
                      <span className="truncate font-mono text-[11px] text-slate-300" dir="ltr">{r.host}</span>
                      <span className="tabular-nums text-teal-300">{faNum(r.count)}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="space-y-2">
                <p className="text-[11px] font-semibold text-slate-400">کشور/منطقه (تجمیعی)</p>
                {a.byCountry.length === 0 ? (
                  <p className="text-xs text-slate-500">داده‌ای ثبت نشده</p>
                ) : (
                  a.byCountry.map((c) => (
                    <div key={c.key} className="flex items-center justify-between border-b border-white/[0.04] pb-1.5 text-xs">
                      <span className="text-slate-200">{c.key}</span>
                      <span className="tabular-nums text-slate-300">{faNum(c.count)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  if (tab === 'listening') {
    const l = productReport.listening;
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <StatBox label="درخواست پخش" value={faNum(l.playRequests)} tone="slate" />
          <StatBox label="شروع واقعی پخش" value={faNum(l.playbackStarts)} hint={`موفقیت ${faNum(l.startSuccessRatePct)}٪`} tone="teal" />
          <StatBox label="تکمیل نوا" value={faNum(l.completions)} hint={`نرخ تکمیل ${faNum(l.completionRatePct)}٪`} tone="sky" />
          <StatBox label="مدت شنیدن واقعی" value={fmtSec(productReport.overview.totalListenSeconds.current)} tone="gold" />
          <StatBox label="خطای پخش" value={faNum(l.errors)} tone={l.errors > 0 ? 'rose' : 'slate'} />
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card
            title="پربازدیدترین نواها (رویدادمحور)"
            action={
              <button
                type="button"
                onClick={() => onDownloadExport('product', 'csv')}
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:text-white"
              >
                <Download size={12} /> CSV
              </button>
            }
          >
            {l.topTracks.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">هنوز رویداد پخش ثبت نشده است.</p>
            ) : (
              <div className="max-h-96 overflow-y-auto space-y-2">
                {l.topTracks.map((t) => (
                  <div key={t.path} className="flex items-center justify-between border-b border-white/[0.04] pb-2 text-xs">
                    <div className="min-w-0 flex-1 pl-3">
                      <p className="truncate font-semibold text-slate-100">{t.title}</p>
                      <p className="truncate text-[10px] text-slate-500">{t.artist || '—'}</p>
                    </div>
                    <div className="text-left text-[11px] tabular-nums text-slate-300">
                      <div className="text-teal-300 font-semibold">{faNum(t.starts)} شروع</div>
                      <div className="text-[10px] text-slate-500">{fmtSec(t.listenSeconds)} · {faNum(t.completions)} کامل</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="مداحان برتر و خطاهای پخش">
            <div className="space-y-4">
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <Headphones size={13} className="text-teal-400" />
                  مداحان پربازدید
                </p>
                {l.topArtists.length === 0 ? (
                  <p className="text-xs text-slate-500">داده‌ای ثبت نشده</p>
                ) : (
                  l.topArtists.slice(0, 8).map((ar) => (
                    <div key={ar.key} className="flex items-center justify-between border-b border-white/[0.04] py-1.5 text-xs">
                      <span className="text-slate-200">{ar.name}</span>
                      <span className="tabular-nums text-slate-400">
                        {faNum(ar.plays)} پخش · {faNum(ar.views)} بازدید
                      </span>
                    </div>
                  ))
                )}
              </div>

              <div>
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                  <AlertTriangle size={13} className="text-rose-400" />
                  تفکیک خطاهای پخش
                </p>
                {l.errorBreakdown.length === 0 ? (
                  <p className="text-xs text-teal-300/80">هیچ خطای پخشی در این بازه ثبت نشده است.</p>
                ) : (
                  l.errorBreakdown.map((err) => (
                    <div key={err.code} className="flex items-center justify-between border-b border-white/[0.04] py-1.5 text-xs">
                      <span className="font-mono text-rose-300" dir="ltr">{err.code}</span>
                      <span className="tabular-nums text-slate-200">{faNum(err.count)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  // conversion tab
  const c = productReport.conversions;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatBox
          label="ورود ارگانیک به شنونده"
          value={`${faNum(c.organicToListenerPct)}٪`}
          hint={`${faNum(c.organicListeners)} از ${faNum(c.organicVisitors)}`}
          tone="teal"
        />
        <StatBox
          label="صفحه فرود به پخش"
          value={`${faNum(c.landingToPlayPct)}٪`}
          hint={`${faNum(c.landingPlayConversions)} از ${faNum(c.landingSessions)}`}
          tone="sky"
        />
        <StatBox
          label="جستجو به پخش"
          value={`${faNum(c.searchToPlayPct)}٪`}
          hint={`${faNum(c.searchToPlayCount)} از ${faNum(c.searchCount)}`}
          tone="gold"
        />
        <StatBox
          label="مهمان به عضویت"
          value={`${faNum(c.guestToRegisteredPct)}٪`}
          hint={`${faNum(c.registrations)} ثبت‌نام`}
          tone="teal"
        />
        <StatBox
          label="بازدیدکننده بازگشتی"
          value={`${faNum(c.returningVisitorRatePct)}٪`}
          hint="از کل بازدیدکنندگان"
          tone="slate"
        />
      </div>

      <Card
        title="قیف تبدیل و حفظ شنونده"
        subtitle="اندازه‌گیری بدون هیچ دیوار اجباری یا محدودیت پخش برای کاربران مهمان"
      >
        <div className="space-y-3">
          {[
            { label: 'بازدیدکننده یکتا', value: productReport.overview.uniqueVisitors.current, pct: 100, icon: Users },
            { label: 'بازدیدکننده مهمان', value: c.guestVisitors, pct: productReport.overview.uniqueVisitors.current > 0 ? Math.round((c.guestVisitors / productReport.overview.uniqueVisitors.current) * 100) : 0, icon: Globe },
            { label: 'شنونده واقعی (پخش شروع‌شده)', value: productReport.overview.uniqueListeners.current, pct: productReport.overview.uniqueVisitors.current > 0 ? Math.round((productReport.overview.uniqueListeners.current / productReport.overview.uniqueVisitors.current) * 100) : 0, icon: Headphones },
            { label: 'تبدیل از جستجو به پخش', value: c.searchToPlayCount, pct: Math.min(100, c.searchToPlayPct), icon: Search },
            { label: 'ثبت‌نام داوطلبانه', value: c.registrations, pct: Math.min(100, c.guestToRegisteredPct), icon: TrendingUp },
          ].map((step) => {
            const Icon = step.icon;
            return (
              <div key={step.label} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                    <Icon size={13} className="text-teal-400" />
                    {step.label}
                  </span>
                  <span className="tabular-nums text-slate-300">
                    {faNum(step.value)} <span className="text-slate-500">({faNum(step.pct)}٪)</span>
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="h-full rounded-full bg-teal-400/80 transition-all" style={{ width: `${Math.max(0, Math.min(100, step.pct))}%` }} />
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-4 space-y-1 border-t border-white/[0.06] pt-3 text-[11px] text-slate-500">
          {productReport.dataAvailability.notes.map((n) => (
            <p key={n}>• {n}</p>
          ))}
        </div>
      </Card>
    </div>
  );
}
