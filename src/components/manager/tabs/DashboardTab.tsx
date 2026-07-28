import { useEffect, useState } from 'react';
import { managerApi, type ManagerStats, type ManagerProfile } from '../lib/managerApi';

function StatCard({ label, value, sub, accent }: { label: string; value: string | number; sub?: string; accent?: boolean }) {
  return (
    <div className="bg-white/5 border border-white/8 rounded-2xl p-4">
      <div className={`text-2xl font-black ${accent ? 'text-teal-400' : 'text-white'}`}>
        {typeof value === 'number' ? value.toLocaleString('fa-IR') : value}
      </div>
      <div className="text-xs font-semibold text-gray-400 mt-0.5">{label}</div>
      {sub && <div className="text-xs text-gray-500 mt-0.5">{sub}</div>}
    </div>
  );
}

export default function DashboardTab({ artistUsername }: { artistUsername: string }) {
  const [stats, setStats] = useState<ManagerStats | null>(null);
  const [profile, setProfile] = useState<ManagerProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [s, p] = await Promise.all([managerApi.getStats(), managerApi.getProfile()]);
        setStats(s);
        setProfile(p);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [artistUsername]);

  if (loading) return <div className="text-center text-gray-400 py-16 text-sm">در حال بارگذاری...</div>;

  return (
    <div className="space-y-5">
      {/* Banner */}
      {profile?.bannerUrl && (
        <div className="w-full h-28 rounded-2xl overflow-hidden relative bg-[#1a1a1a]">
          <img src={profile.bannerUrl} alt="banner" className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
        </div>
      )}

      {/* Identity */}
      <div className="flex items-center gap-4">
        <div className="w-14 h-14 rounded-full bg-teal-500/20 border border-teal-500/30 overflow-hidden shrink-0 flex items-center justify-center">
          {profile?.profilePic
            ? <img src={profile.profilePic} alt="" className="w-full h-full object-cover" />
            : <span className="text-teal-400 text-xl font-black">{(profile?.stageName || profile?.displayName || artistUsername)[0]?.toUpperCase()}</span>
          }
        </div>
        <div>
          <div className="text-lg font-black text-white">{profile?.stageName || profile?.displayName || artistUsername}</div>
          <div className="text-sm text-teal-400 font-mono">@{artistUsername}</div>
        </div>
      </div>

      {/* Stats grid — 2×3 */}
      <div className="grid grid-cols-2 gap-3">
        <StatCard label="تعداد نواها" value={stats?.totalTracks ?? 0} accent />
        <StatCard label="تعداد آلبوم‌ها" value={stats?.totalAlbums ?? 0} accent />
        <StatCard label="کل پخش‌ها" value={stats?.totalPlays ?? 0} />
        <StatCard label="نمایه‌ها" value={stats?.totalNamayehs ?? 0} />
      </div>

      {/* Top track highlight */}
      {stats?.topTrack && (
        <div className="bg-teal-500/8 border border-teal-500/20 rounded-2xl px-4 py-3 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-teal-500/20 flex items-center justify-center shrink-0">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-yellow-400">
              <path d="M3 17l2.5-7L9 13l3-8 3 8 3.5-3L21 17H3z"/>
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-xs text-gray-400 mb-0.5">پرطرفدارترین نوا</div>
            <div className="text-sm font-black text-white truncate">
              {String(stats.topTrack.title || stats.topTrack.name || '—')}
            </div>
            {(stats.topTrack as Record<string, unknown>).album && (
              <div className="text-xs text-gray-500 truncate">{String((stats.topTrack as Record<string, unknown>).album)}</div>
            )}
          </div>
          <div className="text-teal-400 font-black text-sm shrink-0">
            {Number((stats.topTrack as Record<string, unknown>).plays ?? 0).toLocaleString('fa-IR')} پخش
          </div>
        </div>
      )}

      {/* Recent uploads */}
      {stats && stats.recentUploads.length > 0 && (
        <div>
          <h3 className="text-sm font-black text-gray-400 mb-2">آخرین آپلودها</h3>
          <div className="space-y-1.5">
            {stats.recentUploads.map((t) => (
              <div key={t.path} className="flex items-center gap-3 bg-white/4 border border-white/6 rounded-xl px-4 py-2.5">
                <div className="w-8 h-8 rounded-lg bg-teal-500/10 border border-teal-500/20 flex items-center justify-center shrink-0 overflow-hidden">
                  {t.hasCover
                    ? <img src={`/api/cover?file=${encodeURIComponent(t.path)}`} alt="" className="w-full h-full object-cover" />
                    : <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-teal-400">
                        <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
                      </svg>
                  }
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{t.title || t.name}</div>
                  <div className="text-xs text-gray-500 truncate">
                    {[t.album, t.plays ? `${Number(t.plays).toLocaleString('fa-IR')} پخش` : null].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
