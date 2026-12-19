import React, { useRef, useState } from 'react';
import {
  Upload,
  Download,
  FileJson,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Archive,
} from 'lucide-react';
import { toast } from 'sonner';

type ImportStats = {
  importItems: number;
  withLyrics: number;
  matched: number;
  saved: number;
  unmatched: number;
  skippedEmptyLyrics: number;
  duplicateMatches: number;
  unmatchedSamples: Array<{ title: string; artist: string; reason: string }>;
  createdDateUpdatesCount?: number;
  playlistAssignmentsCount?: number;
};

type ImportResult = {
  success: boolean;
  stats: ImportStats;
  storedTotal: number;
};

function adminFetch(input: string, init?: RequestInit) {
  return fetch(input, { ...init, credentials: 'include', cache: 'no-store' });
}

const REASON_FA: Record<string, string> = {
  not_found: 'در کاتالوگ یافت نشد',
  ambiguous_title: 'عنوان تکراری',
  no_title: 'بدون عنوان',
  no_lyrics: 'بدون متن',
  file_base: '—',
  title_artist: '—',
  title_unique: '—',
};

export function AdminLyricsBulkPanel({
  storedCount,
  onDone,
}: {
  storedCount: number;
  onDone?: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState<'json' | 'gzip' | null>(null);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [overwrite, setOverwrite] = useState(true);

  const onFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    setFileName(f ? f.name : null);
    setResult(null);
  };

  const runImport = async () => {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      toast.error('فایل JSON را انتخاب کنید');
      return;
    }
    setImporting(true);
    setProgress(12);
    setResult(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      setProgress(35);
      const res = await adminFetch(
        `/api/admin/lyrics/import?overwrite=${overwrite ? '1' : '0'}`,
        { method: 'POST', body: fd },
      );
      setProgress(88);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { message?: string; error?: string }).message || data.error || 'import_failed');
      }
      setResult(data as ImportResult);
      setProgress(100);
      const s = (data as ImportResult).stats;
      const parts = [
        `${s.saved.toLocaleString('fa-IR')} لیریکس ذخیره شد`,
        ...(s.createdDateUpdatesCount ? [`${s.createdDateUpdatesCount.toLocaleString('fa-IR')} تاریخ آپدیت شد`] : []),
        ...(s.playlistAssignmentsCount ? [`${s.playlistAssignmentsCount.toLocaleString('fa-IR')} به پلی‌لیست اضافه شد`] : []),
      ];
      toast.success(parts.join(' | '));
      onDone?.();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'ایمپورت ناموفق بود');
      setProgress(0);
    } finally {
      setImporting(false);
      window.setTimeout(() => setProgress(0), 1200);
    }
  };

  const runExport = async (format: 'json' | 'gzip') => {
    setExporting(format);
    try {
      const res = await adminFetch(`/api/admin/lyrics/export?format=${format === 'gzip' ? 'gzip' : 'json'}`);
      if (!res.ok) throw new Error('export_failed');
      const blob = await res.blob();
      const stamp = new Date().toISOString().slice(0, 10);
      const name = format === 'gzip' ? `khime-lyrics-${stamp}.json.gz` : `khime-lyrics-${stamp}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('اکسپورت دانلود شد');
    } catch {
      toast.error('اکسپورت ناموفق بود');
    } finally {
      setExporting(null);
    }
  };

  const stats = result?.stats;

  return (
    <section
      className="relative overflow-hidden rounded-[var(--kh-radius-xl)] border border-[var(--kh-border-accent)] bg-[var(--adm-bg-surface)] "
      dir="rtl"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 -left-24 h-64 w-64 rounded-full bg-[var(--kh-accent-soft)] blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-20 -right-16 h-56 w-56 rounded-full bg-[var(--kh-accent-soft)] blur-3xl"
      />

      <div className="relative p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.25em] text-teal-400/90 flex items-center gap-2">
              <Sparkles size={14} /> مدیریت دستی لیریکس
            </p>
            <h3 className="text-xl sm:text-2xl font-black text-white mt-1">ایمپورت و اکسپورت JSON</h3>
            <p className="text-sm text-slate-400 mt-2 max-w-xl leading-relaxed">
              فایل JSON ایمپورت کنید — سرور با عنوان و مداح کاتالوگ مچ می‌کند و لیریکس را ذخیره می‌کند.
            </p>
            <details className="mt-3 max-w-xl">
              <summary className="text-xs text-teal-400/80 font-bold cursor-pointer select-none">
                فرمت JSON مورد انتظار ▾
              </summary>
              <pre className="mt-2 rounded-xl bg-black/40 border border-white/10 p-3 text-[10px] text-slate-300 overflow-x-auto leading-relaxed font-mono whitespace-pre">{`{
  "artists": [
    {
      "name": "نام مداح",
      "items": [
        {
          "music_name": "عنوان نوحه",
          "lyrics": "متن شعر...",
          "created_date": "2026-04-02",
          "playlists": [
            { "id": 1, "name": "نام پلی‌لیست" }
          ],
          "files": { "audio_file": "نام_فایل.mp3" }
        }
      ]
    }
  ]
}`}</pre>
            </details>
          </div>
          <div className="text-left shrink-0 px-4 py-3 rounded-[var(--kh-radius-lg)] bg-black/30 border border-white/10">
            <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">ذخیره‌شده</p>
            <p className="text-2xl font-black text-teal-300 tabular-nums">
              {storedCount.toLocaleString('fa-IR')}
            </p>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div className="rounded-[var(--kh-radius-lg)] border border-white/10 bg-black/25 p-5 space-y-4">
            <div className="flex items-center gap-2 text-white font-black">
              <Upload size={18} className="text-teal-400" />
              ایمپورت
            </div>

            <label
              className={`flex flex-col items-center justify-center gap-3 min-h-[140px] rounded-[var(--kh-radius-lg)] border-2 border-dashed transition-colors cursor-pointer ${
                fileName
                  ? 'border-[var(--kh-border-accent)] bg-teal-500/5'
                  : 'border-white/15 hover:border-[var(--kh-border-accent)] hover:bg-white/[0.02]'
              }`}
            >
              <input
                ref={fileRef}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                onChange={onFilePick}
              />
              <FileJson size={32} className={fileName ? 'text-teal-400' : 'text-slate-500'} />
              <span className="text-sm font-bold text-slate-300 text-center px-4">
                {fileName || 'فایل JSON را بکشید یا کلیک کنید'}
              </span>
              <span className="text-[10px] text-slate-500">حداکثر ۳۲ مگابایت · artists[] یا items[]</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(e) => setOverwrite(e.target.checked)}
                className="rounded"
              />
              لیریکس موجود را بازنویسی کن
            </label>

            <button
              type="button"
              disabled={importing || !fileName}
              onClick={() => void runImport()}
              className="w-full py-3 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] font-black text-sm  disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              {importing ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
              شروع ایمپورت و مچ با کاتالوگ
            </button>

            {importing || progress > 0 ? (
              <div className="space-y-2">
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] transition-all duration-500"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-500 text-center">
                  {importing ? 'در حال مچ و ذخیره…' : 'تمام'}
                </p>
              </div>
            ) : null}
          </div>

          <div className="rounded-[var(--kh-radius-lg)] border border-white/10 bg-black/25 p-5 space-y-4">
            <div className="flex items-center gap-2 text-white font-black">
              <Download size={18} className="text-[var(--kh-accent-hover)]" />
              اکسپورت
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              همهٔ لیریکس‌های ذخیره‌شده را با ساختار شبیه فایل ایمپورت (گروه‌بندی بر اساس مداح) دانلود کنید.
            </p>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!!exporting}
                onClick={() => void runExport('gzip')}
                className="w-full py-3 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] font-black text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {exporting === 'gzip' ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Archive size={18} />
                )}
                دانلود .json.gz (سبک‌تر)
              </button>
              <button
                type="button"
                disabled={!!exporting}
                onClick={() => void runExport('json')}
                className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 font-bold text-sm inline-flex items-center justify-center gap-2 border border-white/10 disabled:opacity-50"
              >
                {exporting === 'json' ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <FileJson size={16} />
                )}
                دانلود JSON خام
              </button>
            </div>
          </div>
        </div>

        {stats ? (
          <div className="rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-accent)] bg-teal-500/5 p-5 space-y-4 animate-in fade-in duration-300">
            <div className="flex items-center gap-2 text-teal-300 font-black">
              <CheckCircle2 size={20} />
              نتیجهٔ ایمپورت
            </div>
            {/* Primary summary line */}
            <p className="text-sm font-black text-white">
              {[
                `${stats.saved.toLocaleString('fa-IR')} لیریکس ذخیره شد`,
                ...(stats.createdDateUpdatesCount ? [`${stats.createdDateUpdatesCount.toLocaleString('fa-IR')} تاریخ آپدیت شد`] : []),
                ...(stats.playlistAssignmentsCount ? [`${stats.playlistAssignmentsCount.toLocaleString('fa-IR')} به پلی‌لیست اضافه شد`] : []),
              ].join(' | ')}
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
              {[
                { label: 'آیتم در فایل', value: stats.importItems, tone: 'text-white' },
                { label: 'دارای لیریکس', value: stats.withLyrics, tone: 'text-slate-200' },
                { label: 'مچ با کاتالوگ', value: stats.matched, tone: 'text-teal-300' },
                { label: 'ذخیره شد', value: stats.saved, tone: 'text-emerald-300' },
                { label: 'مچ نشد', value: stats.unmatched, tone: 'text-amber-300' },
                { label: 'کل در DB', value: result?.storedTotal ?? 0, tone: 'text-[var(--kh-accent-hover)]' },
              ].map((c) => (
                <div key={c.label} className="rounded-xl bg-black/30 border border-white/5 p-3 text-center">
                  <p className={`text-xl font-black tabular-nums ${c.tone}`}>
                    {c.value.toLocaleString('fa-IR')}
                  </p>
                  <p className="text-[10px] text-slate-500 font-bold mt-1">{c.label}</p>
                </div>
              ))}
            </div>

            {stats.unmatchedSamples?.length ? (
              <div>
                <p className="text-xs font-bold text-amber-200/90 flex items-center gap-1 mb-2">
                  <AlertTriangle size={14} /> نمونهٔ مچ‌نشده (حداکثر ۳۰)
                </p>
                <ul className="max-h-40 overflow-y-auto custom-scrollbar space-y-1 text-[11px]">
                  {stats.unmatchedSamples.map((s, i) => (
                    <li
                      key={`${s.title}-${i}`}
                      className="flex justify-between gap-2 px-2 py-1 rounded-lg bg-black/20 text-slate-400"
                    >
                      <span className="truncate text-slate-300">
                        {s.title} — {s.artist}
                      </span>
                      <span className="shrink-0 text-amber-400/80">
                        {REASON_FA[s.reason] || s.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
