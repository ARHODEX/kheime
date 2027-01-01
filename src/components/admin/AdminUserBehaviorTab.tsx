import React, { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Compass,
  Globe,
  Headphones,
  ListMusic,
  Loader2,
  Music2,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
  Wifi,
} from 'lucide-react';
import { UserAvatar } from '../../features/khime/components/UserAvatar';

export type BehaviorSummary = {
  id: string;
  isGuest: boolean;
  linkedUsername: string | null;
  platform: string;
  platformsSeen: string[];
  firstSeenAt: number;
  lastSeenAt: number;
  sessionCount: number;
  totalPlays: number;
  totalListenSec: number;
  totalLikes: number;
  totalFollows: number;
  topGenres: Array<{ name: string; score: number }>;
  topArtists: Array<{ name: string; score: number }>;
  topPlaylists: Array<{ id: string; name: string; plays: number; lastAt: number }>;
  topTracks: Array<{ path: string; title: string; artist: string; plays: number; listenSec: number; lastAt: number }>;
  recentSearches: Array<{ query: string; count: number; lastAt: number }>;
  segments: string[];
  userAgentSample: string | null;
  deviceInfo?: {
    deviceModel: string;
    deviceFamily: string;
    osName: string;
    osVersion: string;
    browserName: string;
    browserVersion: string;
    isMobile: boolean;
    isTablet: boolean;
    isWebView: boolean;
  } | null;
  deviceLabel?: string;
  screen?: {
    width: number;
    height: number;
    viewportWidth?: number;
    viewportHeight?: number;
    pixelRatio: number;
    colorDepth?: number;
  } | null;
  timezone?: string | null;
  language?: string | null;
  languages?: string[];
  network?: {
    effectiveType?: string;
    downlinkMbps?: number;
    rttMs?: number;
    saveData?: boolean;
  } | null;
  geo?: {
    country?: string;
    region?: string;
    city?: string;
    source?: string;
  } | null;
  locationLabel?: string;
  referrer?: string | null;
  entryPath?: string | null;
  pwaInstalled?: boolean;
  hardwareConcurrency?: number | null;
  deviceMemory?: number | null;
  touchPoints?: number | null;
  colorScheme?: 'dark' | 'light' | 'no-preference' | null;
  deviceSignatureShort?: string | null;
  recoveryCount?: number;
  lastRecoveredAt?: number | null;
  recoveredFromCount?: number;
  storageLayersSeen?: string[];
  identityConfidence?: 'high' | 'medium' | 'low';
  completenessScore?: number;
};

export type PersonalizedRecommendations = {
  tracks: Array<{
    path: string;
    title: string;
    artist: string;
    album: string;
    genres: string[];
    score: number;
    reason: string;
    hasCover: boolean;
  }>;
  artists: string[];
  genres: string[];
  basedOn: string[];
};

type FollowingArtistDetail = {
  username: string;
  displayName: string;
  profilePic: string | null;
  verified: boolean;
};

function fmtNum(n: number | undefined | null): string {
  return Number(n || 0).toLocaleString('fa-IR');
}

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  if (s < 60) return `${s.toLocaleString('fa-IR')} ثانیه`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m.toLocaleString('fa-IR')} دقیقه`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h.toLocaleString('fa-IR')} ساعت و ${remM.toLocaleString('fa-IR')} دقیقه` : `${h.toLocaleString('fa-IR')} ساعت`;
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

