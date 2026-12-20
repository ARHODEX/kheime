import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCw, Search, Sparkles, TrendingUp, Users } from 'lucide-react';
import { toast } from 'sonner';

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

type OverviewPayload = {
  summary: {
    totalUsers: number;
    profiledUsers: number;
    avgConfidence: number;
    totalListenHours: number;
    totalCompleted: number;
    totalSkips: number;
  };
  topStyles: Array<{ label: string; score: number; users: number; playCount: number; totalSeconds: number }>;
  topArtists: Array<{ label: string; score: number; users: number; playCount: number; totalSeconds: number }>;
  topCollections: Array<{ label: string; score: number; users: number }>;
  topNawa: Array<{ songId: string; title: string; artist: string; playCount: number; totalSeconds: number; completionRatePct: number }>;
  topUsers: Array<{ username: string; confidence: number; historyCount: number; totalListenSeconds: number; topStyle: string | null; topArtist: string | null; emergingInterests: string[] }>;
  recommendations: {
    totals: { impression: number; play: number; complete: number; skip: number; dismiss: number };
    clickThroughRatePct: number;
    completionRatePct: number;
    skipRatePct: number;
  };
  recalculation: {
    bulkRecalcRunning: boolean;
    lastBulkRecalcAt: number | null;
  };
};

type UserProfilePayload = {
  username: string;
  privacyNote: string;
  profile: {
    confidence: number;
    historyCount: number;
    totalListenSeconds: number;
    totalCompleted: number;
    totalSkips: number;
    repeatRatio: number;
    recentInterests: string[];
    emergingInterests: string[];
    explanations: string[];
    topStyles: Array<{ label: string; normalizedScore: number; trend: string; explanation: string }>;
    topArtists: Array<{ label: string; normalizedScore: number; trend: string; explanation: string }>;
  };
};

const faNum = (n: number) => Number(n || 0).toLocaleString('fa-IR');

