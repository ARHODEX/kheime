import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import { managerApi, type ManagerAlbum } from '../lib/managerApi';

export default function AlbumsTab() {
  const [albums, setAlbums] = useState<ManagerAlbum[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [coverTarget, setCoverTarget] = useState<string | null>(null);
  const [coverProgress, setCoverProgress] = useState(0);
  const [uploadingCover, setUploadingCover] = useState(false);
  const coverRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    setLoading(true);
    try { const d = await managerApi.getAlbums(); setAlbums(d.albums); }
    catch { toast.error('✗ بارگذاری آلبوم‌ها ناموفق بود'); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  // Live-ish sync: re-fetch when the operator returns to this tab/window, so
  // album changes made on the admin side (shared catalog) show up here.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void load();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    setBusy(true);
    const tid = toast.loading('در حال ساخت آلبوم…');
    try {
      const res = await managerApi.createAlbum(newName.trim());
      toast.success(`✓ آلبوم «${res?.name || newName.trim()}» ساخته شد`, { id: tid });
      setNewName(''); setShowCreate(false); void load();
    } catch (e) {
      toast.error(`✗ ${e instanceof Error ? e.message : 'خطا در ساخت آلبوم'}`, { id: tid });
    } finally { setBusy(false); }
  };

  const handleRename = async () => {
    if (!renaming || !renameValue.trim()) return;
    setBusy(true);
    try {
      await managerApi.renameAlbum(renaming, renameValue.trim());
      toast.success('✓ نام آلبوم تغییر کرد');
      setRenaming(null); void load();
    } catch (e) {
      toast.error(`✗ ${e instanceof Error ? e.message : 'خطا در تغییر نام'}`);
    } finally { setBusy(false); }
  };

  const handleDelete = async (name: string) => {
    setBusy(true);
    const tid = toast.loading('در حال حذف آلبوم و پاک‌سازی متادیتای ترک‌ها…');
    try {
      const res = await managerApi.deleteAlbum(name);
      const n = Number(res?.trackCount) || 0;
      toast.success(
        n > 0 ? `✓ آلبوم حذف شد — فیلد آلبوم از متادیتای ${n.toLocaleString('fa-IR')} ترک پاک شد` : '✓ آلبوم حذف شد',
        { id: tid },
      );
      setConfirmDelete(null); void load();
    } catch (e) {
      // Surface the real server reason (e.g. «آلبوم خالی نیست…») instead of a generic error.
      toast.error(`✗ ${e instanceof Error ? e.message : 'خطا در حذف آلبوم'}`, { id: tid });
    } finally { setBusy(false); }
  };

  const handleCoverPick = (albumName: string) => {
    setCoverTarget(albumName);
    coverRef.current?.click();
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f || !coverTarget) return;
    setUploadingCover(true);
    setCoverProgress(0);
    try {
      const { coverUrl } = await managerApi.uploadAlbumCover(coverTarget, f, setCoverProgress);
      setAlbums((prev) =>
        prev.map((a) => (a.name === coverTarget ? { ...a, coverUrl } : a)),
      );
      toast.success('✓ کاور آلبوم به‌روز شد');
      void load();
    } catch {
      toast.error('✗ خطا در آپلود کاور');
    } finally {
      setUploadingCover(false);
      setCoverProgress(0);
      setCoverTarget(null);
      if (coverRef.current) coverRef.current.value = '';
    }
  };

  if (loading) return <div className="text-center text-gray-400 py-16 text-sm">در حال بارگذاری...</div>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-sm text-gray-400">{albums.length} آلبوم</span>
        <button
          onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 bg-teal-500 hover:bg-teal-400 text-black text-sm font-black px-4 py-2 rounded-xl transition-colors"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4"/></svg>
          آلبوم جدید
        </button>
      </div>

      {albums.length === 0 ? (
        <div className="text-center text-gray-500 py-16 text-sm">هنوز آلبومی ایجاد نشده است.</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(80px, 1fr))', gap: '12px' }}>
          {albums.map((a) => (
            <div key={a.name} className="flex flex-col items-center gap-1">
              {renaming === a.name ? (
                <div className="w-full space-y-1">
                  <input
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    className="w-full bg-white/8 border border-white/12 rounded-lg px-2 py-1 text-white text-xs outline-none focus:border-teal-500/50"
                    placeholder="نام جدید"
                    autoFocus
                    onKeyDown={(e) => e.key === 'Enter' && void handleRename()}
                  />
                  <div className="flex gap-1">
                    <button onClick={handleRename} disabled={busy} className="flex-1 bg-teal-500 disabled:opacity-40 text-black text-[10px] font-black py-1 rounded transition-colors">✓</button>
                    <button onClick={() => setRenaming(null)} className="flex-1 bg-white/8 text-gray-400 text-[10px] py-1 rounded transition-colors">✕</button>
                  </div>
                </div>
              ) : (
                <>
                  {/* 80×80 cover with hover actions */}
                  <div className="relative w-20 h-20 rounded-xl overflow-hidden bg-teal-500/10 border border-teal-500/15 group cursor-pointer shrink-0">
                    {a.coverUrl ? (
                      <img src={a.coverUrl} alt={a.name} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-teal-400/60">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"/>
                        </svg>
                      </div>
                    )}
                    {/* Hover overlay with actions */}
                    {uploadingCover && coverTarget === a.name ? (
                      <div className="absolute inset-0 bg-black/80 flex items-center justify-center">
                        <span className="text-white text-[9px]">{coverProgress}%</span>
                      </div>
                    ) : (
                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1">
                        <button
                          type="button"
                          onClick={() => !uploadingCover && handleCoverPick(a.name)}
                          title="کاور"
                          className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center text-white hover:bg-white/40"
                        >
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/></svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => { setRenaming(a.name); setRenameValue(a.name); }}
                          title="تغییر نام"
                          className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center text-white hover:bg-white/40"
                        >
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                        </button>
                        <button
                          type="button"
                          onClick={() => !busy && (a.source === 'metadata' || a.trackCount === 0) && setConfirmDelete(a.name)}
                          title={a.source === 'metadata' ? 'حذف آلبوم (از متادیتا)' : a.trackCount > 0 ? 'ابتدا ترک‌ها را حذف کنید' : 'حذف'}
                          disabled={(a.source !== 'metadata' && a.trackCount > 0) || busy}
                          className="w-6 h-6 rounded-full bg-red-500/30 flex items-center justify-center text-red-300 hover:bg-red-500/60 disabled:opacity-30"
                        >
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path strokeLinecap="round" strokeLinejoin="round" d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-white truncate w-full text-center">{a.name}</p>
                  <p className="text-[10px] text-gray-500">{a.trackCount} ترک</p>
                  {a.source === 'metadata' && (
                    <span className="text-[8px] font-black text-amber-400 bg-amber-500/15 px-1 py-0.5 rounded">متادیتا</span>
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Create modal */}
      {showCreate && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-2xl w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-black text-white">آلبوم جدید</h3>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="نام آلبوم"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && void handleCreate()}
              className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40"
            />
            <div className="flex gap-2">
              <button onClick={() => void handleCreate()} disabled={!newName.trim() || busy} className="flex-1 bg-teal-500 hover:bg-teal-400 disabled:opacity-40 text-black font-black text-sm py-2.5 rounded-xl transition-colors">ایجاد</button>
              <button onClick={() => { setShowCreate(false); setNewName(''); }} className="px-4 bg-white/8 hover:bg-white/12 text-gray-300 text-sm rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm delete */}
      {confirmDelete && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-2xl w-full max-w-sm p-6 space-y-4 text-center">
            <div className="text-base font-black text-white">حذف آلبوم "{confirmDelete}"؟</div>
            <div className="text-sm text-gray-400">
              {albums.find((a) => a.name === confirmDelete)?.source === 'metadata'
                ? 'فیلد آلبوم از متادیتای تمام ترک‌های این آلبوم پاک می‌شود. ترک‌ها حذف نمی‌شوند.'
                : 'این عملیات قابل بازگشت نیست.'}
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => void handleDelete(confirmDelete!)}
                disabled={busy}
                className="flex-1 bg-red-500 hover:bg-red-400 disabled:opacity-40 text-white font-black text-sm py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                {busy && <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>}
                {busy ? 'در حال حذف...' : 'حذف'}
              </button>
              <button onClick={() => !busy && setConfirmDelete(null)} disabled={busy} className="flex-1 bg-white/8 hover:bg-white/12 disabled:opacity-50 text-gray-300 text-sm py-2.5 rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}

      {/* Hidden cover input */}
      <input ref={coverRef} type="file" accept="image/*" className="hidden" onChange={handleCoverUpload} />
    </div>
  );
}
