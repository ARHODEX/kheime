import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Disc3, ImagePlus, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { managerApi, type ManagerAlbum } from '../lib/managerApi';

export default function AlbumsTab() {
  const [albums, setAlbums] = useState<ManagerAlbum[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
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

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const d = await managerApi.getAlbums();
      setAlbums(d.albums);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'بارگذاری آلبوم‌ها ناموفق بود';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setShowCreate(false);
        setConfirmDelete(null);
        setRenaming(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return albums;
    return albums.filter((a) =>
      [a.name, a.album, a.albumEn].some((v) => String(v || '').toLowerCase().includes(q)),
    );
  }, [albums, query]);

  const handleCreate = async () => {
    const clean = newName.trim();
    if (!clean) return;
    setBusy(true);
    const tid = toast.loading('در حال ساخت آلبوم…');
    try {
      const res = await managerApi.createAlbum(clean);
      toast.success(`آلبوم «${res?.name || clean}» ساخته شد`, { id: tid });
      setNewName('');
      setShowCreate(false);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در ساخت آلبوم', { id: tid });
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async () => {
    const clean = renameValue.trim();
    if (!renaming || !clean) return;
    setBusy(true);
    try {
      await managerApi.renameAlbum(renaming, clean);
      toast.success('نام آلبوم با موفقیت تغییر کرد');
      setRenaming(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در تغییر نام آلبوم');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (name: string) => {
    setBusy(true);
    const tid = toast.loading('در حال حذف آلبوم و پاک‌سازی متادیتای آثار…');
    try {
      const res = await managerApi.deleteAlbum(name);
      const n = Number(res?.trackCount) || 0;
      setAlbums((prev) => prev.filter((a) => a.name !== name));
      toast.success(
        n > 0
          ? `آلبوم حذف شد — فیلد آلبوم از ${n.toLocaleString('fa-IR')} اثر پاک شد`
          : 'آلبوم حذف شد',
        { id: tid },
      );
      setConfirmDelete(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در حذف آلبوم', { id: tid });
    } finally {
      setBusy(false);
    }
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
      setAlbums((prev) => prev.map((a) => (a.name === coverTarget ? { ...a, coverUrl } : a)));
      toast.success('کاور آلبوم به‌روز شد');
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در آپلود کاور آلبوم');
    } finally {
      setUploadingCover(false);
      setCoverProgress(0);
      setCoverTarget(null);
      if (coverRef.current) coverRef.current.value = '';
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-12 rounded-2xl bg-white/[0.05]" />
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <div key={i} className="space-y-2">
              <div className="aspect-square rounded-2xl bg-white/[0.05]" />
              <div className="h-4 w-3/4 rounded bg-white/[0.05]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div className="relative flex-1 max-w-md">
          <Search size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجوی آلبوم..."
            className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] py-2.5 pr-9 pl-3 text-sm text-[var(--kh-text-primary)] placeholder:text-[var(--kh-text-muted)] outline-none focus:border-[var(--kh-accent)]/50 transition-colors"
          />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-[var(--kh-text-muted)] tabular-nums ml-1">
            {filtered.length.toLocaleString('fa-IR')} آلبوم
          </span>
          <button
            type="button"
            onClick={() => void load()}
            aria-label="بروزرسانی آلبوم‌ها"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] text-[var(--kh-text-secondary)] hover:text-white transition-colors cursor-pointer"
          >
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 text-[#041412] text-xs sm:text-sm font-black px-4 transition-opacity cursor-pointer"
          >
            <Plus size={16} />
            آلبوم جدید
          </button>
        </div>
      </div>

      {error && albums.length === 0 ? (
        <div className="rounded-2xl border border-red-500/25 bg-red-500/10 p-8 text-center space-y-3">
          <p className="text-sm text-red-200">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-xl bg-red-500/20 px-4 py-2 text-xs font-bold text-red-100 cursor-pointer"
          >
            تلاش دوباره
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--kh-border-default)] bg-[var(--kh-bg-elevated)]/40 py-16 text-center space-y-2">
          <Disc3 size={34} className="mx-auto text-[var(--kh-text-muted)] opacity-50" />
          <p className="text-sm font-bold text-[var(--kh-text-secondary)]">
            {query ? 'آلبومی با این نام یافت نشد.' : 'هنوز آلبومی ایجاد نشده است.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 sm:gap-4">
          {filtered.map((a) => {
            const canDelete = a.source === 'metadata' || a.trackCount === 0;
            return (
              <article
                key={a.name}
                className="group rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/70 p-2.5 sm:p-3 flex flex-col gap-2.5 hover:border-[var(--kh-accent)]/35 transition-colors"
              >
                <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[var(--kh-accent-soft)]/50 border border-white/[0.06]">
                  {a.coverUrl ? (
                    <img src={a.coverUrl} alt={a.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Disc3 size={36} className="text-[var(--kh-accent)]/45" />
                    </div>
                  )}
                  {a.source === 'metadata' ? (
                    <span className="absolute top-2 right-2 rounded-lg bg-black/70 backdrop-blur-sm border border-amber-400/30 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                      متادیتا
                    </span>
                  ) : null}
                  {uploadingCover && coverTarget === a.name ? (
                    <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-2 p-3">
                      <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                        <div className="h-full bg-[var(--kh-accent)] transition-all" style={{ width: `${coverProgress}%` }} />
                      </div>
                      <span className="text-xs font-bold text-white tabular-nums">{coverProgress}%</span>
                    </div>
                  ) : null}
                </div>

                {renaming === a.name ? (
                  <div className="space-y-1.5">
                    <input
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      autoFocus
                      onKeyDown={(e) => e.key === 'Enter' && void handleRename()}
                      className="w-full rounded-lg border border-[var(--kh-accent)]/50 bg-black/30 px-2.5 py-1.5 text-xs text-white outline-none"
                      placeholder="نام جدید آلبوم"
                    />
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleRename()}
                        disabled={busy || !renameValue.trim()}
                        className="flex-1 rounded-lg bg-[var(--kh-accent)] py-1.5 text-[11px] font-black text-[#041412] disabled:opacity-40 cursor-pointer"
                      >
                        ذخیره
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenaming(null)}
                        className="flex-1 rounded-lg bg-white/10 py-1.5 text-[11px] text-gray-300 cursor-pointer"
                      >
                        لغو
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0 px-0.5">
                      <p className="text-sm font-bold text-[var(--kh-text-primary)] truncate">{a.album || a.albumEn || a.name}</p>
                      {a.album && a.albumEn ? (
                        <p className="text-[10px] text-[var(--kh-text-muted)] truncate" dir="ltr">{a.albumEn}</p>
                      ) : null}
                      <p className="text-[11px] text-[var(--kh-text-muted)] tabular-nums mt-0.5">
                        {a.trackCount.toLocaleString('fa-IR')} نوا
                      </p>
                    </div>
                    <div className="flex items-center gap-1 pt-1 border-t border-[var(--kh-border-subtle)]/70">
                      <button
                        type="button"
                        onClick={() => !uploadingCover && handleCoverPick(a.name)}
                        title="تغییر کاور"
                        className="flex-1 h-8 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-[var(--kh-text-secondary)] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <ImagePlus size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenaming(a.name);
                          setRenameValue(a.name);
                        }}
                        title="تغییر نام"
                        className="flex-1 h-8 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] text-[var(--kh-text-secondary)] hover:text-white flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => !busy && canDelete && setConfirmDelete(a.name)}
                        title={
                          a.source === 'metadata'
                            ? 'حذف آلبوم از متادیتا'
                            : a.trackCount > 0
                              ? 'ابتدا نواهای این آلبوم را منتقل یا حذف کنید'
                              : 'حذف آلبوم'
                        }
                        disabled={!canDelete || busy}
                        className="flex-1 h-8 rounded-lg bg-white/[0.04] hover:bg-red-500/20 text-[var(--kh-text-muted)] hover:text-red-300 flex items-center justify-center transition-colors disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Create Modal */}
      {showCreate ? (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={() => !busy && setShowCreate(false)}
        >
          <div
            className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl w-full max-w-sm p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white">ایجاد آلبوم جدید</h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="p-1.5 rounded-lg text-[var(--kh-text-muted)] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="نام آلبوم را وارد کنید..."
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && void handleCreate()}
              className="w-full rounded-xl border border-[var(--kh-border-default)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleCreate()}
                disabled={!newName.trim() || busy}
                className="flex-1 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-40 text-[#041412] font-black text-sm py-2.5 transition-opacity cursor-pointer"
              >
                ایجاد آلبوم
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowCreate(false);
                  setNewName('');
                }}
                className="px-4 rounded-xl bg-white/10 hover:bg-white/15 text-gray-200 text-sm cursor-pointer"
              >
                لغو
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Confirm Delete */}
      {confirmDelete ? (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={() => !busy && setConfirmDelete(null)}
        >
          <div
            className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl w-full max-w-sm p-6 space-y-4 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-base font-black text-white">حذف آلبوم «{confirmDelete}»؟</div>
            <div className="text-xs text-[var(--kh-text-secondary)] leading-relaxed">
              {albums.find((a) => a.name === confirmDelete)?.source === 'metadata'
                ? 'فیلد آلبوم از متادیتای تمام نواهای این آلبوم پاک می‌شود. خود فایل‌های صوتی حذف نمی‌شوند.'
                : 'این عملیات قابل بازگشت نیست.'}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleDelete(confirmDelete)}
                disabled={busy}
                className="flex-1 rounded-xl bg-red-500 hover:bg-red-400 disabled:opacity-40 text-white font-black text-sm py-2.5 cursor-pointer"
              >
                {busy ? 'در حال حذف...' : 'بله، حذف شود'}
              </button>
              <button
                type="button"
                onClick={() => !busy && setConfirmDelete(null)}
                disabled={busy}
                className="flex-1 rounded-xl bg-white/10 hover:bg-white/15 text-gray-200 text-sm py-2.5 cursor-pointer"
              >
                انصراف
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <input ref={coverRef} type="file" accept="image/*" className="hidden" onChange={handleCoverUpload} />
    </div>
  );
}
