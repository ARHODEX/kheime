import React, { useCallback, useEffect, useState } from 'react';
import { Eye, Loader2, RefreshCw, Search, Smartphone, UserRoundCheck, X } from 'lucide-react';
import {
  BehaviorMetricsCards,
  type BehaviorSummary,
  type PersonalizedRecommendations,
} from './AdminUserBehaviorTab';

type GuestsSummary = {
  totalGuests: number;
  active24h: number;
  active7d: number;
  totalPlays: number;
  totalListenHours: number;
  convertedCount: number;
  recoveredCount?: number;
  highConfidenceCount?: number;
  platformCounts: Record<string, number>;
  deviceCounts?: Record<string, number>;
  topCountries?: Array<{ name: string; count: number }>;
  topGenres: Array<{ name: string; score: number }>;
};

const PLATFORM_LABEL: Record<string, string> = {
  all: 'همه پلتفرم‌ها',
  web: 'وب',
  pwa: 'PWA',
  eitaa: 'ایتا',
  android: 'اندروید',
  ios: 'iOS',
  unknown: 'نامشخص',
};

function fmtNum(n: number | undefined | null): string {
  return Number(n || 0).toLocaleString('fa-IR');
}

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  if (s < 60) return `${s.toLocaleString('fa-IR')}ث`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m.toLocaleString('fa-IR')}د`;
  const h = Math.floor(m / 60);
  return `${h.toLocaleString('fa-IR')}س ${Math.floor(m % 60).toLocaleString('fa-IR')}د`;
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

export function AdminGuestsView({
  adminFetch,
  onCountChange,
}: {
  adminFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onCountChange?: (total: number) => void;
}) {
  const [guests, setGuests] = useState<BehaviorSummary[]>([]);
  const [summary, setSummary] = useState<GuestsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [platform, setPlatform] = useState('all');
  const [error, setError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailGuest, setDetailGuest] = useState<BehaviorSummary | null>(null);
  const [detailRecs, setDetailRecs] = useState<PersonalizedRecommendations | null>(null);

  const load = useCallback(
    async (searchText: string, plat: string) => {
      setLoading(true);
      setError(null);
      try {
        const sp = new URLSearchParams();
        sp.set('limit', '80');
        if (searchText.trim()) sp.set('q', searchText.trim());
        if (plat && plat !== 'all') sp.set('platform', plat);
        const res = await adminFetch(`/api/admin/users/guests?${sp.toString()}`);
        if (!res.ok) throw new Error('دریافت آمار کاربران مهمان ناموفق بود.');
        const data = (await res.json()) as {
          guests?: BehaviorSummary[];
          total?: number;
          summary?: GuestsSummary;
        };
        setGuests(Array.isArray(data.guests) ? data.guests : []);
        setSummary(data.summary || null);
        if (onCountChange && typeof data.total === 'number') {
          onCountChange(data.total);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'خطای دریافت اطلاعات');
      } finally {
        setLoading(false);
      }
    },
    [adminFetch, onCountChange],
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void load(query, platform);
    }, query ? 260 : 0);
    return () => clearTimeout(t);
  }, [load, query, platform]);

  const openGuestDetail = async (g: BehaviorSummary) => {
    setSelectedId(g.id);
    setDetailGuest(g);
    setDetailRecs(null);
    setDetailLoading(true);
    try {
      const res = await adminFetch(`/api/admin/users/guests/${encodeURIComponent(g.id)}`);
      if (res.ok) {
        const data = await res.json();
        setDetailGuest(data.guest || g);
        setDetailRecs(data.recommendations || null);
      }
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Distinct Indigo/Slate Banner & KPI Strip for Guests */}
      <div className="rounded-xl border border-indigo-400/20 bg-indigo-500/[0.06] p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-indigo-100">فضای مجزای کاربران مهمان (بدون حساب کاربری)</h3>
            <p className="text-xs text-indigo-200/75 mt-0.5">
              این بخش کاملاً جدا از فهرست کاربران عضو است. رفتار شنیداری، جستجوها و سبک‌های محبوب مهمان‌ها در وب، ایتا و اپ ذخیره می‌شود.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load(query, platform)}
            className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-indigo-300/25 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-100 hover:bg-indigo-500/25"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            بروزرسانی
          </button>
        </div>

        {summary ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
            <div className="rounded-lg border border-indigo-300/15 bg-black/25 px-3 py-2.5">
              <p className="text-[11px] text-indigo-200/70">کل مهمان‌ها</p>
              <p className="mt-1 text-xl font-bold text-white kh-num">{fmtNum(summary.totalGuests)}</p>
            </div>
            <div className="rounded-lg border border-indigo-300/15 bg-black/25 px-3 py-2.5">
              <p className="text-[11px] text-indigo-200/70">فعال ۲۴ ساعت</p>
              <p className="mt-1 text-xl font-bold text-emerald-300 kh-num">{fmtNum(summary.active24h)}</p>
            </div>
            <div className="rounded-lg border border-indigo-300/15 bg-black/25 px-3 py-2.5">
              <p className="text-[11px] text-indigo-200/70">فعال ۷ روز اخیر</p>
              <p className="mt-1 text-xl font-bold text-indigo-200 kh-num">{fmtNum(summary.active7d)}</p>
            </div>
            <div className="rounded-lg border border-indigo-300/15 bg-black/25 px-3 py-2.5">
              <p className="text-[11px] text-indigo-200/70">کل پخش‌ها</p>
              <p className="mt-1 text-xl font-bold text-white kh-num">{fmtNum(summary.totalPlays)}</p>
            </div>
            <div className="rounded-lg border border-indigo-300/15 bg-black/25 px-3 py-2.5">
              <p className="text-[11px] text-indigo-200/70">ساعت شنیدن</p>
              <p className="mt-1 text-xl font-bold text-teal-300 kh-num">{fmtNum(summary.totalListenHours)}</p>
            </div>
            <div className="rounded-lg border border-indigo-300/15 bg-black/25 px-3 py-2.5">
              <p className="text-[11px] text-indigo-200/70">تبدیل به عضو</p>
              <p className="mt-1 text-xl font-bold text-amber-300 kh-num">{fmtNum(summary.convertedCount)}</p>
            </div>
            <div className="rounded-lg border border-indigo-300/15 bg-black/25 px-3 py-2.5">
              <p className="text-[11px] text-indigo-200/70">بازیابی‌شده (کش)</p>
              <p className="mt-1 text-xl font-bold text-sky-300 kh-num">{fmtNum(summary.recoveredCount || 0)}</p>
            </div>
            <div className="rounded-lg border border-indigo-300/15 bg-black/25 px-3 py-2.5">
              <p className="text-[11px] text-indigo-200/70">هویت دقیق</p>
              <p className="mt-1 text-xl font-bold text-emerald-200 kh-num">{fmtNum(summary.highConfidenceCount || 0)}</p>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-indigo-100/80">
          {summary?.topGenres?.length ? (
            <span>
              <strong className="text-indigo-200">سبک‌های پرتقاضا:</strong>{' '}
              {summary.topGenres.slice(0, 6).map((g) => g.name).join(' · ')}
            </span>
          ) : null}
          {summary?.deviceCounts && Object.keys(summary.deviceCounts).length ? (
            <span>
              <strong className="text-indigo-200">سیستم‌عامل‌ها:</strong>{' '}
              {(Object.entries(summary.deviceCounts) as Array<[string, number]>)
                .sort((a, b) => Number(b[1]) - Number(a[1]))
                .slice(0, 4)
                .map(([os, cnt]) => `${os} (${fmtNum(cnt)})`)
                .join(' · ')}
            </span>
          ) : null}
          {summary?.topCountries?.length ? (
            <span>
              <strong className="text-indigo-200">کشورها:</strong>{' '}
              {summary.topCountries.slice(0, 4).map((c) => `${c.name} (${fmtNum(c.count)})`).join(' · ')}
            </span>
          ) : null}
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-white/[0.08] bg-[var(--adm-bg-input)] p-0.5">
          {['all', 'web', 'pwa', 'eitaa', 'android', 'ios'].map((p) => {
            const active = platform === p;
            const cnt = p === 'all' ? summary?.totalGuests : summary?.platformCounts?.[p];
            return (
              <button
                key={p}
                type="button"
                onClick={() => setPlatform(p)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'bg-indigo-500/25 text-indigo-100 ring-1 ring-inset ring-indigo-400/40'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {PLATFORM_LABEL[p] || p}
                {typeof cnt === 'number' && cnt > 0 ? (
                  <span className="mr-1 opacity-75 kh-num">({fmtNum(cnt)})</span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="relative min-w-[230px]">
          <Search size={13} className="pointer-events-none absolute right-2.5 top-2.5 text-slate-500" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="شناسه، مدل گوشی، OS، شهر/کشور، سبک یا جستجو…"
            className="w-full rounded-lg border border-white/10 bg-[var(--adm-bg-input)] py-1.5 pr-8 pl-3 text-xs text-white placeholder:text-slate-500 outline-none focus:border-indigo-400/60"
          />
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-indigo-400/15 bg-indigo-950/15">
        {error ? (
          <p className="py-10 text-center text-xs text-red-300">{error}</p>
        ) : loading && guests.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-indigo-200/70">
            <Loader2 size={15} className="animate-spin" />
            در حال دریافت لیست کاربران مهمان…
          </div>
        ) : guests.length === 0 ? (
          <p className="py-12 text-center text-xs text-slate-400">
            هنوز فعالیت مهمانی ثبت نشده است. با اولین پخش یا جستجوی کاربر مهمان در وب یا اپ، اطلاعات اینجا نمایش داده می‌شود.
          </p>
        ) : (
          <table className="w-full text-right text-xs">
            <thead className="border-b border-indigo-400/15 bg-black/25 text-[11px] text-indigo-200/75">
              <tr>
                <th className="py-3 px-4 font-semibold">هویت مهمان / پایداری</th>
                <th className="py-3 px-3 font-semibold">گوشی، سیستم‌عامل و پلتفرم</th>
                <th className="py-3 px-3 font-semibold">موقعیت / شبکه</th>
                <th className="py-3 px-3 font-semibold">فعالیت شنیداری</th>
                <th className="py-3 px-3 font-semibold">علایق و جستجوها</th>
                <th className="py-3 px-3 font-semibold">آخرین فعالیت</th>
                <th className="py-3 px-4 text-left font-semibold">بررسی</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-indigo-300/[0.08]">
              {guests.map((g) => (
                <tr
                  key={g.id}
                  onClick={() => void openGuestDetail(g)}
                  className="cursor-pointer transition-colors hover:bg-indigo-500/[0.08]"
                >
                  <td className="py-3 px-4">
                    <div className="space-y-0.5">
                      <p className="font-mono text-[11px] font-semibold text-indigo-100 kh-ltr truncate max-w-[11rem]">
                        {g.id}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {g.linkedUsername ? (
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <UserRoundCheck size={11} /> @{g.linkedUsername}
                          </span>
                        ) : (
                          <span className="text-slate-400">{g.segments?.slice(0, 1).join('')}</span>
                        )}
                        {(g.recoveryCount || 0) > 0 ? (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-semibold text-sky-200 kh-num">
                            بازیابی ({fmtNum(g.recoveryCount)})
                          </span>
                        ) : null}
                        {typeof g.completenessScore === 'number' ? (
                          <span className="text-indigo-200/70 kh-num">{fmtNum(g.completenessScore)}٪</span>
                        ) : null}
                      </div>
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    <div className="space-y-0.5 max-w-[15rem]">
                      <p className="inline-flex items-center gap-1 font-semibold text-slate-100 truncate">
                        <Smartphone size={12} className="shrink-0 text-indigo-300" />
                        {g.deviceInfo?.deviceModel || g.deviceLabel || PLATFORM_LABEL[g.platform] || g.platform}
                      </p>
                      <p className="text-[10px] text-slate-400 truncate">
                        {g.deviceInfo
                          ? `${g.deviceInfo.osName} ${g.deviceInfo.osVersion || ''} · ${g.deviceInfo.browserName}`
                          : PLATFORM_LABEL[g.platform] || g.platform}
                        {` · ${PLATFORM_LABEL[g.platform] || g.platform}`}
                      </p>
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    <div className="space-y-0.5 max-w-[11rem]">
                      <p className="truncate text-[11px] text-slate-200">{g.locationLabel || 'نامشخص'}</p>
                      <p className="truncate text-[10px] text-slate-400 kh-num">
                        {g.network?.effectiveType ? g.network.effectiveType.toUpperCase() : 'شبکه نامشخص'}
                        {g.screen ? ` · ${g.screen.width}×${g.screen.height}` : ''}
                      </p>
                    </div>
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap kh-num">
                    <p className="font-semibold text-slate-100">
                      {fmtNum(g.totalPlays)} پخش · <span className="text-teal-300">{fmtDuration(g.totalListenSec)}</span>
                    </p>
                    <p className="text-[10px] text-slate-400">
                      {fmtNum(g.sessionCount)} نشست · {fmtNum(g.topPlaylists?.length || 0)} پلی‌لیست
                    </p>
                  </td>
                  <td className="py-3 px-3">
                    <div className="space-y-0.5 max-w-[16rem]">
                      <p className="truncate text-[11px] text-slate-200">
                        {g.topGenres?.length
                          ? g.topGenres.slice(0, 3).map((x) => x.name).join(' · ')
                          : g.topArtists?.length
                            ? g.topArtists.slice(0, 2).map((x) => x.name).join(' · ')
                            : '—'}
                      </p>
                      {g.recentSearches?.length ? (
                        <p className="truncate text-[10px] text-indigo-200/70">
                          جستجو: {g.recentSearches.slice(0, 2).map((s) => `«${s.query}»`).join(' ')}
                        </p>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-3 px-3 whitespace-nowrap text-slate-300 kh-num">
                    {fmtRelative(g.lastSeenAt)}
                  </td>
                  <td className="py-3 px-4 text-left">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void openGuestDetail(g);
                      }}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-300/20 bg-indigo-500/15 text-indigo-100 hover:bg-indigo-500/30"
                      title="مشاهده پروفایل رفتاری مهمان"
                    >
                      <Eye size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Guest Inspector Modal */}
      {selectedId && detailGuest ? (
        <div
          className="fixed inset-0 z-[220] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          dir="rtl"
          onClick={() => setSelectedId(null)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-indigo-400/25 bg-[var(--adm-bg-canvas)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] bg-indigo-500/[0.08] px-5 py-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-indigo-200">پروفایل رفتاری کاربر مهمان</p>
                <p className="mt-0.5 truncate font-mono text-sm font-bold text-white kh-ltr">{detailGuest.id}</p>
                <p className="mt-1 text-[11px] text-slate-300 kh-num">
                  پلتفرم: {PLATFORM_LABEL[detailGuest.platform] || detailGuest.platform} · اولین بازدید:{' '}
                  {fmtRelative(detailGuest.firstSeenAt)} · آخرین حضور: {fmtRelative(detailGuest.lastSeenAt)}
                  {detailGuest.linkedUsername ? ` · تبدیل‌شده به @${detailGuest.linkedUsername}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 custom-scrollbar">
              {detailLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
                  <Loader2 size={15} className="animate-spin" />
                  در حال بارگذاری پیشنهادها…
                </div>
              ) : (
                <BehaviorMetricsCards behavior={detailGuest} recommendations={detailRecs} />
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
