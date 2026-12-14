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
    <div className="pb-32">
      {/* Hero — gradient backdrop with avatar + headline numbers */}
      <div className="relative px-4 sm:px-6 md:px-8 pt-6 sm:pt-10 pb-6 sm:pb-8 bg-gradient-to-b from-teal-900/40 via-teal-950/10 to-transparent">
        <div className="flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-6">
          <div className="w-20 h-20 sm:w-28 sm:h-28 rounded-2xl bg-gradient-to-br from-teal-400 via-teal-500 to-teal-700 flex items-center justify-center shadow-2xl shrink-0 ring-2 ring-teal-300/30">
            <TrendingUp size={36} className="text-white sm:size-12" />
          </div>
          <div className="min-w-0 flex-1 text-right">
            <h1 className="text-3xl sm:text-5xl md:text-6xl font-black tracking-tight mt-1 leading-[1.05] truncate">آمار و تحلیل</h1>
          </div>
        </div>

        {/* Headline stat row */}
        <div className="mt-5 grid grid-cols-3 gap-2 sm:gap-4">
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3 sm:p-4">
            <p className="text-[9px] sm:text-[10px] uppercase tracking-[0.2em] font-black text-teal-300">زمان گوش دادن</p>
            <p className="text-lg sm:text-3xl font-black mt-1 truncate text-white">{totalTimeStr}</p>
          </div>
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3 sm:p-4">
            <p className="text-[9px] sm:text-[10px] uppercase tracking-[0.2em] font-black text-sky-300">تعداد پخش</p>
            <p className="text-lg sm:text-3xl font-black mt-1 text-white tabular-nums">{totalPlays}</p>
          </div>
          <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-3 sm:p-4">
            <p className="text-[9px] sm:text-[10px] uppercase tracking-[0.2em] font-black text-teal-400">نوحه‌ها</p>
            <p className="text-lg sm:text-3xl font-black mt-1 text-white tabular-nums">{totalTracks}</p>
          </div>
        </div>
      </div>

      <div className="px-4 sm:px-6 md:px-8 space-y-6 sm:space-y-8 mt-2">
        {/* Secondary stat cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
          <div className="bg-[#181818] p-3 sm:p-4 rounded-xl border border-white/5">
            <p className="text-[10px] uppercase tracking-[0.2em] font-black text-gray-500">محبوب‌ترین مداح</p>
            <p className="text-sm sm:text-base font-black text-purple-300 mt-1 truncate">{top20[0]?.artist || history[0]?.artist || '—'}</p>
          </div>
          <div className="bg-[#181818] p-3 sm:p-4 rounded-xl border border-white/5">
            <p className="text-[10px] uppercase tracking-[0.2em] font-black text-gray-500">تعداد مداحان شنیده شده</p>
            <p className="text-sm sm:text-base font-black text-amber-300 mt-1 tabular-nums">{uniqueArtists}</p>
          </div>
          <div className="bg-[#181818] p-3 sm:p-4 rounded-xl border border-white/5">
            <p className="text-[10px] uppercase tracking-[0.2em] font-black text-gray-500">میانگین پخش هر نوحه</p>
            <p className="text-sm sm:text-base font-black text-rose-300 mt-1 tabular-nums">{avgPlaysPerTrack}</p>
          </div>
          <div className="bg-[#181818] p-3 sm:p-4 rounded-xl border border-white/5">
            <p className="text-[10px] uppercase tracking-[0.2em] font-black text-gray-500">۷ روز گذشته</p>
            <p className="text-sm sm:text-base font-black text-teal-300 mt-1 tabular-nums">{last7Minutes.toLocaleString('fa-IR')} دقیقه</p>
            {peakDay ? <p className="text-[10px] text-gray-500 mt-0.5">اوج: {peakDay.date}</p> : null}
          </div>
        </div>

        {/* Charts — stacked on mobile */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 md:gap-8">
          <div className="bg-[#181818] p-3 sm:p-5 md:p-8 rounded-2xl border border-white/5">
            <div className="flex items-center justify-between mb-3 sm:mb-6 md:mb-8">
              <h3 className="text-sm sm:text-lg md:text-xl font-black flex items-center gap-2">
                <Clock size={16} className="text-[#14b8a6] sm:size-5" /> فعالیت روزانه
              </h3>
              <span className="text-[10px] sm:text-xs font-bold text-gray-500 uppercase">۷ روز</span>
            </div>
            <div className="h-48 sm:h-56 md:h-64 w-full -ml-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dailyData} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#333" vertical={false} />
                  <XAxis dataKey="date" stroke="#888" fontSize={10} tickLine={false} axisLine={false} />
                  <YAxis stroke="#888" fontSize={10} tickLine={false} axisLine={false} width={28} tickFormatter={(value) => `${value}m`} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#282828', border: 'none', borderRadius: '8px', fontSize: '12px' }}
                    itemStyle={{ color: '#14b8a6' }}
                  />
                  <Bar dataKey="minutes" fill="#14b8a6" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="bg-[#181818] p-3 sm:p-5 md:p-8 rounded-2xl border border-white/5">
            <div className="flex items-center justify-between mb-3 sm:mb-6 md:mb-8">
              <h3 className="text-sm sm:text-lg md:text-xl font-black flex items-center gap-2">
                <PieChartIcon size={16} className="text-blue-500 sm:size-5" /> برترین نوحه‌ها
              </h3>
              <span className="text-[10px] sm:text-xs font-bold text-gray-500 uppercase">پخش</span>
            </div>
            <div className="flex flex-col sm:flex-row items-center gap-3">
              <div className="h-40 sm:h-56 md:h-64 w-full sm:w-1/2">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={topSongsData} cx="50%" cy="50%" innerRadius={42} outerRadius={64} paddingAngle={5} dataKey="plays">
                      {topSongsData.map((_entry: any, index: number) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={{ backgroundColor: '#282828', border: 'none', borderRadius: '8px', fontSize: '12px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="w-full sm:w-1/2 space-y-1.5 sm:space-y-2">
                {topSongsData.length === 0 ? (
                  <p className="text-xs text-gray-500">هنوز داده‌ای وجود ندارد</p>
                ) : topSongsData.map((s: any, i: number) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                    <span className="text-[11px] sm:text-xs font-bold truncate flex-1">{s.name}</span>
                    <span className="text-[11px] sm:text-xs text-gray-500 tabular-nums">{s.plays}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Top 20 played tracks */}
        <div className="bg-[#181818] rounded-2xl border border-white/5 overflow-hidden">
          <div className="px-4 py-3 sm:p-6 border-b border-white/5 flex items-center justify-between">
            <h3 className="text-base sm:text-xl font-black">۲۰ نوحه برتر</h3>
            <span className="text-[10px] sm:text-xs uppercase font-bold text-gray-500 tracking-widest tabular-nums">
              {Math.min(20, history.length).toLocaleString('fa-IR')} از {history.length.toLocaleString('fa-IR')}
            </span>
          </div>

          {/* Mobile list */}
          <ul className="sm:hidden divide-y divide-white/5">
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
                    className="w-full flex items-center gap-3 px-3 py-3 text-right hover:bg-white/[0.04] active:bg-white/[0.07] transition-colors disabled:cursor-default"
                  >
                    <StatTrackCover entry={h} />
                    <div className="flex-1 min-w-0">
                      <p className="font-bold text-[14px] text-white truncate">{historyTrackTitle(h)}</p>
                      <p className="text-[11px] text-gray-500 truncate">{artistLabel}</p>
                    </div>
                    <div className="text-left shrink-0 flex items-center gap-2">
                      <div>
                        <p className="text-[13px] font-black text-[#14b8a6] tabular-nums">{h.playCount}×</p>
                        <p className="text-[10px] text-gray-500 tabular-nums">{formatDuration(Number(h.totalDuration || 0))}</p>
                      </div>
                      {playable ? <Play size={14} className="text-teal-400 shrink-0" /> : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="text-gray-500 text-[10px] uppercase font-black tracking-widest border-b border-white/5">
                  <th className="p-4 text-right">نوحه</th>
                  <th className="p-4">پخش</th>
                  <th className="p-4">مدت</th>
                  <th className="p-4 text-right">پخش سریع</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {top20.map((h: any, i: number) => {
                  const artistLabel =
                    Array.isArray(h.artists) && h.artists.length > 0 ? h.artists.join('، ') : h.artist || 'مداح ناشناس';
                  const playable = Boolean(onPlayTrack && (h.path || (h.songId && String(h.songId).includes('/'))));
                  return (
                    <tr
                      key={h.songId || h.path || i}
                      onClick={() => playable && onPlayTrack?.(h)}
                      className={`group hover:bg-white/5 transition-colors ${playable ? 'cursor-pointer' : ''}`}
                    >
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          <StatTrackCover entry={h} />
                          <div className="min-w-0">
                            <p className="font-bold text-sm text-white group-hover:text-teal-300 transition-colors truncate">
                              {historyTrackTitle(h)}
                            </p>
                            <p className="text-xs text-gray-500 truncate">{artistLabel}</p>
                          </div>
                        </div>
                      </td>
                      <td className="p-4 font-bold text-sm tabular-nums">{h.playCount}</td>
                      <td className="p-4 text-sm text-gray-400 tabular-nums">{formatDuration(Number(h.totalDuration || 0))}</td>
                      <td className="p-4 text-right">
                        {playable ? (
                          <span className="inline-flex items-center gap-1.5 text-teal-400 group-hover:text-teal-300 text-xs font-black">
                            <Play size={13} fill="currentColor" />
                            <span>پخش</span>
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1 text-gray-500 text-[10px] font-black uppercase">
                            <TrendingUp size={12} /> ثبت‌شده
                          </div>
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

