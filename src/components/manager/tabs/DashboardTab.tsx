import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Disc3, Music2, Play, RefreshCw, Sparkles, Trophy, Video } from 'lucide-react';
import { managerApi, type ManagerProfile, type ManagerStats } from '../lib/managerApi';

function StatCard({
  label,
  value,
  sub,
  icon,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: ReactNode;
  tone?: 'accent' | 'sky' | 'amber' | 'default';
}) {
  const toneCls =
    tone === 'accent'
      ? 'border-[var(--kh-accent)]/25 bg-[var(--kh-accent-soft)]/50 text-[var(--kh-accent)]'
      : tone === 'sky'
        ? 'border-sky-500/20 bg-sky-500/10 text-sky-300'
        : tone === 'amber'
          ? 'border-amber-500/20 bg-amber-500/10 text-amber-300'
          : 'border-[var(--kh-border-subtle)] bg-white/[0.04] text-[var(--kh-text-secondary)]';

  return (
    <div className="rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/70 p-4 sm:p-5 transition-colors hover:border-[var(--kh-border-default)]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--kh-text-muted)]">{label}</div>
          <div className="mt-2 text-2xl sm:text-3xl font-black text-[var(--kh-text-primary)] tabular-nums">
            {typeof value === 'number' ? value.toLocaleString('fa-IR') : value}
          </div>
          {sub ? <div className="mt-1 text-[11px] text-[var(--kh-text-muted)] truncate">{sub}</div> : null}
        </div>
        <div className={`h-10 w-10 rounded-xl border flex items-center justify-center shrink-0 ${toneCls}`}>
          {icon}
        </div>
      </div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="h-36 rounded-2xl bg-white/[0.05] border border-white/[0.06]" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-2xl bg-white/[0.05] border border-white/[0.06]" />
        ))}
      </div>
      <div className="h-24 rounded-2xl bg-white/[0.05] border border-white/[0.06]" />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-16 rounded-xl bg-white/[0.04]" />
        ))}
      </div>
    </div>
  );
}

