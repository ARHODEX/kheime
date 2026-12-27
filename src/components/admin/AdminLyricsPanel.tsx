import React, { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AdminLyricsBulkPanel } from './AdminLyricsBulkPanel';
import { AdminLyricsAutoScanPanel } from './AdminLyricsAutoScanPanel';
import { LyricsBadge } from '../khime/components/tracks/LyricsBadge';

function adminFetch(input: string, init?: RequestInit) {
  return fetch(input, { ...init, credentials: 'include', cache: 'no-store' });
}

export default function AdminLyricsPanel() {
  const [tab, setTab] = useState<'auto' | 'bulk'>('auto');
  const [storedLyricsCount, setStoredLyricsCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await adminFetch('/api/admin/lyrics-settings');
      if (!res.ok) return;
      const data = await res.json();
      setStoredLyricsCount(data.storedLyricsCount ?? 0);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSyncMeili = async () => {
    setIsSyncing(true);
    setSyncStatus(null);
    try {
      const res = await adminFetch('/api/admin/meili/sync-lyrics', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'sync_failed');
      const indexed = (data as { indexed?: number }).indexed ?? (data as { count?: number }).count ?? 0;
      const took = (data as { took?: number }).took;
      setSyncStatus({
        type: 'success',
        message: `همگام‌سازی کامل شد — ${indexed.toLocaleString('fa-IR')} نوا ایندکس شد${took ? ` (${(took / 1000).toFixed(1)}s)` : ''}`,
      });
      setTimeout(() => setSyncStatus(null), 6000);
    } catch (err) {
      setSyncStatus({ type: 'error', message: err instanceof Error ? err.message : 'خطا در همگام‌سازی.' });
      setTimeout(() => setSyncStatus(null), 5000);
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="max-w-7xl space-y-5" dir="rtl">
      <div className="p-5 rounded-2xl bg-[var(--kh-bg-elevated)] border border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-2">
          <h3 className="text-base font-black text-white">
            مدیریت متن نوا و لیریکس همگام‌سازی‌شده
          </h3>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <LyricsBadge kind="synced" />
              <span>متن زمان‌دار (Synced)</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <LyricsBadge kind="plain" />
              <span>متن ساده (بدون زمان‌بندی)</span>
            </span>
            <span aria-hidden="true" className="hidden sm:inline text-slate-600">·</span>
            <span>جستجوی خودکار از <strong dir="ltr" className="text-teal-300">lrclib.net</strong> بر اساس عنوان انگلیسی متادیتا</span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleSyncMeili}
          disabled={isSyncing}
          className="shrink-0 inline-flex items-center justify-center gap-2 bg-white/[0.08] hover:bg-white/[0.14] border border-white/10 text-white font-bold py-2.5 px-4 rounded-xl disabled:opacity-50 transition-colors text-xs cursor-pointer whitespace-nowrap"
        >
          {isSyncing ? <Loader2 size={15} className="animate-spin" /> : null}
          {isSyncing ? 'در حال همگام‌سازی…' : 'بروزرسانی ایندکس جستجو'}
        </button>
      </div>

      {syncStatus ? (
        <div
          className={`p-3 rounded-xl text-sm font-bold ${
            syncStatus.type === 'success'
              ? 'bg-[var(--kh-accent-soft)] text-teal-400'
              : 'bg-red-500/10 text-red-400'
          }`}
        >
          {syncStatus.message}
        </div>
      ) : null}

      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
        <button
          type="button"
          onClick={() => setTab('auto')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'auto' ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-300 hover:text-white'
          }`}
        >
          اسکن خودکار و مدیریت
        </button>
        <button
          type="button"
          onClick={() => setTab('bulk')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
            tab === 'bulk' ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-300 hover:text-white'
          }`}
        >
          ایمپورت و اکسپورت JSON
        </button>
      </div>

      {tab === 'auto' ? (
        <AdminLyricsAutoScanPanel onCatalogChanged={() => void load()} />
      ) : (
        <AdminLyricsBulkPanel storedCount={storedLyricsCount} onDone={() => void load()} />
      )}
    </div>
  );
}
