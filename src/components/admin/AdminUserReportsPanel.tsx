import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clapperboard,
  ExternalLink,
  Eye,
  FileText,
  ListMusic,
  Loader2,
  MonitorSmartphone,
  Music,
  RefreshCw,
  Wrench,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { safeSeoHandle } from '../../shared/seoSlug';

type ReportKind = 'namayeh' | 'music' | 'playlist' | 'technical';

type ReportRow = {
  id: string;
  kind: ReportKind;
  targetId: string;
  targetTitle: string;
  targetSubtitle: string;
  artistUsername?: string | null;
  username: string;
  reason: string;
  reasonCode?: string;
  reasonLabel?: string;
  details?: string;
  suggestedLyrics?: string;
  at: number;
  device?: string;
  platform?: string;
  browser?: string;
  os?: string;
  userAgent?: string;
  appVersion?: string;
  sourceView?: string;
  ipHash?: string;
  reporterRole?: string;
  language?: string;
};

function toContentUrl(kind: ReportKind, targetId: string): string | null {
  if (kind === 'technical') return null;
  if (kind === 'playlist') {
    if (targetId.startsWith('Playlists/') || targetId.startsWith('Albums/') || targetId.startsWith('daily:')) {
      return `/?playlist=${encodeURIComponent(targetId)}`;
    }
    return `/playlist/${encodeURIComponent(targetId)}`;
  }
  if (kind === 'namayeh') return `/namayeh/${encodeURIComponent(targetId)}`;
  if (/^trk_/i.test(targetId) || /^[A-HJ-NP-Z2-9]{6,12}$/i.test(targetId)) {
    return `/s/${encodeURIComponent(targetId)}`;
  }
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

const KIND_LABEL: Record<ReportKind, string> = {
  namayeh: 'نمایه',
  music: 'نوا',
  playlist: 'پلی‌لیست',
  technical: 'فنی و پیشنهاد',
};

const KIND_BADGE_STYLE: Record<ReportKind, string> = {
  namayeh: 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)]',
  music: 'bg-[var(--kh-accent-soft)] text-teal-200',
  playlist: 'bg-indigo-500/20 text-indigo-200',
  technical: 'bg-amber-500/20 text-amber-200',
};

const DEVICE_LABEL: Record<string, string> = {
  web: 'وب',
  ios: 'iOS',
  android: 'اندروید',
  unknown: 'نامشخص',
};

function KindIcon({ kind }: { kind: ReportKind }) {
  if (kind === 'namayeh') return <Clapperboard size={12} />;
  if (kind === 'playlist') return <ListMusic size={12} />;
  if (kind === 'technical') return <Wrench size={12} />;
  return <Music size={12} />;
}

