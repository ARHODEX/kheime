import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Clapperboard,
  Download,
  Headphones,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Search,
  Smartphone,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ANALYTICS_SUB_TABS,
  AdminAnalyticsExpansionView,
  ProductAnalyticsOverviewStrip,
  type AnalyticsSubTab,
} from './AdminAnalyticsExpansionTabs';
import type { ProductAnalyticsOverviewReport } from '../../shared/analyticsEvents';

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNavigateTab?: (tab: string) => void;
};
type DeviceFilter = 'all' | 'web' | 'ios' | 'android' | 'unknown';
type Granularity = 'day' | 'week' | 'month';
type ChartTab = 'plays_dau' | 'listen_logins' | 'engagement';

type SeriesPoint = {
  date: string;
  plays: number;
  dau: number;
  registrations: number;
  logins?: number;
  likesAdded: number;
  listenSeconds: number;
  namayehViews: number;
  namayehLikes?: number;
  namayehSaves?: number;
  follows?: number;
  playlistsCreated?: number;
  pageViews?: number;
};

type Overview = {
  range: { from: string; to: string; days: number };
  device: string;
  generatedAt: number;
  live: {
    activeNow: number;
    playingNow: number;
    activeWindowMinutes: number;
    byDevice: Record<string, number>;
    activeUsers: Array<{
      username: string;
      displayName?: string;
      lastSeenAt: number;
      device: string;
      isPlaying: boolean;
      trackTitle?: string | null;
      trackArtist?: string | null;
    }>;
    playingUsers: Array<{
      username: string;
      displayName?: string;
      device: string;
      trackTitle?: string | null;
      trackArtist?: string | null;
      lastSeenAt: number;
    }>;
  };
  activityWindow: {
    windowMs: number;
    uniqueUsers: number;
    eventCount: number;
    byKind?: {
      play: number;
      like: number;
      heartbeat: number;
      listen: number;
      login: number;
      namayeh: number;
      follow: number;
      other: number;
    };
    byDevice: Record<string, number>;
    users: Array<{
      username: string;
      displayName?: string;
      device: string;
      lastSeenAt: number;
      plays: number;
      likes: number;
      heartbeats?: number;
      listens?: number;
      lastTrackTitle?: string;
    }>;
  };
  catalog: {
    totalTracks: number;
    totalTracksWithPlays?: number;
    totalCatalogPlays: number;
    totalNamayehs: number;
    namayehViews: number;
    namayehLikes: number;
    namayehSaves: number;
  };
  users: {
    totalUsers: number;
    totalArtists: number;
    totalFavorites: number;
    totalPlaylists: number;
    newInRange: number;
    followerEdges?: number;
    listenHoursLifetime: number;
  };
  period: {
    registrations: number;
    logins: number;
    dau: number;
    plays: number;
    playUsers?: number;
    listenSeconds: number;
    listenHours: number;
    likesAdded: number;
    playlistsCreated?: number;
    namayehViews: number;
    namayehLikes?: number;
    namayehSaves?: number;
    follows?: number;
    pageViews?: number;
    playsByDevice?: Record<string, number>;
    likesByDevice?: Record<string, number>;
    loginsByDevice?: Record<string, number>;
  };
  previousPeriod?: {
    from: string;
    to: string;
    plays: number;
    listenHours: number;
    dau: number;
    registrations: number;
    likesAdded: number;
    namayehViews: number;
    namayehLikes: number;
    logins: number;
    follows: number;
    playlistsCreated: number;
  };
  series: SeriesPoint[];
  topTracks: Array<{
    path: string;
    title: string;
    artist: string;
    playCount: number;
    playsByDevice: Record<string, number>;
  }>;
  topNamayehs: Array<{
    id: string;
    title: string;
    artistUsername: string;
    artistDisplayName?: string;
    views: number;
    likes: number;
    saves: number;
  }>;
  notes?: string[];
  leaderboard?: {
    lifetime: {
      topByListenTime: Array<{
        username: string;
        displayName: string;
        totalDurationSec: number;
        totalPlays: number;
        listenHours: number;
      }>;
      topByPlays: Array<{
        username: string;
        displayName: string;
        totalDurationSec: number;
        totalPlays: number;
        listenHours: number;
      }>;
    };
    inRange: {
      from: string;
      to: string;
      topByListenTime: Array<{
        username: string;
        displayName: string;
        totalDurationSec: number;
        totalPlays: number;
        rangeDurationSec?: number;
        rangePlays?: number;
      }>;
      topByPlays: Array<{
        username: string;
        displayName: string;
        totalDurationSec: number;
        totalPlays: number;
        rangeDurationSec?: number;
        rangePlays?: number;
      }>;
    };
  };
};

type SignupList = {
  range: { from: string; to: string; preset?: string };
  total: number;
  truncated: boolean;
  byDay: Array<{ date: string; count: number }>;
  users: Array<{
    username: string;
    displayName: string;
    createdAt: number;
    day: string;
    role: string;
    signupSource: string;
    signupLabel: string;
  }>;
};

const PRESETS = [
  { id: 'today', label: 'امروز' },
  { id: '7', label: '۷ روز' },
  { id: '15', label: '۱۵ روز' },
  { id: '30', label: '۳۰ روز' },
  { id: '90', label: '۹۰ روز' },
  { id: '365', label: '۱ سال' },
] as const;

const WINDOWS = [
  { id: '1h', label: '۱س' },
  { id: '6h', label: '۶س' },
  { id: '24h', label: '۲۴س' },
  { id: '7d', label: '۷ر' },
  { id: '30d', label: '۳۰ر' },
  { id: '90d', label: '۹۰ر' },
  { id: '365d', label: '۱سال' },
] as const;

const DEVICES: { id: DeviceFilter; label: string }[] = [
  { id: 'all', label: 'همه' },
  { id: 'web', label: 'وب' },
  { id: 'ios', label: 'iOS' },
  { id: 'android', label: 'اندروید' },
  { id: 'unknown', label: 'نامشخص' },
];

const GRANULARITIES: { id: Granularity; label: string }[] = [
  { id: 'day', label: 'روزانه' },
  { id: 'week', label: 'هفتگی' },
  { id: 'month', label: 'ماهانه' },
];

const DEVICE_LABEL: Record<string, string> = {
  all: 'همه دستگاه‌ها',
  web: 'وب',
  ios: 'iOS',
  android: 'اندروید',
  unknown: 'نامشخص',
};

const DEVICE_COLORS: Record<string, string> = {
  web: '#2dd4bf',
  ios: '#60a5fa',
  android: '#fbbf24',
  unknown: '#94a3b8',
};

const CHART = {
  grid: 'rgba(148, 163, 184, 0.1)',
  axis: '#64748b',
  tooltipBg: 'rgba(15, 23, 42, 0.97)',
  tooltipBorder: 'rgba(212, 175, 120, 0.28)',
  plays: '#2dd4bf',
  dau: '#d4af78',
  listen: '#38bdf8',
  logins: '#a78bfa',
  reg: '#fbbf24',
  like: '#fb7185',
  namayehLike: '#c084fc',
  namayeh: '#94a3b8',
};

function faNum(n: number | string | undefined | null): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('fa-IR');
}

function formatListen(sec: number): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (s < 60) return `${faNum(s)} ثانیه`;
  if (s < 3600) return `${faNum(Math.floor(s / 60))} دقیقه`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return m > 0 ? `${faNum(h)} ساعت و ${faNum(m)} دقیقه` : `${faNum(h)} ساعت`;
}

function userTitle(u: { displayName?: string | null; username: string }): string {
  const name = String(u.displayName || '').trim();
  const id = String(u.username || '').trim();
  if (name && id && name !== id) return `${name} (@${id})`;
  return name || (id ? `@${id}` : '—');
}

function formatFaDate(iso: string): string {
  try {
    if (/^\d{4}-\d{2}$/.test(iso)) {
      return new Date(`${iso}-15T12:00:00`).toLocaleDateString('fa-IR', {
        year: 'numeric',
        month: 'short',
      });
    }
    return new Date(`${iso}T12:00:00`).toLocaleDateString('fa-IR');
  } catch {
    return iso;
  }
}

function formatShortAxis(iso: string): string {
  if (/^\d{4}-\d{2}$/.test(iso)) {
    return formatFaDate(iso);
  }
  return iso.slice(5).replace('-', '/');
}

