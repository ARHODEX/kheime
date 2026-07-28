import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart2,
  Clapperboard,
  Heart,
  Loader2,
  Music2,
  Play,
  RefreshCw,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

type Props = { adminFetch: (url: string, init?: RequestInit) => Promise<Response> };

type Overview = {
  range: { from: string; to: string; days: number };
  generatedAt: number;
  live: {
    activeNow: number;
    activeWindowMinutes: number;
    activeUsers: { username: string; lastSeenAt: number }[];
  };
  catalog: {
    totalTracks: number;
    totalTracksWithPlays: number;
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
    followerEdges: number;
    personalPlayEvents: number;
    listenHoursLifetime: number;
  };
  period: {
    registrations: number;
    logins: number;
    dau: number;
    plays: number;
    playUsers: number;
    listenSeconds: number;
    listenHours: number;
    likesAdded: number;
    playlistsCreated: number;
    namayehViews: number;
    namayehLikes: number;
    namayehSaves: number;
    follows: number;
    pageViews: number;
    avgPlaysPerActiveDay: number;
  };
  series: Array<{
    date: string;
    plays: number;
    dau: number;
    registrations: number;
    likesAdded: number;
    listenSeconds: number;
    namayehViews: number;
    logins: number;
  }>;
  topTracks: { path: string; title: string; artist: string; playCount: number }[];
  topNamayehs: {
    id: string;
    title: string;
    artistUsername: string;
    views: number;
    likes: number;
    saves: number;
  }[];
  notes?: string[];
};

const PRESETS = [
  { id: 'today', label: 'امروز' },
  { id: '7', label: '۷ روز' },
  { id: '15', label: '۱۵ روز' },
  { id: '30', label: '۳۰ روز' },
  { id: '90', label: '۹۰ روز' },
] as const;

function faNum(n: number | string | undefined | null) {
  const v = Number(n || 0);
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('fa-IR');
}

