import React, { useCallback, useEffect, useState } from 'react';
import { AdminLyricsBulkPanel } from './AdminLyricsBulkPanel';
import { Loader2 } from 'lucide-react';

function adminFetch(input: string, init?: RequestInit) {
  return fetch(input, { ...init, credentials: 'include', cache: 'no-store' });
}

export default function AdminLyricsPanel() {
  const [storedLyricsCount, setStoredLyricsCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{ type: 'success' | 'error', message: string } | null>(null);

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
    <div className="max-w-6xl">
      <div className="mb-6">
        <button
          onClick={handleSyncMeili}
          disabled={isSyncing}
          className="flex items-center gap-2 bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] font-bold py-2 px-4 rounded-xl disabled:opacity-50 transition-colors"
        >
          {isSyncing ? <Loader2 size={18} className="animate-spin" /> : null}
          {isSyncing ? 'در حال همگام‌سازی...' : 'همگام‌سازی لیریک‌ها با موتور جستجو'}
        </button>
        {syncStatus && (
          <div className={`mt-3 p-3 rounded-xl text-sm font-bold ${syncStatus.type === 'success' ? 'bg-[var(--kh-accent-soft)] text-teal-400' : 'bg-red-500/10 text-red-400'}`}>
            {syncStatus.message}
          </div>
        )}
      </div>
      <AdminLyricsBulkPanel storedCount={storedLyricsCount} onDone={() => void load()} />
    </div>
  );
}
