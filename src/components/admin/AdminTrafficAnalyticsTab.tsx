import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Download,
  Globe,
  Info,
  Monitor,
  RefreshCw,
  Smartphone,
  Tablet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

type TrafficDeviceKey = 'mobile' | 'desktop' | 'tablet' | 'eitaa' | 'other';

interface TrafficReport {
  range: { days: number; from: string; to: string; timezone: 'UTC' };
  generatedAt: number;
  hasData: boolean;
  retentionDays: number;
  totals: {
    visits: number;
    previousVisits: number;
    visitsDeltaPct: number | null;
    errors: number;
    previousErrors: number;
    errorsDeltaPct: number | null;
    errorRatePct: number;
    busiestDay: { date: string | null; visits: number };
    countriesCount: number;
    knownCountriesCount: number;
  };
  series: Array<{
    date: string;
    visits: number;
    errors: number;
    serverErrors: number;
    clientErrors: number;
  }>;
  countries: Array<{ code: string; label: string; visits: number; sharePct: number }>;
  regions?: Array<{ name: string; visits: number; sharePct: number }>;
  referrers?: Array<{ source: string; visits: number; sharePct: number }>;
  searchKeywords?: Array<{ keyword: string; visits: number }>;
  devices: Array<{ key: TrafficDeviceKey; label: string; visits: number; sharePct: number }>;
  errorBreakdown: Array<{ status: string; count: number; sharePct: number }>;
  topPaths: Array<{ path: string; visits: number }>;
  topErrorPaths: Array<{ path: string; status: string; count: number }>;
  disclaimer: string;
}

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onDownloadExport?: (kind: 'traffic', format: 'csv' | 'json') => void;
};

const RANGE_OPTIONS = [
  { days: 7, label: '۷ روز اخیر' },
  { days: 14, label: '۱۴ روز اخیر' },
  { days: 30, label: '۳۰ روز اخیر' },
  { days: 90, label: '۹۰ روز اخیر' },
] as const;

const faNum = (v: number | null | undefined) => Number(v || 0).toLocaleString('fa-IR');

function formatUtcShort(iso: string): string {
  try {
    return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  } catch {
    return iso.slice(5);
  }
}

function formatUtcFull(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(`${iso}T00:00:00Z`).toLocaleDateString('fa-IR', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
  } catch {
    return iso;
  }
}

function DeviceIcon({ device }: { device: TrafficDeviceKey }) {
  if (device === 'mobile' || device === 'eitaa') return <Smartphone size={14} className="shrink-0 text-slate-400" />;
  if (device === 'tablet') return <Tablet size={14} className="shrink-0 text-slate-400" />;
  return <Monitor size={14} className="shrink-0 text-slate-400" />;
}

function DeltaText({ value, invert = false }: { value: number | null; invert?: boolean }) {
  if (value === null) return null;
  const good = invert ? value <= 0 : value >= 0;
  const cls =
    value === 0
      ? 'text-slate-500'
      : good
        ? 'text-emerald-400'
        : 'text-rose-400';
  return (
    <span className={`inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums ${cls}`}>
      {value > 0 ? <ArrowUpRight size={12} /> : value < 0 ? <ArrowDownRight size={12} /> : null}
      {value > 0 ? '+' : ''}
      {faNum(value)}٪
    </span>
  );
}

