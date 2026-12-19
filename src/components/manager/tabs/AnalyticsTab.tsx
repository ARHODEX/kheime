import React, { useEffect, useMemo, useState } from 'react';
import {
  Clapperboard,
  Disc,
  Download,
  Heart,
  Music,
  RefreshCw,
  Search,
  Smartphone,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { managerApi, type AnalyticsData, type AnalyticsTrack } from '../lib/managerApi';

type DeviceFilter = 'all' | 'web' | 'ios' | 'android' | 'unknown';
type TopSortKey = 'playCount' | 'likeCount' | 'uniqueListeners' | 'title';
type AllSortKey = 'playCount' | 'likeCount' | 'uniqueListeners' | 'createdDate' | 'title';

const DEVICE_OPTIONS: Array<{ id: DeviceFilter; label: string }> = [
  { id: 'all', label: 'همه' },
  { id: 'web', label: 'وب' },
  { id: 'ios', label: 'iOS' },
  { id: 'android', label: 'اندروید' },
  { id: 'unknown', label: 'نامشخص' },
];

const RANGE_OPTIONS: Array<{ id: string; value: 7 | 30 | 90; label: string }> = [
  { id: '7', value: 7, label: '۷ روز' },
  { id: '30', value: 30, label: '۳۰ روز' },
  { id: '90', value: 90, label: '۹۰ روز' },
];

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
  tooltipBorder: 'rgba(45, 212, 191, 0.28)',
  teal: '#2dd4bf',
  indigo: '#818cf8',
  amber: '#fbbf24',
  rose: '#fb7185',
};

function faNum(n: number | string | undefined | null): string {
  const v = Number(n ?? 0);
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('fa-IR');
}

function formatFaDate(iso: string): string {
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString('fa-IR');
  } catch {
    return iso;
  }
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
  <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-white/[0.08] bg-slate-950/60 p-0.5">
    {options.map((o) => {
      const active = value === o.id;
      return (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            active
              ? 'bg-teal-500/15 text-teal-300 ring-1 ring-inset ring-teal-400/35'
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
  title?: string;
  subtitle?: string;
  action?: React.ReactNode;
  className?: string;
}> = ({ children, title, subtitle, action, className = '' }) => (
  <section className={`rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] ${className}`}>
    {(title || action) && (
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-3">
        <div className="min-w-0">
          {title ? <h3 className="text-[13px] font-bold text-slate-100">{title}</h3> : null}
          {subtitle ? <p className="mt-0.5 text-[11px] text-slate-500">{subtitle}</p> : null}
        </div>
        {action ? <div className="flex items-center gap-2 shrink-0">{action}</div> : null}
      </header>
    )}
    <div className="p-4">{children}</div>
  </section>
);

const MetricCard: React.FC<{
  label: string;
  value: string;
  sub?: string;
  tone?: 'teal' | 'sky' | 'gold' | 'rose' | 'slate';
}> = ({ label, value, sub, tone = 'teal' }) => {
  const toneCls =
    tone === 'sky'
      ? 'text-sky-300'
      : tone === 'gold'
        ? 'text-amber-300'
        : tone === 'rose'
          ? 'text-rose-300'
          : tone === 'slate'
            ? 'text-slate-100'
            : 'text-teal-300';
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] px-3.5 py-3">
      <p className="truncate text-[11px] font-medium text-slate-400">{label}</p>
      <p className={`mt-1.5 text-xl font-bold tabular-nums tracking-tight ${toneCls}`}>{value}</p>
      {sub ? <p className="mt-1 truncate text-[10px] text-slate-500">{sub}</p> : null}
    </div>
  );
};

const SkeletonBlock: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div className={`animate-pulse rounded-xl border border-white/[0.05] bg-slate-800/40 ${className}`} />
);

function LoadingSkeleton() {
  return (
    <div className="space-y-4">
      <SkeletonBlock className="h-24" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <SkeletonBlock key={i} className="h-20" />
        ))}
      </div>
      <SkeletonBlock className="h-72" />
      <div className="grid gap-4 lg:grid-cols-2">
        <SkeletonBlock className="h-56" />
        <SkeletonBlock className="h-56" />
      </div>
    </div>
  );
}