function Kpi({
  label,
  value,
  sub,
  icon,
  accent = 'teal',
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon?: React.ReactNode;
  accent?: 'teal' | 'indigo' | 'rose' | 'amber' | 'sky';
}) {
  const ring =
    accent === 'indigo'
      ? 'border-indigo-500/25'
      : accent === 'rose'
        ? 'border-rose-500/25'
        : accent === 'amber'
          ? 'border-amber-500/25'
          : accent === 'sky'
            ? 'border-sky-500/25'
            : 'border-teal-500/25';
  const val =
    accent === 'indigo'
      ? 'text-indigo-300'
      : accent === 'rose'
        ? 'text-rose-300'
        : accent === 'amber'
          ? 'text-amber-300'
          : accent === 'sky'
            ? 'text-sky-300'
            : 'text-teal-300';
  return (
    <div className={`rounded-2xl border bg-[#1e293b]/60 p-4 ${ring}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">{label}</p>
        {icon ? <span className="text-slate-500">{icon}</span> : null}
      </div>
      <p className={`mt-2 text-2xl font-black tabular-nums ${val}`}>
        {typeof value === 'number' ? faNum(value) : value}
      </p>
      {sub ? <p className="mt-1 text-[11px] text-slate-500">{sub}</p> : null}
    </div>
  );
}

export function AdminAnalyticsPanel({ adminFetch }: Props) {
  const [preset, setPreset] = useState<string>('30');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [useCustom, setUseCustom] = useState(false);
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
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
  }, [adminFetch, preset, useCustom, customFrom, customTo]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  const chartData = useMemo(
    () =>
      (data?.series || []).map((d) => ({
        ...d,
        label: d.date.slice(5),
        listenMin: Math.round((d.listenSeconds || 0) / 60),
      })),
    [data],
  );

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-white flex items-center gap-2">
            <BarChart2 className="text-indigo-400" /> آنالیز کمپین
          </h2>
          <p className="mt-1 text-sm text-slate-400 max-w-2xl">
            آمار کاربران، پخش، لایک، نمایه و فعالیت زنده — مناسب تصمیم‌گیری تبلیغاتی.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-slate-300 hover:bg-white/10"
        >
          <RefreshCw size={14} /> بازخوانی
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => {
              setUseCustom(false);
              setPreset(p.id);
            }}
            className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
              !useCustom && preset === p.id
                ? 'border-indigo-400/40 bg-indigo-500/20 text-indigo-200'
                : 'border-white/10 text-slate-400 hover:text-white'
            }`}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setUseCustom(true)}
          className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
            useCustom
              ? 'border-amber-400/40 bg-amber-500/20 text-amber-200'
              : 'border-white/10 text-slate-400 hover:text-white'
          }`}
        >
          سفارشی
        </button>
        {useCustom ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-white"
            />
            <span className="text-slate-500">تا</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 text-white"
            />
            <button
              type="button"
              onClick={() => void load()}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 font-bold text-white"
            >
              اعمال
            </button>
          </div>
        ) : null}
      </div>

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-20 text-slate-400">
          <Loader2 className="animate-spin" /> در حال بارگذاری آنالیز…
        </div>
      ) : error && !data ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-rose-200">{error}</div>
      ) : data ? (
        <>
          <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 flex flex-wrap items-center gap-4">
            <Activity className="text-emerald-300" size={18} />
            <div>
              <p className="text-sm font-black text-emerald-200">
                {faNum(data.live.activeNow)} کاربر فعال همین الان
              </p>
              <p className="text-[11px] text-emerald-200/70">
                پنجرهٔ {faNum(data.live.activeWindowMinutes)} دقیقه‌ای · بازه{' '}
                {data.range.from} → {data.range.to}
              </p>
            </div>
            {data.live.activeUsers.slice(0, 8).map((u) => (
              <span
                key={u.username}
                className="rounded-full border border-emerald-500/20 bg-black/20 px-2 py-0.5 text-[10px] font-mono text-emerald-100/80"
              >
                {u.username}
              </span>
            ))}
          </div>

          <div>
            <h3 className="mb-3 text-sm font-black text-slate-300">در این بازه</h3>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <Kpi label="پخش‌ها" value={data.period.plays} icon={<Play size={14} />} />
              <Kpi
                label="ساعت شنیدن"
                value={data.period.listenHours}
                sub={`${faNum(data.period.listenSeconds)} ثانیه`}
                accent="sky"
              />
              <Kpi label="کاربران فعال (DAU≈)" value={data.period.dau} icon={<Users size={14} />} accent="indigo" />
              <Kpi label="ثبت‌نام جدید" value={data.period.registrations || data.users.newInRange} accent="amber" />
              <Kpi label="لایک نوحه" value={data.period.likesAdded} icon={<Heart size={14} />} accent="rose" />
              <Kpi label="بازدید نمایه" value={data.period.namayehViews} icon={<Clapperboard size={14} />} />
            </div>
          </div>

          <div>
            <h3 className="mb-3 text-sm font-black text-slate-300">وضعیت کل پلتفرم (lifetime)</h3>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
              <Kpi label="کل کاربران" value={data.users.totalUsers} accent="indigo" />
              <Kpi label="آرتیست‌ها" value={data.users.totalArtists} />
              <Kpi label="کل ترک‌ها" value={data.catalog.totalTracks} icon={<Music2 size={14} />} />
              <Kpi label="کل پخش کاتالوگ" value={data.catalog.totalCatalogPlays} />
              <Kpi label="ساعت شنیدن کل" value={data.users.listenHoursLifetime} accent="sky" />
              <Kpi
                label="نمایه‌ها"
                value={data.catalog.totalNamayehs}
                sub={`${faNum(data.catalog.namayehViews)} بازدید · ${faNum(data.catalog.namayehLikes)} لایک`}
              />
            </div>
            <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3">
              <Kpi label="علاقه‌مندی‌ها" value={data.users.totalFavorites} accent="rose" />
              <Kpi label="پلی‌لیست کاربران" value={data.users.totalPlaylists} />
              <Kpi label="فالو (یال)" value={data.users.followerEdges} accent="amber" />
              <Kpi label="ورودها (بازه)" value={data.period.logins} />
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-white/5 bg-[#1e293b] p-4">
              <h3 className="mb-3 text-sm font-black text-slate-300">روند پخش و کاربران فعال</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                    <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12 }}
                      labelStyle={{ color: '#e2e8f0' }}
                    />
                    <Legend />
                    <Line type="monotone" dataKey="plays" name="پخش" stroke="#2dd4bf" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="dau" name="فعال" stroke="#818cf8" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="rounded-2xl border border-white/5 bg-[#1e293b] p-4">
              <h3 className="mb-3 text-sm font-black text-slate-300">ثبت‌نام · لایک · نمایه</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                    <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 10 }} />
                    <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} />
                    <Tooltip
                      contentStyle={{ background: '#0f172a', border: '1px solid #334155', borderRadius: 12 }}
                    />
                    <Legend />
                    <Bar dataKey="registrations" name="ثبت‌نام" fill="#fbbf24" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="likesAdded" name="لایک" fill="#fb7185" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="namayehViews" name="نمایه" fill="#a78bfa" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-white/5 bg-[#1e293b] p-4">
              <h3 className="mb-3 text-sm font-black text-slate-300">برترین نوحه‌ها (کل پخش)</h3>
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {data.topTracks.length === 0 ? (
                  <p className="text-sm text-slate-500">هنوز پخش ثبت‌شده‌ای نیست</p>
                ) : (
                  data.topTracks.map((t, i) => (
                    <div
                      key={t.path}
                      className="flex items-center gap-3 border-b border-white/5 py-2 last:border-0"
                    >
                      <span className="w-6 text-center text-xs text-slate-500">{faNum(i + 1)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-white">{t.title}</p>
                        <p className="truncate text-[11px] text-slate-500">{t.artist || '—'}</p>
                      </div>
                      <span className="text-xs font-black text-teal-300 tabular-nums">
                        {faNum(t.playCount)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="rounded-2xl border border-white/5 bg-[#1e293b] p-4">
              <h3 className="mb-3 text-sm font-black text-slate-300">برترین نمایه‌ها</h3>
              <div className="max-h-80 space-y-2 overflow-y-auto">
                {data.topNamayehs.length === 0 ? (
                  <p className="text-sm text-slate-500">نمایه‌ای نیست</p>
                ) : (
                  data.topNamayehs.map((n, i) => (
                    <div
                      key={n.id}
                      className="flex items-center gap-3 border-b border-white/5 py-2 last:border-0"
                    >
                      <span className="w-6 text-center text-xs text-slate-500">{faNum(i + 1)}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-white">{n.title}</p>
                        <p className="truncate text-[11px] text-slate-500">@{n.artistUsername}</p>
                      </div>
                      <div className="text-right text-[10px] text-slate-400">
                        <div>{faNum(n.views)} بازدید</div>
                        <div className="text-rose-300/80">{faNum(n.likes)} لایک</div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {data.notes?.length ? (
            <ul className="space-y-1 text-[11px] text-slate-500">
              {data.notes.map((n) => (
                <li key={n}>· {n}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
