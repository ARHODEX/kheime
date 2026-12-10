import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Clapperboard,
  Headphones,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Smartphone,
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

type Props = { adminFetch: (url: string, init?: RequestInit) => Promise<Response> };
type DeviceFilter = 'all' | 'web' | 'ios' | 'android' | 'unknown';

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
    listenHoursLifetime: number;
  };
  period: {
    registrations: number;
    logins: number;
    dau: number;
    plays: number;
    listenSeconds: number;
    listenHours: number;
    likesAdded: number;
    namayehViews: number;
    namayehLikes?: number;
    playsByDevice?: Record<string, number>;
    likesByDevice?: Record<string, number>;
  };
  series: Array<{
    date: string;
    plays: number;
    dau: number;
    registrations: number;
    likesAdded: number;
    listenSeconds: number;
    namayehViews: number;
    namayehLikes?: number;
  }>;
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

const DEVICE_LABEL: Record<string, string> = {
  all: 'همه دستگاه‌ها',
  web: 'وب',
  ios: 'iOS',
  android: 'اندروید',
  unknown: 'نامشخص',
};

const DEVICE_COLORS = {
  web: '#5eead4',
  ios: '#93c5fd',
  android: '#fcd34d',
  unknown: '#94a3b8',
};

const CHART = {
  grid: 'rgba(148,163,184,0.12)',
  axis: '#64748b',
  tooltipBg: 'rgba(15,23,42,0.96)',
  tooltipBorder: 'rgba(212,175,120,0.25)',
  plays: '#2dd4bf',
  dau: '#d4af78',
  reg: '#fbbf24',
  like: '#fb7185',
  namayeh: '#a8a29e',
};

function faNum(n: number | string | undefined | null) {
  const v = Number(n || 0);
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('fa-IR');
}

function formatListen(sec: number) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (s < 60) return `${faNum(s)} ثانیه`;
  if (s < 3600) return `${faNum(Math.floor(s / 60))} دقیقه`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return m > 0 ? `${faNum(h)} ساعت و ${faNum(m)} دقیقه` : `${faNum(h)} ساعت`;
}

/** نام نمایشی | شماره/یوزرنیم */
function userTitle(u: { displayName?: string | null; username: string }) {
  const name = String(u.displayName || '').trim();
  const id = String(u.username || '').trim();
  if (name && id && name !== id) return `${name} | ${id}`;
  return name || id || '—';
}

function formatFaDate(iso: string) {
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString('fa-IR');
  } catch {
    return iso;
  }
}

