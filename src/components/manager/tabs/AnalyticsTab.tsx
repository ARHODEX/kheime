import { useEffect, useMemo, useState } from 'react';
import { managerApi, type AnalyticsData, type AnalyticsTrack } from '../lib/managerApi';

// ── Icons ─────────────────────────────────────────────────────
function IconRefresh() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>
    </svg>
  );
}
function IconCrown() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-yellow-400">
      <path d="M3 17l2.5-7L9 13l3-8 3 8 3.5-3L21 17H3z"/>
    </svg>
  );
}
function IconMusic() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" className="text-teal-400/60">
      <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
    </svg>
  );
}

// ── Skeleton ──────────────────────────────────────────────────
function Skeleton({ className }: { className?: string }) {
  return <div className={`bg-white/8 rounded-lg animate-pulse ${className ?? ''}`} />;
}
function LoadingSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">{[0,1,2,3,4,5].map((i) => <Skeleton key={i} className="h-16" />)}</div>
      <Skeleton className="h-10" />
      <Skeleton className="h-44" />
      <div className="grid grid-cols-2 gap-3"><Skeleton className="h-36" /><Skeleton className="h-36" /></div>
      <Skeleton className="h-48" />
    </div>
  );
}

// ── Reusable mini bar chart ───────────────────────────────────
type BarItem = { label: string; value: number; sublabel?: string };
function MiniBarChart({
  items, height = 72, color = '#00d4aa', labelEvery = 1,
}: {
  items: BarItem[]; height?: number; color?: string; labelEvery?: number;
}) {
  const [active, setActive] = useState<number | null>(null);
  const maxVal = useMemo(() => Math.max(...items.map((d) => d.value), 1), [items]);
  const activeItem = active !== null ? items[active] : null;
  return (
    <div>
      {activeItem ? (
        <div className="mb-2 text-xs bg-white/4 border border-teal-500/20 rounded-xl px-3 py-1.5 flex items-center gap-3">
          <span className="text-teal-400 font-black">{activeItem.value.toLocaleString('fa-IR')}</span>
          <span className="text-gray-400">{activeItem.label}</span>
          {activeItem.sublabel && <span className="text-gray-600">{activeItem.sublabel}</span>}
        </div>
      ) : (
        <div className="mb-2 h-[28px]" />
      )}
      <div className="flex items-end gap-[2px]" style={{ height }}>
        {items.map((item, i) => (
          <div
            key={i}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            onClick={() => setActive(active === i ? null : i)}
            style={{
              flex: 1,
              height: `${(item.value / maxVal) * 100}%`,
              background: active === i ? '#2dd4bf' : color,
              borderRadius: '2px 2px 0 0',
              minHeight: item.value > 0 ? 2 : 0,
              cursor: 'pointer',
              opacity: active !== null && active !== i ? 0.3 : 1,
              transition: 'height 0.2s, opacity 0.15s, background 0.1s',
            }}
          />
        ))}
      </div>
      <div className="flex mt-0.5" style={{ gap: 2 }}>
        {items.map((item, i) => (
          <div key={i} style={{ flex: 1 }} className="text-center overflow-hidden">
            {i % labelEvery === 0 && (
              <span className="text-[8px] text-gray-600 whitespace-nowrap">{item.label}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Summary card ──────────────────────────────────────────────
function SummaryCard({ label, value, sub, accent = true }: { label: string; value: number | string; sub?: string; accent?: boolean }) {
  return (
    <div className="bg-white/5 border border-white/8 rounded-2xl p-3 flex flex-col gap-0.5">
      <div className={`text-xl font-black ${accent ? 'text-teal-400' : 'text-white'}`}>
        {typeof value === 'number' ? value.toLocaleString('fa-IR') : value}
      </div>
      <div className="text-[10px] font-semibold text-gray-400 leading-tight">{label}</div>
      {sub && <div className="text-[9px] text-gray-600">{sub}</div>}
    </div>
  );
}

// ── Play trend chart ──────────────────────────────────────────
function TrendChart({
  trend, range, onRangeChange,
}: {
  trend: { date: string; plays: number; tracks: string[] }[];
  range: 7 | 30 | 90;
  onRangeChange: (r: 7 | 30 | 90) => void;
}) {
  const [active, setActive] = useState<number | null>(null);
  const maxPlays = useMemo(() => Math.max(...trend.map((d) => d.plays), 1), [trend]);
  const activeDay = active !== null ? trend[active] : null;
  const labelEvery = range === 7 ? 1 : range === 30 ? 5 : 15;

  return (
    <div className="bg-white/5 border border-white/8 rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="text-sm font-black text-gray-300">روند پخش روزانه</div>
        <div className="flex gap-1">
          {([7, 30, 90] as const).map((r) => (
            <button
              key={r}
              onClick={() => onRangeChange(r)}
              className={`text-[10px] px-2 py-0.5 rounded-full border transition-colors ${
                range === r
                  ? 'bg-teal-500/20 text-teal-400 border-teal-500/30'
                  : 'text-gray-500 border-white/10 hover:text-gray-300'
              }`}
            >
              {r === 7 ? '۷ روز' : r === 30 ? '۳۰ روز' : '۹۰ روز'}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-[28px] mb-2">
        {activeDay ? (
          <div className="bg-white/4 border border-teal-500/20 rounded-xl px-3 py-1.5 text-xs space-y-1">
            <div className="flex items-center gap-3">
              <span className="text-teal-400 font-black">{activeDay.plays.toLocaleString('fa-IR')} پخش</span>
              <span className="text-gray-500">{activeDay.date}</span>
            </div>
            {activeDay.tracks.length > 0 && (
              <div className="pt-0.5 border-t border-white/8 space-y-0.5">
                {activeDay.tracks.slice(0, 5).map((t, i) => (
                  <div key={i} className="text-gray-400 truncate">· {t}</div>
                ))}
                {activeDay.tracks.length > 5 && (
                  <div className="text-gray-600">و {(activeDay.tracks.length - 5).toLocaleString('fa-IR')} نوا دیگر…</div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="text-[10px] text-gray-600 pt-1">روی ستون‌ها هاور کنید یا لمس کنید</div>
        )}
      </div>

      <div className="flex items-end gap-[2px]" style={{ height: 80 }}>
        {trend.map((day, i) => (
          <div
            key={day.date}
            onMouseEnter={() => setActive(i)}
            onMouseLeave={() => setActive(null)}
            onClick={() => setActive(active === i ? null : i)}
            style={{
              flex: 1,
              height: `${(day.plays / maxPlays) * 100}%`,
              background: active === i ? '#2dd4bf' : '#00d4aa',
              borderRadius: '2px 2px 0 0',
              minHeight: day.plays > 0 ? 2 : 0,
              cursor: 'pointer',
              opacity: active !== null && active !== i ? 0.3 : 1,
              transition: 'height 0.2s, opacity 0.15s, background 0.1s',
            }}
          />
        ))}
      </div>
      <div className="flex mt-0.5" style={{ gap: 2 }}>
        {trend.map((day, i) => (
          <div key={day.date} style={{ flex: 1 }} className="text-center">
            {i % labelEvery === 0 && (
              <span className="text-[8px] text-gray-600 whitespace-nowrap">{day.date.slice(5)}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Top 10 tracks table ───────────────────────────────────────
type TopSortKey = 'playCount' | 'likeCount' | 'uniqueListeners' | 'title';
function TopTracksTable({ tracks }: { tracks: AnalyticsTrack[] }) {
  const [sort, setSort] = useState<TopSortKey>('playCount');
  const sorted = useMemo(() => {
    return [...tracks].sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title, 'fa');
      return b[sort] - a[sort];
    });
  }, [tracks, sort]);
  const SortBtn = ({ k, label }: { k: TopSortKey; label: string }) => (
    <button onClick={() => setSort(k)} className={`text-xs px-2 py-0.5 rounded-full border transition-colors ${sort === k ? 'bg-teal-500/20 text-teal-400 border-teal-500/30' : 'text-gray-500 border-white/10 hover:text-gray-300'}`}>{label}</button>
  );
  return (
    <div className="bg-white/5 border border-white/8 rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="text-sm font-black text-gray-300">۱۰ نوای برتر</div>
        <div className="flex gap-1 flex-wrap">
          <SortBtn k="playCount" label="پخش" />
          <SortBtn k="uniqueListeners" label="شنوندگان" />
          <SortBtn k="likeCount" label="لایک" />
          <SortBtn k="title" label="نام" />
        </div>
      </div>
      <div className="space-y-1">
        {sorted.map((t, i) => {
          const engRate = t.playCount > 0 ? ((t.likeCount / t.playCount) * 100).toFixed(1) : null;
          return (
            <div key={t.path} className="flex items-center gap-2 py-2 border-b border-white/5 last:border-0">
              <div className="w-5 text-center shrink-0">
                {i === 0 ? <IconCrown /> : <span className="text-xs text-gray-600">{i + 1}</span>}
              </div>
              <div className="w-8 h-8 rounded-lg bg-black/40 border border-white/8 overflow-hidden shrink-0 flex items-center justify-center">
                {t.coverUrl ? <img src={t.coverUrl} alt="" className="w-full h-full object-cover" /> : <IconMusic />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-white truncate">{t.title || t.path.split('/').pop()}</div>
                {t.album && <div className="text-[10px] text-gray-500 truncate">{t.album}</div>}
              </div>
                  <div className="flex flex-col items-end gap-0.5 shrink-0 text-right">
                    <span className="text-xs text-teal-400 font-bold">{t.playCount.toLocaleString('fa-IR')} پخش</span>
                    <span className="text-[10px] text-blue-400/70">{t.uniqueListeners.toLocaleString('fa-IR')} شنونده</span>
                    {t.playsByDevice ? (
                      <span className="text-[9px] text-gray-500">
                        وب {t.playsByDevice.web} · iOS {t.playsByDevice.ios} · اند {t.playsByDevice.android}
                      </span>
                    ) : null}
                    {engRate && <span className="text-[9px] text-pink-400/60">{engRate}٪ تعامل</span>}
                  </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Albums table ──────────────────────────────────────────────
function AlbumsTable({ albums }: { albums: AnalyticsData['albums'] }) {
  if (!albums.length) return null;
  const maxPlays = Math.max(...albums.map((a) => a.totalPlays), 1);
  return (
    <div className="bg-white/5 border border-white/8 rounded-2xl p-4">
      <div className="text-sm font-black text-gray-300 mb-3">عملکرد آلبوم‌ها</div>
      <div className="space-y-2">
        {albums.map((a) => (
          <div key={a.name} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-white font-semibold truncate flex-1">{a.name} <span className="text-gray-600 font-normal">({a.trackCount} نوا)</span></span>
              <div className="flex gap-3 shrink-0 mr-2">
                <span className="text-teal-400 font-bold">{a.totalPlays.toLocaleString('fa-IR')}</span>
                {a.totalLikes > 0 && <span className="text-pink-400/70">{a.totalLikes.toLocaleString('fa-IR')} ♥</span>}
              </div>
            </div>
            <div className="h-1 bg-white/8 rounded-full overflow-hidden">
              <div className="h-full bg-teal-500 rounded-full transition-all" style={{ width: `${(a.totalPlays / maxPlays) * 100}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Namayeh table ─────────────────────────────────────────────
function NamayehTable({ namayehs }: { namayehs: AnalyticsData['namayehs'] }) {
  if (!namayehs.length) return null;
  return (
    <div className="bg-white/5 border border-white/8 rounded-2xl p-4">
      <div className="text-sm font-black text-gray-300 mb-3">عملکرد نمایه‌ها</div>
      <div className="space-y-1">
        {namayehs.map((n) => (
          <div key={n.id} className="flex items-center gap-3 py-2 border-b border-white/5 last:border-0">
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold text-white truncate">{n.title}</div>
            </div>
            <div className="flex gap-3 shrink-0 text-[10px]">
              <span className="text-gray-400">{n.viewCount.toLocaleString('fa-IR')} بازدید</span>
              <span className="text-pink-400/70">{n.likeCount.toLocaleString('fa-IR')} ♥</span>
              <span className="text-blue-400/60">{n.saveCount.toLocaleString('fa-IR')} ذخیره</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Catalog quality ───────────────────────────────────────────
function CatalogQuality({ summary }: { summary: AnalyticsData['summary'] }) {
  const { totalTracks, tracksWithCovers, tracksWithLyrics } = summary;
  if (totalTracks === 0) return null;
  const coverPct = Math.round((tracksWithCovers / totalTracks) * 100);
  const lyricsPct = Math.round((tracksWithLyrics / totalTracks) * 100);
  const Bar = ({ pct, color }: { pct: number; color: string }) => (
    <div className="h-1.5 bg-white/8 rounded-full overflow-hidden">
      <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
  return (
    <div className="bg-white/5 border border-white/8 rounded-2xl p-4 space-y-3">
      <div className="text-sm font-black text-gray-300">کیفیت کاتالوگ</div>
      <div className="space-y-2">
        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="text-gray-400">کاور تصویری</span>
            <span className="text-teal-400 font-bold">{tracksWithCovers.toLocaleString('fa-IR')} / {totalTracks.toLocaleString('fa-IR')} ({coverPct}٪)</span>
          </div>
          <Bar pct={coverPct} color="#00d4aa" />
        </div>
        <div>
          <div className="flex justify-between text-xs mb-1">
            <span className="text-gray-400">متن شعر (لیریکس)</span>
            <span className="text-purple-400 font-bold">{tracksWithLyrics.toLocaleString('fa-IR')} / {totalTracks.toLocaleString('fa-IR')} ({lyricsPct}٪)</span>
          </div>
          <Bar pct={lyricsPct} color="#a78bfa" />
        </div>
      </div>
      {(coverPct < 100 || lyricsPct < 100) && (
        <div className="text-[10px] text-gray-600 border-t border-white/6 pt-2">
          {totalTracks - tracksWithCovers > 0 && <span className="block">· {(totalTracks - tracksWithCovers).toLocaleString('fa-IR')} نوا بدون کاور</span>}
          {totalTracks - tracksWithLyrics > 0 && <span className="block">· {(totalTracks - tracksWithLyrics).toLocaleString('fa-IR')} نوا بدون متن شعر</span>}
        </div>
      )}
    </div>
  );
}

// ── All tracks (paginated + search + sort) ────────────────────
const PAGE_SIZE = 20;
type AllSortKey = 'playCount' | 'likeCount' | 'uniqueListeners' | 'createdDate' | 'title';

function AllTracksSection({ tracks }: { tracks: AnalyticsTrack[] }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<AllSortKey>('playCount');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q ? tracks.filter((t) => t.title.toLowerCase().includes(q) || t.album.toLowerCase().includes(q)) : tracks;
    return [...base].sort((a, b) => {
      if (sort === 'title') return a.title.localeCompare(b.title, 'fa');
      if (sort === 'createdDate') return (b.createdDate ?? 0) - (a.createdDate ?? 0);
      return b[sort] - a[sort];
    });
  }, [tracks, query, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page$ = Math.min(page, totalPages);
  const visible = filtered.slice((page$ - 1) * PAGE_SIZE, page$ * PAGE_SIZE);
  useEffect(() => { setPage(1); }, [query, sort]);

  const SortBtn = ({ k, label }: { k: AllSortKey; label: string }) => (
    <button onClick={() => setSort(k)} className={`text-[10px] px-1.5 py-0.5 rounded-full border transition-colors ${sort === k ? 'bg-teal-500/20 text-teal-400 border-teal-500/30' : 'text-gray-600 border-white/8 hover:text-gray-400'}`}>{label}</button>
  );

  return (
    <div className="bg-white/5 border border-white/8 rounded-2xl p-4">
      <div className="text-sm font-black text-gray-300 mb-3">همه نواها ({tracks.length.toLocaleString('fa-IR')})</div>
      <div className="flex flex-wrap gap-2 mb-3">
        <input
          type="text" value={query} onChange={(e) => setQuery(e.target.value)}
          placeholder="جستجو…"
          className="flex-1 min-w-28 bg-black/30 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white placeholder:text-gray-600 outline-none focus:border-teal-500/40"
          dir="rtl"
        />
        <div className="flex gap-1 flex-wrap">
          <SortBtn k="playCount" label="پخش" />
          <SortBtn k="uniqueListeners" label="شنوندگان" />
          <SortBtn k="likeCount" label="لایک" />
          <SortBtn k="createdDate" label="تاریخ" />
          <SortBtn k="title" label="نام" />
        </div>
      </div>

      <div className="space-y-0.5">
        {visible.map((t) => {
          const engRate = t.playCount > 0 && t.likeCount > 0
            ? ((t.likeCount / t.playCount) * 100).toFixed(1) : null;
          return (
            <div key={t.path} className="flex items-center gap-2 py-1.5 border-b border-white/4 last:border-0">
              <div className="w-7 h-7 rounded-md bg-black/40 border border-white/8 overflow-hidden shrink-0 flex items-center justify-center">
                {t.coverUrl ? <img src={t.coverUrl} alt="" className="w-full h-full object-cover" /> : <IconMusic />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-xs text-white truncate">{t.title || t.path.split('/').pop()}</div>
                {t.album && <div className="text-[9px] text-gray-600 truncate">{t.album}</div>}
              </div>
              <div className="flex flex-col items-end gap-0.5 shrink-0 text-[10px]">
                <span className="text-teal-400/80">{t.playCount.toLocaleString('fa-IR')} پخش</span>
                <span className="text-blue-400/60">{t.uniqueListeners.toLocaleString('fa-IR')} شنونده</span>
                {engRate && <span className="text-pink-400/50">{engRate}٪</span>}
              </div>
            </div>
          );
        })}
        {visible.length === 0 && <div className="text-center text-xs text-gray-600 py-6">نتیجه‌ای یافت نشد</div>}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-3 pt-3 border-t border-white/6">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page$ === 1} className="text-xs text-gray-400 hover:text-white disabled:opacity-30 px-2 py-1 rounded-lg hover:bg-white/6 transition-colors">قبلی</button>
          <span className="text-[10px] text-gray-500">صفحه {page$.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')}</span>
          <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page$ === totalPages} className="text-xs text-gray-400 hover:text-white disabled:opacity-30 px-2 py-1 rounded-lg hover:bg-white/6 transition-colors">بعدی</button>
        </div>
      )}
    </div>
  );
}

// ── Main tab ──────────────────────────────────────────────────
export default function AnalyticsTab({ artistUsername }: { artistUsername: string }) {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [range, setRange] = useState<7 | 30 | 90>(30);
  const [device, setDevice] = useState<'all' | 'web' | 'ios' | 'android' | 'unknown'>('all');

  const load = async (r: 7 | 30 | 90 = range, bust = false, d = device) => {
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

  useEffect(() => { void load(range, false, device); }, [artistUsername, range, device]);

  const handleRangeChange = (r: 7 | 30 | 90) => {
    setRange(r);
  };

  if (loading) return <LoadingSkeleton />;

  if (error || !data) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-4 text-center">
        <div className="text-sm text-gray-400">خطا در بارگذاری آمار</div>
        <button onClick={() => void load(range, true)} className="text-xs px-4 py-2 rounded-xl bg-teal-500/15 text-teal-400 border border-teal-500/25 hover:bg-teal-500/25 transition-colors">
          دوباره تلاش کنید
        </button>
      </div>
    );
  }

  const { summary, topTracks, allTracks, playTrend, weeklyTrend, hourlyDist, dayOfWeekDist, peakDay, albums, namayehs } = data;
  const pd = summary.playsByDevice || { web: 0, ios: 0, android: 0, unknown: 0 };

  const hourlyItems = hourlyDist.map((h) => ({ label: `${h.hour}`, value: h.plays }));
  const dowItems = dayOfWeekDist.map((d) => ({ label: d.label.slice(0, 3), value: d.plays, sublabel: d.label }));
  const weeklyItems = weeklyTrend.map((w) => ({ label: w.label, value: w.plays }));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex gap-1 flex-wrap">
          {([
            ['all', 'همه'],
            ['web', 'وب'],
            ['ios', 'iOS'],
            ['android', 'اندروید'],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setDevice(id)}
              className={`text-[10px] px-2 py-0.5 rounded-full border transition-colors ${
                device === id
                  ? 'bg-teal-500/20 text-teal-400 border-teal-500/30'
                  : 'text-gray-500 border-white/10 hover:text-gray-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          onClick={() => void load(range, true)}
          className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-xl text-gray-400 hover:text-teal-400 hover:bg-teal-500/10 border border-white/8 transition-colors"
        >
          <IconRefresh />
          بازخوانی
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <SummaryCard label="مجموع پخش" value={summary.totalPlays} />
        <SummaryCard label="شنوندگان یکتا" value={summary.uniqueListeners} />
        <SummaryCard label="دنبال‌کنندگان" value={summary.followerCount} />
        <SummaryCard label="مجموع لایک" value={summary.totalLikes} />
        <SummaryCard label="تعداد نواها" value={summary.totalTracks} accent={false} />
        <SummaryCard label="نمایه‌ها" value={summary.totalNamayehs} sub={`${summary.totalNamayehViews.toLocaleString('fa-IR')} بازدید`} accent={false} />
      </div>

      <div className="grid grid-cols-4 gap-2">
        <SummaryCard label="پخش وب" value={pd.web} accent={false} />
        <SummaryCard label="پخش iOS" value={pd.ios} accent={false} />
        <SummaryCard label="پخش اندروید" value={pd.android} accent={false} />
        <SummaryCard label="پخش نامشخص" value={pd.unknown} accent={false} />
      </div>

      {peakDay && peakDay.plays > 0 && (
        <div className="bg-yellow-500/8 border border-yellow-500/20 rounded-xl px-4 py-2 flex items-center gap-3 text-xs">
          <span className="text-yellow-400">🏆</span>
          <span className="text-gray-300">بهترین روز:</span>
          <span className="text-yellow-400 font-black">{peakDay.plays.toLocaleString('fa-IR')} پخش</span>
          <span className="text-gray-500">{peakDay.date}</span>
        </div>
      )}

      {playTrend.length > 0 && (
        <TrendChart trend={playTrend} range={range} onRangeChange={handleRangeChange} />
      )}

      {weeklyTrend.some((w) => w.plays > 0) && (
        <div className="bg-white/5 border border-white/8 rounded-2xl p-4">
          <div className="text-sm font-black text-gray-300 mb-3">روند هفتگی — ۱۲ هفته اخیر</div>
          <MiniBarChart items={weeklyItems} height={64} color="#6366f1" labelEvery={3} />
        </div>
      )}

      {(hourlyDist.some((h) => h.plays > 0) || dayOfWeekDist.some((d) => d.plays > 0)) && (
        <div className="grid grid-cols-2 gap-3">
          {hourlyDist.some((h) => h.plays > 0) && (
            <div className="bg-white/5 border border-white/8 rounded-2xl p-3">
              <div className="text-xs font-black text-gray-300 mb-2">توزیع ساعتی</div>
              <MiniBarChart items={hourlyItems} height={56} color="#f59e0b" labelEvery={6} />
            </div>
          )}
          {dayOfWeekDist.some((d) => d.plays > 0) && (
            <div className="bg-white/5 border border-white/8 rounded-2xl p-3">
              <div className="text-xs font-black text-gray-300 mb-2">توزیع روزهفته</div>
              <MiniBarChart items={dowItems} height={56} color="#ec4899" labelEvery={1} />
            </div>
          )}
        </div>
      )}

      {topTracks.length > 0 && <TopTracksTable tracks={topTracks} />}
      <AlbumsTable albums={albums} />
      <NamayehTable namayehs={namayehs} />
      {summary.totalTracks > 0 && <CatalogQuality summary={summary} />}
      {allTracks.length > 0 && <AllTracksSection tracks={allTracks} />}
    </div>
  );
}