function StudioTooltip({
  active,
  payload,
  mode,
}: {
  active?: boolean;
  payload?: Array<{ payload?: { date: string; visits: number; errors: number; serverErrors: number; clientErrors: number } }>;
  mode: 'visits' | 'errors';
}) {
  if (!active || !payload?.length || !payload[0]?.payload) return null;
  const row = payload[0].payload;
  return (
    <div className="rounded-lg border border-white/[0.12] bg-[#0e1116] px-3 py-2 text-right shadow-2xl" dir="rtl">
      <p className="mb-1.5 border-b border-white/[0.08] pb-1 text-[11px] font-medium text-slate-400 tabular-nums">
        {formatUtcFull(row.date)} · UTC
      </p>
      {mode === 'visits' ? (
        <div className="flex items-center justify-between gap-5 text-xs">
          <span className="text-slate-300">بازدیدها</span>
          <span className="font-semibold tabular-nums text-sky-300">{faNum(row.visits)}</span>
        </div>
      ) : (
        <div className="space-y-1 text-xs">
          <div className="flex items-center justify-between gap-5">
            <span className="text-slate-300">کل خطاها</span>
            <span className="font-semibold tabular-nums text-rose-300">{faNum(row.errors)}</span>
          </div>
          <div className="flex items-center justify-between gap-5 text-[11px]">
            <span className="text-slate-500">خطای سرور (5xx)</span>
            <span className="tabular-nums text-slate-200">{faNum(row.serverErrors)}</span>
          </div>
          <div className="flex items-center justify-between gap-5 text-[11px]">
            <span className="text-slate-500">خطای درخواست (4xx)</span>
            <span className="tabular-nums text-slate-200">{faNum(row.clientErrors)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function SkeletonCard({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.025] ${className}`} />;
}

/**
 * Clean, single-elevation Analytics dashboard inspired by AI Studio Analytics:
 * Visits, Errors, Busiest day, Countries, Visits by day, Errors by day,
 * Visits by country, and Devices — strictly backed by real UTC server traffic.
 */
export function AdminTrafficAnalyticsTab({ adminFetch, onDownloadExport }: Props) {
  const [days, setDays] = useState<number>(7);
  const [report, setReport] = useState<TrafficReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminFetch(`/api/admin/analytics/traffic?days=${days}`);
      if (!res.ok) throw new Error('traffic_load_failed');
      const data = (await res.json()) as TrafficReport;
      setReport(data);
    } catch {
      setError('بارگذاری آمار ترافیک و خطاها انجام نشد.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, days]);

  useEffect(() => {
    void load();
  }, [load]);

  const chartData = useMemo(() => {
    return (report?.series || []).map((pt) => ({
      ...pt,
      axis: formatUtcShort(pt.date),
    }));
  }, [report]);

  const maxCountryVisits = Math.max(1, ...(report?.countries || []).map((c) => c.visits));
  const maxDeviceVisits = Math.max(1, ...(report?.devices || []).map((d) => d.visits));

  const rangeLabel = RANGE_OPTIONS.find((o) => o.days === days)?.label || `${faNum(days)} روز اخیر`;

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold tracking-tight text-slate-50">آنالیتیکس</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {report
              ? `${formatUtcFull(report.range.from)} تا ${formatUtcFull(report.range.to)} · زمان UTC`
              : 'پایش واقعی بازدیدها، خطاها، کشورها و دستگاه‌ها بر اساس UTC'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.025] p-0.5">
            {RANGE_OPTIONS.map((opt) => {
              const active = days === opt.days;
              return (
                <button
                  key={opt.days}
                  type="button"
                  onClick={() => setDays(opt.days)}
                  className={`min-h-[34px] whitespace-nowrap shrink-0 rounded-md px-3 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white/[0.12] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          {onDownloadExport ? (
            <button
              type="button"
              onClick={() => onDownloadExport('traffic', 'csv')}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <Download size={13} />
              <span>CSV</span>
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => void load()}
            aria-label="بازخوانی آمار"
            className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>بازخوانی</span>
          </button>
        </div>
      </div>

      {loading && !report ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-[106px] animate-pulse rounded-xl border border-white/[0.06] bg-white/[0.025]" />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <SkeletonCard className="h-[296px]" />
            <SkeletonCard className="h-[296px]" />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <SkeletonCard className="h-[240px]" />
            <SkeletonCard className="h-[240px]" />
          </div>
        </div>
      ) : error && !report ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/25 bg-rose-500/10 px-4 py-3.5 text-sm text-rose-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[36px] rounded-lg border border-rose-400/30 px-3 text-xs font-medium hover:bg-rose-500/20"
          >
            تلاش مجدد
          </button>
        </div>
      ) : report ? (
        <>
          {/* 4-column KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">بازدیدها</span>
                <DeltaText value={report.totals.visitsDeltaPct} />
              </div>
              <p className="mt-2.5 text-2xl font-semibold tracking-tight text-slate-50 tabular-nums sm:text-[28px]">
                {faNum(report.totals.visits)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {rangeLabel} · دوره قبل {faNum(report.totals.previousVisits)}
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">خطاها</span>
                <DeltaText value={report.totals.errorsDeltaPct} invert />
              </div>
              <p className="mt-2.5 text-2xl font-semibold tracking-tight text-slate-50 tabular-nums sm:text-[28px]">
                {faNum(report.totals.errors)}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                نرخ خطا {faNum(report.totals.errorRatePct)}٪
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">شلوغ‌ترین روز</span>
                <Calendar size={14} className="text-slate-500" />
              </div>
              <p className="mt-2.5 text-xl font-semibold tracking-tight text-slate-50 tabular-nums sm:text-[24px]">
                {report.totals.busiestDay.date ? formatUtcFull(report.totals.busiestDay.date) : '—'}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {report.totals.busiestDay.visits > 0
                  ? `${faNum(report.totals.busiestDay.visits)} بازدید`
                  : 'هنوز بازدیدی ثبت نشده'}
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#111419] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">کشورها</span>
                <Globe size={14} className="text-slate-500" />
              </div>
              <p className="mt-2.5 text-2xl font-semibold tracking-tight text-slate-50 tabular-nums sm:text-[28px]">
                {faNum(
                  report.totals.knownCountriesCount > 0
                    ? report.totals.knownCountriesCount
                    : report.totals.countriesCount,
                )}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
                {report.totals.knownCountriesCount > 0
                  ? 'کشور شناسایی‌شده از ترافیک'
                  : 'وابسته به هدر جغرافیایی CDN'}
              </p>
            </div>
          </div>

          {/* Primary Charts: Visits by day & Errors by day */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
              <header className="mb-4 flex items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">بازدیدها بر اساس روز</h4>
                  <p className="mt-0.5 text-[11px] text-slate-500">{rangeLabel} · UTC</p>
                </div>
                <span className="text-xs font-medium tabular-nums text-sky-300">
                  {faNum(report.totals.visits)} بازدید
                </span>
              </header>
              <div className="h-[230px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="khimeTrafficVisitsFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#60a5fa" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="#60a5fa" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(148,163,184,0.09)" vertical={false} />
                    <XAxis
                      dataKey="axis"
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={18}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={38}
                    />
                    <Tooltip content={<StudioTooltip mode="visits" />} />
                    <Area
                      type="monotone"
                      dataKey="visits"
                      stroke="#60a5fa"
                      strokeWidth={2}
                      fill="url(#khimeTrafficVisitsFill)"
                      activeDot={{ r: 4, fill: '#93c5fd', stroke: '#0e1116', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
              <header className="mb-4 flex items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">خطاها بر اساس روز</h4>
                  <p className="mt-0.5 text-[11px] text-slate-500">{rangeLabel} · UTC</p>
                </div>
                <span className="text-xs font-medium tabular-nums text-rose-300">
                  {faNum(report.totals.errors)} خطا
                </span>
              </header>
              <div className="h-[230px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(148,163,184,0.09)" vertical={false} />
                    <XAxis
                      dataKey="axis"
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={18}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={38}
                    />
                    <Tooltip content={<StudioTooltip mode="errors" />} cursor={{ fill: 'rgba(248,113,113,0.08)' }} />
                    <Bar
                      dataKey="errors"
                      fill="#f87171"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* Breakdowns: Visits by country & Devices */}
          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
              <header className="mb-4 flex items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">بازدید بر اساس کشور</h4>
                  <p className="mt-0.5 text-[11px] text-slate-500">بازدیدکنندگان از کجا می‌آیند</p>
                </div>
                <span className="text-[11px] text-slate-500">بازدید</span>
              </header>

              {report.countries.length === 0 ? (
                <div className="flex h-[160px] flex-col items-center justify-center gap-2 text-center text-xs text-slate-500">
                  <Globe size={20} className="text-slate-600" />
                  <span>هنوز داده‌ای برای تفکیک کشورها در این بازه ثبت نشده است.</span>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {report.countries.map((c) => {
                    const widthPct = Math.max(3, (c.visits / maxCountryVisits) * 100);
                    return (
                      <div key={c.code} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate font-medium text-slate-200">{c.label}</span>
                            {c.code !== 'UNKNOWN' ? (
                              <span className="font-mono text-[10px] text-slate-500">{c.code}</span>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-3 tabular-nums">
                            <span className="text-[11px] text-slate-500">{faNum(c.sharePct)}٪</span>
                            <span className="min-w-[36px] text-left font-semibold text-slate-100">
                              {faNum(c.visits)}
                            </span>
                          </div>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                          <div
                            className="h-full rounded-full bg-sky-400/80 transition-all duration-300"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
              <header className="mb-4 flex items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">دستگاه‌ها</h4>
                  <p className="mt-0.5 text-[11px] text-slate-500">تفکیک نوع دستگاه و محیط ورود</p>
                </div>
                <span className="text-[11px] text-slate-500">بازدید</span>
              </header>

              {report.devices.every((d) => d.visits === 0) ? (
                <div className="flex h-[160px] flex-col items-center justify-center gap-2 text-center text-xs text-slate-500">
                  <Monitor size={20} className="text-slate-600" />
                  <span>هنوز داده‌ای برای تفکیک دستگاه‌ها در این بازه ثبت نشده است.</span>
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {report.devices.map((d) => {
                    const widthPct = d.visits > 0 ? Math.max(3, (d.visits / maxDeviceVisits) * 100) : 0;
                    const barColor =
                      d.key === 'eitaa'
                        ? 'bg-orange-400/85'
                        : d.key === 'mobile'
                          ? 'bg-teal-400/85'
                          : d.key === 'tablet'
                            ? 'bg-amber-400/80'
                            : 'bg-sky-400/80';
                    return (
                      <div key={d.key} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <div className="flex min-w-0 items-center gap-2">
                            <DeviceIcon device={d.key} />
                            <span className="truncate font-medium text-slate-200">{d.label}</span>
                          </div>
                          <div className="flex shrink-0 items-center gap-3 tabular-nums">
                            <span className="text-[11px] text-slate-500">{faNum(d.sharePct)}٪</span>
                            <span className="min-w-[36px] text-left font-semibold text-slate-100">
                              {faNum(d.visits)}
                            </span>
                          </div>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Optional compact diagnostics row when real traffic/errors exist */}
          {(report.topPaths.length > 0 || report.topErrorPaths.length > 0) ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {report.topPaths.length > 0 ? (
                <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                  <h4 className="mb-3 text-sm font-semibold text-slate-100">مسیرهای پربازدید</h4>
                  <div className="divide-y divide-white/[0.05]">
                    {report.topPaths.map((item) => (
                      <div key={item.path} className="flex items-center justify-between gap-3 py-2 text-xs">
                        <span className="truncate font-mono text-[11px] text-slate-300" dir="ltr">
                          {item.path}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-100">
                          {faNum(item.visits)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {report.topErrorPaths.length > 0 ? (
                <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h4 className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                      <AlertTriangle size={14} className="text-rose-400" />
                      <span>مسیرهای دارای خطا</span>
                    </h4>
                    <span className="text-[11px] text-slate-500">تعداد</span>
                  </div>
                  <div className="divide-y divide-white/[0.05]">
                    {report.topErrorPaths.map((item, idx) => (
                      <div key={`${item.status}-${item.path}-${idx}`} className="flex items-center justify-between gap-3 py-2 text-xs">
                        <div className="flex min-w-0 items-center gap-2.5" dir="ltr">
                          <span className="shrink-0 font-mono text-[11px] font-semibold text-rose-300">
                            {item.status}
                          </span>
                          <span className="truncate font-mono text-[11px] text-slate-300">
                            {item.path}
                          </span>
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-100">
                          {faNum(item.count)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {/* Referring Sites, Search Keywords & Cities/Regions */}
          {((report.referrers?.length || 0) > 0 || (report.searchKeywords?.length || 0) > 0 || (report.regions?.length || 0) > 0) ? (
            <div className="grid gap-4 lg:grid-cols-3">
              {(report.searchKeywords?.length || 0) > 0 ? (
                <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                  <h4 className="mb-3 text-sm font-semibold text-slate-100">کلمات کلیدی جستجو</h4>
                  <div className="divide-y divide-white/[0.05]">
                    {report.searchKeywords!.map((item) => (
                      <div key={item.keyword} className="flex items-center justify-between gap-3 py-2 text-xs">
                        <span className="truncate text-teal-200">{item.keyword}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-100">
                          {faNum(item.visits)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {(report.referrers?.length || 0) > 0 ? (
                <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                  <h4 className="mb-3 text-sm font-semibold text-slate-100">سایت‌های ارجاع‌دهنده</h4>
                  <div className="divide-y divide-white/[0.05]">
                    {report.referrers!.map((item) => (
                      <div key={item.source} className="flex items-center justify-between gap-3 py-2 text-xs">
                        <span className="truncate font-mono text-[11px] text-slate-300" dir="ltr">
                          {item.source}
                        </span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-100">
                          {faNum(item.visits)} ({faNum(item.sharePct)}٪)
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {(report.regions?.length || 0) > 0 ? (
                <section className="rounded-xl border border-white/[0.08] bg-[#111419] p-5">
                  <h4 className="mb-3 text-sm font-semibold text-slate-100">شهر / استان</h4>
                  <div className="divide-y divide-white/[0.05]">
                    {report.regions!.map((item) => (
                      <div key={item.name} className="flex items-center justify-between gap-3 py-2 text-xs">
                        <span className="truncate text-slate-200">{item.name}</span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-100">
                          {faNum(item.visits)} ({faNum(item.sharePct)}٪)
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          ) : null}

          {/* Honest Estimation & UTC Note */}
          <footer className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-white/[0.015] px-4 py-3 text-[11px] leading-5 text-slate-400">
            <Info size={14} className="mt-0.5 shrink-0 text-slate-500" />
            <p>{report.disclaimer}</p>
          </footer>
        </>
      ) : null}
    </div>
  );
}