function ChartTooltip({ active, payload }: { active?: boolean; payload?: Array<Record<string, unknown>> }) {
  if (!active || !payload?.length) return null;
  const first = payload[0]?.payload as { tooltipLabel?: string; tracks?: string[] } | undefined;
  return (
    <div
      className="pointer-events-none max-w-xs rounded-lg border px-3 py-2 text-right shadow-xl"
      style={{ background: CHART.tooltipBg, borderColor: CHART.tooltipBorder }}
    >
      <p className="mb-1 border-b border-white/[0.06] pb-1 text-[10px] font-medium text-slate-400">
        {first?.tooltipLabel || ''}
      </p>
      {payload.map((p) => (
        <div key={String(p.dataKey)} className="flex items-center justify-between gap-4 text-[11px]">
          <span className="text-slate-300">{String(p.name || 'پخش')}</span>
          <span className="font-bold tabular-nums text-white">{faNum(p.value as number)}</span>
        </div>
      ))}
      {Array.isArray(first?.tracks) && first.tracks.length > 0 ? (
        <div className="mt-1.5 border-t border-white/[0.06] pt-1 text-[10px] text-slate-400">
          {first.tracks.slice(0, 3).map((t, idx) => (
            <p key={idx} className="truncate">
              • {t}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function TopTracksSection({ tracks }: { tracks: AnalyticsTrack[] }) {
  const [sort, setSort] = useState<TopSortKey>('playCount');
  const sorted = useMemo(() => {
    return [...tracks].sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title, 'fa');
      return b[sort] - a[sort];
    });
  }, [tracks, sort]);

  const maxPlays = Math.max(1, ...tracks.map((t) => t.playCount));

  return (
    <Panel
      title="۱۰ نوای برتر"
      subtitle="مرتب‌سازی بر اساس پخش، شنونده یکتا یا لایک"
      action={
        <Segmented
          options={[
            { id: 'playCount', label: 'پخش' },
            { id: 'uniqueListeners', label: 'شنوندگان' },
            { id: 'likeCount', label: 'لایک' },
            { id: 'title', label: 'عنوان' },
          ]}
          value={sort}
          onChange={(id) => setSort(id as TopSortKey)}
        />
      }
    >
      <div className="space-y-2">
        {sorted.map((t, i) => {
          const engRate = t.playCount > 0 ? ((t.likeCount / t.playCount) * 100).toFixed(1) : null;
          return (
            <div key={t.path} className="border-b border-white/[0.05] pb-2.5 last:border-0 last:pb-0">
              <div className="flex items-center gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/[0.05] text-[10px] font-bold tabular-nums text-slate-400">
                  {faNum(i + 1)}
                </span>
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/[0.08] bg-slate-950/60">
                  {t.coverUrl ? (
                    <img src={t.coverUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <Music size={14} className="text-teal-400/70" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-white">
                    {t.title || t.path.split('/').pop()}
                  </p>
                  <p className="truncate text-[10px] text-slate-500">
                    {t.album || 'تک‌آهنگ'}
                    {t.playsByDevice
                      ? ` · وب ${faNum(t.playsByDevice.web)} · iOS ${faNum(t.playsByDevice.ios)} · اندروید ${faNum(t.playsByDevice.android)}`
                      : ''}
                  </p>
                </div>
                <div className="shrink-0 text-left tabular-nums">
                  <p className="text-xs font-bold text-teal-300">{faNum(t.playCount)} پخش</p>
                  <p className="text-[10px] text-slate-400">
                    {faNum(t.uniqueListeners)} شنونده
                    {engRate ? ` · ${faNum(engRate)}٪ لایک` : ''}
                  </p>
                </div>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.05]">
                <div
                  className="h-full rounded-full bg-teal-400"
                  style={{ width: `${Math.max(3, Math.round((t.playCount / maxPlays) * 100))}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

const PAGE_SIZE = 20;

function AllTracksSection({ tracks }: { tracks: AnalyticsTrack[] }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<AllSortKey>('playCount');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? tracks.filter(
          (t) => t.title.toLowerCase().includes(q) || t.album.toLowerCase().includes(q),
        )
      : tracks;
    return [...base].sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title, 'fa');
      if (sort === 'createdDate') return (b.createdDate ?? 0) - (a.createdDate ?? 0);
      return b[sort] - a[sort];
    });
  }, [tracks, query, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [query, sort]);

  const exportTracksCsv = () => {
    if (!filtered.length) return;
    downloadCsv(
      'artist-tracks-analytics.csv',
      ['عنوان', 'آلبوم', 'پخش', 'شنونده یکتا', 'لایک', 'نرخ لایک (٪)'],
      filtered.map((t) => [
        t.title || t.path.split('/').pop() || t.path,
        t.album || '—',
        t.playCount,
        t.uniqueListeners,
        t.likeCount,
        t.playCount > 0 ? Math.round((t.likeCount / t.playCount) * 1000) / 10 : 0,
      ]),
    );
  };

  return (
    <Panel
      title={`فهرست کامل نواها (${faNum(tracks.length)})`}
      subtitle="جستجو، مرتب‌سازی و دریافت خروجی اکسل/CSV"
      action={
        <button
          type="button"
          onClick={exportTracksCsv}
          disabled={!filtered.length}
          className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:border-white/20 hover:text-white disabled:opacity-40"
        >
          <Download size={12} />
          خروجی CSV
        </button>
      }
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجو نام نوا یا آلبوم…"
            className="w-full rounded-lg border border-white/10 bg-slate-950/60 py-1.5 pr-8 pl-3 text-xs text-white placeholder:text-slate-600 outline-none focus:border-teal-500/40"
            dir="rtl"
          />
        </div>
        <Segmented
          options={[
            { id: 'playCount', label: 'پخش' },
            { id: 'uniqueListeners', label: 'شنوندگان' },
            { id: 'likeCount', label: 'لایک' },
            { id: 'createdDate', label: 'جدیدترین' },
            { id: 'title', label: 'عنوان' },
          ]}
          value={sort}
          onChange={(id) => setSort(id as AllSortKey)}
        />
      </div>

      <div className="overflow-x-auto rounded-lg border border-white/[0.06]">
        <table className="w-full text-right text-xs">
          <thead className="border-b border-white/[0.06] bg-[#101724] text-[11px] text-slate-400">
            <tr>
              <th className="whitespace-nowrap px-3.5 py-2.5 font-semibold">نوا</th>
              <th className="whitespace-nowrap px-3.5 py-2.5 font-semibold">آلبوم</th>
              <th className="whitespace-nowrap px-3.5 py-2.5 font-semibold">پخش</th>
              <th className="whitespace-nowrap px-3.5 py-2.5 font-semibold">شنونده یکتا</th>
              <th className="whitespace-nowrap px-3.5 py-2.5 font-semibold">لایک</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {visible.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  نوایی مطابق جستجو یافت نشد
                </td>
              </tr>
            ) : (
              visible.map((t) => (
                <tr key={t.path} className="hover:bg-white/[0.02]">
                  <td className="px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md border border-white/[0.08] bg-slate-950/60">
                        {t.coverUrl ? (
                          <img src={t.coverUrl} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <Music size={12} className="text-teal-400/70" />
                        )}
                      </div>
                      <span className="truncate font-medium text-white max-w-[14rem]">
                        {t.title || t.path.split('/').pop()}
                      </span>
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-400">
                    {t.album || '—'}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 font-semibold tabular-nums text-teal-300">
                    {faNum(t.playCount)}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 tabular-nums text-slate-300">
                    {faNum(t.uniqueListeners)}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 tabular-nums text-rose-300">
                    {faNum(t.likeCount)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 ? (
        <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-3 text-xs">
          <button
            type="button"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            disabled={safePage === 1}
            className="rounded-lg border border-white/10 px-3 py-1 text-slate-300 hover:bg-white/[0.05] disabled:opacity-30"
          >
            قبلی
          </button>
          <span className="text-[11px] tabular-nums text-slate-400">
            صفحه {faNum(safePage)} از {faNum(totalPages)}
          </span>
          <button
            type="button"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            disabled={safePage === totalPages}
            className="rounded-lg border border-white/10 px-3 py-1 text-slate-300 hover:bg-white/[0.05] disabled:opacity-30"
          >
            بعدی
          </button>
        </div>
      ) : null}
    </Panel>
  );
}

export default function AnalyticsTab({ artistUsername }: { artistUsername: string }) {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [range, setRange] = useState<7 | 30 | 90>(30);
  const [device, setDevice] = useState<DeviceFilter>('all');

  const load = async (r: 7 | 30 | 90 = range, bust = false, d: DeviceFilter = device) => {
    setLoading(true);
    setError(false);
    try {
      const result = await managerApi.getAnalytics(r, bust, d);
      setData(result);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(range, false, device);
  }, [artistUsername, range, device]);

  if (loading && !data) return <LoadingSkeleton />;

  if (error && !data) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 rounded-xl border border-rose-500/20 bg-rose-500/10 py-16 text-center">
        <div className="text-sm text-rose-200">بارگذاری آمار آرتیست با خطا مواجه شد</div>
        <button
          type="button"
          onClick={() => void load(range, true, device)}
          className="rounded-lg border border-rose-400/30 bg-rose-500/20 px-4 py-2 text-xs font-semibold text-rose-100 hover:bg-rose-500/30"
        >
          تلاش مجدد
        </button>
      </div>
    );
  }

  if (!data) return null;

  const {
    summary,
    topTracks,
    allTracks,
    playTrend,
    weeklyTrend,
    hourlyDist,
    dayOfWeekDist,
    peakDay,
    albums,
    namayehs,
  } = data;

  const pd = summary.playsByDevice || { web: 0, ios: 0, android: 0, unknown: 0 };
  const devicePie = [
    { name: 'وب', key: 'web', value: Number(pd.web || 0), color: DEVICE_COLORS.web },
    { name: 'iOS', key: 'ios', value: Number(pd.ios || 0), color: DEVICE_COLORS.ios },
    { name: 'اندروید', key: 'android', value: Number(pd.android || 0), color: DEVICE_COLORS.android },
    { name: 'نامشخص', key: 'unknown', value: Number(pd.unknown || 0), color: DEVICE_COLORS.unknown },
  ];
  const devicePieNonZero = devicePie.filter((d) => d.value > 0);

  const avgPlaysPerTrack =
    summary.totalTracks > 0 ? Math.round((summary.totalPlays / summary.totalTracks) * 10) / 10 : 0;
  const likeToPlayRate =
    summary.totalPlays > 0 ? Math.round((summary.totalLikes / summary.totalPlays) * 1000) / 10 : 0;

  const trendChartData = playTrend.map((d) => ({
    ...d,
    short: d.date.slice(5).replace('-', '/'),
    tooltipLabel: formatFaDate(d.date),
  }));

  const weeklyChartData = weeklyTrend.map((w) => ({
    ...w,
    tooltipLabel: w.label,
  }));

  const hourlyChartData = hourlyDist.map((h) => ({
    ...h,
    label: `${faNum(h.hour)}`,
    tooltipLabel: `ساعت ${faNum(h.hour)}:۰۰`,
  }));

  const dowChartData = dayOfWeekDist.map((d) => ({
    ...d,
    short: d.label.slice(0, 3),
    tooltipLabel: d.label,
  }));

  const coverPct =
    summary.totalTracks > 0 ? Math.round((summary.tracksWithCovers / summary.totalTracks) * 100) : 0;
  const lyricsPct =
    summary.totalTracks > 0 ? Math.round((summary.tracksWithLyrics / summary.totalTracks) * 100) : 0;

  return (
    <div className="space-y-4" dir="rtl">
      {/* Control Header */}
      <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white">آنالیز عملکرد آرتیست</h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              آمار پخش، شنوندگان، نمایه و کیفیت کاتالوگ در بازه {faNum(range)} روز اخیر
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `artist-trend-${range}d.csv`,
                  ['تاریخ', 'تعداد پخش', 'نواهای فعال'],
                  playTrend.map((d) => [d.date, d.plays, d.tracks.join(' | ')]),
                )
              }
              disabled={!playTrend.length}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[11px] font-semibold text-slate-300 hover:border-white/20 hover:text-white disabled:opacity-40"
            >
              <Download size={12} />
              CSV روند
            </button>
            <button
              type="button"
              onClick={() => void load(range, true, device)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-teal-500/30 bg-teal-500/10 px-3 py-1.5 text-[11px] font-semibold text-teal-300 hover:bg-teal-500/20"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
              بازخوانی
            </button>
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 text-[11px] text-slate-500">
              <Smartphone size={12} /> پلتفرم
            </span>
            <Segmented
              options={DEVICE_OPTIONS}
              value={device}
              onChange={(id) => setDevice(id as DeviceFilter)}
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500">بازه روند</span>
            <Segmented
              options={RANGE_OPTIONS}
              value={String(range)}
              onChange={(id) => setRange(Number(id) as 7 | 30 | 90)}
            />
          </div>
        </div>
      </div>

      {/* Primary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <MetricCard
          label="مجموع پخش"
          value={faNum(summary.totalPlays)}
          sub={`میانگین ${faNum(avgPlaysPerTrack)} / نوا`}
          tone="teal"
        />
        <MetricCard
          label="شنوندگان یکتا"
          value={faNum(summary.uniqueListeners)}
          sub="کاربران ثبت‌شده"
          tone="sky"
        />
        <MetricCard
          label="دنبال‌کنندگان"
          value={faNum(summary.followerCount)}
          sub="صفحه آرتیست"
          tone="gold"
        />
        <MetricCard
          label="مجموع لایک"
          value={faNum(summary.totalLikes)}
          sub={`نرخ تعامل ${faNum(likeToPlayRate)}٪`}
          tone="rose"
        />
        <MetricCard
          label="تعداد نواها"
          value={faNum(summary.totalTracks)}
          sub={`${faNum(albums.length)} آلبوم`}
          tone="slate"
        />
        <MetricCard
          label="نمایه‌ها"
          value={faNum(summary.totalNamayehs)}
          sub={`${faNum(summary.totalNamayehViews)} بازدید کل`}
          tone="slate"
        />
      </div>

      {/* Peak Day Highlight */}
      {peakDay && peakDay.plays > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2.5">
            <Trophy size={15} className="text-amber-400" />
            <span className="text-slate-300">پربازدیدترین روز در بازه:</span>
            <span className="font-bold tabular-nums text-amber-300">{faNum(peakDay.plays)} پخش</span>
          </div>
          <span className="tabular-nums text-[11px] text-slate-400">{formatFaDate(peakDay.date)}</span>
        </div>
      ) : null}

      {/* Daily Trend Chart */}
      {trendChartData.length > 0 ? (
        <Panel
          title="روند پخش روزانه"
          subtitle={`تغییرات پخش طی ${faNum(range)} روز اخیر`}
          action={
            <span className="flex items-center gap-1.5 text-[11px] text-teal-300">
              <TrendingUp size={13} />
              سری روزانه
            </span>
          }
        >
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendChartData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="mgrTrendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART.teal} stopOpacity={0.32} />
                    <stop offset="100%" stopColor={CHART.teal} stopOpacity={0} />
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
                  width={34}
                />
                <Tooltip content={<ChartTooltip />} />
                <Area
                  type="monotone"
                  dataKey="plays"
                  name="پخش روزانه"
                  stroke={CHART.teal}
                  strokeWidth={2.2}
                  fill="url(#mgrTrendFill)"
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 0, fill: CHART.teal }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      ) : null}

      {/* Device Share + Weekly Trend */}
      <div className="grid gap-4 lg:grid-cols-5">
        <Panel className="lg:col-span-2" title="تفکیک پلتفرم پخش" subtitle="توزیع بین وب و اپلیکیشن‌ها">
          {devicePieNonZero.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">پخشی ثبت نشده است</p>
          ) : (
            <div className="flex flex-col items-center gap-3 sm:flex-row">
              <div className="h-40 w-40 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={devicePieNonZero}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={40}
                      outerRadius={64}
                      paddingAngle={2}
                      stroke="#131b29"
                      strokeWidth={2}
                    >
                      {devicePieNonZero.map((d) => (
                        <Cell key={d.key} fill={d.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const item = payload[0];
                        return (
                          <div
                            className="rounded-lg border px-2.5 py-1.5 text-[11px]"
                            style={{ background: CHART.tooltipBg, borderColor: CHART.tooltipBorder }}
                          >
                            <span className="text-slate-300">{String(item.name)}: </span>
                            <span className="font-bold tabular-nums text-white">
                              {faNum(item.value as number)}
                            </span>
                          </div>
                        );
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full flex-1 space-y-1.5">
                {devicePie.map((d) => {
                  const total = devicePie.reduce((s, x) => s + x.value, 0) || 1;
                  const pct = Math.round((d.value / total) * 100);
                  return (
                    <div
                      key={d.key}
                      className="flex items-center justify-between rounded-lg border border-white/[0.04] bg-black/20 px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="flex items-center gap-2 text-slate-200">
                        <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: d.color }} />
                        {d.name}
                      </span>
                      <span className="tabular-nums text-slate-400">
                        <strong className="text-slate-100">{faNum(d.value)}</strong> · {faNum(pct)}٪
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Panel>

        {weeklyChartData.some((w) => w.plays > 0) ? (
          <Panel className="lg:col-span-3" title="روند هفتگی (۱۲ هفته اخیر)" subtitle="مقایسه مجموع پخش هر هفته">
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={weeklyChartData} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: CHART.axis, fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    minTickGap={16}
                  />
                  <YAxis
                    tick={{ fill: CHART.axis, fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    width={32}
                  />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(129, 140, 248, 0.08)' }} />
                  <Bar
                    dataKey="plays"
                    name="پخش هفتگی"
                    fill={CHART.indigo}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={18}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        ) : (
          <Panel className="lg:col-span-3" title="کیفیت کاتالوگ" subtitle="کامل‌بودن کاور و متن شعر نواها">
            <div className="space-y-4 py-2">
              <div>
                <div className="mb-1.5 flex justify-between text-xs">
                  <span className="text-slate-300">کاور تصویری</span>
                  <span className="font-bold tabular-nums text-teal-300">
                    {faNum(summary.tracksWithCovers)} / {faNum(summary.totalTracks)} ({faNum(coverPct)}٪)
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="h-full rounded-full bg-teal-400" style={{ width: `${coverPct}%` }} />
                </div>
              </div>
              <div>
                <div className="mb-1.5 flex justify-between text-xs">
                  <span className="text-slate-300">متن شعر (لیریکس)</span>
                  <span className="font-bold tabular-nums text-indigo-300">
                    {faNum(summary.tracksWithLyrics)} / {faNum(summary.totalTracks)} ({faNum(lyricsPct)}٪)
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="h-full rounded-full bg-indigo-400" style={{ width: `${lyricsPct}%` }} />
                </div>
              </div>
            </div>
          </Panel>
        )}
      </div>

      {/* Hourly & Day of Week Distributions */}
      {(hourlyChartData.some((h) => h.plays > 0) || dowChartData.some((d) => d.plays > 0)) ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {hourlyChartData.some((h) => h.plays > 0) ? (
            <Panel title="توزیع ساعتی شنیدن" subtitle="ساعات اوج شنیدن مخاطبان">
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourlyChartData} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={CHART.grid} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: CHART.axis, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      interval={2}
                    />
                    <YAxis
                      tick={{ fill: CHART.axis, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      width={28}
                    />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(251, 191, 36, 0.08)' }} />
                    <Bar
                      dataKey="plays"
                      name="پخش ساعتی"
                      fill={CHART.amber}
                      radius={[2, 2, 0, 0]}
                      maxBarSize={14}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          ) : null}

          {dowChartData.some((d) => d.plays > 0) ? (
            <Panel title="توزیع روزهای هفته" subtitle="مقایسه استقبال در روزهای هفته">
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dowChartData} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
                    <CartesianGrid stroke={CHART.grid} vertical={false} />
                    <XAxis
                      dataKey="short"
                      tick={{ fill: CHART.axis, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: CHART.axis, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                      width={28}
                    />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: 'rgba(251, 113, 133, 0.08)' }} />
                    <Bar
                      dataKey="plays"
                      name="پخش روز هفته"
                      fill={CHART.rose}
                      radius={[3, 3, 0, 0]}
                      maxBarSize={22}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          ) : null}
        </div>
      ) : null}

      {/* Top Tracks */}
      {topTracks.length > 0 ? <TopTracksSection tracks={topTracks} /> : null}

      {/* Albums + Namayehs + Catalog Quality */}
      <div className="grid gap-4 lg:grid-cols-2">
        {albums.length > 0 ? (
          <Panel
            title="عملکرد آلبوم‌ها"
            subtitle="پخش و لایک تجمعی هر آلبوم"
            action={<Disc size={14} className="text-slate-500" />}
          >
            <div className="space-y-3">
              {albums.map((a) => {
                const maxAlb = Math.max(1, ...albums.map((x) => x.totalPlays));
                return (
                  <div key={a.name} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate font-semibold text-white">
                        {a.name}{' '}
                        <span className="font-normal text-slate-500">({faNum(a.trackCount)} نوا)</span>
                      </span>
                      <div className="flex shrink-0 items-center gap-3 tabular-nums">
                        <span className="font-bold text-teal-300">{faNum(a.totalPlays)} پخش</span>
                        {a.totalLikes > 0 ? (
                          <span className="flex items-center gap-1 text-rose-300">
                            <Heart size={10} /> {faNum(a.totalLikes)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                      <div
                        className="h-full rounded-full bg-teal-400"
                        style={{ width: `${Math.max(3, Math.round((a.totalPlays / maxAlb) * 100))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>
        ) : null}

        {namayehs.length > 0 ? (
          <Panel
            title="عملکرد نمایه‌ها"
            subtitle="بازدید، لایک و ذخیره ریلز"
            action={<Clapperboard size={14} className="text-slate-500" />}
          >
            <div className="space-y-1.5">
              {namayehs.map((n) => (
                <div
                  key={n.id}
                  className="flex items-center justify-between gap-3 border-b border-white/[0.05] py-2 last:border-0"
                >
                  <span className="truncate text-xs font-medium text-white">{n.title}</span>
                  <div className="flex shrink-0 items-center gap-3 text-[11px] tabular-nums">
                    <span className="text-slate-300">{faNum(n.viewCount)} بازدید</span>
                    <span className="text-rose-300">{faNum(n.likeCount)} لایک</span>
                    <span className="text-sky-300">{faNum(n.saveCount)} ذخیره</span>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        ) : null}
      </div>

      {/* Catalog Quality (when weekly trend occupied top slot) */}
      {summary.totalTracks > 0 && weeklyChartData.some((w) => w.plays > 0) ? (
        <Panel title="کیفیت و تکمیل کاتالوگ" subtitle="پوشش کاور تصویری و متن شعر نواها">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-300">کاور تصویری</span>
                <span className="font-bold tabular-nums text-teal-300">
                  {faNum(summary.tracksWithCovers)} / {faNum(summary.totalTracks)} ({faNum(coverPct)}٪)
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                <div className="h-full rounded-full bg-teal-400" style={{ width: `${coverPct}%` }} />
              </div>
              {summary.totalTracks - summary.tracksWithCovers > 0 ? (
                <p className="mt-1.5 text-[10px] text-slate-500">
                  {faNum(summary.totalTracks - summary.tracksWithCovers)} نوا بدون کاور اختصاصی
                </p>
              ) : null}
            </div>
            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-300">متن شعر (لیریکس)</span>
                <span className="font-bold tabular-nums text-indigo-300">
                  {faNum(summary.tracksWithLyrics)} / {faNum(summary.totalTracks)} ({faNum(lyricsPct)}٪)
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]">
                <div className="h-full rounded-full bg-indigo-400" style={{ width: `${lyricsPct}%` }} />
              </div>
              {summary.totalTracks - summary.tracksWithLyrics > 0 ? (
                <p className="mt-1.5 text-[10px] text-slate-500">
                  {faNum(summary.totalTracks - summary.tracksWithLyrics)} نوا بدون متن شعر
                </p>
              ) : null}
            </div>
          </div>
        </Panel>
      ) : null}

      {/* Full Tracks Catalog Table */}
      {allTracks.length > 0 ? <AllTracksSection tracks={allTracks} /> : null}
    </div>
  );
}
