import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Clapperboard, Loader2, Music, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

type ReportRow = {
  id: string;
  kind: 'namayeh' | 'music';
  targetId: string;
  targetTitle: string;
  targetSubtitle: string;
  artistUsername?: string | null;
  username: string;
  reason: string;
  at: number;
};

function toContentUrl(kind: ReportRow['kind'], targetId: string): string {
  if (kind === 'namayeh') return `/namayeh/${encodeURIComponent(targetId)}`;
  const b64 = btoa(unescape(encodeURIComponent(targetId)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
  return `/share/track/${b64}`;
}

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

function formatFaDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

const KIND_LABEL: Record<ReportRow['kind'], string> = {
  namayeh: 'نمایه',
  music: 'موزیک',
};

export function AdminUserReportsPanel({ adminFetch }: Props) {
  const [filter, setFilter] = useState<'all' | 'namayeh' | 'music'>('all');
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [counts, setCounts] = useState({ namayeh: 0, music: 0 });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '150' });
      if (filter !== 'all') params.set('kind', filter);
      const res = await adminFetch(`/api/admin/user-reports?${params}`);
      if (!res.ok) throw new Error('reports');
      const data = await res.json();
      setReports((data.reports || []) as ReportRow[]);
      setCounts(data.counts || { namayeh: 0, music: 0 });
    } catch {
      toast.error('بارگذاری گزارش‌ها ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, filter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6 max-w-6xl font-sans" dir="rtl">
      <div className="bg-[#1e293b] rounded-2xl border border-amber-500/20 overflow-hidden shadow-xl">
        <div className="p-5 border-b border-white/5 flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <AlertTriangle size={22} className="text-amber-400" />
            گزارش‌های کاربران
          </h2>
          <span className="text-xs font-bold text-amber-300/90 bg-amber-500/10 px-2.5 py-1 rounded-lg">
            {reports.length.toLocaleString('fa-IR')} مورد
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="mr-auto inline-flex items-center gap-1.5 text-xs font-bold text-slate-300 hover:text-white px-3 py-1.5 rounded-lg bg-white/5"
          >
            <RefreshCw size={14} />
            بروزرسانی
          </button>
        </div>

        <div className="px-5 py-3 border-b border-white/5 flex flex-wrap gap-2">
          {(
            [
              { id: 'all' as const, label: 'همه', n: counts.namayeh + counts.music },
              { id: 'namayeh' as const, label: 'نمایه', n: counts.namayeh },
              { id: 'music' as const, label: 'موزیک', n: counts.music },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold transition ${
                filter === tab.id
                  ? 'bg-amber-500/25 text-amber-100 border border-amber-400/40'
                  : 'bg-white/5 text-slate-400 border border-transparent hover:text-white'
              }`}
            >
              {tab.label} ({tab.n.toLocaleString('fa-IR')})
            </button>
          ))}
        </div>

        {loading ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="animate-spin text-amber-400" size={28} />
          </div>
        ) : reports.length === 0 ? (
          <p className="text-center text-slate-500 py-14 text-sm">گزارشی ثبت نشده است.</p>
        ) : (
          <div className="overflow-x-auto max-h-[min(70vh,640px)] overflow-y-auto custom-scrollbar">
            <table className="admin-stack w-full text-sm">
              <thead className="sticky top-0 bg-[#1e293b] z-10">
                <tr className="text-slate-400 text-xs border-b border-white/5">
                  <th className="text-right p-3 font-bold">نوع</th>
                  <th className="text-right p-3 font-bold">محتوا</th>
                  <th className="text-right p-3 font-bold">هنرمند / جزئیات</th>
                  <th className="text-right p-3 font-bold">گزارش‌دهنده</th>
                  <th className="text-right p-3 font-bold">دلیل</th>
                  <th className="text-right p-3 font-bold">زمان</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id} className="border-b border-white/5 hover:bg-white/[0.02]">
                    <td className="p-3">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black ${
                          r.kind === 'namayeh'
                            ? 'bg-violet-500/15 text-violet-200'
                            : 'bg-teal-500/15 text-teal-200'
                        }`}
                      >
                        {r.kind === 'namayeh' ? <Clapperboard size={12} /> : <Music size={12} />}
                        {KIND_LABEL[r.kind]}
                      </span>
                    </td>
                    <td className="p-3 max-w-[160px] truncate">
                      <a
                        href={toContentUrl(r.kind, r.targetId)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-white font-bold hover:text-amber-300 underline underline-offset-2 decoration-white/20 hover:decoration-amber-300/60 transition-colors"
                      >
                        {r.targetTitle}
                      </a>
                    </td>
                    <td className="p-3 max-w-[140px] truncate">
                      {r.artistUsername ? (
                        <a
                          href={`/creator/${encodeURIComponent(r.artistUsername)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-300 hover:text-violet-300 underline underline-offset-2 decoration-slate-500/40 hover:decoration-violet-400/60 transition-colors"
                        >
                          {r.targetSubtitle}
                        </a>
                      ) : (
                        <span className="text-slate-300">{r.targetSubtitle}</span>
                      )}
                    </td>
                    <td className="p-3 text-xs" dir="ltr">
                      <a
                        href={`/user/${encodeURIComponent(r.username)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-teal-300 font-mono hover:text-teal-100 underline underline-offset-2 decoration-teal-500/30 hover:decoration-teal-300/60 transition-colors"
                      >
                        {r.username}
                      </a>
                    </td>
                    <td className="p-3 text-amber-200/90 max-w-[200px] truncate">{r.reason || '—'}</td>
                    <td className="p-3 text-slate-500 text-xs whitespace-nowrap">{formatFaDate(r.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-slate-500 leading-6 px-1">
        گزارش نمایه‌ها و موزیک از اپ کاربران اینجا جمع می‌شود. برای بازخورد متنی عمومی (feedback) تب «بازخوردها» را ببینید.
      </p>
    </div>
  );
}