function Segmented({
  options,
  value,
  onChange,
}: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="inline-flex flex-wrap rounded-lg border border-white/[0.08] bg-black/25 p-0.5">
      {options.map((o) => {
        const active = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            onClick={() => onChange(o.id)}
            className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold tracking-wide transition ${
              active
                ? 'bg-[#d4af78]/15 text-[#f0d9a8] shadow-[inset_0_0_0_1px_rgba(212,175,120,0.35)]'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Panel({
  children,
  className = '',
  title,
  subtitle,
  action,
}: {
  children: React.ReactNode;
  className?: string;
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <section
      className={`relative overflow-hidden rounded-2xl border border-white/[0.06] bg-gradient-to-b from-[#1a2332]/90 to-[#141c29]/95 shadow-[0_20px_50px_-28px_rgba(0,0,0,0.7)] ${className}`}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-l from-transparent via-[#d4af78]/40 to-transparent" />
      {(title || action) && (
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.04] px-5 py-4">
          <div>
            {title ? (
              <h3 className="text-[13px] font-semibold tracking-wide text-slate-100">{title}</h3>
            ) : null}
            {subtitle ? <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p> : null}
          </div>
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

function HeroMetric({
  label,
  value,
  hint,
  tone = 'teal',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'teal' | 'gold' | 'sky' | 'rose' | 'slate';
}) {
  const toneCls =
    tone === 'gold'
      ? 'text-[#e8c99a]'
      : tone === 'sky'
        ? 'text-sky-300'
        : tone === 'rose'
          ? 'text-rose-300'
          : tone === 'slate'
            ? 'text-slate-200'
            : 'text-teal-300';
  return (
    <div className="group relative min-w-0 overflow-hidden rounded-xl border border-white/[0.06] bg-black/20 px-4 py-3.5 transition hover:border-[#d4af78]/20">
      <div className="pointer-events-none absolute -left-6 -top-8 h-20 w-20 rounded-full bg-[#d4af78]/[0.04] blur-2xl transition group-hover:bg-[#d4af78]/[0.08]" />
      <p className="text-[10px] font-medium uppercase tracking-[0.14em] text-slate-500">{label}</p>
      <p className={`mt-2 text-2xl font-semibold tabular-nums tracking-tight ${toneCls}`}>{value}</p>
      {hint ? <p className="mt-1 text-[10px] text-slate-600">{hint}</p> : null}
    </div>
  );
}

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div
      className="pointer-events-none rounded-xl border px-3 py-2 shadow-2xl backdrop-blur-md"
      style={{ background: CHART.tooltipBg, borderColor: CHART.tooltipBorder }}
    >
      <p className="mb-1.5 text-[10px] font-medium text-slate-400">{label}</p>
      {payload.map((p: any) => (
        <div key={String(p.dataKey)} className="flex items-center justify-between gap-6 text-[11px]">
          <span className="flex items-center gap-1.5 text-slate-400">
            <span
              className="inline-block h-1.5 w-1.5 rounded-full"
              style={{ background: p.color || p.fill || '#94a3b8' }}
            />
            {p.name}
          </span>
          <span className="font-semibold tabular-nums text-slate-100">{faNum(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

function RankRow({
  rank,
  title,
  subtitle,
  value,
  barPct,
  barColor,
}: {
  rank: number;
  title: string;
  subtitle?: string;
  value: string;
  barPct: number;
  barColor: string;
}) {
  return (
    <div className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/[0.04] text-[10px] font-semibold tabular-nums text-slate-500">
            {faNum(rank)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-slate-100">{title}</p>
            {subtitle ? <p className="truncate text-[10px] text-slate-500">{subtitle}</p> : null}
          </div>
        </div>
        <span className="shrink-0 text-[12px] font-semibold tabular-nums text-slate-200">{value}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-white/[0.04]">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{
            width: `${Math.max(4, Math.min(100, barPct))}%`,
            background: `linear-gradient(90deg, ${barColor}, ${barColor}88)`,
          }}
        />
      </div>
    </div>
  );
}

function LiveDot({ on = true }: { on?: boolean }) {
  return (
    <span className="relative inline-flex h-2 w-2">
      {on ? (
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-40" />
      ) : null}
      <span
        className={`relative inline-flex h-2 w-2 rounded-full ${on ? 'bg-emerald-400' : 'bg-slate-600'}`}
      />
    </span>
  );
}

export function AdminAnalyticsPanel({ adminFetch }: Props) {
  const [preset, setPreset] = useState('30');
  const [device, setDevice] = useState<DeviceFilter>('all');
  const [windowId, setWindowId] = useState('24h');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [useCustom, setUseCustom] = useState(false);
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lbScope, setLbScope] = useState<'lifetime' | 'range'>('lifetime');
  const [signups, setSignups] = useState<SignupList | null>(null);
  const [signupsError, setSignupsError] = useState('');
  const [signupDay, setSignupDay] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ device, window: windowId });
      if (useCustom && customFrom && customTo) {
        params.set('from', customFrom);
        params.set('to', customTo);
      } else {
        params.set('preset', preset);
      }
      const res = await adminFetch(`/api/admin/analytics/overview?${params}`);
      if (!res.ok) throw new Error('load_failed');
      setData(await res.json());
    } catch {
      setError('بارگذاری آمار ناموفق بود');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [adminFetch, preset, device, windowId, useCustom, customFrom, customTo]);

  const loadSignups = useCallback(async () => {
    setSignupsError('');
    try {
      const params = new URLSearchParams();
      if (useCustom && customFrom && customTo) {
        params.set('from', customFrom);
        params.set('to', customTo);
      } else {
        params.set('preset', preset);
      }
      const res = await adminFetch(`/api/admin/analytics/signups?${params}`);
      if (!res.ok) throw new Error('load_failed');
      setSignups(await res.json());
      setSignupDay('');
    } catch {
      setSignupsError('فهرست ثبت‌نام این بازه بارگذاری نشد');
      setSignups(null);
    }
  }, [adminFetch, preset, useCustom, customFrom, customTo]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 45_000);
    return () => window.clearInterval(t);
  }, [load]);

  useEffect(() => {
    void loadSignups();
  }, [loadSignups]);

  const chartData = useMemo(
    () =>
      (data?.series || []).map((d) => ({
        ...d,
        label: formatFaDate(d.date),
        short: d.date.slice(5).replace('-', '/'),
      })),
    [data],
  );

  const devicePie = useMemo(() => {
    const p = data?.period.playsByDevice || {};
    return [
      { name: 'وب', key: 'web', value: Number(p.web || 0), color: DEVICE_COLORS.web },
      { name: 'iOS', key: 'ios', value: Number(p.ios || 0), color: DEVICE_COLORS.ios },
      { name: 'اندروید', key: 'android', value: Number(p.android || 0), color: DEVICE_COLORS.android },
      { name: 'نامشخص', key: 'unknown', value: Number(p.unknown || 0), color: DEVICE_COLORS.unknown },
    ].filter((x) => x.value > 0);
  }, [data]);

  const engagementBars = useMemo(
    () =>
      chartData.map((d) => ({
        short: d.short,
        label: d.label,
        'لایک موزیک': d.likesAdded,
        'لایک نمایه': d.namayehLikes || 0,
        بازدید_نمایه: d.namayehViews,
        ثبت‌نام: d.registrations,
      })),
    [chartData],
  );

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

  return (
    <div className="relative space-y-5" dir="rtl">
      <div className="pointer-events-none absolute -inset-x-4 -top-6 h-48 bg-[radial-gradient(ellipse_at_top,_rgba(212,175,120,0.08),_transparent_60%)]" />

      <div className="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-gradient-to-bl from-[#1c2638] via-[#151d2b] to-[#101722] px-5 py-5 sm:px-6">
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,rgba(212,175,120,0.05)_0%,transparent_40%,rgba(45,212,191,0.04)_100%)]" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-l from-transparent via-[#d4af78]/30 to-transparent" />

        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-2 flex items-center gap-2">
              <span className="rounded border border-[#d4af78]/25 bg-[#d4af78]/10 px-2 py-0.5 text-[10px] font-semibold tracking-[0.16em] text-[#e8c99a]">
                INTEL
              </span>
              <LiveDot on={!!data && data.live.activeNow > 0} />
              <span className="text-[11px] text-slate-500">به‌روزرسانی {generatedLabel}</span>
            </div>
            <h2 className="text-[26px] font-semibold tracking-tight text-white sm:text-[28px]">
              آنالیز عملکرد
            </h2>
            <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-slate-400">
              نمای رسمی کمپین — پخش، دستگاه، حضور زنده و رتبه‌بندی شنوندگان برای تصمیم‌گیری دقیق.
            </p>
            {data ? (
              <p className="mt-3 text-[11px] tabular-nums text-slate-500">
                بازه {formatFaDate(data.range.from)} تا {formatFaDate(data.range.to)}
                <span className="mx-2 text-slate-700">·</span>
                {faNum(data.range.days)} روز
                <span className="mx-2 text-slate-700">·</span>
                {DEVICE_LABEL[device] || device}
              </p>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-[12px] font-semibold text-slate-300 transition hover:border-[#d4af78]/30 hover:bg-[#d4af78]/10 hover:text-[#f0d9a8]"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            بازخوانی
          </button>
        </div>

        <div className="relative mt-5 flex flex-col gap-3 border-t border-white/[0.05] pt-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="w-16 shrink-0 text-[10px] font-medium uppercase tracking-[0.12em] text-slate-600">
              بازه
            </span>
            <Segmented
              options={PRESETS.map((p) => ({ id: p.id, label: p.label }))}
              value={useCustom ? '__custom' : preset}
              onChange={(id) => {
                setUseCustom(false);
                setPreset(id);
              }}
            />
            <button
              type="button"
              onClick={() => setUseCustom(true)}
              className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold ${
                useCustom
                  ? 'bg-[#d4af78]/15 text-[#f0d9a8] shadow-[inset_0_0_0_1px_rgba(212,175,120,0.35)]'
                  : 'text-slate-500 hover:text-slate-300'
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
                  className="rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-slate-200 outline-none focus:border-[#d4af78]/40"
                />
                <span className="text-slate-600">تا</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="rounded-md border border-white/10 bg-black/40 px-2 py-1.5 text-slate-200 outline-none focus:border-[#d4af78]/40"
                />
                <button
                  type="button"
                  onClick={() => void load()}
                  className="rounded-md bg-[#d4af78]/90 px-3 py-1.5 font-semibold text-[#1a1408] hover:bg-[#e0c08a]"
                >
                  اعمال
                </button>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="flex w-16 shrink-0 items-center gap-1 text-[10px] font-medium uppercase tracking-[0.12em] text-slate-600">
              <Smartphone size={10} /> دستگاه
            </span>
            <Segmented
              options={DEVICES}
              value={device}
              onChange={(id) => setDevice(id as DeviceFilter)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className="w-16 shrink-0 text-[10px] font-medium uppercase tracking-[0.12em] text-slate-600">
              فعالیت
            </span>
            <Segmented
              options={WINDOWS.map((w) => ({ id: w.id, label: w.label }))}
              value={windowId}
              onChange={setWindowId}
            />
          </div>
        </div>
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center gap-3 py-24 text-slate-400">
          <Loader2 className="animate-spin text-[#d4af78]" size={18} />
          <span className="text-sm">در حال آماده‌سازی گزارش…</span>
        </div>
      ) : error && !data ? (
        <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 px-5 py-6 text-sm text-rose-200">
          {error}
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-7">
            <HeroMetric label="پخش‌ها" value={faNum(data.period.plays)} hint="در بازهٔ انتخابی" tone="teal" />
            <HeroMetric
              label="ساعت شنیدن"
              value={faNum(data.period.listenHours)}
              hint="مجموع مدت گوش دادن"
              tone="sky"
            />
            <HeroMetric label="کاربران فعال ≈" value={faNum(data.period.dau)} hint="DAU تقریبی" tone="gold" />
            <HeroMetric
              label="ثبت‌نام"
              value={faNum(data.period.registrations || data.users.newInRange)}
              tone="gold"
            />
            <HeroMetric label="لایک موزیک" value={faNum(data.period.likesAdded)} hint="علاقه‌مندی ترک" tone="rose" />
            <HeroMetric
              label="لایک نمایه"
              value={faNum(data.period.namayehLikes || 0)}
              hint="لایک ریلز"
              tone="rose"
            />
            <HeroMetric label="بازدید نمایه" value={faNum(data.period.namayehViews)} tone="slate" />
          </div>

          <Panel
            title="ثبت‌نام‌ها در این بازه"
            subtitle={
              signups
                ? `${faNum(signups.total)} نفر از ${formatFaDate(signups.range.from)} تا ${formatFaDate(signups.range.to)}`
                : 'کاربرانی که در بازهٔ انتخاب‌شده حساب ساخته‌اند'
            }
          >
            {signupsError ? (
              <p className="text-sm text-rose-200">{signupsError}</p>
            ) : !signups ? (
              <p className="text-sm text-slate-400">در حال خواندن ثبت‌نام‌ها…</p>
            ) : signups.total === 0 ? (
              <p className="text-sm text-slate-400">در این بازه کسی ثبت‌نام نکرده است.</p>
            ) : (
              <div className="space-y-4">
                <div className="flex gap-2 overflow-x-auto pb-1">
                  <button
                    type="button"
                    onClick={() => setSignupDay('')}
                    className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold ${signupDay === '' ? 'bg-[#d4af78]/20 text-[#f0d9a8]' : 'bg-white/5 text-slate-400'}`}
                  >
                    همه ({faNum(signups.total)})
                  </button>
                  {signups.byDay.map((day) => (
                    <button
                      key={day.date}
                      type="button"
                      onClick={() => setSignupDay(day.date)}
                      className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-bold ${signupDay === day.date ? 'bg-[#d4af78]/20 text-[#f0d9a8]' : 'bg-white/5 text-slate-400'}`}
                    >
                      {formatFaDate(day.date)} · {faNum(day.count)}
                    </button>
                  ))}
                </div>
                {signups.truncated ? (
                  <p className="text-[11px] text-amber-200/80">هزار ثبت‌نام آخر این بازه نشان داده می‌شود. تعداد کل {faNum(signups.total)} نفر است.</p>
                ) : null}
                <div className="max-h-96 overflow-y-auto rounded-xl border border-white/5">
                  <table className="admin-stack w-full text-right text-sm">
                    <thead className="sticky top-0 bg-[#141c29] text-[10px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-4 py-3 font-black">کاربر</th>
                        <th className="px-4 py-3 font-black">نوع</th>
                        <th className="px-4 py-3 font-black">زمان ثبت‌نام</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {signups.users.filter((u) => !signupDay || u.day === signupDay).map((u) => (
                        <tr key={`${u.username}-${u.createdAt}`}>
                          <td className="px-4 py-3" data-label="کاربر">
                            <p className="font-bold text-white">{u.displayName || u.username}</p>
                            <p className="text-[11px] text-slate-500 font-mono" dir="ltr">{u.username}</p>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-300" data-label="نوع">
                            {u.role === 'artist' ? 'آرتیست · ' : ''}{u.signupLabel}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-400" data-label="زمان ثبت‌نام">
                            {new Date(u.createdAt).toLocaleString('fa-IR')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel
              title="حضور زنده"
              subtitle={`پنجرهٔ ${faNum(data.live.activeWindowMinutes)} دقیقه`}
              action={
                <div className="flex items-center gap-2 text-[11px] text-emerald-300/90">
                  <LiveDot />
                  زنده
                </div>
              }
            >
              <div className="mb-4 grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-emerald-500/15 bg-emerald-500/[0.07] px-4 py-3">
                  <div className="flex items-center gap-2 text-[10px] text-emerald-200/70">
                    <Radio size={12} /> آنلاین
                  </div>
                  <p className="mt-1 text-3xl font-semibold tabular-nums text-emerald-200">
                    {faNum(data.live.activeNow)}
                  </p>
                </div>
                <div className="rounded-xl border border-teal-500/15 bg-teal-500/[0.07] px-4 py-3">
                  <div className="flex items-center gap-2 text-[10px] text-teal-200/70">
                    <Headphones size={12} /> در حال پخش
                  </div>
                  <p className="mt-1 text-3xl font-semibold tabular-nums text-teal-200">
                    {faNum(data.live.playingNow)}
                  </p>
                </div>
              </div>
              <div className="mb-3 flex flex-wrap gap-3 text-[10px] text-slate-500">
                <span>وب {faNum(data.live.byDevice?.web)}</span>
                <span>iOS {faNum(data.live.byDevice?.ios)}</span>
                <span>اندروید {faNum(data.live.byDevice?.android)}</span>
              </div>
              <div className="max-h-52 space-y-2 overflow-y-auto pe-1">
                {data.live.playingUsers.length > 0 ? (
                  data.live.playingUsers.map((u) => (
                    <div
                      key={`play-${u.username}`}
                      className="flex items-center gap-3 rounded-lg border border-white/[0.04] bg-black/20 px-3 py-2"
                    >
                      <Play size={12} className="shrink-0 text-teal-400" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] font-medium text-slate-100">{userTitle(u)}</p>
                        <p className="truncate text-[10px] text-slate-500">
                          در حال پخش: {u.trackTitle || '—'}
                          {u.trackArtist ? ` · ${u.trackArtist}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-[10px] text-slate-600">
                        {DEVICE_LABEL[u.device] || u.device}
                      </span>
                    </div>
                  ))
                ) : data.live.activeUsers.length > 0 ? (
                  data.live.activeUsers.map((u) => (
                    <div
                      key={`online-${u.username}`}
                      className="flex items-center gap-3 rounded-lg border border-white/[0.04] bg-black/20 px-3 py-2"
                    >
                      <LiveDot on />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12px] font-medium text-slate-100">{userTitle(u)}</p>
                        <p className="truncate text-[10px] text-slate-500">
                          آنلاین
                          {u.trackTitle ? ` · آخرین ترک: ${u.trackTitle}` : ''}
                          {u.trackArtist ? ` · ${u.trackArtist}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-[10px] text-slate-600">
                        {DEVICE_LABEL[u.device] || u.device}
                      </span>
                    </div>
                  ))
                ) : (
                  <p className="py-6 text-center text-[12px] text-slate-600">کسی الان آنلاین نیست</p>
                )}
              </div>
            </Panel>

            <Panel
              title="کاربران فعال در پنجره"
              subtitle="جمع همهٔ لاگ‌های analytics در بازهٔ فیلتر — با KPI «پخش» یکی نیست"
              action={
                <div className="flex items-center gap-1.5 text-[11px] text-sky-300/80">
                  <Users size={12} />
                  {faNum(data.activityWindow.uniqueUsers)} نفر · {faNum(data.activityWindow.eventCount)} لاگ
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
                const cells: Array<{ label: string; value: number; tip: string }> = [
                  { label: 'شروع پخش', value: k.play, tip: 'فراخوانی /api/music/play' },
                  { label: 'لایک', value: k.like, tip: 'لایک موزیک در لاگ' },
                  { label: 'پالس زنده', value: k.heartbeat, tip: 'هر ~۲ دقیقه از اپ باز' },
                  { label: 'مدت شنیدن', value: k.listen, tip: 'گزارش listen بعد از پخش' },
                  { label: 'ورود', value: k.login, tip: 'لاگ ورود' },
                  { label: 'سایر', value: other, tip: 'نمایه، فالو، …' },
                ];
                return (
                  <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {cells.map((c) => (
                      <div
                        key={c.label}
                        title={c.tip}
                        className="rounded-lg border border-white/[0.05] bg-black/25 px-2 py-2 text-center"
                      >
                        <p className="text-[13px] font-semibold tabular-nums text-slate-100">{faNum(c.value)}</p>
                        <p className="mt-0.5 text-[9px] leading-tight text-slate-500">{c.label}</p>
                      </div>
                    ))}
                  </div>
                );
              })()}
              <p className="mb-3 text-[10px] leading-relaxed text-slate-500">
                معمولاً بیشترِ عدد «لاگ» از پالس زنده است. برای شمارش واقعی پخش از کارت KPI «پخش‌ها» یا ردیف
                «شروع پخش» بالا استفاده کنید.
              </p>
              <div className="mb-3 flex flex-wrap gap-3 text-[10px] text-slate-500">
                <span>وب {faNum(data.activityWindow.byDevice?.web)}</span>
                <span>iOS {faNum(data.activityWindow.byDevice?.ios)}</span>
                <span>اندروید {faNum(data.activityWindow.byDevice?.android)}</span>
              </div>
              <div className="max-h-[17.5rem] space-y-1.5 overflow-y-auto pe-1">
                {data.activityWindow.users.length === 0 ? (
                  <p className="py-6 text-center text-[12px] text-slate-600">فعالتی در این پنجره نیست</p>
                ) : (
                  data.activityWindow.users.slice(0, 40).map((u) => (
                    <div
                      key={u.username}
                      className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-medium text-slate-100">{userTitle(u)}</p>
                        <p className="truncate text-[10px] text-slate-600">
                          {DEVICE_LABEL[u.device] || u.device}
                          {u.lastTrackTitle ? ` · ${u.lastTrackTitle}` : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-left">
                        <p className="text-[11px] font-semibold tabular-nums text-teal-300/90">
                          {faNum(u.plays)} شروع پخش
                        </p>
                        {(u.likes > 0 || (u.heartbeats || 0) > 0 || (u.listens || 0) > 0) && (
                          <p className="text-[9px] text-slate-600">
                            {[
                              u.likes > 0 ? `${faNum(u.likes)} لایک` : '',
                              (u.listens || 0) > 0 ? `${faNum(u.listens)} شنیدن` : '',
                              (u.heartbeats || 0) > 0 ? `${faNum(u.heartbeats)} پالس` : '',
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

          <Panel
            title="روند پخش و کاربران فعال"
            subtitle="سری زمانی روزانه در بازهٔ انتخاب‌شده"
            action={
              <div className="hidden items-center gap-4 text-[10px] sm:flex">
                <span className="flex items-center gap-1.5 text-teal-300/80">
                  <span className="h-1.5 w-3 rounded-full bg-teal-400" /> پخش
                </span>
                <span className="flex items-center gap-1.5 text-[#e8c99a]/80">
                  <span className="h-1.5 w-3 rounded-full bg-[#d4af78]" /> فعال
                </span>
              </div>
            }
          >
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="axPlays" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={CHART.plays} stopOpacity={0.35} />
                      <stop offset="100%" stopColor={CHART.plays} stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="axDau" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={CHART.dau} stopOpacity={0.28} />
                      <stop offset="100%" stopColor={CHART.dau} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis
                    dataKey="short"
                    tick={{ fill: CHART.axis, fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={28}
                  />
                  <YAxis
                    tick={{ fill: CHART.axis, fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    width={36}
                  />
                  <Tooltip
                    content={<ChartTooltip />}
                    cursor={{
                      stroke: 'rgba(212,175,120,0.35)',
                      strokeWidth: 1,
                      strokeDasharray: '4 4',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="plays"
                    name="پخش"
                    stroke={CHART.plays}
                    strokeWidth={2.2}
                    fill="url(#axPlays)"
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 0, fill: CHART.plays }}
                  />
                  <Area
                    type="monotone"
                    dataKey="dau"
                    name="فعال"
                    stroke={CHART.dau}
                    strokeWidth={2}
                    fill="url(#axDau)"
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 0, fill: CHART.dau }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-5">
            <Panel className="lg:col-span-2" title="ترکیب دستگاه" subtitle="سهم پخش در بازه">
              {devicePie.length === 0 ? (
                <p className="py-16 text-center text-[12px] text-slate-600">داده‌ای برای دستگاه نیست</p>
              ) : (
                <div className="flex flex-col items-center gap-2 sm:flex-row">
                  <div className="h-52 w-full sm:w-1/2">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={devicePie}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={52}
                          outerRadius={78}
                          paddingAngle={3}
                          stroke="rgba(15,23,42,0.8)"
                          strokeWidth={2}
                        >
                          {devicePie.map((d) => (
                            <Cell key={d.key} fill={d.color} />
                          ))}
                        </Pie>
                        <Tooltip content={<ChartTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="w-full space-y-2.5 sm:w-1/2">
                    {devicePie.map((d) => {
                      const total = devicePie.reduce((s, x) => s + x.value, 0) || 1;
                      const pct = Math.round((d.value / total) * 100);
                      return (
                        <div key={d.key} className="flex items-center justify-between gap-2 text-[12px]">
                          <span className="flex items-center gap-2 text-slate-300">
                            <span className="h-2 w-2 rounded-full" style={{ background: d.color }} />
                            {d.name}
                          </span>
                          <span className="tabular-nums text-slate-400">
                            {faNum(d.value)}
                            <span className="mx-1 text-slate-700">·</span>
                            {faNum(pct)}٪
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </Panel>

            <Panel
              className="lg:col-span-3"
              title="ثبت‌نام، لایک موزیک / نمایه، بازدید"
              subtitle="مقایسهٔ روزانه — لایک موزیک و لایک نمایه جدا هستند"
            >
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={engagementBars} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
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
                      width={32}
                    />
                    <Tooltip
                      content={<ChartTooltip />}
                      cursor={{ fill: 'rgba(212, 175, 120, 0.08)', radius: 6 }}
                      shared
                    />
                    <Legend
                      wrapperStyle={{ fontSize: 11, color: '#94a3b8', paddingTop: 8 }}
                      iconType="circle"
                      iconSize={8}
                    />
                    <Bar
                      dataKey="ثبت‌نام"
                      fill={CHART.reg}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={12}
                      activeBar={{ fill: '#fcd34d', stroke: 'rgba(252,211,77,0.5)', strokeWidth: 1 }}
                    />
                    <Bar
                      dataKey="لایک موزیک"
                      fill={CHART.like}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={12}
                      activeBar={{ fill: '#fda4af', stroke: 'rgba(253,164,175,0.45)', strokeWidth: 1 }}
                    />
                    <Bar
                      dataKey="لایک نمایه"
                      fill="#c084fc"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={12}
                      activeBar={{ fill: '#d8b4fe', stroke: 'rgba(216,180,254,0.45)', strokeWidth: 1 }}
                    />
                    <Bar
                      dataKey="بازدید_نمایه"
                      name="بازدید نمایه"
                      fill={CHART.namayeh}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={12}
                      activeBar={{ fill: '#cbd5e1', stroke: 'rgba(203,213,225,0.4)', strokeWidth: 1 }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <HeroMetric label="کاربران" value={faNum(data.users.totalUsers)} tone="gold" />
            <HeroMetric label="آرتیست" value={faNum(data.users.totalArtists)} tone="slate" />
            <HeroMetric label="ترک‌ها" value={faNum(data.catalog.totalTracks)} tone="slate" />
            <HeroMetric label="پخش کاتالوگ" value={faNum(data.catalog.totalCatalogPlays)} tone="teal" />
            <HeroMetric label="ساعت شنیدن کل" value={faNum(data.users.listenHoursLifetime)} tone="sky" />
            <HeroMetric
              label="نمایه"
              value={faNum(data.catalog.totalNamayehs)}
              hint={`${faNum(data.catalog.namayehViews)} بازدید`}
              tone="slate"
            />
          </div>

          <Panel
            title="رتبه‌بندی شنوندگان"
            subtitle="بر اساس تاریخچهٔ پخش و زمان گوش دادن واقعی"
            action={
              <Segmented
                options={[
                  { id: 'lifetime', label: 'کل عمر' },
                  { id: 'range', label: 'این بازه' },
                ]}
                value={lbScope}
                onChange={(id) => setLbScope(id as 'lifetime' | 'range')}
              />
            }
          >
            <div className="grid gap-8 lg:grid-cols-2">
              <div>
                <div className="mb-3 flex items-center gap-2 text-[12px] font-medium text-slate-300">
                  <Activity size={13} className="text-[#d4af78]" />
                  بیشترین زمان گوش دادن
                </div>
                {listenBoard.length === 0 ? (
                  <p className="py-10 text-center text-[12px] text-slate-600">داده‌ای نیست</p>
                ) : (
                  listenBoard.slice(0, 8).map((u, i) => {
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
                <div className="mb-3 flex items-center gap-2 text-[12px] font-medium text-slate-300">
                  <Headphones size={13} className="text-teal-400" />
                  فعال‌ترین کاربران (پخش)
                </div>
                {playBoard.length === 0 ? (
                  <p className="py-10 text-center text-[12px] text-slate-600">داده‌ای نیست</p>
                ) : (
                  playBoard.slice(0, 8).map((u, i) => {
                    const plays = lbScope === 'lifetime' ? u.totalPlays : Number(u.rangePlays || 0);
                    return (
                      <RankRow
                        key={u.username}
                        rank={i + 1}
                        title={u.displayName}
                        subtitle={`@${u.username}`}
                        value={faNum(plays)}
                        barPct={(plays / playMax) * 100}
                        barColor="#2dd4bf"
                      />
                    );
                  })
                )}
              </div>
            </div>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="برترین نوحه‌ها" subtitle="همراه با تفکیک دستگاه">
              <div className="max-h-[26rem] space-y-1 overflow-y-auto pe-1">
                {data.topTracks.length === 0 ? (
                  <p className="py-10 text-center text-[12px] text-slate-600">ترکی در کاتالوگ نیست</p>
                ) : (
                  data.topTracks.slice(0, 12).map((t, i) => (
                    <div key={t.path} className="border-b border-white/[0.04] py-3 last:border-0">
                      <RankRow
                        rank={i + 1}
                        title={t.title}
                        subtitle={t.artist || '—'}
                        value={faNum(t.playCount)}
                        barPct={(t.playCount / topTrackMax) * 100}
                        barColor="#2dd4bf"
                      />
                      <div className="mt-1 flex flex-wrap gap-3 pr-9 text-[10px] text-slate-600">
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

            <Panel title="برترین نمایه‌ها" subtitle="بازدید و لایک">
              <div className="max-h-[26rem] space-y-1 overflow-y-auto pe-1">
                {data.topNamayehs.length === 0 ? (
                  <p className="py-10 text-center text-[12px] text-slate-600">نمایه‌ای نیست</p>
                ) : (
                  data.topNamayehs.slice(0, 12).map((n, i) => {
                    const maxV = Math.max(1, ...data.topNamayehs.map((x) => x.views));
                    return (
                      <div key={n.id} className="border-b border-white/[0.04] py-3 last:border-0">
                        <div className="mb-1 flex items-center gap-2 text-[10px] text-slate-600">
                          <Clapperboard size={11} />
                          @{n.artistUsername}
                        </div>
                        <RankRow
                          rank={i + 1}
                          title={n.title}
                          subtitle={`${faNum(n.likes)} لایک · ${faNum(n.saves)} ذخیره`}
                          value={`${faNum(n.views)} بازدید`}
                          barPct={(n.views / maxV) * 100}
                          barColor="#94a3b8"
                        />
                      </div>
                    );
                  })
                )}
              </div>
            </Panel>
          </div>

          <Panel
            title="راهنمای برچسب‌ها"
            subtitle="معنی متریک‌ها تا با هم قاطی نشوند"
          >
            <dl className="grid gap-3 text-[11px] sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  t: 'پخش‌ها (KPI)',
                  d: 'تعداد ثبت شروع پخش موزیک در بازهٔ کمپین.',
                },
                {
                  t: 'لاگ / رویداد',
                  d: 'جمع همهٔ انواع لاگ (پخش + لایک + پالس + …). عدد بزرگ معمولاً یعنی پالس زیاد.',
                },
                {
                  t: 'پالس زنده / آنلاین',
                  d: 'اپ هر چند دقیقه می‌گوید باز است؛ برای حضور لحظه‌ای، نه شمارش پخش.',
                },
                {
                  t: 'در حال پخش',
                  d: 'پالس با پرچم isPlaying — فقط وقتی پلیر واقعاً پخش می‌کند.',
                },
                {
                  t: 'لایک موزیک / نمایه',
                  d: 'جدا هستند؛ یکی favorites ترک، یکی لایک ریلز.',
                },
                {
                  t: 'ساعت شنیدن',
                  d: 'جمع مدت‌هایی که کلاینت بعد از پخش گزارش می‌کند.',
                },
                {
                  t: 'کاربران فعال (پنجره)',
                  d: 'افراد یکتایی با حداقل یک لاگ در بازهٔ فیلتر فعالیت.',
                },
                {
                  t: 'DAU تقریبی',
                  d: 'کاربران فعال روزانهٔ تجمیعی در بازهٔ کمپین — جدا از لیست پنجره.',
                },
              ].map((x) => (
                <div key={x.t} className="rounded-lg border border-white/[0.04] bg-black/20 px-3 py-2.5">
                  <dt className="font-medium text-slate-200">{x.t}</dt>
                  <dd className="mt-1 leading-relaxed text-slate-500">{x.d}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          {data.notes?.length ? (
            <div className="rounded-xl border border-white/[0.04] bg-black/20 px-4 py-3">
              <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.14em] text-slate-600">
                یادداشت‌های فنی
              </p>
              <ul className="space-y-1 text-[11px] leading-relaxed text-slate-500">
                {data.notes.map((n) => (
                  <li key={n}>— {n}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
