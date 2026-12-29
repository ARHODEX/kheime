import React, { useEffect, useState } from 'react';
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
import { AlertTriangle, BarChart3, Clock, Headphones, Loader2, PlayCircle, TrendingUp } from 'lucide-react';
import { authFetchInit } from '../../../../lib/accessToken';

export interface DeepAnalyticsResponse {
  days: number;
  totals: {
    plays: number;
    completions: number;
    skips: number;
    listenMinutes: number;
    completionRate: number;
    avgListenSec: number;
  };
  retentionCurve: Array<{ bucket: string; pct: number; count: number }>;
  dailySeries: Array<{ day: string; label: string; plays: number; minutes: number; completions: number }>;
  hourlyPlays: Array<{ hour: string; plays: number }>;
  devices: { mobile: number; desktop: number; pwa: number; dataSaverPlays: number };
  topTracks: Array<{
    path: string;
    trackId?: string;
    title: string;
    artist: string;
    plays: number;
    completions: number;
    skips: number;
    listenMinutes: number;
    completionRate: number;
    hasCover: boolean;
  }>;
  dropoffAlerts: Array<{
    path: string;
    title: string;
    artist: string;
    plays: number;
    completionRate: number;
    skipRate: number;
  }>;
}

const DAY_OPTIONS = [
  { value: 7, label: '۷ روز' },
  { value: 30, label: '۳۰ روز' },
  { value: 90, label: '۹۰ روز' },
];

export const ArtistAnalyticsPanel: React.FC<{ username: string }> = ({ username }) => {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<DeepAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void fetch(`/api/artists/${encodeURIComponent(username)}/analytics?days=${days}`, authFetchInit())
      .then((res) => {
        if (!res.ok) throw new Error('failed');
        return res.json() as Promise<DeepAnalyticsResponse>;
      })
      .then((json) => {
        if (!cancelled) setData(json);
      })
      .catch(() => {
        if (!cancelled) setError('دریافت آمار شنیداری ممکن نشد.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [username, days]);

  return (
    <section className="rounded-2xl border border-teal-500/20 bg-[#0f1616] p-4 sm:p-6 space-y-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-400/25 text-teal-300 flex items-center justify-center shrink-0">
            <BarChart3 size={18} />
          </span>
          <div>
            <h2 className="text-base sm:text-lg font-black text-white">آمار شنیداری اختصاصی شما</h2>
            <p className="text-xs text-slate-400">فقط برای شما و مدیریت خیمه قابل مشاهده است</p>
          </div>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
          {DAY_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setDays(opt.value)}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                days === opt.value ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-400">
          <Loader2 size={18} className="animate-spin text-teal-400" />
          در حال محاسبه آمار شنیداری...
        </div>
      ) : error ? (
        <div className="py-8 text-center text-sm text-rose-300">{error}</div>
      ) : data ? (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-1">
                <PlayCircle size={13} className="text-teal-400" />
                کل پخش‌ها
              </div>
              <p className="text-xl sm:text-2xl font-black text-white tabular-nums">
                {data.totals.plays.toLocaleString('fa-IR')}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-1">
                <Headphones size={13} className="text-cyan-400" />
                دقایق شنیده‌شده
              </div>
              <p className="text-xl sm:text-2xl font-black text-white tabular-nums">
                {data.totals.listenMinutes.toLocaleString('fa-IR')}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-1">
                <TrendingUp size={13} className="text-emerald-400" />
                نرخ تکمیل نوا
              </div>
              <p className="text-xl sm:text-2xl font-black text-emerald-300 tabular-nums">
                {data.totals.completionRate.toLocaleString('fa-IR')}٪
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mb-1">
                <Clock size={13} className="text-amber-300" />
                میانگین ماندگاری
              </div>
              <p className="text-xl sm:text-2xl font-black text-white tabular-nums">
                {Math.floor(data.totals.avgListenSec / 60)}:{String(data.totals.avgListenSec % 60).padStart(2, '0')}
              </p>
            </div>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl bg-black/25 border border-white/[0.07] p-4">
              <h3 className="text-xs font-bold text-slate-200 mb-3">منحنی ماندگاری شنوندگان</h3>
              <div className="h-[200px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.retentionCurve}>
                    <defs>
                      <linearGradient id="artRetFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#2dd4bf" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#2dd4bf" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="bucket" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <YAxis domain={[0, 100]} tick={{ fill: '#94a3b8', fontSize: 11 }} unit="%" />
                    <Tooltip
                      contentStyle={{ background: '#0e1616', border: '1px solid rgba(45,212,191,0.3)', borderRadius: 10, fontSize: 12 }}
                    />
                    <Area type="monotone" dataKey="pct" stroke="#2dd4bf" strokeWidth={2.5} fill="url(#artRetFill)" name="ماندگاری٪" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-xl bg-black/25 border border-white/[0.07] p-4">
              <h3 className="text-xs font-bold text-slate-200 mb-3">ساعت اوج شنیدن (به وقت ایران)</h3>
              <div className="h-[200px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.hourlyPlays}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="hour" tick={{ fill: '#94a3b8', fontSize: 10 }} interval={3} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <Tooltip
                      contentStyle={{ background: '#0e1616', border: '1px solid rgba(56,189,248,0.3)', borderRadius: 10, fontSize: 12 }}
                    />
                    <Bar dataKey="plays" fill="#38bdf8" radius={[4, 4, 0, 0]} name="پخش" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Drop-off Warnings */}
          {data.dropoffAlerts.length > 0 ? (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3.5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-200">
                <AlertTriangle size={15} />
                نواهایی با ریزش بالا (نیازمند بررسی مقدمه یا کیفیت صدا)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {data.dropoffAlerts.slice(0, 4).map((a) => (
                  <div key={a.path} className="rounded-lg bg-black/30 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <span className="text-white truncate">{a.title}</span>
                    <span className="text-amber-300 font-bold shrink-0 tabular-nums">
                      تکمیل {a.completionRate.toLocaleString('fa-IR')}٪
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Top Tracks Table */}
          {data.topTracks.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-xs font-bold text-slate-300">عملکرد آثار برتر شما</h3>
              <div className="overflow-x-auto rounded-xl border border-white/[0.07]">
                <table className="w-full text-right text-xs">
                  <thead className="bg-white/[0.04] text-slate-400">
                    <tr>
                      <th className="py-2.5 px-3 font-bold">عنوان نوا</th>
                      <th className="py-2.5 px-3 font-bold">پخش</th>
                      <th className="py-2.5 px-3 font-bold">دقیقه</th>
                      <th className="py-2.5 px-3 font-bold">نرخ تکمیل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {data.topTracks.slice(0, 8).map((tr) => (
                      <tr key={tr.path} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-3 text-white font-bold max-w-[220px] truncate">{tr.title}</td>
                        <td className="py-2.5 px-3 text-slate-200 tabular-nums">{tr.plays.toLocaleString('fa-IR')}</td>
                        <td className="py-2.5 px-3 text-slate-300 tabular-nums">{tr.listenMinutes.toLocaleString('fa-IR')}</td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2 min-w-[90px]">
                            <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                              <div className="h-full bg-teal-400 rounded-full" style={{ width: `${tr.completionRate}%` }} />
                            </div>
                            <span className="text-[11px] font-bold text-teal-300 tabular-nums">
                              {tr.completionRate.toLocaleString('fa-IR')}٪
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400 text-center py-4">هنوز داده شنیداری برای این بازه ثبت نشده است.</p>
          )}
        </>
      ) : null}
    </section>
  );
};
