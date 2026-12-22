import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Heart, Pencil, Plus, RefreshCw, Search, Trash2, UploadCloud, Video, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  managerApi,
  uploadChunkedWithProgress,
  type ManagerAlbum,
  type ManagerNamayehItem,
  type ManagerTrack,
} from '../lib/managerApi';

function formatDate(ts: number) {
  return new Date(ts).toLocaleDateString('fa-IR', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatBytes(b?: number) {
  if (!b) return '';
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

export default function NamayehTab() {
  const [items, setItems] = useState<ManagerNamayehItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadAlbum, setUploadAlbum] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [albums, setAlbums] = useState<ManagerAlbum[]>([]);
  const [allTracks, setAllTracks] = useState<ManagerTrack[]>([]);
  const [trackSearch, setTrackSearch] = useState('');
  const [linkedTrack, setLinkedTrack] = useState<ManagerTrack | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [editingItem, setEditingItem] = useState<ManagerNamayehItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTrackSearch, setEditTrackSearch] = useState('');
  const [editLinkedTrack, setEditLinkedTrack] = useState<ManagerTrack | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [d, alb, tracks] = await Promise.all([
        managerApi.getNamayeh(),
        managerApi.getAlbums(),
        managerApi.getAllMusic().catch(() => [] as ManagerTrack[]),
      ]);
      setItems(d.items);
      setAlbums(alb.albums);
      if (tracks.length > 0) setAllTracks(tracks);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'بارگذاری نمایه‌ها ناموفق بود';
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
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading && !editSaving && !deleting) {
        setShowUpload(false);
        setEditingItem(null);
        setConfirmDelete(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [uploading, editSaving, deleting]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => (i.title || '').toLowerCase().includes(q));
  }, [items, query]);

  const openUploadModal = async () => {
    setShowUpload(true);
    if (allTracks.length === 0) {
      try {
        setAllTracks(await managerApi.getAllMusic());
      } catch {
        /* ignore */
      }
    }
  };

  const handleUpload = async () => {
    if (!uploadFile || !linkedTrack) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      const res = await uploadChunkedWithProgress<{ success?: boolean; id?: string; error?: string }>(
        'namayeh',
        uploadFile,
        {
          ...(uploadTitle.trim() ? { title: uploadTitle.trim() } : {}),
          ...(uploadAlbum ? { album: uploadAlbum } : {}),
          linkedTrackPath: linkedTrack.path,
        },
        setUploadProgress,
      );
      if (res.success !== false) {
        toast.success('نمایه با موفقیت آپلود و منتشر شد');
        setShowUpload(false);
        setUploadFile(null);
        setUploadTitle('');
        setUploadAlbum('');
        setLinkedTrack(null);
        setTrackSearch('');
        await load();
      } else {
        toast.error(res.error || 'خطا در آپلود نمایه');
      }
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'خطا در آپلود — دوباره تلاش کنید');
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleDelete = async (id: string) => {
    setDeleting(true);
    try {
      await managerApi.deleteNamayeh(id);
      toast.success('نمایه حذف شد');
      setConfirmDelete(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در حذف نمایه');
    } finally {
      setDeleting(false);
    }
  };

  const openEdit = async (item: ManagerNamayehItem) => {
    setEditingItem(item);
    setEditTitle(item.title || '');
    setEditTrackSearch('');
    let pool = allTracks;
    if (pool.length === 0) {
      try {
        pool = await managerApi.getAllMusic();
        setAllTracks(pool);
      } catch {
        /* ignore */
      }
    }
    setEditLinkedTrack(pool.find((t) => t.path === item.linkedTrackPath) || null);
  };

  const handleEditSave = async () => {
    if (!editingItem) return;
    setEditSaving(true);
    try {
      await managerApi.editNamayeh(editingItem.id, {
        title: editTitle.trim() || undefined,
        linkedTrackPath: editLinkedTrack?.path,
      });
      toast.success('نمایه با موفقیت ویرایش شد');
      setEditingItem(null);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در ذخیره تغییرات');
    } finally {
      setEditSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-12 rounded-2xl bg-white/[0.05]" />
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="aspect-[9/16] rounded-2xl bg-white/[0.05]" />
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
            placeholder="جستجوی نمایه..."
            className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] py-2.5 pr-9 pl-3 text-sm text-white placeholder:text-[var(--kh-text-muted)] outline-none focus:border-[var(--kh-accent)]/50"
          />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-[var(--kh-text-muted)] tabular-nums ml-1">
            {filtered.length.toLocaleString('fa-IR')} نمایه
          </span>
          <button
            type="button"
            onClick={() => void load()}
            aria-label="بروزرسانی نمایه‌ها"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] text-[var(--kh-text-secondary)] hover:text-white transition-colors cursor-pointer"
          >
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            onClick={() => void openUploadModal()}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 text-[#041412] text-xs sm:text-sm font-black px-4 transition-opacity cursor-pointer"
          >
            <Plus size={16} />
            آپلود نمایه
          </button>
        </div>
      </div>

      {error && items.length === 0 ? (
        <div className="rounded-2xl border border-red-500/25 bg-red-500/10 p-8 text-center space-y-3">
          <p className="text-sm text-red-200">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-xl bg-red-500/20 px-4 py-2 text-xs font-bold text-red-100 cursor-pointer"
          >
            تلاش مجدد
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--kh-border-default)] bg-[var(--kh-bg-elevated)]/40 py-16 text-center space-y-2">
          <Video size={34} className="mx-auto text-[var(--kh-text-muted)] opacity-50" />
          <p className="text-sm font-bold text-[var(--kh-text-secondary)]">
            {query ? 'نمایه‌ای با این عنوان یافت نشد.' : 'هنوز نمایه‌ای بارگذاری نشده است.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5 sm:gap-4">
          {filtered.map((item) => {
            const linked = item.linkedTrackPath
              ? allTracks.find((t) => t.path === item.linkedTrackPath)
              : undefined;
            return (
              <article
                key={item.id}
                className="rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/80 overflow-hidden flex flex-col hover:border-[var(--kh-accent)]/35 transition-colors"
              >
                <div className="aspect-[9/14] bg-[#121616] relative overflow-hidden">
                  <Video size={26} className="text-slate-700 absolute inset-0 m-auto z-0" />
                  {item.videoUrl ? (
                    <video
                      src={item.videoUrl}
                      className="w-full h-full object-cover absolute inset-0 z-10"
                      muted
                      playsInline
                      preload="metadata"
                    />
                  ) : null}
                  <div className="absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-black/85 via-black/30 to-transparent px-2.5 py-2 flex items-center justify-between text-[11px] tabular-nums">
                    <span className="inline-flex items-center gap-1 text-white/85">
                      <Eye size={12} /> {(item.viewCount ?? 0).toLocaleString('fa-IR')}
                    </span>
                    <span className="inline-flex items-center gap-1 text-rose-300">
                      <Heart size={12} /> {(item.likeCount ?? 0).toLocaleString('fa-IR')}
                    </span>
                  </div>
                </div>

                <div className="p-3 space-y-2 flex-1 flex flex-col">
                  <p className="text-sm font-bold text-white truncate leading-snug">{item.title}</p>
                  <div className="flex items-center justify-between text-[11px] text-[var(--kh-text-muted)]">
                    <span>{formatDate(item.createdAt)}</span>
                    {item.fileSizeBytes ? <span className="tabular-nums">{formatBytes(item.fileSizeBytes)}</span> : null}
                  </div>
                  {linked ? (
                    <div className="flex items-center gap-1.5 rounded-lg bg-white/[0.04] border border-white/[0.06] px-2 py-1 min-w-0">
                      <img
                        src={`/api/cover?file=${encodeURIComponent(linked.path)}`}
                        alt=""
                        className="w-5 h-5 rounded shrink-0 object-cover"
                        onError={(e) => {
                          e.currentTarget.src = '/khime.png';
                        }}
                      />
                      <p className="text-[10px] text-[var(--kh-text-secondary)] truncate">
                        {linked.title || linked.name}
                      </p>
                    </div>
                  ) : null}
                  <div className="mt-auto pt-1.5 border-t border-[var(--kh-border-subtle)]/70 flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => void openEdit(item)}
                      className="flex-1 h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-[var(--kh-accent-soft)]/60 hover:bg-[var(--kh-accent-soft)] text-[var(--kh-accent)] text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      <Pencil size={12} /> ویرایش
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(item.id)}
                      className="flex-1 h-8 inline-flex items-center justify-center gap-1 rounded-lg bg-white/[0.04] hover:bg-red-500/20 text-[var(--kh-text-muted)] hover:text-red-300 text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      <Trash2 size={12} /> حذف
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Upload Modal */}
      {showUpload ? (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4"
          onClick={() => !uploading && setShowUpload(false)}
        >
          <div
            className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white">آپلود نمایه جدید</h3>
              <button
                type="button"
                onClick={() => !uploading && setShowUpload(false)}
                className="p-1.5 rounded-lg text-[var(--kh-text-muted)] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div
              onClick={() => !uploading && fileRef.current?.click()}
              className="border-2 border-dashed border-white/15 hover:border-[var(--kh-accent)]/50 rounded-2xl p-7 text-center cursor-pointer transition-colors bg-black/15"
            >
              {uploadFile ? (
                <div className="space-y-1">
                  <div className="text-[var(--kh-accent)] text-sm font-bold truncate">{uploadFile.name}</div>
                  <div className="text-[11px] text-[var(--kh-text-muted)] tabular-nums">
                    {formatBytes(uploadFile.size)}
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <UploadCloud size={28} className="mx-auto text-[var(--kh-accent)]/80" />
                  <div className="text-gray-200 text-sm font-semibold">فایل ویدیو را انتخاب کنید</div>
                  <div className="text-[var(--kh-text-muted)] text-xs">
                    MP4, WebM, MOV — حداکثر ۳۰۰ مگابایت (آپلود تکه‌ای امن)
                  </div>
                </div>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".mp4,.webm,.mov,.m4v,video/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setUploadFile(f);
              }}
            />
            <input
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="عنوان نمایه"
              className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
            />

            <div className="space-y-1.5">
              <label className="text-xs text-[var(--kh-text-secondary)] font-semibold">
                نوحه مرتبط (الزامی)
              </label>
              {linkedTrack ? (
                <div className="flex items-center gap-2.5 bg-[var(--kh-accent-soft)] border border-[var(--kh-accent)]/35 rounded-xl px-3 py-2">
                  <img
                    src={`/api/cover?file=${encodeURIComponent(linkedTrack.path)}`}
                    alt=""
                    className="w-7 h-7 rounded-lg object-cover shrink-0"
                    onError={(e) => {
                      e.currentTarget.src = '/khime.png';
                    }}
                  />
                  <span className="text-xs font-bold text-white flex-1 truncate">
                    {linkedTrack.title || linkedTrack.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setLinkedTrack(null);
                      setTrackSearch('');
                    }}
                    className="text-gray-300 hover:text-white cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                </div>
              ) : (
                <>
                  <input
                    value={trackSearch}
                    onChange={(e) => setTrackSearch(e.target.value)}
                    placeholder="جستجوی نوا بر اساس عنوان، مداح یا آلبوم..."
                    className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
                  />
                  {trackSearch.trim() ? (
                    <div className="bg-[#0b1110] border border-white/10 rounded-xl overflow-hidden max-h-40 overflow-y-auto">
                      {(() => {
                        const ql = trackSearch.trim().toLowerCase();
                        const matched = allTracks.filter((t) =>
                          `${t.title || ''} ${t.name || ''} ${t.artist || ''} ${t.album || ''}`
                            .toLowerCase()
                            .includes(ql),
                        );
                        if (matched.length === 0) {
                          return <p className="text-xs text-gray-500 px-3 py-3 text-center">نتیجه‌ای یافت نشد</p>;
                        }
                        return matched.slice(0, 12).map((t) => (
                          <button
                            key={t.path}
                            type="button"
                            onClick={() => {
                              setLinkedTrack(t);
                              setTrackSearch('');
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-white/[0.07] text-right cursor-pointer"
                          >
                            <img
                              src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                              alt=""
                              className="w-7 h-7 rounded object-cover shrink-0"
                              onError={(e) => {
                                e.currentTarget.src = '/khime.png';
                              }}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-white truncate">{t.title || t.name}</p>
                              {t.artist || t.album ? (
                                <p className="text-[10px] text-gray-400 truncate">
                                  {[t.artist, t.album].filter(Boolean).join(' · ')}
                                </p>
                              ) : null}
                            </div>
                          </button>
                        ));
                      })()}
                    </div>
                  ) : null}
                </>
              )}
            </div>

            {albums.length > 0 ? (
              <select
                value={uploadAlbum}
                onChange={(e) => setUploadAlbum(e.target.value)}
                className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
              >
                <option value="">آلبوم (اختیاری)</option>
                {albums.map((a) => (
                  <option key={a.name} value={a.name}>
                    {a.name}
                  </option>
                ))}
              </select>
            ) : null}

            {uploading ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--kh-accent)] font-bold tabular-nums">
                  <span>در حال آپلود تکه‌ای امن...</span>
                  <span>{uploadProgress}%</span>
                </div>
                <div className="h-2 bg-white/10 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[var(--kh-accent)] rounded-full transition-all"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            ) : null}

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleUpload()}
                disabled={!uploadFile || !linkedTrack || uploading}
                className="flex-1 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-40 text-[#041412] font-black text-sm py-2.5 transition-opacity cursor-pointer"
              >
                {uploading ? `در حال آپلود (${uploadProgress}%)` : 'آپلود و انتشار'}
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  setShowUpload(false);
                  setUploadFile(null);
                  setLinkedTrack(null);
                  setTrackSearch('');
                }}
                className="px-4 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-gray-200 text-sm cursor-pointer"
              >
                لغو
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Edit Modal */}
      {editingItem ? (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={() => !editSaving && setEditingItem(null)}
        >
          <div
            className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white">ویرایش نمایه</h3>
              <button
                type="button"
                onClick={() => !editSaving && setEditingItem(null)}
                className="p-1.5 rounded-lg text-[var(--kh-text-muted)] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="عنوان نمایه"
              className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
            />
            <div className="space-y-1.5">
              <label className="text-xs text-[var(--kh-text-secondary)] font-semibold">نوحه مرتبط</label>
              {editLinkedTrack ? (
                <div className="flex items-center gap-2 bg-[var(--kh-accent-soft)] border border-[var(--kh-accent)]/35 rounded-xl px-3 py-2">
                  <img
                    src={`/api/cover?file=${encodeURIComponent(editLinkedTrack.path)}`}
                    alt=""
                    className="w-6 h-6 rounded object-cover shrink-0"
                    onError={(e) => {
                      e.currentTarget.src = '/khime.png';
                    }}
                  />
                  <span className="text-xs font-bold text-white flex-1 truncate">
                    {editLinkedTrack.title || editLinkedTrack.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditLinkedTrack(null);
                      setEditTrackSearch('');
                    }}
                    className="text-gray-300 hover:text-white cursor-pointer"
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <>
                  <input
                    value={editTrackSearch}
                    onChange={(e) => setEditTrackSearch(e.target.value)}
                    placeholder="جستجوی نوا..."
                    className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
                  />
                  {editTrackSearch.trim() ? (
                    <div className="bg-[#0b1110] border border-white/10 rounded-xl overflow-hidden max-h-36 overflow-y-auto">
                      {allTracks
                        .filter((t) =>
                          `${t.title || ''} ${t.name || ''}`
                            .toLowerCase()
                            .includes(editTrackSearch.toLowerCase()),
                        )
                        .slice(0, 8)
                        .map((t) => (
                          <button
                            key={t.path}
                            type="button"
                            onClick={() => {
                              setEditLinkedTrack(t);
                              setEditTrackSearch('');
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 hover:bg-white/[0.07] text-right cursor-pointer"
                          >
                            <img
                              src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                              alt=""
                              className="w-6 h-6 rounded object-cover shrink-0"
                              onError={(e) => {
                                e.currentTarget.src = '/khime.png';
                              }}
                            />
                            <p className="text-xs text-white truncate">{t.title || t.name}</p>
                          </button>
                        ))}
                    </div>
                  ) : null}
                </>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleEditSave()}
                disabled={editSaving}
                className="flex-1 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-40 text-[#041412] font-black text-sm py-2.5 cursor-pointer"
              >
                {editSaving ? 'در حال ذخیره...' : 'ذخیره'}
              </button>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                disabled={editSaving}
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
          onClick={() => !deleting && setConfirmDelete(null)}
        >
          <div
            className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl w-full max-w-sm p-6 space-y-4 text-center shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-base font-black text-white">حذف نمایه؟</div>
            <div className="text-xs text-[var(--kh-text-secondary)]">این عملیات قابل بازگشت نیست.</div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleDelete(confirmDelete)}
                disabled={deleting}
                className="flex-1 rounded-xl bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white font-black text-sm py-2.5 cursor-pointer"
              >
                {deleting ? 'در حال حذف...' : 'حذف'}
              </button>
              <button
                type="button"
                onClick={() => !deleting && setConfirmDelete(null)}
                disabled={deleting}
                className="flex-1 rounded-xl bg-white/10 hover:bg-white/15 text-gray-200 text-sm py-2.5 cursor-pointer"
              >
                انصراف
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
