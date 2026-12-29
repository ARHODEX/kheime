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
import { AlertTriangle, Clock, Headphones, Loader2, Smartphone, TrendingUp, Wifi } from 'lucide-react';
import type { DeepAnalyticsResponse } from '../khime/components/artist/ArtistAnalyticsPanel';

type AdminDeepReport = DeepAnalyticsResponse & {
  artists?: Array<{
    artist: string;
    tracksCount: number;
    plays: number;
    listenMinutes: number;
    completionRate: number;
  }>;
};

export const AdminDeepListeningTab: React.FC<{
  adminFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}> = ({ adminFetch }) => {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<AdminDeepReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    void adminFetch(`/api/admin/analytics/deep-listening?days=${days}`)
      .then((res) => {
        if (!res.ok) throw new Error('failed');
        return res.json() as Promise<AdminDeepReport>;
      })
      .then((json) => {
        if (!cancelled) setReport(json);
      })
      .catch(() => {
        if (!cancelled) setError('دریافت گزارش ماندگاری و ریزش ناموفق بود.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [adminFetch, days]);

  const totalDevicePlays = report
    ? Math.max(1, report.devices.mobile + report.devices.desktop + report.devices.pwa)
    : 1;

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-black text-white">آمار عمیق ماندگاری، ریزش و مقایسه مداحان</h3>
          <p className="text-xs text-slate-400">تحلیل نرخ تکمیل نواها، ساعات اوج شنیدن، سهم دستگاه‌ها و نواهای نیازمند بررسی</p>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
          {[7, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                days === d ? 'bg-teal-400 text-[#051412]' : 'text-slate-300 hover:text-white'
              }`}
            >
              {d.toLocaleString('fa-IR')} روز
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-sm text-slate-400">
          <Loader2 size={20} className="animate-spin text-teal-400" />
          در حال تحلیل آمار شنیداری...
        </div>
      ) : error ? (
        <div className="py-10 text-center text-sm text-rose-300">{error}</div>
      ) : report ? (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-4">
              <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                <Headphones size={14} className="text-teal-400" />
                مجموع پخش
              </div>
              <p className="text-2xl font-black text-white tabular-nums">{report.totals.plays.toLocaleString('fa-IR')}</p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-4">
              <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                <TrendingUp size={14} className="text-emerald-400" />
                نرخ تکمیل کل
              </div>
              <p className="text-2xl font-black text-emerald-300 tabular-nums">
                {report.totals.completionRate.toLocaleString('fa-IR')}٪
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-4">
              <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                <Clock size={14} className="text-amber-300" />
                دقایق شنیدن
              </div>
              <p className="text-2xl font-black text-white tabular-nums">
                {report.totals.listenMinutes.toLocaleString('fa-IR')}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-4">
              <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-1">
                <Wifi size={14} className="text-cyan-400" />
                پخش با صرفه‌جویی نت
              </div>
              <p className="text-2xl font-black text-cyan-300 tabular-nums">
                {report.devices.dataSaverPlays.toLocaleString('fa-IR')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-[#0e1515] border border-white/[0.08] p-4">
              <h4 className="text-xs font-bold text-slate-200 mb-3">منحنی ماندگاری شنونده در طول نوا</h4>
              <div className="h-[220px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={report.retentionCurve}>
                    <defs>
                      <linearGradient id="admRetFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#2dd4bf" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#2dd4bf" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="bucket" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <YAxis domain={[0, 100]} tick={{ fill: '#94a3b8', fontSize: 11 }} unit="%" />
                    <Tooltip contentStyle={{ background: '#0e1616', border: '1px solid rgba(45,212,191,0.3)', borderRadius: 10, fontSize: 12 }} />
                    <Area type="monotone" dataKey="pct" stroke="#2dd4bf" strokeWidth={2.5} fill="url(#admRetFill)" name="ماندگاری٪" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl bg-[#0e1515] border border-white/[0.08] p-4">
              <h4 className="text-xs font-bold text-slate-200 mb-3">توزیع ساعتی شنیدن (ساعت تهران)</h4>
              <div className="h-[220px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={report.hourlyPlays}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                    <XAxis dataKey="hour" tick={{ fill: '#94a3b8', fontSize: 10 }} interval={3} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <Tooltip contentStyle={{ background: '#0e1616', border: '1px solid rgba(56,189,248,0.3)', borderRadius: 10, fontSize: 12 }} />
                    <Bar dataKey="plays" fill="#38bdf8" radius={[4, 4, 0, 0]} name="پخش" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Device breakdown */}
          <div className="rounded-2xl bg-[#0e1515] border border-white/[0.08] p-4 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
              <Smartphone size={14} className="text-teal-400" />
              سهم دستگاه‌ها در پخش
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              {[
                { label: 'موبایل وب', count: report.devices.mobile, color: 'bg-teal-400' },
                { label: 'اپلیکیشن / PWA', count: report.devices.pwa, color: 'bg-cyan-400' },
                { label: 'دسکتاپ', count: report.devices.desktop, color: 'bg-indigo-400' },
              ].map((d) => {
                const pct = report.devices.mobile + report.devices.desktop + report.devices.pwa > 0
                  ? Math.round((d.count / totalDevicePlays) * 100)
                  : 0;
                return (
                  <div key={d.label} className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3">
                    <p className="text-[11px] text-slate-400">{d.label}</p>
                    <p className="text-lg font-black text-white tabular-nums mt-0.5">{pct.toLocaleString('fa-IR')}٪</p>
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mt-2">
                      <div className={`h-full ${d.color} rounded-full`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Artists Leaderboard + High-Dropoff Alerts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-[#0e1515] border border-white/[0.08] p-4 space-y-3">
              <h4 className="text-xs font-bold text-slate-200">مقایسه عملکرد مداحان</h4>
              <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
                <table className="w-full text-right text-xs">
                  <thead className="text-slate-400 border-b border-white/[0.08]">
                    <tr>
                      <th className="py-2 px-2">مداح</th>
                      <th className="py-2 px-2">پخش</th>
                      <th className="py-2 px-2">دقیقه</th>
                      <th className="py-2 px-2">تکمیل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {(report.artists || []).slice(0, 12).map((a) => (
                      <tr key={a.artist} className="hover:bg-white/[0.02]">
                        <td className="py-2 px-2 text-white font-bold truncate max-w-[160px]">{a.artist}</td>
                        <td className="py-2 px-2 text-slate-200 tabular-nums">{a.plays.toLocaleString('fa-IR')}</td>
                        <td className="py-2 px-2 text-slate-300 tabular-nums">{a.listenMinutes.toLocaleString('fa-IR')}</td>
                        <td className="py-2 px-2 text-teal-300 font-bold tabular-nums">{a.completionRate.toLocaleString('fa-IR')}٪</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl bg-[#0e1515] border border-white/[0.08] p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
                <AlertTriangle size={14} />
                هشدار نواهای با ریزش بالا
              </div>
              {report.dropoffAlerts.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">موردی با ریزش غیرعادی شناسایی نشد.</p>
              ) : (
                <div className="space-y-2 max-h-[300px] overflow-y-auto">
                  {report.dropoffAlerts.map((a) => (
                    <div key={a.path} className="rounded-xl bg-amber-500/8 border border-amber-500/20 p-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">{a.title}</p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {a.artist} · {a.plays.toLocaleString('fa-IR')} پخش
                        </p>
                      </div>
                      <span className="text-amber-300 font-black shrink-0 tabular-nums">
                        تکمیل {a.completionRate.toLocaleString('fa-IR')}٪
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};
