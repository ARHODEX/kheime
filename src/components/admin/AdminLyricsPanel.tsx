import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Loader2, RefreshCw } from 'lucide-react';
import { AdminLyricsBulkPanel } from './AdminLyricsBulkPanel';
import { AdminLyricsAutoScanPanel } from './AdminLyricsAutoScanPanel';
import { LyricsBadge } from '../khime/components/tracks/LyricsBadge';
import { adminFetch } from '../../lib/adminFetch';
import { AdminButton, AdminPageHeader } from './ui/AdminPrimitives';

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
    <div className="max-w-[1440px] mx-auto space-y-5" dir="rtl">
      <AdminPageHeader
        icon={<FileText size={18} />}
        title="متن نوا و لیریکس"
        description="مدیریت متن ساده و زمان‌دار (Synced)، جستجوی خودکار از lrclib.net و درون‌ریزی دسته‌ای JSON."
        meta={storedLyricsCount > 0 ? `${storedLyricsCount.toLocaleString('fa-IR')} متن ذخیره‌شده` : undefined}
        actions={
          <AdminButton variant="secondary" size="sm" onClick={handleSyncMeili} disabled={isSyncing}>
            {isSyncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            {isSyncing ? 'در حال همگام‌سازی…' : 'بروزرسانی ایندکس جستجو'}
          </AdminButton>
        }
        subTabs={[
          { id: 'auto', label: 'اسکن خودکار و مدیریت' },
          { id: 'bulk', label: 'ایمپورت و اکسپورت JSON' },
        ]}
        activeSubTab={tab}
        onSubTabChange={(id) => setTab(id as 'auto' | 'bulk')}
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-xs text-[var(--kh-text-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <LyricsBadge kind="synced" />
          <span>متن زمان‌دار (Synced)</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <LyricsBadge kind="plain" />
          <span>متن ساده</span>
        </span>
      </div>

      {syncStatus ? (
        <div
          className={`p-3 rounded-[var(--kh-radius-md)] border text-xs font-semibold ${
            syncStatus.type === 'success'
              ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-teal-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          {syncStatus.message}
        </div>
      ) : null}

      {tab === 'auto' ? (
        <AdminLyricsAutoScanPanel onCatalogChanged={() => void load()} />
      ) : (
        <AdminLyricsBulkPanel storedCount={storedLyricsCount} onDone={() => void load()} />
      )}
    </div>
  );
}
