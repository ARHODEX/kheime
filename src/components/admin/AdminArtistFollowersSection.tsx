import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Loader2, RefreshCw, Search, Users } from 'lucide-react';
import { UserAvatar } from '../../features/khime/components/UserAvatar';

type FollowerRow = {
  username: string;
  displayName: string;
  profilePic: string | null;
  profileColor?: string | null;
  isArtist?: boolean;
  isEitaa?: boolean;
  transitionalFromEitaa?: boolean;
  lastSeenAt?: number | null;
  createdAt?: number | null;
  playlistsCount: number;
  favoritesCount: number;
  totalPlays: number;
};

function fmtNum(n: number | undefined | null): string {
  return Number(n || 0).toLocaleString('fa-IR');
}

function fmtRelative(ts: number | null | undefined): string {
  if (!ts) return '—';
  const diffMin = Math.floor((Date.now() - ts) / 60_000);
  if (diffMin < 1) return 'همین الان';
  if (diffMin < 60) return `${diffMin.toLocaleString('fa-IR')} دقیقه پیش`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr.toLocaleString('fa-IR')} ساعت پیش`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay.toLocaleString('fa-IR')} روز پیش`;
  try {
    return new Date(ts).toLocaleDateString('fa-IR');
  } catch {
    return '—';
  }
}

export function AdminArtistFollowersSection({
  adminFetch,
  artistUsername,
}: {
  adminFetch: (input: string, init?: RequestInit) => Promise<Response>;
  artistUsername: string;
}) {
  const [followers, setFollowers] = useState<FollowerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (searchText: string) => {
      if (!artistUsername) return;
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams();
        if (searchText.trim()) sp.set('q', searchText.trim());
        const res = await adminFetch(
          `/api/admin/artists/${encodeURIComponent(artistUsername)}/followers?${sp.toString()}`,
        );
        if (!res.ok) {
          throw new Error('خطا در دریافت لیست دنبال‌کنندگان');
        }
        const data = (await res.json()) as { total?: number; followers?: FollowerRow[] };
        setTotal(Number(data.total || 0));
        setFollowers(Array.isArray(data.followers) ? data.followers : []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'دریافت دنبال‌کنندگان ناموفق بود.');
      } finally {
        setLoading(false);
      }
    },
    [adminFetch, artistUsername],
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void load(query);
    }, query ? 260 : 0);
    return () => clearTimeout(t);
  }, [load, query]);

  return (
    <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08]">
        <div>
          <h3 className="text-sm font-black text-white flex items-center gap-2">
            <Users size={16} className="text-[var(--kh-accent-hover)]" />
            دنبال‌کنندگان آرتیست ({fmtNum(total)})
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            کاربرانی که این مداح/آرتیست را دنبال می‌کنند. ردیف‌های با پس‌زمینه گرم متعلق به کاربران ایتا هستند.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-56 sm:w-64">
            <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجوی نام یا یوزرنیم…"
              className="w-full rounded-xl border border-white/10 bg-[var(--kh-bg-canvas)] pr-9 pl-3 py-2 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[var(--kh-accent)]/60"
            />
          </div>
          <button
            type="button"
            onClick={() => void load(query)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]"
            title="بروزرسانی"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="px-5 py-6 text-center text-xs text-red-300">{error}</div>
      ) : loading && followers.length === 0 ? (
        <div className="flex items-center justify-center gap-2 px-5 py-10 text-xs text-slate-400">
          <Loader2 size={15} className="animate-spin" />
          در حال دریافت لیست دنبال‌کنندگان…
        </div>
      ) : followers.length === 0 ? (
        <div className="px-5 py-10 text-center text-xs text-slate-500">
          {query.trim() ? 'دنبال‌کننده‌ای با این عبارت پیدا نشد.' : 'هنوز کاربری این آرتیست را دنبال نکرده است.'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="border-b border-white/[0.06] bg-black/20 text-[11px] font-semibold text-slate-400">
                <th className="py-2.5 px-5">کاربر</th>
                <th className="py-2.5 px-3">منشأ</th>
                <th className="py-2.5 px-3">پخش‌ها</th>
                <th className="py-2.5 px-3">لیست پخش / علاقه‌مندی</th>
                <th className="py-2.5 px-5 text-left">آخرین حضور</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {followers.map((f) => {
                const isEitaa = Boolean(f.isEitaa || f.transitionalFromEitaa);
                return (
                  <tr
                    key={f.username}
                    className={`transition-colors ${
                      isEitaa
                        ? 'bg-orange-500/[0.05] hover:bg-orange-500/[0.09]'
                        : 'hover:bg-white/[0.025]'
                    }`}
                  >
                    <td className="py-3 px-5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <UserAvatar
                          profilePic={f.profilePic}
                          className="h-8 w-8 shrink-0 border border-white/10"
                          roundedClassName="rounded-lg"
                          iconClassName="w-[46%] h-[46%]"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-slate-100 truncate">{f.displayName || f.username}</span>
                            {f.isArtist ? <BadgeCheck size={13} className="shrink-0 text-[var(--kh-accent-hover)]" /> : null}
                          </div>
                          <p className="text-[11px] text-slate-400 font-mono kh-ltr truncate">@{f.username}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                      {f.transitionalFromEitaa ? 'ایتا (متصل‌شده)' : f.isEitaa ? 'ایتا' : 'وب / اپ'}
                    </td>
                    <td className="py-3 px-3 text-slate-200 font-semibold kh-num whitespace-nowrap">
                      {fmtNum(f.totalPlays)}
                    </td>
                    <td className="py-3 px-3 text-slate-300 kh-num whitespace-nowrap">
                      {fmtNum(f.playlistsCount)} · {fmtNum(f.favoritesCount)}
                    </td>
                    <td className="py-3 px-5 text-left text-slate-400 kh-num whitespace-nowrap">
                      {fmtRelative(f.lastSeenAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