export function AdminUserReportsPanel({ adminFetch }: Props) {
  const [filter, setFilter] = useState<'all' | ReportKind>('all');
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [counts, setCounts] = useState({ namayeh: 0, music: 0, playlist: 0, technical: 0 });
  const [loading, setLoading] = useState(true);
  const [selectedReport, setSelectedReport] = useState<ReportRow | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ limit: '150' });
      if (filter !== 'all') params.set('kind', filter);
      const res = await adminFetch(`/api/admin/user-reports?${params}`);
      if (!res.ok) throw new Error('reports');
      const data = await res.json();
      setReports((data.reports || []) as ReportRow[]);
      setCounts({
        namayeh: Number(data.counts?.namayeh || 0),
        music: Number(data.counts?.music || 0),
        playlist: Number(data.counts?.playlist || 0),
        technical: Number(data.counts?.technical || 0),
      });
    } catch {
      toast.error('بارگذاری گزارش‌ها ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, filter]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalAll = counts.namayeh + counts.music + counts.playlist + counts.technical;

  return (
    <div className="space-y-6 max-w-6xl font-sans" dir="rtl">
      <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-amber-500/20 overflow-hidden shadow-xl">
        <div className="p-5 border-b border-white/5 flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <AlertTriangle size={22} className="text-amber-400" />
            گزارش‌های کاربران
          </h2>
          <span className="text-xs font-bold text-amber-300/90 bg-amber-500/10 px-2.5 py-1 rounded-lg tabular-nums">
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
              { id: 'all' as const, label: 'همه', n: totalAll },
              { id: 'music' as const, label: 'نوا', n: counts.music },
              { id: 'playlist' as const, label: 'پلی‌لیست', n: counts.playlist },
              { id: 'technical' as const, label: 'فنی و پیشنهاد', n: counts.technical },
              { id: 'namayeh' as const, label: 'نمایه', n: counts.namayeh },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition tabular-nums ${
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
          <div className="overflow-x-auto max-h-[min(70vh,680px)] overflow-y-auto custom-scrollbar">
            <table className="admin-stack w-full text-sm">
              <thead className="sticky top-0 bg-[var(--kh-bg-elevated)] z-10">
                <tr className="text-slate-400 text-xs border-b border-white/5">
                  <th className="text-right p-3 font-bold">نوع</th>
                  <th className="text-right p-3 font-bold">محتوا و هنرمند</th>
                  <th className="text-right p-3 font-bold">گزارش‌دهنده / دستگاه</th>
                  <th className="text-right p-3 font-bold">شرح گزارش</th>
                  <th className="text-right p-3 font-bold">زمان</th>
                  <th className="text-left p-3 font-bold">جزئیات</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => {
                  const devLabel = DEVICE_LABEL[r.device || 'unknown'] || r.device || 'نامشخص';
                  const sysParts = [devLabel, r.os, r.browser, r.language].filter(Boolean);
                  const contentUrl = toContentUrl(r.kind, r.targetId);
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedReport(r)}
                      className="border-b border-white/5 hover:bg-white/[0.03] cursor-pointer transition-colors align-top"
                    >
                      <td className="p-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-black ${KIND_BADGE_STYLE[r.kind]}`}
                        >
                          <KindIcon kind={r.kind} />
                          {KIND_LABEL[r.kind]}
                        </span>
                        {r.reasonCode ? (
                          <div className="text-[10px] text-slate-500 font-mono mt-1" dir="ltr">
                            {r.reasonCode}
                          </div>
                        ) : null}
                      </td>
                      <td className="p-3 min-w-[160px]" onClick={(e) => e.stopPropagation()}>
                        {contentUrl ? (
                          <a
                            href={contentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-white font-bold hover:text-amber-300 underline underline-offset-2 decoration-white/20 hover:decoration-amber-300/60 transition-colors block break-words"
                          >
                            {r.targetTitle}
                          </a>
                        ) : (
                          <span className="text-white font-bold block break-words">{r.targetTitle}</span>
                        )}
                        <div className="text-xs text-slate-400 mt-1">
                          {r.artistUsername ? (
                            <a
                              href={`/artist/${encodeURIComponent(r.artistUsername)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="hover:text-[var(--kh-accent-hover)] underline underline-offset-2 decoration-slate-500/40"
                            >
                              {r.targetSubtitle}
                            </a>
                          ) : (
                            <span>{r.targetSubtitle}</span>
                          )}
                        </div>
                      </td>
                      <td className="p-3 text-xs min-w-[150px]" onClick={(e) => e.stopPropagation()}>
                        {safeSeoHandle(r.username) ? (
                          <a
                            href={`/u/${encodeURIComponent(safeSeoHandle(r.username))}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            dir="ltr"
                            className="text-teal-300 font-mono hover:text-teal-100 underline underline-offset-2 decoration-teal-500/30 block w-fit"
                          >
                            {r.username}
                          </a>
                        ) : (
                          <span dir="ltr" className="text-teal-300 font-mono block w-fit">
                            {r.username}
                          </span>
                        )}
                        <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
                          <MonitorSmartphone size={12} className="text-slate-500 shrink-0" />
                          <span>{sysParts.length ? sysParts.join(' · ') : 'نامشخص'}</span>
                        </div>
                      </td>
                      <td className="p-3 text-amber-100/95 min-w-[220px] max-w-md whitespace-pre-wrap break-words leading-relaxed text-xs">
                        <div>{r.reason || '—'}</div>
                        {r.suggestedLyrics ? (
                          <span className="inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 rounded bg-teal-500/15 text-teal-200 text-[10px] font-bold">
                            <FileText size={11} /> دارای متن شعر پیشنهادی
                          </span>
                        ) : null}
                      </td>
                      <td className="p-3 text-slate-400 text-xs whitespace-nowrap tabular-nums">
                        {formatFaDate(r.at)}
                      </td>
                      <td className="p-3 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedReport(r);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-200"
                        >
                          <Eye size={13} />
                          مشاهده
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-slate-500 leading-6 px-1">
        گزارش نواها، لیست‌های پخش، نمایه‌ها و گزارش‌های فنی همراه با جزئیات دستگاه و زبان کاربر اینجا ثبت می‌شوند.
      </p>

      {selectedReport && (
        <div
          className="fixed inset-0 z-[260] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          dir="rtl"
          onClick={() => setSelectedReport(null)}
        >
          <div
            className="w-full max-w-2xl bg-[var(--kh-bg-elevated)] border border-white/12 rounded-[var(--kh-radius-lg)] shadow-2xl overflow-hidden max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={18} className="text-amber-400 shrink-0" />
                <h3 className="text-sm sm:text-base font-black text-white truncate">
                  جزئیات کامل گزارش — {KIND_LABEL[selectedReport.kind]}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar text-sm">
              <div className="rounded-xl bg-black/30 border border-white/8 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-400">متن کامل دلیل گزارش</span>
                  {selectedReport.reasonCode ? (
                    <span className="text-[11px] font-mono text-amber-300/90 bg-amber-500/10 px-2 py-0.5 rounded" dir="ltr">
                      {selectedReport.reasonCode}
                    </span>
                  ) : null}
                </div>
                <p className="text-sm text-amber-100 leading-7 whitespace-pre-wrap break-words">
                  {selectedReport.reason || 'دلیلی ثبت نشده است.'}
                </p>
              </div>

              {selectedReport.suggestedLyrics ? (
                <div className="rounded-xl bg-teal-950/35 border border-teal-500/25 p-4 space-y-2">
                  <div className="text-xs font-bold text-teal-300 flex items-center gap-1.5">
                    <FileText size={14} />
                    متن شعر پیشنهادی کاربر
                  </div>
                  <p className="text-sm text-teal-50 leading-7 whitespace-pre-wrap break-words">
                    {selectedReport.suggestedLyrics}
                  </p>
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-white/[0.03] border border-white/8 p-3 space-y-1">
                  <span className="text-slate-400 block">محتوای گزارش‌شده</span>
                  {toContentUrl(selectedReport.kind, selectedReport.targetId) ? (
                    <a
                      href={toContentUrl(selectedReport.kind, selectedReport.targetId)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-white hover:text-amber-300 inline-flex items-center gap-1 break-words"
                    >
                      <span>{selectedReport.targetTitle}</span>
                      <ExternalLink size={12} />
                    </a>
                  ) : (
                    <span className="font-bold text-white break-words block">{selectedReport.targetTitle}</span>
                  )}
                  <p className="text-slate-400">{selectedReport.targetSubtitle}</p>
                </div>

                <div className="rounded-xl bg-white/[0.03] border border-white/8 p-3 space-y-1">
                  <span className="text-slate-400 block">گزارش‌دهنده و زمان</span>
                  {safeSeoHandle(selectedReport.username) ? (
                    <a
                      href={`/u/${encodeURIComponent(safeSeoHandle(selectedReport.username))}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      dir="ltr"
                      className="font-mono font-bold text-teal-300 hover:text-teal-200 inline-block"
                    >
                      @{safeSeoHandle(selectedReport.username)}
                    </a>
                  ) : (
                    <span dir="ltr" className="font-mono font-bold text-teal-300 inline-block">
                      {selectedReport.username}
                    </span>
                  )}
                  <p className="text-slate-400 tabular-nums">{formatFaDate(selectedReport.at)}</p>
                </div>

                <div className="rounded-xl bg-white/[0.03] border border-white/8 p-3 space-y-1.5 sm:col-span-2">
                  <span className="text-slate-400 block font-bold">اطلاعات فنی دستگاه و نشست</span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
                    <div>
                      <span className="text-[11px] text-slate-500 block">دستگاه</span>
                      <span className="text-slate-200 font-bold">
                        {DEVICE_LABEL[selectedReport.device || 'unknown'] || selectedReport.device || 'نامشخص'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">سیستم‌عامل</span>
                      <span className="text-slate-200 font-bold">{selectedReport.os || 'نامشخص'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">مرورگر / کلاینت</span>
                      <span className="text-slate-200 font-bold">{selectedReport.browser || 'نامشخص'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">زبان کلاینت</span>
                      <span className="text-slate-200 font-mono" dir="ltr">{selectedReport.language || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">پلتفرم</span>
                      <span className="text-slate-200 font-mono" dir="ltr">{selectedReport.platform || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">محل ارسال گزارش</span>
                      <span className="text-slate-200 font-mono" dir="ltr">{selectedReport.sourceView || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">نسخه اپلیکیشن</span>
                      <span className="text-slate-200 font-mono" dir="ltr">{selectedReport.appVersion || '—'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">نقش کاربر</span>
                      <span className="text-slate-200 font-mono" dir="ltr">{selectedReport.reporterRole || 'user'}</span>
                    </div>
                    <div>
                      <span className="text-[11px] text-slate-500 block">شناسه نشست (IP Hash)</span>
                      <span className="text-slate-300 font-mono" dir="ltr">{selectedReport.ipHash || '—'}</span>
                    </div>
                  </div>
                  {selectedReport.userAgent ? (
                    <div className="pt-2 border-t border-white/5">
                      <span className="text-[11px] text-slate-500 block">User-Agent</span>
                      <code className="text-[11px] font-mono text-slate-400 break-all block mt-0.5" dir="ltr">
                        {selectedReport.userAgent}
                      </code>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-white/10 flex justify-end">
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="px-4 py-2 rounded-xl bg-white/8 hover:bg-white/12 text-xs font-bold text-slate-200"
              >
                بستن
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