export function BehaviorMetricsCards({
  behavior,
  followingArtists,
  recommendations,
}: {
  behavior: BehaviorSummary | null;
  followingArtists?: FollowingArtistDetail[];
  recommendations: PersonalizedRecommendations | null;
}) {
  const maxGenre = Math.max(1, ...(behavior?.topGenres || []).map((g) => g.score));
  const maxArtist = Math.max(1, ...(behavior?.topArtists || []).map((a) => a.score));

  return (
    <div className="space-y-4">
      {/* Real Device, Network, Geo & Persistence Identity Card */}
      {behavior ? (
        <div className="rounded-xl border border-indigo-400/20 bg-indigo-950/20 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="flex items-center gap-2 text-xs font-bold text-indigo-100">
              <Smartphone size={14} className="text-indigo-300" />
              مشخصات واقعی دستگاه، موقعیت و پایداری هویت
            </h4>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              {behavior.identityConfidence ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-semibold ${
                    behavior.identityConfidence === 'high'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : behavior.identityConfidence === 'medium'
                        ? 'bg-amber-500/15 text-amber-200'
                        : 'bg-white/10 text-slate-300'
                  }`}
                >
                  <ShieldCheck size={12} />
                  دقت شناسایی:{' '}
                  {behavior.identityConfidence === 'high'
                    ? 'بالا'
                    : behavior.identityConfidence === 'medium'
                      ? 'متوسط'
                      : 'مقدماتی'}
                </span>
              ) : null}
              {typeof behavior.completenessScore === 'number' ? (
                <span className="rounded-md bg-white/[0.06] px-2 py-0.5 text-slate-200 kh-num">
                  تکمیل پروفایل: {fmtNum(behavior.completenessScore)}٪
                </span>
              ) : null}
              {(behavior.recoveryCount || 0) > 0 ? (
                <span className="rounded-md bg-teal-500/15 px-2 py-0.5 font-semibold text-teal-200 kh-num">
                  {fmtNum(behavior.recoveryCount)} بار بازیابی پس از پاکسازی کش
                </span>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2 space-y-0.5">
              <p className="text-[10px] text-slate-400">گوشی / دستگاه و سیستم‌عامل</p>
              <p className="font-semibold text-white truncate">
                {behavior.deviceInfo?.deviceModel || behavior.deviceLabel || 'نامشخص'}
              </p>
              <p className="text-[10px] text-slate-300 truncate">
                {behavior.deviceInfo
                  ? `${behavior.deviceInfo.osName} ${behavior.deviceInfo.osVersion || ''} · ${behavior.deviceInfo.browserName} ${behavior.deviceInfo.browserVersion || ''}`.trim()
                  : behavior.platform}
                {behavior.deviceInfo?.isWebView ? ' (WebView)' : ''}
              </p>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2 space-y-0.5">
              <p className="flex items-center gap-1 text-[10px] text-slate-400">
                <Globe size={11} /> موقعیت، زبان و منطقه زمانی
              </p>
              <p className="font-semibold text-white truncate">{behavior.locationLabel || 'نامشخص'}</p>
              <p className="text-[10px] text-slate-300 truncate kh-ltr text-right">
                {[behavior.timezone, behavior.language].filter(Boolean).join(' · ') || '—'}
              </p>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2 space-y-0.5">
              <p className="flex items-center gap-1 text-[10px] text-slate-400">
                <Wifi size={11} /> شبکه و نمایشگر
              </p>
              <p className="font-semibold text-white truncate kh-num">
                {behavior.network?.effectiveType
                  ? `اینترنت ${behavior.network.effectiveType.toUpperCase()}${behavior.network.downlinkMbps ? ` · ${behavior.network.downlinkMbps} Mbps` : ''}`
                  : 'وضعیت شبکه نامشخص'}
              </p>
              <p className="text-[10px] text-slate-300 truncate kh-num">
                {behavior.screen
                  ? `${behavior.screen.width}×${behavior.screen.height} (@${behavior.screen.pixelRatio}x)`
                  : 'رزولوشن ثبت نشده'}
                {behavior.hardwareConcurrency ? ` · ${fmtNum(behavior.hardwareConcurrency)} هسته` : ''}
                {behavior.deviceMemory ? ` · ${fmtNum(behavior.deviceMemory)}GB RAM` : ''}
              </p>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2 space-y-0.5">
              <p className="text-[10px] text-slate-400">منبع ورود و مسیر اولیه</p>
              <p className="font-medium text-slate-100 truncate kh-ltr text-right">
                {behavior.referrer || 'ورود مستقیم'}
              </p>
              <p className="text-[10px] text-slate-400 truncate kh-ltr text-right">
                {behavior.entryPath || '/'}
                {behavior.pwaInstalled ? ' · نصب‌شده PWA' : ''}
              </p>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-black/25 px-3 py-2 space-y-0.5 sm:col-span-2">
              <p className="text-[10px] text-slate-400">لایه‌های ماندگاری هویت و امضای دستگاه (بدون ذخیره IP خام)</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-200">
                <span className="font-mono text-indigo-200 kh-ltr">
                  امضا: {behavior.deviceSignatureShort || '—'}
                </span>
                <span>
                  لایه‌ها: {behavior.storageLayersSeen?.length ? behavior.storageLayersSeen.join(' + ') : 'ثبت نشده'}
                </span>
                <span className="text-slate-400">
                  پلتفرم‌ها: {behavior.platformsSeen?.length ? behavior.platformsSeen.join('، ') : behavior.platform}
                </span>
                {behavior.colorScheme ? <span className="text-slate-400">تم: {behavior.colorScheme}</span> : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Followed Artists (only for registered users) */}
      {followingArtists ? (
        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h4 className="flex items-center gap-2 text-xs font-bold text-slate-100">
              <Users size={14} className="text-[var(--kh-accent-hover)]" />
              مداحان و آرتیست‌های دنبال‌شده ({fmtNum(followingArtists.length)})
            </h4>
          </div>
          {followingArtists.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">این کاربر هنوز هیچ آرتیستی را دنبال نکرده است.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {followingArtists.map((a) => (
                <div
                  key={a.username}
                  className="flex items-center gap-2.5 rounded-lg border border-white/[0.06] bg-white/[0.025] px-3 py-2"
                >
                  <UserAvatar
                    profilePic={a.profilePic}
                    className="h-8 w-8 shrink-0 border border-white/10"
                    roundedClassName="rounded-lg"
                    iconClassName="w-[46%] h-[46%]"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <span className="truncate text-xs font-semibold text-white">{a.displayName}</span>
                      {a.verified ? <BadgeCheck size={12} className="shrink-0 text-[var(--kh-accent-hover)]" /> : null}
                    </div>
                    <p className="truncate text-[10px] font-mono text-slate-400" dir="ltr">
                      @{a.username}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Interest Segments */}
      {behavior?.segments?.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-300">
            <Compass size={13} className="text-[var(--kh-accent-hover)]" />
            سگمنت‌های رفتاری:
          </span>
          <span className="text-slate-200">{behavior.segments.join(' · ')}</span>
          <span className="mr-auto text-[11px] text-slate-400 kh-num">
            {fmtNum(behavior.sessionCount)} نشست · {fmtDuration(behavior.totalListenSec)} شنیدن
          </span>
        </div>
      ) : null}

      {/* Genres & Artists */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-4 space-y-3">
          <h4 className="flex items-center gap-2 text-xs font-bold text-slate-100">
            <Headphones size={14} className="text-teal-400" />
            سبک‌های محبوب
          </h4>
          {!behavior?.topGenres?.length ? (
            <p className="text-xs text-slate-500 py-3">هنوز داده کافی برای سبک‌ها ثبت نشده است.</p>
          ) : (
            <div className="space-y-2.5">
              {behavior.topGenres.slice(0, 7).map((g) => (
                <div key={g.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 font-medium">{g.name}</span>
                    <span className="text-[11px] text-slate-400 kh-num">امتیاز {g.score.toLocaleString('fa-IR')}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--kh-accent)]"
                      style={{ width: `${Math.min(100, Math.round((g.score / maxGenre) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-4 space-y-3">
          <h4 className="flex items-center gap-2 text-xs font-bold text-slate-100">
            <Music2 size={14} className="text-sky-400" />
            آرتیست‌های پرتکرار
          </h4>
          {!behavior?.topArtists?.length ? (
            <p className="text-xs text-slate-500 py-3">هنوز داده کافی برای آرتیست‌ها ثبت نشده است.</p>
          ) : (
            <div className="space-y-2.5">
              {behavior.topArtists.slice(0, 7).map((a) => (
                <div key={a.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 font-medium truncate">{a.name}</span>
                    <span className="text-[11px] text-slate-400 kh-num">امتیاز {a.score.toLocaleString('fa-IR')}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-400"
                      style={{ width: `${Math.min(100, Math.round((a.score / maxArtist) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Playlists & Recent Searches */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-4 space-y-2.5">
          <h4 className="flex items-center gap-2 text-xs font-bold text-slate-100">
            <ListMusic size={14} className="text-amber-300" />
            پلی‌لیست‌های شنیده‌شده
          </h4>
          {!behavior?.topPlaylists?.length ? (
            <p className="text-xs text-slate-500 py-3">تعاملی با پلی‌لیست‌ها ثبت نشده است.</p>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {behavior.topPlaylists.slice(0, 6).map((pl) => (
                <div key={pl.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <span className="truncate font-medium text-slate-200">{pl.name}</span>
                  <span className="shrink-0 text-[11px] text-slate-400 kh-num">
                    {fmtNum(pl.plays)} پخش · {fmtRelative(pl.lastAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-black/20 p-4 space-y-2.5">
          <h4 className="flex items-center gap-2 text-xs font-bold text-slate-100">
            <Search size={14} className="text-indigo-300" />
            جستجوهای اخیر
          </h4>
          {!behavior?.recentSearches?.length ? (
            <p className="text-xs text-slate-500 py-3">جستجویی ثبت نشده است.</p>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {behavior.recentSearches.slice(0, 8).map((s, i) => (
                <div key={`${s.query}-${i}`} className="flex items-center justify-between gap-2 py-2 text-xs">
                  <span className="truncate font-medium text-slate-200">«{s.query}»</span>
                  <span className="shrink-0 text-[11px] text-slate-400 kh-num">
                    {fmtNum(s.count)} بار · {fmtRelative(s.lastAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Personalized Recommendations Preview */}
      <div className="rounded-xl border border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)]/40 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="flex items-center gap-2 text-xs font-bold text-white">
            <Sparkles size={14} className="text-[var(--kh-accent-hover)]" />
            پیشنهادهای شخصی‌سازی‌شده آماده برای این مخاطب
          </h4>
          {recommendations?.basedOn?.length ? (
            <span className="text-[11px] text-slate-300">{recommendations.basedOn.slice(0, 3).join(' · ')}</span>
          ) : null}
        </div>
        {!recommendations?.tracks?.length ? (
          <p className="text-xs text-slate-400">کاتالوگ هنوز پیشنهادی تولید نکرده است.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {recommendations.tracks.slice(0, 6).map((t) => (
              <div
                key={t.path}
                className="flex flex-col gap-0.5 rounded-lg border border-white/[0.07] bg-black/30 px-3 py-2 text-xs"
              >
                <span className="truncate font-semibold text-white">{t.title}</span>
                <span className="truncate text-[11px] text-slate-400">
                  {t.artist || 'نامشخص'} {t.album ? `· ${t.album}` : ''}
                </span>
                <span className="text-[10px] text-[var(--kh-accent-hover)]">{t.reason}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function AdminUserBehaviorTab({
  adminFetch,
  username,
}: {
  adminFetch: (input: string, init?: RequestInit) => Promise<Response>;
  username: string;
}) {
  const [loading, setLoading] = useState(true);
  const [behavior, setBehavior] = useState<BehaviorSummary | null>(null);
  const [followingArtists, setFollowingArtists] = useState<FollowingArtistDetail[]>([]);
  const [recommendations, setRecommendations] = useState<PersonalizedRecommendations | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void adminFetch(`/api/admin/users/${encodeURIComponent(username)}/behavior`)
      .then(async (res) => {
        if (!res.ok) throw new Error('دریافت پروفایل رفتاری ناموفق بود.');
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        setBehavior(data.behavior || null);
        setFollowingArtists(Array.isArray(data.followingArtists) ? data.followingArtists : []);
        setRecommendations(data.recommendations || null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'خطا در بارگذاری');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [adminFetch, username]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
        <Loader2 size={16} className="animate-spin" />
        در حال تحلیل رفتار و علایق کاربر…
      </div>
    );
  }

  if (error) {
    return <p className="py-8 text-center text-xs text-red-300">{error}</p>;
  }

  return (
    <BehaviorMetricsCards
      behavior={behavior}
      followingArtists={followingArtists}
      recommendations={recommendations}
    />
  );
}