export default function DashboardTab({ artistUsername }: { artistUsername: string }) {
  const [stats, setStats] = useState<ManagerStats | null>(null);
  const [profile, setProfile] = useState<ManagerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [s, p] = await Promise.all([managerApi.getStats(), managerApi.getProfile()]);
      setStats(s);
      setProfile(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'دریافت اطلاعات داشبورد ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [artistUsername, load]);

  if (loading) return <DashboardSkeleton />;

  if (error) {
    return (
      <div className="rounded-2xl border border-red-500/25 bg-red-500/10 p-8 text-center space-y-3">
        <p className="text-sm font-semibold text-red-200">{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-xl border border-red-400/30 bg-red-500/20 px-4 py-2 text-xs font-bold text-red-100 hover:bg-red-500/30 transition-colors cursor-pointer"
        >
          <RefreshCw size={14} />
          تلاش مجدد
        </button>
      </div>
    );
  }

  const displayName = profile?.stageName || profile?.displayName || artistUsername;
  const totalPlays = Number(stats?.totalPlays ?? 0);
  const totalTracks = Number(stats?.totalTracks ?? 0);
  const avgPlays = totalTracks > 0 ? Math.round(totalPlays / totalTracks) : 0;

  return (
    <div className="space-y-6">
      {/* Artist Hero Card */}
      <section className="relative overflow-hidden rounded-3xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] shadow-xl">
        <div className="relative h-28 sm:h-36 bg-gradient-to-bl from-teal-900/50 via-[#101c1a] to-[var(--kh-bg-canvas)]">
          {profile?.bannerUrl ? (
            <img src={profile.bannerUrl} alt={displayName} className="w-full h-full object-cover" />
          ) : null}
          <div className="absolute inset-0 bg-gradient-to-t from-[var(--kh-bg-elevated)] via-black/30 to-transparent" />
          <button
            type="button"
            onClick={() => void load()}
            title="بروزرسانی آمار"
            className="absolute top-3 left-3 inline-flex h-9 w-9 items-center justify-center rounded-xl bg-black/45 backdrop-blur-md border border-white/10 text-white/80 hover:text-white hover:bg-black/65 transition-colors cursor-pointer"
          >
            <RefreshCw size={15} />
          </button>
        </div>

        <div className="px-5 pb-5 -mt-9 relative flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="flex items-end gap-4 min-w-0">
            <div className="h-20 w-20 rounded-2xl bg-[var(--kh-accent-soft)] border-4 border-[var(--kh-bg-elevated)] shadow-2xl overflow-hidden shrink-0 flex items-center justify-center">
              {profile?.profilePic ? (
                <img src={profile.profilePic} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-[var(--kh-accent)] text-2xl font-black">
                  {displayName[0]?.toUpperCase() || 'خ'}
                </span>
              )}
            </div>
            <div className="min-w-0 pb-0.5">
              <div className="text-lg sm:text-xl font-black text-[var(--kh-text-primary)] truncate">
                {displayName}
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-0.5">
                <span className="text-xs font-mono text-[var(--kh-accent)] kh-ltr">@{artistUsername}</span>
                {profile?.headline ? (
                  <span className="text-xs text-[var(--kh-text-muted)] truncate">· {profile.headline}</span>
                ) : null}
              </div>
            </div>
          </div>
          <div className="inline-flex items-center gap-2 self-start sm:self-end rounded-xl bg-white/[0.04] border border-[var(--kh-border-subtle)] px-3 py-1.5 text-[11px] font-semibold text-[var(--kh-text-secondary)]">
            <Sparkles size={13} className="text-[var(--kh-accent)]" />
            <span>میانگین {avgPlays.toLocaleString('fa-IR')} پخش به ازای هر نوا</span>
          </div>
        </div>
      </section>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          label="تعداد نواها"
          value={totalTracks}
          sub="آثار منتشرشده"
          icon={<Music2 size={18} />}
          tone="accent"
        />
        <StatCard
          label="تعداد آلبوم‌ها"
          value={stats?.totalAlbums ?? 0}
          sub="مجموعه‌ها و آلبوم‌ها"
          icon={<Disc3 size={18} />}
          tone="sky"
        />
        <StatCard
          label="مجموع پخش‌ها"
          value={totalPlays}
          sub="در کل پلتفرم"
          icon={<Play size={18} />}
          tone="amber"
        />
        <StatCard
          label="نمایه‌ها"
          value={stats?.totalNamayehs ?? 0}
          sub="ویدیوهای کوتاه"
          icon={<Video size={18} />}
          tone="default"
        />
      </div>

      {/* Top Track Highlight */}
      {stats?.topTrack ? (
        <section className="rounded-2xl border border-[var(--kh-accent)]/25 bg-gradient-to-l from-[var(--kh-accent-soft)]/70 via-[var(--kh-bg-elevated)] to-[var(--kh-bg-elevated)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="h-11 w-11 rounded-2xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center text-amber-300 shrink-0">
              <Trophy size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-bold text-[var(--kh-accent)]">پرطرفدارترین نوای شما</div>
              <div className="text-sm sm:text-base font-black text-[var(--kh-text-primary)] truncate mt-0.5">
                {String(stats.topTrack.title || stats.topTrack.name || '—')}
              </div>
              {(stats.topTrack as Record<string, unknown>).album ? (
                <div className="text-xs text-[var(--kh-text-muted)] truncate mt-0.5">
                  آلبوم: {String((stats.topTrack as Record<string, unknown>).album)}
                </div>
              ) : null}
            </div>
          </div>
          <div className="self-start sm:self-center rounded-xl bg-black/30 border border-white/[0.08] px-4 py-2 text-sm font-black text-[var(--kh-accent)] tabular-nums shrink-0">
            {Number((stats.topTrack as Record<string, unknown>).plays ?? 0).toLocaleString('fa-IR')} پخش
          </div>
        </section>
      ) : null}

      {/* Recent Uploads */}
      <section className="rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/60 p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-black text-[var(--kh-text-primary)]">آخرین آثار بارگذاری‌شده</h3>
          <span className="text-[11px] text-[var(--kh-text-muted)] tabular-nums">
            {(stats?.recentUploads?.length ?? 0).toLocaleString('fa-IR')} مورد
          </span>
        </div>

        {!stats?.recentUploads?.length ? (
          <div className="py-10 text-center text-xs text-[var(--kh-text-muted)]">
            هنوز اثری بارگذاری نشده است. از تب «نواها» اولین اثر را اضافه کنید.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {stats.recentUploads.map((t) => (
              <div
                key={t.path}
                className="flex items-center gap-3 rounded-xl border border-[var(--kh-border-subtle)] bg-white/[0.025] hover:bg-white/[0.05] px-3.5 py-2.5 transition-colors"
              >
                <div className="w-11 h-11 rounded-xl bg-[var(--kh-accent-soft)] border border-[var(--kh-accent)]/20 flex items-center justify-center shrink-0 overflow-hidden">
                  {t.hasCover ? (
                    <img
                      src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                      alt=""
                      className="w-full h-full object-cover"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <Music2 size={16} className="text-[var(--kh-accent)]" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-[var(--kh-text-primary)] truncate">
                    {t.title || t.name}
                  </div>
                  <div className="text-[11px] text-[var(--kh-text-muted)] truncate mt-0.5 tabular-nums">
                    {[t.album || 'تک‌آهنگ', t.plays ? `${Number(t.plays).toLocaleString('fa-IR')} پخش` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