export function AdminIntelligenceTab({ adminFetch }: Props) {
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [recalculating, setRecalculating] = useState(false);
  const [searchUser, setSearchUser] = useState('');
  const [userProfile, setUserProfile] = useState<UserProfilePayload | null>(null);
  const [userLoading, setUserLoading] = useState(false);
  const [segStyle, setSegStyle] = useState('');
  const [segResult, setSegResult] = useState<{ estimatedCount: number; totalUsersScanned: number } | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/analytics/intelligence/overview', { cache: 'no-store' });
      if (res.ok) {
        setData(await res.json());
      }
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRecalc = async () => {
    setRecalculating(true);
    try {
      const res = await adminFetch('/api/admin/analytics/intelligence/recalculate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (res.ok) {
        const out = await res.json();
        toast.success(`بازمحاسبه پروفایل‌ها انجام شد (${faNum(out.usersProcessed)} کاربر)`);
        void loadOverview();
      }
    } finally {
      setRecalculating(false);
    }
  };

  const inspectUser = async (username: string) => {
    const clean = username.trim();
    if (!clean) return;
    setUserLoading(true);
    try {
      const res = await adminFetch(`/api/admin/analytics/intelligence/users/${encodeURIComponent(clean)}`, { cache: 'no-store' });
      if (res.ok) {
        setUserProfile(await res.json());
      } else {
        toast.error('کاربر یافت نشد');
      }
    } finally {
      setUserLoading(false);
    }
  };

  const runSegmentPreview = async () => {
    const styles = segStyle.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
    const res = await adminFetch('/api/admin/analytics/intelligence/segments/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ criteria: { includeStyles: styles } }),
    });
    if (res.ok) {
      setSegResult(await res.json());
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Sparkles size={15} className="text-teal-400" />
            هوش شنیداری، پروفایل علایق و عملکرد پیشنهادها
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            تحلیل وزن‌دار و قابل توضیح بر پایه رفتار شنیداری بدون استنباط ویژگی‌های حساس شخصی.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRecalc}
            disabled={recalculating}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/30 bg-teal-500/10 px-3 py-1.5 text-xs font-medium text-teal-200 hover:bg-teal-500/20 cursor-pointer"
          >
            {recalculating ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            بازمحاسبه پروفایل‌ها
          </button>
          <button
            type="button"
            onClick={loadOverview}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-200 hover:bg-white/[0.08] cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            تازه‌سازی
          </button>
        </div>
      </div>

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
              <p className="text-[11px] text-slate-400">کاربران دارای پروفایل</p>
              <p className="text-lg font-bold text-white tabular-nums mt-1">{faNum(data.summary.profiledUsers)} <span className="text-xs font-normal text-slate-500">/ {faNum(data.summary.totalUsers)}</span></p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
              <p className="text-[11px] text-slate-400">میانگین اطمینان مدل</p>
              <p className="text-lg font-bold text-teal-300 tabular-nums mt-1">{faNum(Math.round(data.summary.avgConfidence * 100))}٪</p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
              <p className="text-[11px] text-slate-400">مجموع ساعت شنیدن</p>
              <p className="text-lg font-bold text-white tabular-nums mt-1">{faNum(data.summary.totalListenHours)}</p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
              <p className="text-[11px] text-slate-400">نرخ کلیک پیشنهادها (CTR)</p>
              <p className="text-lg font-bold text-amber-300 tabular-nums mt-1">{faNum(data.recommendations.clickThroughRatePct)}٪</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
              <h4 className="text-xs font-semibold text-white mb-3 flex items-center gap-1.5">
                <TrendingUp size={13} className="text-teal-400" /> محبوب‌ترین سبک‌ها
              </h4>
              <div className="space-y-2">
                {data.topStyles.length === 0 ? (
                  <p className="text-xs text-slate-500">داده‌ای ثبت نشده است.</p>
                ) : (
                  data.topStyles.slice(0, 8).map((s) => (
                    <div key={s.label} className="flex items-center justify-between text-xs gap-2">
                      <span className="text-slate-200 truncate">{s.label}</span>
                      <span className="text-slate-400 tabular-nums shrink-0">{faNum(s.users)} کاربر · امتیاز {faNum(s.score)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
              <h4 className="text-xs font-semibold text-white mb-3 flex items-center gap-1.5">
                <Users size={13} className="text-sky-400" /> محبوب‌ترین مداحان / هنرمندان
              </h4>
              <div className="space-y-2">
                {data.topArtists.length === 0 ? (
                  <p className="text-xs text-slate-500">داده‌ای ثبت نشده است.</p>
                ) : (
                  data.topArtists.slice(0, 8).map((a) => (
                    <div key={a.label} className="flex items-center justify-between text-xs gap-2">
                      <span className="text-slate-200 truncate">{a.label}</span>
                      <span className="text-slate-400 tabular-nums shrink-0">{faNum(a.users)} کاربر · امتیاز {faNum(a.score)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <h4 className="text-xs font-semibold text-white">عملکرد سیستم پیشنهادها</h4>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div><span className="text-slate-400 block">نمایش</span><strong className="text-white tabular-nums">{faNum(data.recommendations.totals.impression)}</strong></div>
              <div><span className="text-slate-400 block">پخش</span><strong className="text-teal-300 tabular-nums">{faNum(data.recommendations.totals.play)}</strong></div>
              <div><span className="text-slate-400 block">تکمیل</span><strong className="text-emerald-300 tabular-nums">{faNum(data.recommendations.totals.complete)}</strong></div>
              <div><span className="text-slate-400 block">رد کردن</span><strong className="text-amber-300 tabular-nums">{faNum(data.recommendations.totals.skip)}</strong></div>
              <div><span className="text-slate-400 block">نرخ تکمیل</span><strong className="text-white tabular-nums">{faNum(data.recommendations.completionRatePct)}٪</strong></div>
            </div>
          </div>
        </>
      )}

      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
        <h4 className="text-xs font-semibold text-white">تحلیل فردی علایق کاربر (توضیح‌پذیر)</h4>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={searchUser}
            onChange={(e) => setSearchUser(e.target.value)}
            placeholder="نام کاربری…"
            className="rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-xs text-white min-w-[200px]"
          />
          <button
            type="button"
            onClick={() => inspectUser(searchUser)}
            disabled={userLoading}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-500/20 border border-teal-500/40 px-3 py-1.5 text-xs text-teal-100 cursor-pointer"
          >
            <Search size={13} /> بررسی پروفایل
          </button>
        </div>

        {userProfile && (
          <div className="rounded-lg border border-white/[0.06] bg-black/20 p-3.5 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-white">{userProfile.username}</strong>
              <span className="text-slate-400 tabular-nums">
                اطمینان: {faNum(Math.round(userProfile.profile.confidence * 100))}٪ · تکرار: {faNum(Math.round(userProfile.profile.repeatRatio * 100))}٪
              </span>
            </div>
            {userProfile.profile.explanations.map((ex) => (
              <p key={ex} className="text-teal-200/90">• {ex}</p>
            ))}
            {userProfile.profile.topStyles.length > 0 && (
              <div className="pt-1 space-y-1">
                <p className="text-slate-400 font-medium">سبک‌های برتر:</p>
                {userProfile.profile.topStyles.slice(0, 5).map((s) => (
                  <p key={s.label} className="text-slate-300">{s.explanation}</p>
                ))}
              </div>
            )}
            <p className="text-[11px] text-slate-500 pt-1">{userProfile.privacyNote}</p>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
        <h4 className="text-xs font-semibold text-white">پیش‌نمایش سریع بخش‌بندی مخاطبان (اتصال به اعلان‌ها)</h4>
        <div className="flex flex-wrap gap-2 items-center">
          <input
            type="text"
            value={segStyle}
            onChange={(e) => setSegStyle(e.target.value)}
            placeholder="سبک مورد نظر (مثال: شور)"
            className="rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-xs text-white min-w-[200px]"
          />
          <button
            type="button"
            onClick={runSegmentPreview}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs text-white cursor-pointer"
          >
            برآورد مخاطبان
          </button>
          {segResult && (
            <span className="text-xs text-slate-300 tabular-nums">
              {faNum(segResult.estimatedCount)} کاربر منطبق از {faNum(segResult.totalUsersScanned)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