function calcDeltaPct(current: number, previous: number | undefined): number | null {
  if (previous === undefined || previous === null) return null;
  if (previous === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 100);
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (val: string | number) => {
    const s = String(val ?? '');
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const Segmented: React.FC<{
  options: ReadonlyArray<{ id: string; label: string }>;
  value: string;
  onChange: (id: string) => void;
}> = ({ options, value, onChange }) => (
  <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[var(--adm-bg-input)] p-0.5">
    {options.map((o) => {
      const active = value === o.id;
      return (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            active
              ? 'bg-[var(--kh-accent)]/15 text-[var(--kh-accent-hover)] ring-1 ring-inset ring-[var(--kh-accent)]/35'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          {o.label}
        </button>
      );
    })}
  </div>
);

const Panel: React.FC<{
  children: React.ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
}> = ({ children, className = '', title, subtitle, action }) => (
  <section
    className={`rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] ${className}`}
  >
    {(title || action) && (
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5">
        <div className="min-w-0">
          {title ? <h3 className="text-[13px] font-bold text-slate-100">{title}</h3> : null}
          {subtitle ? <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p> : null}
        </div>
        {action ? <div className="flex items-center gap-2 shrink-0">{action}</div> : null}
      </header>
    )}
    <div className="p-5">{children}</div>
  </section>
);

const HeroMetric: React.FC<{
  label: string;
  value: string;
  hint?: string;
  delta?: number | null;
  tone?: 'teal' | 'gold' | 'sky' | 'rose' | 'slate';
}> = ({ label, value, hint, delta, tone = 'teal' }) => {
  const toneCls =
    tone === 'gold'
      ? 'text-[var(--kh-accent-hover)]'
      : tone === 'sky'
        ? 'text-sky-300'
        : tone === 'rose'
          ? 'text-rose-300'
          : tone === 'slate'
            ? 'text-slate-100'
            : 'text-teal-300';

  return (
    <div className="min-w-0 rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-[11px] font-medium text-slate-400">{label}</p>
        {delta !== null && delta !== undefined ? (
          <span
            title="تغییر نسبت به دوره مشابه قبل"
            className={`inline-flex shrink-0 items-center gap-0.5 text-[10px] font-semibold tabular-nums ${
              delta > 0 ? 'text-emerald-400' : delta < 0 ? 'text-rose-400' : 'text-slate-500'
            }`}
          >
            {delta > 0 ? (
              <ArrowUpRight size={11} />
            ) : delta < 0 ? (
              <ArrowDownRight size={11} />
            ) : null}
            {delta > 0 ? '+' : ''}
            {faNum(delta)}٪
          </span>
        ) : null}
      </div>
      <p className={`mt-2 text-2xl font-bold tabular-nums tracking-tight ${toneCls}`}>{value}</p>
      {hint ? <p className="mt-1 truncate text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
};

function ChartTooltip({ active, payload }: { active?: boolean; payload?: Array<Record<string, unknown>> }) {
  if (!active || !payload?.length) return null;
  const firstRow = payload[0]?.payload as { label?: string } | undefined;
  return (
    <div
      className="pointer-events-none rounded-lg border px-3 py-2 text-right shadow-xl"
      style={{ background: CHART.tooltipBg, borderColor: CHART.tooltipBorder }}
    >
      <p className="mb-1.5 border-b border-white/[0.06] pb-1 text-[10px] font-medium text-slate-400">
        {firstRow?.label || ''}
      </p>
      <div className="space-y-1">
        {payload.map((p) => (
          <div key={String(p.dataKey)} className="flex items-center justify-between gap-5 text-[11px]">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span
                className="inline-block h-2 w-2 rounded-sm"
                style={{ background: String(p.color || p.fill || '#94a3b8') }}
              />
              {String(p.name || '')}
            </span>
            <span className="font-semibold tabular-nums text-white">{faNum(p.value as number)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

type RankRowProps = {
  rank: number;
  title: string;
  subtitle?: string;
  value: string;
  barPct: number;
  barColor: string;
  coverUrl?: string;
  onSubtitleClick?: () => void;
};

const RankRow: React.FC<RankRowProps> = ({ rank, title, subtitle, value, barPct, barColor, coverUrl, onSubtitleClick }) => (
  <div className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/[0.05] text-[10px] font-semibold tabular-nums text-slate-400">
          {faNum(rank)}
        </span>
        {coverUrl ? (
          <img
            src={coverUrl}
            alt=""
            className="h-9 w-9 shrink-0 rounded-lg object-cover bg-white/[0.05] border border-white/[0.08]"
            loading="lazy"
            onError={(e) => { e.currentTarget.style.display = 'none'; }}
          />
        ) : null}
        <div className="min-w-0">
          <p className="truncate text-[12px] font-medium text-slate-100">{title}</p>
          {subtitle ? (
            onSubtitleClick ? (
              <button
                type="button"
                onClick={onSubtitleClick}
                className="truncate text-[10px] text-teal-300/90 hover:text-teal-200 hover:underline cursor-pointer"
              >
                {subtitle}
              </button>
            ) : (
              <p className="truncate text-[10px] text-slate-500">{subtitle}</p>
            )
          ) : null}
        </div>
      </div>
      <span className="shrink-0 text-[12px] font-semibold tabular-nums text-slate-200">{value}</span>
    </div>
    <div className="h-1 overflow-hidden rounded-full bg-white/[0.05]">
      <div
        className="h-full rounded-full transition-all duration-500"
        style={{
          width: `${Math.max(3, Math.min(100, barPct))}%`,
          backgroundColor: barColor,
        }}
      />
    </div>
  </div>
);

const SkeletonBlock: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`animate-pulse rounded-xl border border-white/[0.05] bg-[var(--adm-bg-surface-2)]/40 ${className}`} />
);

export function AdminAnalyticsPanel({ adminFetch, onNavigateTab }: Props) {
  const [preset, setPreset] = useState('30');
  const [device, setDevice] = useState<DeviceFilter>('all');
  const [windowId, setWindowId] = useState('24h');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [useCustom, setUseCustom] = useState(false);

  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [granularity, setGranularity] = useState<Granularity>('day');
  const [granSeries, setGranSeries] = useState<SeriesPoint[] | null>(null);
  const [granLoading, setGranLoading] = useState(false);
  const [chartTab, setChartTab] = useState<ChartTab>('plays_dau');

  const [lbScope, setLbScope] = useState<'lifetime' | 'range'>('lifetime');
  const [liveTab, setLiveTab] = useState<'playing' | 'online'>('playing');
  const [liveSearch, setLiveSearch] = useState('');
  const [activitySearch, setActivitySearch] = useState('');

  const [signups, setSignups] = useState<SignupList | null>(null);
  const [signupsError, setSignupsError] = useState('');
  const [signupDay, setSignupDay] = useState('');
  const [signupSearch, setSignupSearch] = useState('');
  const [signupFilter, setSignupFilter] = useState<'all' | 'artist' | 'pre' | 'app'>('all');

  const [trackSearch, setTrackSearch] = useState('');
  const [namayehSearch, setNamayehSearch] = useState('');
  const [subTab, setSubTab] = useState<AnalyticsSubTab>('overview');
  const [productReport, setProductReport] = useState<ProductAnalyticsOverviewReport | null>(null);
  const [productLoading, setProductLoading] = useState(false);
  const [eitaaStats, setEitaaStats] = useState<{ eitaaUsersCount: number; transitionalEitaaCount: number; totalUsers: number } | null>(null);

  const buildRangeParams = useCallback(
    (extra?: Record<string, string>) => {
      const params = new URLSearchParams(extra || {});
      if (useCustom && customFrom && customTo) {
        params.set('from', customFrom);
        params.set('to', customTo);
      } else {
        params.set('preset', preset);
      }
      return params;
    },
    [preset, useCustom, customFrom, customTo],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = buildRangeParams({ device, window: windowId });
      const [res, uStatsRes] = await Promise.all([
        adminFetch(`/api/admin/analytics/overview?${params}`),
        adminFetch('/api/admin/users/stats').catch(() => null),
      ]);
      if (!res.ok) throw new Error('load_failed');
      const payload = await res.json();
      if (!payload?.range || !payload?.period || !payload?.live || !payload?.users) {
        throw new Error('پاسخ نامعتبر از سرور آمار');
      }
      setData(payload);
      if (uStatsRes?.ok) {
        const us = await uStatsRes.json().catch(() => null);
        if (us) {
          setEitaaStats({
            eitaaUsersCount: Number(us.eitaaUsersCount || 0),
            transitionalEitaaCount: Number(us.transitionalEitaaCount || 0),
            totalUsers: Number(us.totalUsers || 0),
          });
        }
      }
    } catch {
      setError('بارگذاری داده‌های آنالیز انجام نشد');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [adminFetch, buildRangeParams, device, windowId]);

  const loadSignups = useCallback(async () => {
    setSignupsError('');
    try {
      const params = buildRangeParams();
      const res = await adminFetch(`/api/admin/analytics/signups?${params}`);
      if (!res.ok) throw new Error('load_failed');
      setSignups(await res.json());
      setSignupDay('');
    } catch {
      setSignupsError('فهرست ثبت‌نام‌های این بازه بارگذاری نشد');
      setSignups(null);
    }
  }, [adminFetch, buildRangeParams]);

  const loadSeriesGranularity = useCallback(async () => {
    if (granularity === 'day') {
      setGranSeries(null);
      return;
    }
    setGranLoading(true);
    try {
      const params = buildRangeParams({ device, granularity });
      const res = await adminFetch(`/api/admin/analytics/series?${params}`);
      if (!res.ok) throw new Error('series_failed');
      const json = (await res.json()) as { points?: SeriesPoint[] };
      setGranSeries(Array.isArray(json.points) ? json.points : []);
    } catch {
      setGranSeries(null);
    } finally {
      setGranLoading(false);
    }
  }, [adminFetch, buildRangeParams, device, granularity]);

  const loadProduct = useCallback(async () => {
    setProductLoading(true);
    try {
      const params = buildRangeParams();
      const res = await adminFetch(`/api/admin/analytics/product?${params}`);
      if (res.ok) {
        const payload = await res.json();
        setProductReport(payload?.overview?.uniqueVisitors ? payload : null);
      }
    } catch {
      setProductReport(null);
    } finally {
      setProductLoading(false);
    }
  }, [adminFetch, buildRangeParams]);

  const downloadExport = useCallback(
    async (kind: 'product' | 'search' | 'content' | 'traffic', format: 'csv' | 'json' = 'csv') => {
      try {
        const params = buildRangeParams({ kind, format });
        const res = await adminFetch(`/api/admin/analytics/export?${params}`);
        if (!res.ok) return;
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `khime-${kind}.${format}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch {
        // non-blocking
      }
    },
    [adminFetch, buildRangeParams],
  );

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 45_000);
    return () => window.clearInterval(t);
  }, [load]);

  useEffect(() => {
    void loadProduct();
  }, [loadProduct]);

  useEffect(() => {
    void loadSignups();
  }, [loadSignups]);

  useEffect(() => {
    void loadSeriesGranularity();
  }, [loadSeriesGranularity]);

  const activeSeries = useMemo(() => {
    const raw = granularity === 'day' ? data?.series || [] : granSeries || data?.series || [];
    return raw.map((d) => ({
      ...d,
      label: formatFaDate(d.date),
      short: formatShortAxis(d.date),
      listenHours: Math.round(((d.listenSeconds || 0) / 3600) * 10) / 10,
      loginsCount: Number(d.logins || 0),
    }));
  }, [data, granSeries, granularity]);

  const insights = useMemo(() => {
    if (!data) return null;
    const days = Math.max(1, data.range.days);
    const avgPlaysPerDay = Math.round((data.period.plays / days) * 10) / 10;
    const avgSecPerPlay =
      data.period.plays > 0 ? Math.round(data.period.listenSeconds / data.period.plays) : 0;
    const likeRatePct =
      data.period.plays > 0
        ? Math.round((data.period.likesAdded / data.period.plays) * 1000) / 10
        : 0;
    let peakPoint: SeriesPoint | null = null;
    for (const pt of data.series || []) {
      if (!peakPoint || pt.plays > peakPoint.plays) peakPoint = pt;
    }
    return { avgPlaysPerDay, avgSecPerPlay, likeRatePct, peakPoint };
  }, [data]);

  const devicePie = useMemo(() => {
    const p = data?.period.playsByDevice || {};
    const likes = data?.period.likesByDevice || {};
    const logins = data?.period.loginsByDevice || {};
    return [
      {
        name: 'وب',
        key: 'web',
        value: Number(p.web || 0),
        likes: Number(likes.web || 0),
        logins: Number(logins.web || 0),
        color: DEVICE_COLORS.web,
      },
      {
        name: 'iOS',
        key: 'ios',
        value: Number(p.ios || 0),
        likes: Number(likes.ios || 0),
        logins: Number(logins.ios || 0),
        color: DEVICE_COLORS.ios,
      },
      {
        name: 'اندروید',
        key: 'android',
        value: Number(p.android || 0),
        likes: Number(likes.android || 0),
        logins: Number(logins.android || 0),
        color: DEVICE_COLORS.android,
      },
      {
        name: 'نامشخص',
        key: 'unknown',
        value: Number(p.unknown || 0),
        likes: Number(likes.unknown || 0),
        logins: Number(logins.unknown || 0),
        color: DEVICE_COLORS.unknown,
      },
    ];
  }, [data]);

  const devicePieNonZero = useMemo(() => devicePie.filter((d) => d.value > 0), [devicePie]);

  const filteredLiveUsers = useMemo(() => {
    if (!data) return [];
    const base = liveTab === 'playing' ? data.live.playingUsers : data.live.activeUsers;
    const q = liveSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (u) =>
        (u.displayName || '').toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.trackTitle || '').toLowerCase().includes(q),
    );
  }, [data, liveTab, liveSearch]);

  const filteredActivityUsers = useMemo(() => {
    if (!data) return [];
    const q = activitySearch.trim().toLowerCase();
    const list = data.activityWindow.users;
    if (!q) return list;
    return list.filter(
      (u) =>
        (u.displayName || '').toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.lastTrackTitle || '').toLowerCase().includes(q),
    );
  }, [data, activitySearch]);

  const filteredSignups = useMemo(() => {
    if (!signups) return [];
    const q = signupSearch.trim().toLowerCase();
    return signups.users.filter((u) => {
      if (signupDay && u.day !== signupDay) return false;
      if (signupFilter === 'artist' && u.role !== 'artist') return false;
      if (signupFilter === 'pre' && u.signupSource !== 'pre-registration') return false;
      if (signupFilter === 'app' && u.signupSource === 'pre-registration') return false;
      if (q) {
        return (
          u.displayName.toLowerCase().includes(q) ||
          u.username.toLowerCase().includes(q) ||
          u.signupLabel.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [signups, signupDay, signupFilter, signupSearch]);

  const filteredTopTracks = useMemo(() => {
    if (!data) return [];
    const q = trackSearch.trim().toLowerCase();
    if (!q) return data.topTracks;
    return data.topTracks.filter(
      (t) => t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q),
    );
  }, [data, trackSearch]);

  const filteredTopNamayehs = useMemo(() => {
    if (!data) return [];
    const q = namayehSearch.trim().toLowerCase();
    if (!q) return data.topNamayehs;
    return data.topNamayehs.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.artistUsername.toLowerCase().includes(q) ||
        (n.artistDisplayName || '').toLowerCase().includes(q),
    );
  }, [data, namayehSearch]);

  const topTrackMax = Math.max(1, ...(data?.topTracks || []).map((t) => t.playCount));
  const listenBoard =
    lbScope === 'lifetime'
      ? data?.leaderboard?.lifetime.topByListenTime || []
      : data?.leaderboard?.inRange.topByListenTime || [];
  const playBoard =
    lbScope === 'lifetime'
      ? data?.leaderboard?.lifetime.topByPlays || []
      : data?.leaderboard?.inRange.topByPlays || [];
  const listenMax = Math.max(
    1,
    ...listenBoard.map((u) =>
      lbScope === 'lifetime' ? u.totalDurationSec : Number(u.rangeDurationSec || 0),
    ),
  );
  const playMax = Math.max(
    1,
    ...playBoard.map((u) => (lbScope === 'lifetime' ? u.totalPlays : Number(u.rangePlays || 0))),
  );

  const generatedLabel = data?.generatedAt
    ? new Date(data.generatedAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
    : '—';

  const exportSeriesCsv = () => {
    if (!activeSeries.length || !data) return;
    downloadCsv(
      `khime-series-${data.range.from}-to-${data.range.to}-${granularity}.csv`,
      ['تاریخ', 'پخش', 'کاربران فعال', 'ساعت شنیدن', 'ثبت‌نام', 'ورود', 'لایک موزیک', 'لایک نمایه', 'بازدید نمایه'],
      activeSeries.map((pt) => [
        pt.date,
        pt.plays,
        pt.dau,
        pt.listenHours,
        pt.registrations,
        pt.loginsCount,
        pt.likesAdded,
        pt.namayehLikes || 0,
        pt.namayehViews,
      ]),
    );
  };

  const exportSignupsCsv = () => {
    if (!filteredSignups.length || !signups) return;
    downloadCsv(
      `khime-signups-${signups.range.from}-to-${signups.range.to}.csv`,
      ['نام نمایشی', 'شناسه کاربری', 'نقش', 'منبع', 'تاریخ ثبت‌نام'],
      filteredSignups.map((u) => [
        u.displayName,
        u.username,
        u.role === 'artist' ? 'آرتیست' : 'کاربر',
        u.signupLabel,
        new Date(u.createdAt).toLocaleString('fa-IR'),
      ]),
    );
  };

  const exportTopTracksCsv = () => {
    if (!filteredTopTracks.length || !data) return;
    downloadCsv(
      `khime-top-tracks-${data.range.from}-to-${data.range.to}.csv`,
      ['رتبه', 'عنوان', 'آرتیست', 'پخش کل', 'وب', 'iOS', 'اندروید'],
      filteredTopTracks.map((t, i) => [
        i + 1,
        t.title,
        t.artist || '—',
        t.playCount,
        t.playsByDevice?.web || 0,
        t.playsByDevice?.ios || 0,
        t.playsByDevice?.android || 0,
      ]),
    );
  };

  const prev = data?.previousPeriod;

  return (
    <div className="space-y-5" dir="rtl">
      {/* Control Header */}
      <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  data && data.live.activeNow > 0 ? 'bg-emerald-400' : 'bg-slate-600'
                }`}
              />
              <h2 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                داشبورد آنالیز عملکرد
              </h2>
            </div>
            <p className="mt-1 text-[12px] text-slate-400">
              گزارش زنده پخش، رفتار شنوندگان، تفکیک پلتفرم و عملکرد کاتالوگ
            </p>
            {data ? (
              <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] tabular-nums text-slate-500">
                <span>
                  بازه {formatFaDate(data.range.from)} تا {formatFaDate(data.range.to)}
                </span>
                <span className="text-slate-700">|</span>
                <span>{faNum(data.range.days)} روز</span>
                <span className="text-slate-700">|</span>
                <span>{DEVICE_LABEL[device] || device}</span>
                <span className="text-slate-700">|</span>
                <span>به‌روزرسانی {generatedLabel}</span>
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportSeriesCsv}
              disabled={!activeSeries.length}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[11px] font-semibold text-slate-300 transition-colors hover:border-white/20 hover:text-white disabled:opacity-40"
            >
              <Download size={13} />
              خروجی CSV روند
            </button>
            <button
              type="button"
              onClick={() => {
                void load();
                void loadSignups();
                void loadSeriesGranularity();
              }}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-[var(--kh-border-accent)] bg-[var(--kh-accent)]/10 px-3.5 py-2 text-[11px] font-semibold text-[var(--kh-accent-hover)] transition-colors hover:bg-[var(--kh-accent)]/20"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              بازخوانی
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2.5 border-t border-white/[0.06] pt-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="w-16 shrink-0 text-[11px] font-medium text-slate-500">بازه زمانی</span>
            <Segmented
              options={PRESETS}
              value={useCustom ? '__custom' : preset}
              onChange={(id) => {
                setUseCustom(false);
                setPreset(id);
              }}
            />
            <button
              type="button"
              onClick={() => setUseCustom(true)}
              className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                useCustom
                  ? 'bg-[var(--kh-accent)]/15 text-[var(--kh-accent-hover)] ring-1 ring-inset ring-[var(--kh-accent)]/35'
                  : 'border border-white/[0.08] text-slate-400 hover:text-slate-200'
              }`}
            >
              سفارشی
            </button>
            {useCustom ? (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="rounded-md border border-white/10 bg-[var(--adm-bg-input)] px-2.5 py-1 text-slate-200 outline-none focus:border-[var(--kh-border-accent)]"
                />
                <span className="text-slate-500">تا</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="rounded-md border border-white/10 bg-[var(--adm-bg-input)] px-2.5 py-1 text-slate-200 outline-none focus:border-[var(--kh-border-accent)]"
                />
                <button
                  type="button"
                  onClick={() => {
                    void load();
                    void loadSignups();
                  }}
                  className="whitespace-nowrap shrink-0 rounded-md bg-[var(--kh-accent)] px-3 py-1 font-semibold text-slate-950 hover:bg-[var(--kh-accent-hover)]"
                >
                  اعمال
                </button>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="flex w-16 shrink-0 items-center gap-1 text-[11px] font-medium text-slate-500">
                <Smartphone size={12} /> دستگاه
              </span>
              <Segmented
                options={DEVICES}
                value={device}
                onChange={(id) => setDevice(id as DeviceFilter)}
              />
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="shrink-0 text-[11px] font-medium text-slate-500">پنجره فعالیت</span>
              <Segmented options={WINDOWS} value={windowId} onChange={setWindowId} />
            </div>
          </div>
        </div>

        {/* Sub-navigation extending the existing Analyze tab */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-3">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="بخش‌های آنالیز">
            {ANALYTICS_SUB_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={subTab === t.id}
                onClick={() => setSubTab(t.id)}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors min-h-[36px] ${
                  subTab === t.id
                    ? 'bg-[var(--kh-accent)]/20 text-[var(--kh-accent-hover)] ring-1 ring-inset ring-[var(--kh-accent)]/40'
                    : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-100'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void downloadExport('product', 'csv')}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 text-[11px] font-semibold text-slate-300 hover:border-white/20 hover:text-white"
          >
            <Download size={12} />
            خروجی CSV
          </button>
        </div>
      </div>

      {subTab !== 'overview' ? (
        <AdminAnalyticsExpansionView
          tab={subTab}
          adminFetch={adminFetch}
          rangeQueryString={buildRangeParams().toString()}
          productReport={productReport}
          productLoading={productLoading}
          onDownloadExport={downloadExport}
        />
      ) : loading && !data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((n) => (
              <SkeletonBlock key={n} className="h-24" />
            ))}
          </div>
          <SkeletonBlock className="h-16" />
          <SkeletonBlock className="h-80" />
          <div className="grid gap-4 lg:grid-cols-2">
            <SkeletonBlock className="h-72" />
            <SkeletonBlock className="h-72" />
          </div>
        </div>
      ) : error && !data ? (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-rose-500/25 bg-rose-500/10 px-5 py-4 text-sm text-rose-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="whitespace-nowrap shrink-0 rounded-lg border border-rose-400/30 px-3 py-1.5 text-xs font-semibold hover:bg-rose-500/20"
          >
            تلاش مجدد
          </button>
        </div>
      ) : data ? (
        <>
          <ProductAnalyticsOverviewStrip report={productReport} onNavigate={setSubTab} />

          {eitaaStats ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orange-500/20 bg-orange-500/[0.04] px-4 py-3">
              <div className="flex items-center gap-2.5">
                <img
                  src="/assets/eitaa-logo-persian.svg"
                  alt="ایتا"
                  className="h-6 w-6 rounded-md object-contain"
                />
                <div>
                  <p className="text-xs font-bold text-slate-100">جامعه کاربران ایتا</p>
                  <p className="text-[11px] text-slate-400">
                    {faNum(eitaaStats.eitaaUsersCount)} کاربر فعال ایتا · {faNum(eitaaStats.transitionalEitaaCount)} انتقالی به وب/اپ
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold tabular-nums text-orange-300">
                  {eitaaStats.totalUsers > 0
                    ? `${faNum(Math.round(((eitaaStats.eitaaUsersCount + eitaaStats.transitionalEitaaCount) / eitaaStats.totalUsers) * 100))}٪ از کل کاربران`
                    : '—'}
                </span>
                {onNavigateTab ? (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('users')}
                    className="rounded-lg border border-orange-400/25 bg-orange-500/10 px-2.5 py-1 text-[11px] font-semibold text-orange-200 hover:bg-orange-500/20 cursor-pointer"
                  >
                    مشاهده کاربران
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Primary KPI Row */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <HeroMetric
              label="پخش‌ها در بازه"
              value={faNum(data.period.plays)}
              hint={`${faNum(data.period.playUsers || 0)} شنونده ثبت‌شده`}
              delta={calcDeltaPct(data.period.plays, prev?.plays)}
              tone="teal"
            />
            <HeroMetric
              label="ساعت شنیدن"
              value={faNum(data.period.listenHours)}
              hint={formatListen(data.period.listenSeconds)}
              delta={calcDeltaPct(data.period.listenHours, prev?.listenHours)}
              tone="sky"
            />
            <HeroMetric
              label="کاربران فعال"
              value={faNum(data.period.dau)}
              hint={`${faNum(data.period.logins)} ورود ثبت‌شده`}
              delta={calcDeltaPct(data.period.dau, prev?.dau)}
              tone="gold"
            />
            <HeroMetric
              label="ثبت‌نام جدید"
              value={faNum(data.period.registrations || data.users.newInRange)}
              hint={`از کل ${faNum(data.users.totalUsers)} کاربر`}
              delta={calcDeltaPct(
                data.period.registrations || data.users.newInRange,
                prev?.registrations,
              )}
              tone="gold"
            />
            <HeroMetric
              label="لایک موزیک و نمایه"
              value={faNum(data.period.likesAdded + (data.period.namayehLikes || 0))}
              hint={`موزیک ${faNum(data.period.likesAdded)} · نمایه ${faNum(data.period.namayehLikes || 0)}`}
              delta={calcDeltaPct(
                data.period.likesAdded + (data.period.namayehLikes || 0),
                prev ? prev.likesAdded + prev.namayehLikes : undefined,
              )}
              tone="rose"
            />
            <HeroMetric
              label="نمایه و دنبال‌کردن"
              value={faNum(data.period.namayehViews)}
              hint={`فالو ${faNum(data.period.follows || 0)} · پلی‌لیست ${faNum(data.period.playlistsCreated || 0)}`}
              delta={calcDeltaPct(data.period.namayehViews, prev?.namayehViews)}
              tone="slate"
            />
          </div>

          {/* Derived Period Insights Bar */}
          {insights ? (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] p-4 sm:grid-cols-4">
              <div className="border-white/[0.06] sm:border-l sm:pl-3">
                <p className="text-[11px] text-slate-500">اوج پخش روزانه</p>
                <p className="mt-1 text-sm font-bold tabular-nums text-white">
                  {insights.peakPoint && insights.peakPoint.plays > 0
                    ? `${faNum(insights.peakPoint.plays)} پخش`
                    : '—'}
                </p>
                <p className="text-[10px] text-slate-500">
                  {insights.peakPoint && insights.peakPoint.plays > 0
                    ? formatFaDate(insights.peakPoint.date)
                    : 'بدون پخش در بازه'}
                </p>
              </div>
              <div className="border-white/[0.06] sm:border-l sm:pl-3">
                <p className="text-[11px] text-slate-500">میانگین پخش روزانه</p>
                <p className="mt-1 text-sm font-bold tabular-nums text-teal-300">
                  {faNum(insights.avgPlaysPerDay)} پخش / روز
                </p>
                <p className="text-[10px] text-slate-500">در {faNum(data.range.days)} روز</p>
              </div>
              <div className="border-white/[0.06] sm:border-l sm:pl-3">
                <p className="text-[11px] text-slate-500">متوسط زمان هر پخش</p>
                <p className="mt-1 text-sm font-bold tabular-nums text-sky-300">
                  {insights.avgSecPerPlay > 0 ? formatListen(insights.avgSecPerPlay) : '—'}
                </p>
                <p className="text-[10px] text-slate-500">نسبت مدت شنیدن به پخش</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">نرخ لایک به پخش</p>
                <p className="mt-1 text-sm font-bold tabular-nums text-rose-300">
                  {faNum(insights.likeRatePct)}٪
                </p>
                <p className="text-[10px] text-slate-500">
                  {faNum(data.period.pageViews || 0)} بازدید صفحه
                </p>
              </div>
            </div>
          ) : null}

          {/* Main Time-Series Chart with Granularity & Metric Mode Switcher */}
          <Panel
            title="تحلیل روند زمانی"
            subtitle="تغییرات بازه با قابلیت تغییر مقیاس (روزانه / هفتگی / ماهانه)"
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  options={[
                    { id: 'plays_dau', label: 'پخش و فعال' },
                    { id: 'listen_logins', label: 'شنیدن و ورود' },
                    { id: 'engagement', label: 'ثبت‌نام و تعامل' },
                  ]}
                  value={chartTab}
                  onChange={(id) => setChartTab(id as ChartTab)}
                />
                <Segmented
                  options={GRANULARITIES}
                  value={granularity}
                  onChange={(id) => setGranularity(id as Granularity)}
                />
              </div>
            }
          >
            {granLoading ? (
              <div className="flex h-[300px] items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 size={15} className="animate-spin text-[var(--kh-accent-hover)]" />
                در حال محاسبه سری زمانی…
              </div>
            ) : activeSeries.length === 0 ? (
              <div className="flex h-[260px] items-center justify-center text-xs text-slate-500">
                داده‌ای در این بازه ثبت نشده است
              </div>
            ) : (
              <div className="h-[310px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  {chartTab === 'engagement' ? (
                    <BarChart data={activeSeries} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                      <CartesianGrid stroke={CHART.grid} vertical={false} />
                      <XAxis
                        dataKey="short"
                        tick={{ fill: CHART.axis, fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        minTickGap={24}
                      />
                      <YAxis
                        tick={{ fill: CHART.axis, fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        width={36}
                      />
                      <Tooltip
                        content={<ChartTooltip />}
                        cursor={{ fill: 'rgba(212, 175, 120, 0.06)' }}
                      />
                      <Legend
                        wrapperStyle={{ fontSize: 11, color: '#94a3b8', paddingTop: 10 }}
                        iconType="square"
                        iconSize={8}
                      />
                      <Bar
                        dataKey="registrations"
                        name="ثبت‌نام"
                        fill={CHART.reg}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={14}
                      />
                      <Bar
                        dataKey="likesAdded"
                        name="لایک موزیک"
                        fill={CHART.like}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={14}
                      />
                      <Bar
                        dataKey="namayehLikes"
                        name="لایک نمایه"
                        fill={CHART.namayehLike}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={14}
                      />
                      <Bar
                        dataKey="namayehViews"
                        name="بازدید نمایه"
                        fill={CHART.namayeh}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={14}
                      />
                    </BarChart>
                  ) : chartTab === 'listen_logins' ? (
                    <AreaChart data={activeSeries} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="axListen" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={CHART.listen} stopOpacity={0.32} />
                          <stop offset="100%" stopColor={CHART.listen} stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="axLogins" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={CHART.logins} stopOpacity={0.25} />
                          <stop offset="100%" stopColor={CHART.logins} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={CHART.grid} vertical={false} />
                      <XAxis
                        dataKey="short"
                        tick={{ fill: CHART.axis, fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        minTickGap={24}
                      />
                      <YAxis
                        tick={{ fill: CHART.axis, fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        width={38}
                      />
                      <Tooltip
                        content={<ChartTooltip />}
                        cursor={{ stroke: 'rgba(148,163,184,0.3)', strokeDasharray: '4 4' }}
                      />
                      <Legend
                        wrapperStyle={{ fontSize: 11, color: '#94a3b8', paddingTop: 10 }}
                        iconType="plainline"
                      />
                      <Area
                        type="monotone"
                        dataKey="listenHours"
                        name="ساعت شنیدن"
                        stroke={CHART.listen}
                        strokeWidth={2.2}
                        fill="url(#axListen)"
                        dot={false}
                      />
                      <Area
                        type="monotone"
                        dataKey="loginsCount"
                        name="ورود کاربران"
                        stroke={CHART.logins}
                        strokeWidth={2}
                        fill="url(#axLogins)"
                        dot={false}
                      />
                    </AreaChart>
                  ) : (
                    <AreaChart data={activeSeries} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="axPlays" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={CHART.plays} stopOpacity={0.32} />
                          <stop offset="100%" stopColor={CHART.plays} stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="axDau" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={CHART.dau} stopOpacity={0.25} />
                          <stop offset="100%" stopColor={CHART.dau} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke={CHART.grid} vertical={false} />
                      <XAxis
                        dataKey="short"
                        tick={{ fill: CHART.axis, fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        minTickGap={24}
                      />
                      <YAxis
                        tick={{ fill: CHART.axis, fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        width={38}
                      />
                      <Tooltip
                        content={<ChartTooltip />}
                        cursor={{ stroke: 'rgba(212,175,120,0.35)', strokeDasharray: '4 4' }}
                      />
                      <Legend
                        wrapperStyle={{ fontSize: 11, color: '#94a3b8', paddingTop: 10 }}
                        iconType="plainline"
                      />
                      <Area
                        type="monotone"
                        dataKey="plays"
                        name="تعداد پخش"
                        stroke={CHART.plays}
                        strokeWidth={2.2}
                        fill="url(#axPlays)"
                        dot={false}
                        activeDot={{ r: 4, strokeWidth: 0, fill: CHART.plays }}
                      />
                      <Area
                        type="monotone"
                        dataKey="dau"
                        name="کاربران فعال"
                        stroke={CHART.dau}
                        strokeWidth={2}
                        fill="url(#axDau)"
                        dot={false}
                        activeDot={{ r: 4, strokeWidth: 0, fill: CHART.dau }}
                      />
                    </AreaChart>
                  )}
                </ResponsiveContainer>
              </div>
            )}
          </Panel>

          {/* Device Breakdown + Lifetime Catalog Snapshot */}
          <div className="grid gap-4 lg:grid-cols-5">
            <Panel className="lg:col-span-2" title="تفکیک پلتفرم و دستگاه" subtitle="پخش، لایک و ورود در بازه">
              {devicePieNonZero.length === 0 ? (
                <p className="py-14 text-center text-xs text-slate-500">داده‌ای برای تفکیک دستگاه ثبت نشده</p>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-col items-center gap-3 sm:flex-row">
                    <div className="h-44 w-full sm:w-44 shrink-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={devicePieNonZero}
                            dataKey="value"
                            nameKey="name"
                            innerRadius={44}
                            outerRadius={68}
                            paddingAngle={2}
                            stroke="#131b29"
                            strokeWidth={2}
                          >
                            {devicePieNonZero.map((d) => (
                              <Cell key={d.key} fill={d.color} />
                            ))}
                          </Pie>
                          <Tooltip content={<ChartTooltip />} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="w-full flex-1 space-y-2">
                      {devicePie.map((d) => {
                        const total = devicePie.reduce((s, x) => s + x.value, 0) || 1;
                        const pct = Math.round((d.value / total) * 100);
                        return (
                          <div
                            key={d.key}
                            className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.04] bg-black/20 px-3 py-1.5 text-[11px]"
                          >
                            <span className="flex items-center gap-2 font-medium text-slate-200">
                              <span
                                className="h-2 w-2 rounded-sm"
                                style={{ backgroundColor: d.color }}
                              />
                              {d.name}
                            </span>
                            <div className="flex items-center gap-3 tabular-nums text-slate-400">
                              <span className="font-semibold text-slate-100">{faNum(d.value)}</span>
                              <span className="w-8 text-left text-[10px] text-slate-500">
                                {faNum(pct)}٪
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </Panel>

            <Panel className="lg:col-span-3" title="شاخص‌های کل پلتفرم و کاتالوگ" subtitle="آمار تجمعی از زمان راه‌اندازی">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: 'کل کاربران', val: faNum(data.users.totalUsers), tone: 'text-[var(--kh-accent-hover)]' },
                  { label: 'آرتیست‌ها', val: faNum(data.users.totalArtists), tone: 'text-white' },
                  { label: 'تعداد ترک‌ها', val: faNum(data.catalog.totalTracks), tone: 'text-white' },
                  { label: 'پخش کاتالوگ', val: faNum(data.catalog.totalCatalogPlays), tone: 'text-teal-300' },
                  { label: 'ساعت شنیدن کل', val: faNum(data.users.listenHoursLifetime), tone: 'text-sky-300' },
                  { label: 'کل نمایه‌ها', val: faNum(data.catalog.totalNamayehs), tone: 'text-white' },
                  { label: 'پلی‌لیست‌ها', val: faNum(data.users.totalPlaylists), tone: 'text-slate-200' },
                  { label: 'اتصال‌های فالو', val: faNum(data.users.followerEdges ?? 0), tone: 'text-slate-200' },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-white/[0.05] bg-black/20 px-3.5 py-3"
                  >
                    <p className="text-[11px] text-slate-500">{item.label}</p>
                    <p className={`mt-1.5 text-lg font-bold tabular-nums ${item.tone}`}>{item.val}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3 border-t border-white/[0.06] pt-3.5 text-[11px]">
                <div>
                  <span className="text-slate-500">بازدید کل نمایه: </span>
                  <span className="font-semibold tabular-nums text-slate-200">
                    {faNum(data.catalog.namayehViews)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">لایک کل نمایه: </span>
                  <span className="font-semibold tabular-nums text-rose-300">
                    {faNum(data.catalog.namayehLikes)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">ذخیره نمایه: </span>
                  <span className="font-semibold tabular-nums text-sky-300">
                    {faNum(data.catalog.namayehSaves)}
                  </span>
                </div>
              </div>
            </Panel>
          </div>

          {/* Live Presence & Window Activity */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="حضور زنده کاربران"
              subtitle={`آخرین پالس در ${faNum(data.live.activeWindowMinutes)} دقیقه گذشته`}
              action={
                <Segmented
                  options={[
                    { id: 'playing', label: `در حال پخش (${faNum(data.live.playingNow)})` },
                    { id: 'online', label: `همه آنلاین (${faNum(data.live.activeNow)})` },
                  ]}
                  value={liveTab}
                  onChange={(id) => setLiveTab(id as 'playing' | 'online')}
                />
              }
            >
              <div className="mb-3 grid grid-cols-2 gap-3">
                <div className="flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/[0.06] px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-emerald-300">
                    <Radio size={14} /> آنلاین
                  </div>
                  <span className="text-xl font-bold tabular-nums text-emerald-200">
                    {faNum(data.live.activeNow)}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-[var(--kh-border-accent)] bg-teal-500/[0.06] px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-teal-300">
                    <Headphones size={14} /> در حال پخش
                  </div>
                  <span className="text-xl font-bold tabular-nums text-teal-200">
                    {faNum(data.live.playingNow)}
                  </span>
                </div>
              </div>

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
                  <input
                    type="text"
                    value={liveSearch}
                    onChange={(e) => setLiveSearch(e.target.value)}
                    placeholder="جستجو در کاربران آنلاین یا نام ترک…"
                    className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-slate-200 placeholder:text-slate-600 outline-none focus:border-[var(--kh-border-accent)]"
                  />
                </div>
                <div className="flex gap-2.5 text-[10px] tabular-nums text-slate-500">
                  <span>وب {faNum(data.live.byDevice?.web)}</span>
                  <span>iOS {faNum(data.live.byDevice?.ios)}</span>
                  <span>اندروید {faNum(data.live.byDevice?.android)}</span>
                </div>
              </div>

              <div className="max-h-60 space-y-1.5 overflow-y-auto pe-1">
                {filteredLiveUsers.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    {liveTab === 'playing' ? 'در حال حاضر پخشی ثبت نشده' : 'کاربری آنلاین نیست'}
                  </p>
                ) : (
                  filteredLiveUsers.map((u) => (
                    <div
                      key={`${liveTab}-${u.username}`}
                      className="flex items-center gap-3 rounded-lg border border-white/[0.04] bg-black/20 px-3 py-2"
                    >
                      {liveTab === 'playing' ? (
                        <Play size={12} className="shrink-0 text-teal-400" />
                      ) : (
                        <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-slate-100">{userTitle(u)}</p>
                        <p className="truncate text-[10px] text-slate-500">
                          {u.trackTitle ? `${u.trackTitle}${u.trackArtist ? ` · ${u.trackArtist}` : ''}` : 'بدون پخش فعال'}
                        </p>
                      </div>
                      <span className="shrink-0 text-[10px] text-slate-500">
                        {DEVICE_LABEL[u.device] || u.device}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </Panel>

            <Panel
              title="فعالیت کاربران در پنجره انتخابی"
              subtitle={`${faNum(data.activityWindow.uniqueUsers)} کاربر یکتا · ${faNum(data.activityWindow.eventCount)} رویداد ثبت‌شده`}
              action={
                <div className="flex items-center gap-1.5 text-[11px] text-sky-300 tabular-nums">
                  <Users size={13} />
                  {faNum(data.activityWindow.uniqueUsers)} نفر
                </div>
              }
            >
              {(() => {
                const k = data.activityWindow.byKind || {
                  play: 0,
                  like: 0,
                  heartbeat: 0,
                  listen: 0,
                  login: 0,
                  namayeh: 0,
                  follow: 0,
                  other: 0,
                };
                const other = (k.namayeh || 0) + (k.follow || 0) + (k.other || 0);
                const cells = [
                  { label: 'شروع پخش', value: k.play },
                  { label: 'لایک', value: k.like },
                  { label: 'زمان شنیدن', value: k.listen },
                  { label: 'ورود', value: k.login },
                  { label: 'پالس زنده', value: k.heartbeat },
                  { label: 'سایر', value: other },
                ];
                return (
                  <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {cells.map((c) => (
                      <div
                        key={c.label}
                        className="rounded-lg border border-white/[0.05] bg-black/20 px-2 py-2 text-center"
                      >
                        <p className="text-[13px] font-bold tabular-nums text-slate-100">
                          {faNum(c.value)}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-500">{c.label}</p>
                      </div>
                    ))}
                  </div>
                );
              })()}

              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
                  <input
                    type="text"
                    value={activitySearch}
                    onChange={(e) => setActivitySearch(e.target.value)}
                    placeholder="فیلتر کاربر یا آخرین ترک…"
                    className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-slate-200 placeholder:text-slate-600 outline-none focus:border-[var(--kh-border-accent)]"
                  />
                </div>
                <div className="flex gap-2.5 text-[10px] tabular-nums text-slate-500">
                  <span>وب {faNum(data.activityWindow.byDevice?.web)}</span>
                  <span>iOS {faNum(data.activityWindow.byDevice?.ios)}</span>
                  <span>اندروید {faNum(data.activityWindow.byDevice?.android)}</span>
                </div>
              </div>

              <div className="max-h-60 space-y-1 overflow-y-auto pe-1">
                {filteredActivityUsers.length === 0 ? (
                  <p className="py-8 text-center text-xs text-slate-500">موردی در این پنجره یافت نشد</p>
                ) : (
                  filteredActivityUsers.slice(0, 60).map((u) => (
                    <div
                      key={u.username}
                      className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-slate-100">{userTitle(u)}</p>
                        <p className="truncate text-[10px] text-slate-500">
                          {DEVICE_LABEL[u.device] || u.device}
                          {u.lastTrackTitle ? ` · ${u.lastTrackTitle}` : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-left tabular-nums">
                        <p className="text-[11px] font-semibold text-teal-300">
                          {faNum(u.plays)} پخش
                        </p>
                        {(u.likes > 0 || (u.listens || 0) > 0) && (
                          <p className="text-[10px] text-slate-500">
                            {[
                              u.likes > 0 ? `${faNum(u.likes)} لایک` : '',
                              (u.listens || 0) > 0 ? `${faNum(u.listens)} شنیدن` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Panel>
          </div>

          {/* Signups Explorer */}
          <Panel
            title="ثبت‌نام‌ها در بازه انتخابی"
            subtitle={
              signups
                ? signups.range
                  ? `${faNum(signups.total)} ثبت‌نام از ${formatFaDate(signups.range.from)} تا ${formatFaDate(signups.range.to)}`
                  : `${faNum(signups.total)} ثبت‌نام`
                : 'فهرست حساب‌های ایجادشده در بازه'
            }
            action={
              signups && signups.total > 0 ? (
                <button
                  type="button"
                  onClick={exportSignupsCsv}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[11px] font-semibold text-slate-300 transition-colors hover:border-white/20 hover:text-white"
                >
                  <Download size={12} />
                  خروجی CSV
                </button>
              ) : undefined
            }
          >
            {signupsError ? (
              <p className="text-sm text-rose-200">{signupsError}</p>
            ) : !signups ? (
              <p className="text-xs text-slate-400">در حال بارگذاری ثبت‌نام‌ها…</p>
            ) : signups.total === 0 ? (
              <p className="text-xs text-slate-500">در این بازه ثبت‌نامی انجام نشده است.</p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[200px] max-w-sm">
                    <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
                    <input
                      type="text"
                      value={signupSearch}
                      onChange={(e) => setSignupSearch(e.target.value)}
                      placeholder="جستجو نام یا شناسه کاربری…"
                      className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-slate-200 placeholder:text-slate-600 outline-none focus:border-[var(--kh-border-accent)]"
                    />
                  </div>
                  <Segmented
                    options={[
                      { id: 'all', label: 'همه' },
                      { id: 'app', label: 'کاربر عادی' },
                      { id: 'artist', label: 'آرتیست' },
                      { id: 'pre', label: 'پیش‌ثبت‌نام' },
                    ]}
                    value={signupFilter}
                    onChange={(id) => setSignupFilter(id as 'all' | 'artist' | 'pre' | 'app')}
                  />
                </div>

                {(signups.byDay || []).length > 1 ? (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    <button
                      type="button"
                      onClick={() => setSignupDay('')}
                      className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        signupDay === ''
                          ? 'bg-[var(--kh-accent)]/15 text-[var(--kh-accent-hover)] ring-1 ring-inset ring-[var(--kh-accent)]/35'
                          : 'border border-white/[0.07] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      همه روزها ({faNum(signups.total)})
                    </button>
                    {(signups.byDay || []).map((day) => (
                      <button
                        key={day.date}
                        type="button"
                        onClick={() => setSignupDay(day.date)}
                        className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                          signupDay === day.date
                            ? 'bg-[var(--kh-accent)]/15 text-[var(--kh-accent-hover)] ring-1 ring-inset ring-[var(--kh-accent)]/35'
                            : 'border border-white/[0.07] text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {formatFaDate(day.date)} ({faNum(day.count)})
                      </button>
                    ))}
                  </div>
                ) : null}

                {signups.truncated ? (
                  <p className="text-[11px] text-amber-200/80">
                    هزار ثبت‌نام آخر نمایش داده می‌شود (مجموع {faNum(signups.total)} نفر).
                  </p>
                ) : null}

                <div className="max-h-80 overflow-y-auto overflow-x-auto rounded-lg border border-white/[0.06]">
                  <table className="w-full text-right text-xs">
                    <thead className="sticky top-0 bg-[var(--adm-bg-surface)] text-[11px] text-slate-400 border-b border-white/[0.06]">
                      <tr>
                        <th className="whitespace-nowrap px-4 py-2.5 font-semibold">کاربر</th>
                        <th className="whitespace-nowrap px-4 py-2.5 font-semibold">نوع حساب</th>
                        <th className="whitespace-nowrap px-4 py-2.5 font-semibold">زمان ثبت‌نام</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {filteredSignups.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="px-4 py-8 text-center text-slate-500">
                            موردی مطابق فیلتر یافت نشد
                          </td>
                        </tr>
                      ) : (
                        filteredSignups.map((u) => (
                          <tr key={`${u.username}-${u.createdAt}`} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-2.5">
                              <p className="font-semibold text-slate-100">{u.displayName || u.username}</p>
                              <p className="text-[11px] font-mono text-slate-500" dir="ltr">
                                @{u.username}
                              </p>
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 text-slate-300">
                              {u.role === 'artist' ? 'آرتیست · ' : ''}
                              {u.signupLabel}
                            </td>
                            <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-slate-400">
                              {new Date(u.createdAt).toLocaleString('fa-IR')}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Panel>

          {/* Listeners Leaderboard */}
          <Panel
            title="رتبه‌بندی برترین شنوندگان"
            subtitle="بر اساس سابقه واقعی پخش و مدت زمان گوش دادن"
            action={
              <Segmented
                options={[
                  { id: 'lifetime', label: 'کل دوره' },
                  { id: 'range', label: 'فقط این بازه' },
                ]}
                value={lbScope}
                onChange={(id) => setLbScope(id as 'lifetime' | 'range')}
              />
            }
          >
            <div className="grid gap-8 lg:grid-cols-2">
              <div>
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Activity size={14} className="text-[var(--kh-accent-hover)]" />
                  بیشترین زمان شنیدن
                </div>
                {listenBoard.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">داده‌ای ثبت نشده است</p>
                ) : (
                  listenBoard.slice(0, 10).map((u, i) => {
                    const sec =
                      lbScope === 'lifetime' ? u.totalDurationSec : Number(u.rangeDurationSec || 0);
                    return (
                      <RankRow
                        key={u.username}
                        rank={i + 1}
                        title={u.displayName}
                        subtitle={`@${u.username}`}
                        value={formatListen(sec)}
                        barPct={(sec / listenMax) * 100}
                        barColor="#d4af78"
                      />
                    );
                  })
                )}
              </div>

              <div>
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <TrendingUp size={14} className="text-teal-400" />
                  بیشترین تعداد پخش
                </div>
                {playBoard.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">داده‌ای ثبت نشده است</p>
                ) : (
                  playBoard.slice(0, 10).map((u, i) => {
                    const plays = lbScope === 'lifetime' ? u.totalPlays : Number(u.rangePlays || 0);
                    return (
                      <RankRow
                        key={u.username}
                        rank={i + 1}
                        title={u.displayName}
                        subtitle={`@${u.username}`}
                        value={`${faNum(plays)} پخش`}
                        barPct={(plays / playMax) * 100}
                        barColor="#2dd4bf"
                      />
                    );
                  })
                )}
              </div>
            </div>
          </Panel>

          {/* Media Views Analytics — Professional Executive Section */}
          {(() => {
            const totalTrackPlays = data.catalog?.totalCatalogPlays ?? 0;
            const totalNamViews = data.catalog?.namayehViews ?? 0;
            const totalNamLikes = data.catalog?.namayehLikes ?? 0;
            const totalNamSaves = data.catalog?.namayehSaves ?? 0;
            const namEngagementPct =
              totalNamViews > 0 ? (((totalNamLikes + totalNamSaves) / totalNamViews) * 100).toFixed(1) : '0.0';

            const artistMap = new Map<
              string,
              { name: string; trackPlays: number; namayehViews: number; likes: number; saves: number; total: number }
            >();
            for (const t of data.topTracks || []) {
              const name = (t.artist || 'نامشخص').trim();
              const key = name.toLowerCase();
              const cur = artistMap.get(key) || { name, trackPlays: 0, namayehViews: 0, likes: 0, saves: 0, total: 0 };
              cur.trackPlays += Number(t.playCount || 0);
              cur.total = cur.trackPlays + cur.namayehViews;
              artistMap.set(key, cur);
            }
            for (const n of data.topNamayehs || []) {
              const name = (n.artistDisplayName || n.artistUsername || 'نامشخص').trim();
              const key = name.toLowerCase();
              const cur = artistMap.get(key) || { name, trackPlays: 0, namayehViews: 0, likes: 0, saves: 0, total: 0 };
              cur.namayehViews += Number(n.views || 0);
              cur.likes += Number(n.likes || 0);
              cur.saves += Number(n.saves || 0);
              cur.total = cur.trackPlays + cur.namayehViews;
              artistMap.set(key, cur);
            }
            const topArtists = [...artistMap.values()].sort((a, b) => b.total - a.total).slice(0, 10);
            const maxArtistTotal = Math.max(1, ...topArtists.map((a) => a.total));

            return (
              <div className="space-y-4">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-teal-500/20 bg-gradient-to-bl from-teal-500/10 to-[var(--adm-bg-surface)] p-4">
                    <p className="text-[11px] font-semibold text-teal-300">کل پخش نواها</p>
                    <p className="mt-1.5 text-2xl font-black text-white tabular-nums">{faNum(totalTrackPlays)}</p>
                    <p className="mt-1 text-[10px] text-slate-400 tabular-nums">
                      {faNum(data.catalog?.totalTracks ?? 0)} نوا در کاتالوگ
                    </p>
                  </div>
                  <div className="rounded-xl border border-sky-500/20 bg-gradient-to-bl from-sky-500/10 to-[var(--adm-bg-surface)] p-4">
                    <p className="text-[11px] font-semibold text-sky-300">کل بازدید نمایه‌ها</p>
                    <p className="mt-1.5 text-2xl font-black text-white tabular-nums">{faNum(totalNamViews)}</p>
                    <p className="mt-1 text-[10px] text-slate-400 tabular-nums">
                      {faNum(data.catalog?.totalNamayehs ?? 0)} نمایه فعال
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[var(--adm-bg-surface)] p-4">
                    <p className="text-[11px] font-semibold text-slate-300">لایک و ذخیره نمایه‌ها</p>
                    <p className="mt-1.5 text-2xl font-black text-white tabular-nums">
                      {faNum(totalNamLikes + totalNamSaves)}
                    </p>
                    <p className="mt-1 text-[10px] text-slate-400 tabular-nums">
                      {faNum(totalNamLikes)} لایک · {faNum(totalNamSaves)} ذخیره
                    </p>
                  </div>
                  <div className="rounded-xl border border-emerald-500/20 bg-gradient-to-bl from-emerald-500/10 to-[var(--adm-bg-surface)] p-4">
                    <p className="text-[11px] font-semibold text-emerald-300">نرخ تعامل نمایه</p>
                    <p className="mt-1.5 text-2xl font-black text-white tabular-nums">{namEngagementPct}%</p>
                    <p className="mt-1 text-[10px] text-slate-400">نسبت لایک و ذخیره به بازدید</p>
                  </div>
                </div>

                {topArtists.length > 0 ? (
                  <Panel
                    title="برترین مداحان بر اساس آمار بازدید رسانه‌ها"
                    subtitle="مجموع پخش نواها و بازدید نمایه‌ها در یک نگاه"
                  >
                    <div className="overflow-x-auto">
                      <table className="w-full text-right text-xs">
                        <thead>
                          <tr className="border-b border-white/[0.08] text-[11px] text-slate-400">
                            <th className="py-2 pr-2 font-semibold">#</th>
                            <th className="py-2 px-2 font-semibold">مداح</th>
                            <th className="py-2 px-2 font-semibold">پخش نواها</th>
                            <th className="py-2 px-2 font-semibold">بازدید نمایه‌ها</th>
                            <th className="py-2 px-2 font-semibold">لایک / ذخیره</th>
                            <th className="py-2 pl-2 font-semibold min-w-[160px]">مجموع بازدید</th>
                          </tr>
                        </thead>
                        <tbody>
                          {topArtists.map((a, idx) => (
                            <tr
                              key={a.name}
                              className="border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02] transition-colors"
                            >
                              <td className="py-2.5 pr-2 font-mono text-slate-500 tabular-nums">{idx + 1}</td>
                              <td className="py-2.5 px-2 font-bold text-slate-100 whitespace-nowrap">
                                {onNavigateTab ? (
                                  <button
                                    type="button"
                                    onClick={() => onNavigateTab('artists')}
                                    className="text-teal-300 hover:text-teal-200 hover:underline cursor-pointer"
                                    title="باز کردن در مدیریت هنرمندان"
                                  >
                                    {a.name}
                                  </button>
                                ) : (
                                  a.name
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-teal-300 tabular-nums">{faNum(a.trackPlays)}</td>
                              <td className="py-2.5 px-2 text-sky-300 tabular-nums">{faNum(a.namayehViews)}</td>
                              <td className="py-2.5 px-2 text-slate-400 tabular-nums">
                                {faNum(a.likes)} / {faNum(a.saves)}
                              </td>
                              <td className="py-2.5 pl-2">
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-white tabular-nums w-14">{faNum(a.total)}</span>
                                  <div className="flex-1 h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-teal-400"
                                      style={{ width: `${Math.max(4, (a.total / maxArtistTotal) * 100)}%` }}
                                    />
                                  </div>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Panel>
                ) : null}
              </div>
            );
          })()}

          {/* Top Tracks & Top Namayehs */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="برترین نوحه‌ها و نواها"
              subtitle="پخش کل کاتالوگ با تفکیک دستگاه"
              action={
                data.topTracks.length > 0 ? (
                  <button
                    type="button"
                    onClick={exportTopTracksCsv}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:border-white/20 hover:text-white"
                  >
                    <Download size={12} />
                    CSV
                  </button>
                ) : undefined
              }
            >
              <div className="relative mb-3">
                <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
                <input
                  type="text"
                  value={trackSearch}
                  onChange={(e) => setTrackSearch(e.target.value)}
                  placeholder="جستجو عنوان نوا یا نام مداح…"
                  className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-slate-200 placeholder:text-slate-600 outline-none focus:border-[var(--kh-border-accent)]"
                />
              </div>
              <div className="max-h-[26rem] space-y-1 overflow-y-auto pe-1">
                {filteredTopTracks.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">نوایی یافت نشد</p>
                ) : (
                  filteredTopTracks.slice(0, 20).map((t, i) => (
                    <div key={t.path} className="border-b border-white/[0.05] py-2.5 last:border-0">
                      <RankRow
                        rank={i + 1}
                        title={t.title}
                        subtitle={t.artist || '—'}
                        value={`${faNum(t.playCount)} پخش`}
                        barPct={(t.playCount / topTrackMax) * 100}
                        barColor="#2dd4bf"
                        coverUrl={`/api/cover?file=${encodeURIComponent(t.path)}`}
                        onSubtitleClick={onNavigateTab ? () => onNavigateTab('artists') : undefined}
                      />
                      <div className="mt-1.5 flex flex-wrap gap-3 pr-9 text-[10px] tabular-nums">
                        <span style={{ color: DEVICE_COLORS.web }}>وب {faNum(t.playsByDevice?.web)}</span>
                        <span style={{ color: DEVICE_COLORS.ios }}>iOS {faNum(t.playsByDevice?.ios)}</span>
                        <span style={{ color: DEVICE_COLORS.android }}>
                          اندروید {faNum(t.playsByDevice?.android)}
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Panel>

            <Panel title="برترین نمایه‌ها" subtitle="رتبه‌بندی بر اساس بازدید و نرخ تعامل">
              <div className="relative mb-3">
                <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
                <input
                  type="text"
                  value={namayehSearch}
                  onChange={(e) => setNamayehSearch(e.target.value)}
                  placeholder="جستجو عنوان نمایه یا آرتیست…"
                  className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-slate-200 placeholder:text-slate-600 outline-none focus:border-[var(--kh-border-accent)]"
                />
              </div>
              <div className="max-h-[26rem] space-y-1 overflow-y-auto pe-1">
                {filteredTopNamayehs.length === 0 ? (
                  <p className="py-10 text-center text-xs text-slate-500">نمایه‌ای یافت نشد</p>
                ) : (
                  filteredTopNamayehs.slice(0, 20).map((n, i) => {
                    const maxV = Math.max(1, ...data.topNamayehs.map((x) => x.views));
                    const rate = n.views > 0 ? (((n.likes + n.saves) / n.views) * 100).toFixed(1) : '0.0';
                    return (
                      <div key={n.id} className="border-b border-white/[0.05] py-2.5 last:border-0">
                        <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-slate-400">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Clapperboard size={11} className="text-slate-500 shrink-0" />
                            <span className="truncate">{n.artistDisplayName || n.artistUsername}</span>
                            <span className="font-mono text-slate-600 truncate" dir="ltr">
                              @{n.artistUsername}
                            </span>
                          </div>
                          <span className="text-emerald-300/90 tabular-nums shrink-0">تعامل {rate}%</span>
                        </div>
                        <RankRow
                          rank={i + 1}
                          title={n.title}
                          subtitle={`${faNum(n.likes)} لایک · ${faNum(n.saves)} ذخیره`}
                          value={`${faNum(n.views)} بازدید`}
                          barPct={(n.views / maxV) * 100}
                          barColor="#38bdf8"
                        />
                      </div>
                    );
                  })
                )}
              </div>
            </Panel>
          </div>

          {/* Technical Notes */}
          {data.notes?.length ? (
            <div className="rounded-xl border border-white/[0.06] bg-[var(--adm-bg-surface)] px-5 py-3.5">
              <p className="mb-1.5 text-[11px] font-semibold text-slate-400">توضیحات فنی اندازه‌گیری</p>
              <ul className="space-y-1 text-[11px] leading-relaxed text-slate-500">
                {data.notes.map((n) => (
                  <li key={n}>• {n}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
