import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Search,
  Upload,
} from 'lucide-react';
import { adminFetch } from '../../../lib/adminFetch';
import type { StudioLyricSegment, ValidationSummary } from '../../../../src/shared/aiLyricsTypes';
import { AdminButton, adminInputClass } from '../ui/AdminPrimitives';

type SubtitleSourceFilter = 'all' | 'youtube' | 'lrclib' | 'aparat' | 'manual';

interface SubtitleCandidate {
  id: string;
  source: 'youtube' | 'lrclib' | 'aparat' | 'manual';
  externalId: string;
  title: string;
  artistOrChannel: string;
  durationSec?: number;
  thumbnailUrl?: string;
  url: string;
  hasTimedSubtitles: boolean;
  subtitleLangs: string[];
  matchScore: number;
  note?: string;
}

export interface InlineSubtitleSearchPanelProps {
  trackKey: string;
  trackTitle: string;
  trackArtist: string;
  durationSec?: number;
  langHint?: string;
  onDraftImported: (payload: {
    draftSegments: StudioLyricSegment[];
    validation: ValidationSummary;
    message: string;
  }) => void;
}

const SOURCE_LABELS: Record<SubtitleSourceFilter, string> = {
  all: 'همه منابع',
  youtube: 'یوتیوب',
  lrclib: 'LRCLIB',
  aparat: 'آپارات',
  manual: 'آپلود / پیست SRT-VTT-LRC',
};

