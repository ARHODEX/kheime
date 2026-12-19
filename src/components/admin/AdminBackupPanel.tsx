import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Clock,
  Database,
  Download,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';

type BackupRow = {
  filename: string;
  sizeBytes: number;
  sizeLabel: string;
  createdAt: number;
};

type BackupStatus = {
  dir: string;
  mongoUriConfigured: boolean;
  toolsAvailable: boolean;
  autoIntervalHours: number;
  nextAutoAt: number;
  manifest: {
    lastRunAt: number | null;
    lastSuccessAt: number | null;
    lastError: string | null;
    lastFilename: string | null;
    lastReason: string | null;
  };
  backups: BackupRow[];
};

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
};

function formatWhen(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
}

export function AdminBackupPanel({ adminFetch, isOwner }: Props) {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [jsonImportBusy, setJsonImportBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/backups');
      if (!res.ok) throw new Error(String(res.status));
      setStatus((await res.json()) as BackupStatus);
    } catch {
      toast.error('بارگذاری وضعیت بکاپ ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const runBackup = async () => {
    setRunning(true);
    try {
      const res = await adminFetch('/api/admin/backups/run', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'failed');
      toast.success(`بکاپ ساخته شد: ${data.filename}`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بکاپ ناموفق بود');
    } finally {
      setRunning(false);
    }
  };

  const downloadBackup = (filename: string) => {
    const a = document.createElement('a');
    a.href = `/api/admin/backups/${encodeURIComponent(filename)}/download`;
    a.download = filename;
    a.click();
  };

  const deleteBackup = async (filename: string) => {
    if (!window.confirm(`فایل «${filename}» حذف شود؟`)) return;
    try {
      const res = await adminFetch(`/api/admin/backups/${encodeURIComponent(filename)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(String(res.status));
      toast.success('بکاپ حذف شد');
      await load();
    } catch {
      toast.error('حذف ناموفق بود');
    }
  };

  const importArchive = async (file: File, dropExisting: boolean) => {
    if (
      !window.confirm(
        dropExisting
          ? 'بازیابی با جایگزینی کامل دیتابیس انجام می‌شود. ادامه می‌دهید؟'
          : 'بازیابی روی دیتابیس فعلی merge می‌شود. ادامه می‌دهید؟',
      )
    ) {
      return;
    }
    setImportBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('dropExisting', dropExisting ? '1' : '0');
      form.append('keepCopy', '1');
      const res = await adminFetch('/api/admin/backups/import', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'restore_failed');
      toast.success('بازیابی MongoDB انجام شد');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازیابی ناموفق بود');
    } finally {
      setImportBusy(false);
    }
  };

  if (loading && !status) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-400">
        <Loader2 className="animate-spin ml-2" size={20} />
        در حال بارگذاری…
      </div>
    );
  }

  const manifest = status?.manifest;
  const ready = Boolean(status?.mongoUriConfigured && status?.toolsAvailable);

  return (
    <div className="space-y-6 max-w-5xl font-sans" dir="rtl">
      <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 shadow-xl overflow-hidden p-6 sm:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
          <div>
            <h2 className="text-2xl font-black text-white flex items-center gap-2">
              <Archive className="text-teal-400" size={24} />
              بکاپ MongoDB
            </h2>
            <p className="text-sm text-slate-400 mt-2 leading-6">
              هر {status?.autoIntervalHours ?? 3} ساعت یک‌بار بکاپ خودکار در مسیر سرور ذخیره می‌شود. از اینجا می‌توانید
              دانلود، بازیابی یا بکاپ دستی بگیرید.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-white/10 text-slate-300 hover:bg-white/5 text-xs font-bold"
            >
              <RefreshCw size={14} />
              به‌روزرسانی
            </button>
            <button
              type="button"
              disabled={!ready || running}
              onClick={() => void runBackup()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] disabled:opacity-50 text-[var(--kh-accent-ink)] text-xs font-bold"
            >
              {running ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
              بکاپ الان
            </button>
          </div>
        </div>

        {!status?.mongoUriConfigured ? (
          <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100 flex items-start gap-2">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>MONGO_URI در `.env` تنظیم نشده — بکاپ MongoDB فعال نیست.</span>
          </div>
        ) : null}

        {status?.mongoUriConfigured && !status.toolsAvailable ? (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100 flex items-start gap-2">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>ابزار `mongodump` / `mongorestore` روی سرور نصب نیست.</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-xl bg-black/20 border border-white/5 p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1">آخرین بکاپ موفق</p>
            <p className="text-sm font-bold text-[var(--kh-accent-ink)]">{formatWhen(manifest?.lastSuccessAt)}</p>
            <p className="text-[11px] text-slate-400 mt-1 truncate">{manifest?.lastFilename || '—'}</p>
          </div>
          <div className="rounded-xl bg-black/20 border border-white/5 p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1 flex items-center gap-1">
              <Clock size={12} /> بکاپ بعدی
            </p>
            <p className="text-sm font-bold text-white">{formatWhen(status?.nextAutoAt)}</p>
            <p className="text-[11px] text-slate-400 mt-1">خودکار هر {status?.autoIntervalHours ?? 3} ساعت</p>
          </div>
          <div className="rounded-xl bg-black/20 border border-white/5 p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1 flex items-center gap-1">
              <HardDrive size={12} /> مسیر ذخیره
            </p>
            <p className="text-xs font-mono text-teal-300 break-all leading-5" dir="ltr">
              {status?.dir}
            </p>
          </div>
          <div className="rounded-xl bg-black/20 border border-white/5 p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-1">تعداد فایل‌ها</p>
            <p className="text-2xl font-black text-white">{status?.backups.length ?? 0}</p>
            {manifest?.lastError ? (
              <p className="text-[10px] text-rose-300 mt-1 line-clamp-2">{manifest.lastError}</p>
            ) : null}
          </div>
        </div>
      </div>

      <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 shadow-xl overflow-hidden">
        <div className="p-5 border-b border-white/5">
          <h3 className="text-lg font-black text-white">فایل‌های بکاپ</h3>
          <p className="text-xs text-slate-400 mt-1">آرشیو gzip از mongodump — قابل دانلود برای نگهداری خارج از سرور.</p>
        </div>
        {status?.backups.length ? (
          <div className="overflow-x-auto">
            <table className="admin-stack w-full text-sm">
              <thead>
                <tr className="text-[10px] uppercase tracking-widest text-slate-500 border-b border-white/5">
                  <th className="text-right px-5 py-3 font-black">فایل</th>
                  <th className="text-right px-5 py-3 font-black">حجم</th>
                  <th className="text-right px-5 py-3 font-black">تاریخ</th>
                  <th className="text-left px-5 py-3 font-black">عملیات</th>
                </tr>
              </thead>
              <tbody>
                {status.backups.map((row) => (
                  <tr key={row.filename} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                    <td className="px-5 py-3 font-mono text-xs text-slate-200" dir="ltr">
                      {row.filename}
                    </td>
                    <td className="px-5 py-3 text-slate-300">{row.sizeLabel}</td>
                    <td className="px-5 py-3 text-slate-400">{formatWhen(row.createdAt)}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => downloadBackup(row.filename)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-600/20 text-teal-300 hover:bg-teal-600/30 text-xs font-bold"
                        >
                          <Download size={14} />
                          دانلود
                        </button>
                        {isOwner ? (
                          <button
                            type="button"
                            onClick={() => void deleteBackup(row.filename)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600/15 text-rose-300 hover:bg-rose-600/25 text-xs font-bold"
                          >
                            <Trash2 size={14} />
                            حذف
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-10 text-center text-slate-500 text-sm">هنوز فایل بکاپی ثبت نشده است.</div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 p-6">
          <h3 className="text-lg font-black text-white flex items-center gap-2 mb-2">
            <Upload size={18} className="text-amber-400" />
            بازیابی (Import)
          </h3>
          <p className="text-xs text-slate-400 mb-4 leading-6">
            فایل `.archive.gz` از mongodump را آپلود کنید. فقط مالک سیستم می‌تواند بازیابی کند.
          </p>
          {isOwner ? (
            <div className="space-y-3">
              <label className="flex items-center justify-center gap-2 w-full py-3 rounded-xl border border-dashed border-white/15 bg-black/20 text-sm font-bold text-slate-300 hover:bg-black/30 cursor-pointer">
                {importBusy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
                {importBusy ? 'در حال بازیابی…' : 'آپلود و بازیابی (merge)'}
                <input
                  type="file"
                  accept=".gz,application/gzip,.archive.gz"
                  className="hidden"
                  disabled={importBusy || !ready}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void importArchive(file, false);
                  }}
                />
              </label>
              <label className="flex items-center justify-center gap-2 w-full py-3 rounded-xl border border-rose-500/30 bg-rose-500/10 text-sm font-bold text-rose-200 hover:bg-rose-500/15 cursor-pointer">
                {importBusy ? <Loader2 size={16} className="animate-spin" /> : <AlertTriangle size={16} />}
                {importBusy ? 'در حال بازیابی…' : 'جایگزینی کامل دیتابیس (--drop)'}
                <input
                  type="file"
                  accept=".gz,application/gzip,.archive.gz"
                  className="hidden"
                  disabled={importBusy || !ready}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void importArchive(file, true);
                  }}
                />
              </label>
            </div>
          ) : (
            <p className="text-xs text-slate-500">فقط مالک (owner) می‌تواند import انجام دهد.</p>
          )}
        </div>

        <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 p-6">
          <h3 className="text-lg font-black text-white flex items-center gap-2 mb-2">
            <Database size={18} className="text-[var(--kh-accent-hover)]" />
            خروجی JSON (کاربران و تنظیمات)
          </h3>
          <p className="text-xs text-slate-400 mb-4 leading-6">
            برای انتقال سبک‌تر داده‌های اپ — جدا از آرشیو MongoDB.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await adminFetch('/api/admin/database/export');
                  if (!res.ok) throw new Error(String(res.status));
                  const blob = await res.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `khime-db-export-${Date.now()}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  toast.success('خروجی JSON دانلود شد');
                } catch {
                  toast.error('Export JSON ناموفق بود');
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-bold"
            >
              <Download size={14} />
              Export JSON
            </button>
            {isOwner ? (
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-[var(--kh-accent-ink)] text-xs font-bold cursor-pointer">
                {jsonImportBusy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                {jsonImportBusy ? 'Import…' : 'Import JSON'}
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  disabled={jsonImportBusy}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (!window.confirm('Import کاربران از JSON merge می‌شود. ادامه؟')) return;
                    setJsonImportBusy(true);
                    try {
                      const form = new FormData();
                      form.append('file', file);
                      const res = await adminFetch('/api/admin/database/import', { method: 'POST', body: form });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || 'import failed');
                      toast.success(`Import OK — ${data.importedUsers} کاربر`);
                    } catch {
                      toast.error('Import JSON ناموفق بود');
                    } finally {
                      setJsonImportBusy(false);
                      e.target.value = '';
                    }
                  }}
                />
              </label>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
