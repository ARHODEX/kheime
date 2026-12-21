import React, { useState } from 'react';
import { Clock, TrendingUp, PieChart as PieChartIcon, Music, Play } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { formatDuration } from '../../utils/format';

function StatTrackCover({ entry }: { entry: { path?: string; songId?: string; coverUrl?: string | null } }) {
  const [broken, setBroken] = useState(false);
  const resolvedSrc =
    entry.coverUrl ||
    (entry.path ? `/api/cover?file=${encodeURIComponent(entry.path)}` : null) ||
    (entry.songId && entry.songId.includes('/') ? `/api/cover?file=${encodeURIComponent(entry.songId)}` : null);

  if (!resolvedSrc || broken) {
    return (
      <div className="w-11 h-11 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center text-teal-400/75 shrink-0">
        <Music size={18} />
      </div>
    );
  }
  return (
    <img
      src={resolvedSrc}
      alt=""
      onError={() => setBroken(true)}
      className="w-11 h-11 rounded-lg shadow-lg shrink-0 object-cover bg-white/[0.05] border border-white/10"
    />
  );
}

export function StatsView({
  stats,
  loading,
  onPlayTrack,
}: {
  stats: any;
  loading: boolean;
  user: any;
  onPlayTrack?: (entry: any) => void;
}) {
  if (loading || !stats) {
    return (
      <div className="p-8 flex items-center justify-center h-full">
        <div className="w-12 h-12 border-4 border-[#14b8a6] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const historyTrackTitle = (entry: { title?: string; songName?: string; songId?: string }) => {
    const fromMeta = entry.title?.trim();
    if (fromMeta) return fromMeta;
    const raw = String(entry.songName || entry.songId || '').trim();
    const stripped = raw.replace(/\.(mp3|wav|flac|m4a|ogg|aac|wma)$/i, '').trim();
    return stripped || raw;
  };

  const dailyData = Object.entries(stats.stats?.daily || {}).map(([date, duration]: [string, any]) => ({
    date: new Date(date).toLocaleDateString('fa-IR', { weekday: 'long' }),
    minutes: Math.round(duration / 60)
  })).slice(-7);

  const history = stats.history || [];
  const topSongsData = history
    .slice()
    .sort((a: any, b: any) => b.playCount - a.playCount)
    .slice(0, 5)
    .map((s: any) => ({
      name: historyTrackTitle(s),
      plays: s.playCount
    }));

  const totalSeconds = history.reduce((acc: number, s: any) => acc + Number(s.totalDuration || 0), 0);
  const totalTimeStr = formatDuration(totalSeconds);
  const totalPlays = history.reduce((acc: number, s: any) => acc + (s.playCount || 0), 0);
  const uniqueArtists = new Set(history.map((h: any) => h.artist).filter(Boolean)).size;
  const totalTracks = history.length;
  const avgPlaysPerTrack = totalTracks > 0 ? (totalPlays / totalTracks).toFixed(1) : '0';
  const last7Minutes = dailyData.reduce((acc, d) => acc + (d.minutes || 0), 0);
  const peakDay = dailyData.length > 0 ? dailyData.reduce((m, d) => (d.minutes > m.minutes ? d : m), dailyData[0]) : null;
  const top20 = history
    .slice()
    .sort((a: any, b: any) => (Number(b.playCount) || 0) - (Number(a.playCount) || 0))
    .slice(0, 20);

  const COLORS = ['#14b8a6', '#2dd4bf', '#509bf5', '#f573a0', '#b49bc8'];

  return (
    <div dir="rtl" className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-6 sm:py-8 space-y-8 sm:space-y-10 pb-36">
      {/* Hero — clean RTL summary backdrop + headline numbers */}
      <div className="relative rounded-3xl border border-teal-500/15 bg-gradient-to-bl from-teal-900/35 via-[#121717] to-[#121212] p-5 sm:p-7 lg:p-8 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
          <div className="w-16 h-16 sm:w-24 sm:h-24 rounded-2xl bg-gradient-to-br from-teal-400 via-teal-500 to-teal-700 flex items-center justify-center shadow-2xl shrink-0 ring-1 ring-teal-300/30">
            <TrendingUp size={32} className="text-white sm:size-10" />
          </div>
          <div className="min-w-0 flex-1 text-right">
            <p className="text-xs font-bold text-teal-300">گزارش فعالیت شنیداری</p>
            <h1 className="text-2xl sm:text-4xl lg:text-5xl font-black tracking-tight mt-1 leading-tight text-white">
              آمار و تحلیل
            </h1>
          </div>
        </div>

        {/* Headline stat row */}
        <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
          <div className="rounded-2xl bg-black/30 border border-white/[0.08] p-4 sm:p-5">
            <p className="text-xs font-bold text-teal-300">مجموع زمان گوش دادن</p>
            <p className="text-2xl sm:text-3xl font-black mt-1.5 truncate text-white tabular-nums">{totalTimeStr}</p>
          </div>
          <div className="rounded-2xl bg-black/30 border border-white/[0.08] p-4 sm:p-5">
            <p className="text-xs font-bold text-sky-300">تعداد کل پخش</p>
            <p className="text-2xl sm:text-3xl font-black mt-1.5 text-white tabular-nums">
              {totalPlays.toLocaleString('fa-IR')}
            </p>
          </div>
          <div className="rounded-2xl bg-black/30 border border-white/[0.08] p-4 sm:p-5">
            <p className="text-xs font-bold text-teal-300">نوحه‌های شنیده‌شده</p>
            <p className="text-2xl sm:text-3xl font-black mt-1.5 text-white tabular-nums">
              {totalTracks.toLocaleString('fa-IR')}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-8 sm:space-y-10">
        {/* Secondary stat cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="bg-[#161818] p-4 sm:p-5 rounded-2xl border border-white/[0.07]">
            <p className="text-xs font-bold text-gray-400">محبوب‌ترین مداح</p>
            <p className="text-sm sm:text-base font-black text-white mt-1.5 truncate">
              {top20[0]?.artist || history[0]?.artist || '—'}
            </p>
          </div>
          <div className="bg-[#161818] p-4 sm:p-5 rounded-2xl border border-white/[0.07]">
            <p className="text-xs font-bold text-gray-400">مداحان شنیده‌شده</p>
            <p className="text-lg sm:text-xl font-black text-teal-300 mt-1.5 tabular-nums">
              {uniqueArtists.toLocaleString('fa-IR')}
            </p>
          </div>
          <div className="bg-[#161818] p-4 sm:p-5 rounded-2xl border border-white/[0.07]">
            <p className="text-xs font-bold text-gray-400">میانگین پخش هر نوحه</p>
            <p className="text-lg sm:text-xl font-black text-sky-300 mt-1.5 tabular-nums">{avgPlaysPerTrack}</p>
          </div>
          <div className="bg-[#161818] p-4 sm:p-5 rounded-2xl border border-white/[0.07]">
            <p className="text-xs font-bold text-gray-400">۷ روز گذشته</p>
            <p className="text-lg sm:text-xl font-black text-teal-300 mt-1.5 tabular-nums">
              {last7Minutes.toLocaleString('fa-IR')} دقیقه
            </p>
            {peakDay ? (
              <p className="text-[11px] text-gray-400 mt-1 truncate">اوج فعالیت: {peakDay.date}</p>
            ) : null}
          </div>
        </div>

        {/* Charts — stacked on mobile, balanced side-by-side on desktop */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 sm:gap-6 lg:gap-8">
          <div className="bg-[#161818] p-4 sm:p-6 lg:p-7 rounded-2xl border border-white/[0.07]">
            <div className="flex items-center justify-between mb-4 sm:mb-6">
              <h3 className="text-base sm:text-lg lg:text-xl font-black flex items-center gap-2 text-white">
                <Clock size={18} className="text-[#14b8a6]" /> فعالیت روزانه
              </h3>
              <span className="text-xs font-bold text-gray-400">۷ روز اخیر</span>
            </div>
            <div className="h-56 sm:h-64 lg:h-72 w-full" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyData} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" vertical={false} />
                  <XAxis dataKey="date" stroke="#9ca3af" fontSize={11} tickLine={false} axisLine={false} />
                  <YAxis stroke="#9ca3af" fontSize={11} tickLine={false} axisLine={false} width={40} tickFormatter={(value) => `${value}m`} />
                  <Tooltip
                    formatter={(val: any) => [`${Number(val || 0).toLocaleString('fa-IR')} دقیقه`, 'مدت']}
                    contentStyle={{
                      backgroundColor: '#1b2020',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '12px',
                      fontSize: '12px',
                      direction: 'rtl',
                    }}
                    itemStyle={{ color: '#2dd4bf' }}
                    labelStyle={{ color: '#e5e7eb', fontWeight: 700, marginBottom: '4px' }}
                  />
                  <Bar dataKey="minutes" fill="#14b8a6" radius={[6, 6, 0, 0]} maxBarSize={48} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-[#161818] p-4 sm:p-6 lg:p-7 rounded-2xl border border-white/[0.07]">
            <div className="flex items-center justify-between mb-4 sm:mb-6">
              <h3 className="text-base sm:text-lg lg:text-xl font-black flex items-center gap-2 text-white">
                <PieChartIcon size={18} className="text-sky-400" /> برترین نوحه‌ها
              </h3>
              <span className="text-xs font-bold text-gray-400">سهم پخش</span>
            </div>
            <div className="flex flex-col sm:flex-row items-center gap-5">
              <div className="h-48 sm:h-60 lg:h-64 w-full sm:w-1/2" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={topSongsData} cx="50%" cy="50%" innerRadius={46} outerRadius={74} paddingAngle={4} dataKey="plays">
                      {topSongsData.map((_entry: any, index: number) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: any) => [`${Number(val || 0).toLocaleString('fa-IR')} پخش`, 'تعداد']}
                      contentStyle={{
                        backgroundColor: '#1b2020',
                        border: '1px solid rgba(255,255,255,0.12)',
                        borderRadius: '12px',
                        fontSize: '12px',
                        direction: 'rtl',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full sm:w-1/2 space-y-2.5">
                {topSongsData.length === 0 ? (
                  <p className="text-xs text-gray-400">هنوز داده‌ای وجود ندارد</p>
                ) : topSongsData.map((s: any, i: number) => (
                  <div key={i} className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                    <span className="text-xs sm:text-sm font-bold text-gray-100 truncate flex-1">{s.name}</span>
                    <span className="text-xs font-bold text-gray-400 tabular-nums shrink-0">
                      {Number(s.plays || 0).toLocaleString('fa-IR')}×
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Top 20 played tracks */}
        <div className="bg-[#161818] rounded-2xl border border-white/[0.07] overflow-hidden">
          <div className="px-4 py-4 sm:px-6 sm:py-5 border-b border-white/[0.07] flex items-center justify-between gap-3">
            <h3 className="text-base sm:text-xl font-black text-white">۲۰ نوحه برتر</h3>
            <span className="text-xs font-bold text-gray-400 tabular-nums">
              {Math.min(20, history.length).toLocaleString('fa-IR')} از {history.length.toLocaleString('fa-IR')}
            </span>
          </div>

          {/* Mobile list */}
          <ul className="sm:hidden divide-y divide-white/[0.06]">
            {top20.map((h: any, i: number) => {
              const artistLabel =
                Array.isArray(h.artists) && h.artists.length > 0 ? h.artists.join('، ') : h.artist || 'مداح ناشناس';
              const playable = Boolean(onPlayTrack && (h.path || (h.songId && String(h.songId).includes('/'))));
              return (
                <li key={h.songId || h.path || i}>
                  <button
                    type="button"
                    disabled={!playable}
                    onClick={() => playable && onPlayTrack?.(h)}
                    className="w-full flex items-center gap-3 px-4 py-3 text-right hover:bg-white/[0.04] active:bg-white/[0.07] transition-colors disabled:cursor-default min-h-[64px]"
                  >
                    <span className="w-5 text-center text-xs font-bold text-gray-500 tabular-nums shrink-0">
                      {(i + 1).toLocaleString('fa-IR')}
                    </span>
                    <StatTrackCover entry={h} />
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-sm text-white truncate">{historyTrackTitle(h)}</p>
                      <p className="text-xs text-gray-400 truncate mt-0.5">{artistLabel}</p>
                    </div>
                    <div className="text-left shrink-0 flex items-center gap-2.5">
                      <div>
                        <p className="text-xs font-black text-[#2dd4bf] tabular-nums">
                          {Number(h.playCount || 0).toLocaleString('fa-IR')}×
                        </p>
                        <p className="text-[11px] text-gray-400 tabular-nums">{formatDuration(Number(h.totalDuration || 0))}</p>
                      </div>
                      {playable ? <Play size={15} className="text-teal-400 shrink-0" /> : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Desktop RTL table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-right">
              <thead>
                <tr className="text-gray-400 text-xs font-bold border-b border-white/[0.07]">
                  <th className="px-5 py-3.5 w-12 text-center">#</th>
                  <th className="px-5 py-3.5">نوحه</th>
                  <th className="px-5 py-3.5">تعداد پخش</th>
                  <th className="px-5 py-3.5">مدت کل</th>
                  <th className="px-5 py-3.5 text-left">عملیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {top20.map((h: any, i: number) => {
                  const artistLabel =
                    Array.isArray(h.artists) && h.artists.length > 0 ? h.artists.join('، ') : h.artist || 'مداح ناشناس';
                  const playable = Boolean(onPlayTrack && (h.path || (h.songId && String(h.songId).includes('/'))));
                  return (
                    <tr
                      key={h.songId || h.path || i}
                      onClick={() => playable && onPlayTrack?.(h)}
                      className={`group hover:bg-white/[0.04] transition-colors ${playable ? 'cursor-pointer' : ''}`}
                    >
                      <td className="px-5 py-3.5 text-center text-xs font-bold text-gray-500 tabular-nums">
                        {(i + 1).toLocaleString('fa-IR')}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3.5">
                          <StatTrackCover entry={h} />
                          <div className="min-w-0">
                            <p className="font-bold text-sm text-white group-hover:text-teal-300 transition-colors truncate">
                              {historyTrackTitle(h)}
                            </p>
                            <p className="text-xs text-gray-400 truncate mt-0.5">{artistLabel}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 font-bold text-sm text-white tabular-nums">
                        {Number(h.playCount || 0).toLocaleString('fa-IR')}×
                      </td>
                      <td className="px-5 py-3.5 text-sm text-gray-300 tabular-nums">
                        {formatDuration(Number(h.totalDuration || 0))}
                      </td>
                      <td className="px-5 py-3.5 text-left">
                        {playable ? (
                          <span className="inline-flex items-center gap-1.5 text-teal-400 group-hover:text-teal-300 text-xs font-black">
                            <Play size={13} fill="currentColor" />
                            <span>پخش</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-gray-500 text-xs font-bold">
                            <TrendingUp size={12} /> ثبت‌شده
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