function formatSec(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function InlineSubtitleSearchPanel({
  trackKey,
  trackTitle,
  trackArtist,
  durationSec,
  langHint = 'fa',
  onDraftImported,
}: InlineSubtitleSearchPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState(`${trackArtist} ${trackTitle}`.trim());
  const [sourceFilter, setSourceFilter] = useState<SubtitleSourceFilter>('all');
  const [results, setResults] = useState<SubtitleCandidate[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [searching, setSearching] = useState(false);
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    setQuery(`${trackArtist} ${trackTitle}`.trim());
    setResults([]);
    setWarnings([]);
    setHasSearched(false);
    setErrorMsg(null);
  }, [trackKey, trackTitle, trackArtist]);

  const runSearch = useCallback(async () => {
    if (sourceFilter === 'manual') return;
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setErrorMsg(null);
    setWarnings([]);
    try {
      const params = new URLSearchParams({
        q,
        title: trackTitle,
        artist: trackArtist,
        source: sourceFilter,
      });
      if (durationSec && durationSec > 0) {
        params.set('durationSec', String(Math.round(durationSec)));
      }
      const res = await adminFetch(`/api/admin/lyrics/subtitle-search?${params.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(String(data?.message || 'خطا در جستجوی زیرنویس زمان‌دار.'));
        return;
      }
      setResults(Array.isArray(data.results) ? data.results : []);
      setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      setHasSearched(true);
    } catch {
      setErrorMsg('ارتباط با سرور هنگام جستجوی زیرنویس برقرار نشد.');
    } finally {
      setSearching(false);
    }
  }, [durationSec, query, sourceFilter, trackArtist, trackTitle]);

  const handleExtract = async (payload: {
    id: string;
    source: 'youtube' | 'lrclib' | 'aparat' | 'manual';
    externalId?: string;
    rawText?: string;
  }) => {
    setExtractingId(payload.id);
    setErrorMsg(null);
    try {
      const res = await adminFetch('/api/admin/lyrics/subtitle-extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackPath: trackKey,
          source: payload.source,
          externalId: payload.externalId || '',
          rawText: payload.rawText || '',
          langHint: langHint === 'auto' ? 'fa' : langHint,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(String(data?.message || 'استخراج زیرنویس زمان‌دار ناموفق بود.'));
        return;
      }
      onDraftImported({
        draftSegments: Array.isArray(data.draftSegments) ? data.draftSegments : [],
        validation: data.validation,
        message: String(data.message || 'زیرنویس زمان‌دار در صف انتظار بازبینی ذخیره شد.'),
      });
      if (payload.source === 'manual') {
        setManualText('');
      }
    } catch {
      setErrorMsg('خطا در ارسال درخواست استخراج زیرنویس.');
    } finally {
      setExtractingId(null);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 250_000) {
      setErrorMsg('حجم فایل زیرنویس نباید بیشتر از ۲۵۰ کیلوبایت باشد.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setManualText(text);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  return (
    <div
      className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface)] overflow-hidden"
      dir="rtl"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Search size={14} className="text-[var(--kh-accent)] shrink-0" />
          <span className="font-semibold text-[var(--kh-text-primary)]">
            جستجوی سریع زیرنویس زمان‌دار (حالت Inline بدون AI)
          </span>
          <span className="text-[11px] text-[var(--kh-text-muted)]">
            یوتیوب · LRCLIB · آپارات · آپلود SRT/VTT/LRC
          </span>
        </div>
        {expanded ? <ChevronUp size={14} className="text-zinc-400" /> : <ChevronDown size={14} className="text-zinc-400" />}
      </button>

      {expanded && (
        <div className="p-3.5 border-t border-[var(--kh-border-subtle)] space-y-3 text-xs">
          {/* Source Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(Object.keys(SOURCE_LABELS) as SubtitleSourceFilter[]).map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`px-2.5 py-1 rounded-lg border text-[11px] transition-colors cursor-pointer ${
                  sourceFilter === src
                    ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-[var(--kh-accent-hover)] font-semibold'
                    : 'bg-black/20 border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                {SOURCE_LABELS[src]}
              </button>
            ))}
          </div>

          {sourceFilter !== 'manual' ? (
            <>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void runSearch();
                    }
                  }}
                  placeholder="نام مداح و عنوان نوا..."
                  className={`${adminInputClass} flex-1`}
                />
                <AdminButton
                  size="sm"
                  variant="primary"
                  disabled={searching || !query.trim()}
                  onClick={() => void runSearch()}
                >
                  {searching ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                  جستجو
                </AdminButton>
              </div>

              {warnings.length > 0 && (
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 text-[11px] text-amber-200 space-y-0.5">
                  {warnings.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {errorMsg && (
                <div className="flex items-start gap-2 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-[11px] text-red-200">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {results.length > 0 ? (
                <div className="max-h-72 overflow-y-auto space-y-2 custom-scrollbar pl-1">
                  {results.map((cand) => (
                    <div
                      key={cand.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-2.5 rounded-xl border border-white/10 bg-black/25 hover:bg-white/[0.03]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        {cand.thumbnailUrl ? (
                          <img
                            src={cand.thumbnailUrl}
                            alt=""
                            className="w-16 h-10 rounded-lg object-cover shrink-0 bg-black/40"
                          />
                        ) : (
                          <div className="w-16 h-10 rounded-lg bg-white/5 flex items-center justify-center shrink-0">
                            <FileText size={16} className="text-zinc-500" />
                          </div>
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-white truncate max-w-[260px]">
                              {cand.title}
                            </span>
                            {cand.hasTimedSubtitles ? (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px]">
                                <CheckCircle2 size={10} />
                                دارای زیرنویس زمان‌دار
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-zinc-500/15 text-zinc-400 text-[10px]">
                                بدون زمان‌بندی عمومی
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                            <span>{SOURCE_LABELS[cand.source]}</span>
                            {cand.artistOrChannel ? <span>· {cand.artistOrChannel}</span> : null}
                            <span className="inline-flex items-center gap-0.5 tabular-nums kh-ltr">
                              <Clock size={10} /> {formatSec(cand.durationSec)}
                            </span>
                            <span className="text-emerald-400/90 tabular-nums">
                              تطابق {cand.matchScore}٪
                            </span>
                          </div>
                          {cand.note && (
                            <div className="text-[10px] text-zinc-500">{cand.note}</div>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <a
                          href={cand.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white"
                          title="مشاهده منبع"
                        >
                          <ExternalLink size={13} />
                        </a>
                        {cand.hasTimedSubtitles && (
                          <AdminButton
                            size="sm"
                            variant="primary"
                            disabled={extractingId !== null}
                            onClick={() =>
                              void handleExtract({
                                id: cand.id,
                                source: cand.source,
                                externalId: cand.externalId,
                              })
                            }
                          >
                            {extractingId === cand.id ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Download size={12} />
                            )}
                            ارسال به بازبینی
                          </AdminButton>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              ) : hasSearched && !searching ? (
                <div className="py-4 text-center text-[11px] text-zinc-500">
                  نتیجه‌ای با زیرنویس زمان‌دار پیدا نشد. می‌توانید فایل SRT/VTT/LRC را از تب «آپلود / پیست» وارد کنید.
                </div>
              ) : null}
            </>
          ) : (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>محتوای فایل SRT، WebVTT، LRC، YouTube JSON3 یا TimedText XML را اینجا پیست یا بارگذاری کنید:</span>
                <label className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 cursor-pointer">
                  <Upload size={12} />
                  انتخاب فایل
                  <input
                    type="file"
                    accept=".srt,.vtt,.lrc,.json,.xml,.txt"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
              </div>
              <textarea
                rows={5}
                dir="auto"
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder={'[00:12.50] یا حسین غریب مادر\n[00:17.20] سلام بر لب تشنه کربلا...'}
                className={`${adminInputClass} font-mono text-[11px] leading-relaxed`}
              />
              {errorMsg && (
                <div className="flex items-start gap-2 rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-[11px] text-red-200">
                  <AlertCircle size={13} className="shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
              <div className="flex justify-end">
                <AdminButton
                  size="sm"
                  variant="primary"
                  disabled={extractingId !== null || !manualText.trim()}
                  onClick={() =>
                    void handleExtract({
                      id: 'manual',
                      source: 'manual',
                      rawText: manualText,
                    })
                  }
                >
                  {extractingId === 'manual' ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : (
                    <Download size={12} />
                  )}
                  تبدیل و ذخیره در انتظار بازبینی
                </AdminButton>
              </div>
            </div>
          )}

          <div className="text-[10px] text-zinc-500">
            تمامی زیرنویس‌های دریافت‌شده فقط در صف «در انتظار بازبینی» ذخیره می‌شوند و تا تأیید و انتشار دستی، متن فعلی ترک تغییر نمی‌کند.
          </div>
        </div>
      )}
    </div>
  );
}
