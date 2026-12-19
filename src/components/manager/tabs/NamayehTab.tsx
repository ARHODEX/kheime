import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { managerApi, uploadWithProgress, type ManagerAlbum, type ManagerNamayehItem, type ManagerTrack } from '../lib/managerApi';

const EditIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
  </svg>
);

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
  const [showUpload, setShowUpload] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadAlbum, setUploadAlbum] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [albums, setAlbums] = useState<ManagerAlbum[]>([]);
  const [allTracks, setAllTracks] = useState<ManagerTrack[]>([]);
  const [trackSearch, setTrackSearch] = useState('');
  const [linkedTrack, setLinkedTrack] = useState<ManagerTrack | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Edit state
  const [editingItem, setEditingItem] = useState<ManagerNamayehItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editTrackSearch, setEditTrackSearch] = useState('');
  const [editLinkedTrack, setEditLinkedTrack] = useState<ManagerTrack | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [d, alb] = await Promise.all([managerApi.getNamayeh(), managerApi.getAlbums()]);
      setItems(d.items);
      setAlbums(alb.albums);
    } finally { setLoading(false); }
  };

  const openUploadModal = async () => {
    setShowUpload(true);
    if (allTracks.length === 0) {
      try { setAllTracks(await managerApi.getAllMusic()); } catch { /* ignore */ }
    }
  };

  useEffect(() => { void load(); }, []);

  const [deleting, setDeleting] = useState(false);

  const handleUpload = async () => {
    if (!uploadFile) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append('video', uploadFile);
      if (uploadTitle) fd.append('title', uploadTitle);
      if (uploadAlbum) fd.append('album', uploadAlbum);
      if (linkedTrack) fd.append('linkedTrackPath', linkedTrack.path);
      const res = await uploadWithProgress<{ success?: boolean; id?: string; error?: string }>(
        '/api/manager/namayeh/upload',
        fd,
        setUploadProgress,
      );
      if (res.success !== false) {
        toast.success('✓ نمایه با موفقیت آپلود شد');
        setShowUpload(false);
        setUploadFile(null); setUploadTitle(''); setUploadAlbum(''); setLinkedTrack(null); setTrackSearch('');
        void load();
      } else {
        toast.error(`✗ ${res.error || 'خطا در آپلود'}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error && err.message ? err.message : 'خطا در آپلود — دوباره تلاش کنید';
      toast.error(`✗ ${msg}`);
    } finally { setUploading(false); setUploadProgress(0); }
  };

  const handleDelete = async (id: string) => {
    setDeleting(true);
    try {
      await managerApi.deleteNamayeh(id);
      toast.success('✓ نمایه حذف شد');
      setConfirmDelete(null);
      void load();
    } catch {
      toast.error('✗ خطا در حذف — دوباره تلاش کنید');
    } finally { setDeleting(false); }
  };

  const openEdit = async (item: ManagerNamayehItem) => {
    setEditingItem(item);
    setEditTitle(item.title || '');
    setEditTrackSearch('');
    if (allTracks.length === 0) {
      try { setAllTracks(await managerApi.getAllMusic()); } catch { /* ignore */ }
    }
    const linked = allTracks.find((t) => t.path === item.linkedTrackPath) || null;
    setEditLinkedTrack(linked);
  };

  const handleEditSave = async () => {
    if (!editingItem) return;
    setEditSaving(true);
    try {
      await managerApi.editNamayeh(editingItem.id, {
        title: editTitle.trim() || undefined,
        linkedTrackPath: editLinkedTrack?.path,
      });
      toast.success('✓ نمایه ویرایش شد');
      setEditingItem(null);
      void load();
    } catch {
      toast.error('✗ خطا در ذخیره — دوباره تلاش کنید');
    } finally { setEditSaving(false); }
  };

  if (loading) return <div className="text-center text-gray-400 py-16 text-sm">در حال بارگذاری...</div>;

  return (
    <div className="space-y-6">
      {/* Section 1: existing namayehs */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black text-white">نمایه‌های موجود</h2>
          <span className="text-xs text-gray-500">{items.length} نمایه</span>
        </div>

      {items.length === 0 ? (
        <div className="text-center text-gray-500 py-10 text-sm">هنوز نمایه‌ای در فهرست یافت نشد.</div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {items.map((item) => (
            <div key={item.id} className="bg-white/4 border border-white/6 rounded-2xl overflow-hidden group">
              {/* Thumbnail */}
              <div className="aspect-[9/16] bg-[#1a1a1a] relative overflow-hidden">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" className="text-gray-700 absolute inset-0 m-auto z-0">
                  <path d="M8 5v14l11-7z"/>
                </svg>
                {item.videoUrl && (
                  <video
                    src={item.videoUrl}
                    className="w-full h-full object-cover absolute inset-0 z-10"
                    muted
                    playsInline
                    preload="metadata"
                  />
                )}
                {/* Stats overlay */}
                <div className="absolute bottom-0 inset-x-0 z-20 bg-gradient-to-t from-black/80 to-transparent px-2 py-1.5 flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[10px] text-white/70">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    {(item.viewCount ?? 0).toLocaleString('fa-IR')}
                  </span>
                  <span className="flex items-center gap-1 text-[10px] text-pink-400/80">
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                    {(item.likeCount ?? 0).toLocaleString('fa-IR')}
                  </span>
                </div>
              </div>
              {/* Info */}
              <div className="p-2.5 space-y-1.5">
                <p className="text-sm font-semibold text-white truncate leading-tight">{item.title}</p>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-gray-500">{formatDate(item.createdAt)}</span>
                  {item.fileSizeBytes ? <span className="text-[10px] text-gray-600">{formatBytes(item.fileSizeBytes)}</span> : null}
                </div>
                {item.linkedTrackPath && (() => {
                  const linked = allTracks.find((t) => t.path === item.linkedTrackPath);
                  return linked ? (
                    <div className="flex items-center gap-1.5 bg-white/5 rounded-lg px-2 py-1 min-w-0">
                      <img src={`/api/cover?file=${encodeURIComponent(linked.path)}`} alt="" className="w-5 h-5 rounded shrink-0 object-cover" onError={(e) => { e.currentTarget.src = '/khime.png'; }} />
                      <p className="text-[10px] text-gray-400 truncate">{linked.title || linked.name}</p>
                    </div>
                  ) : null;
                })()}
                <div className="flex gap-1.5">
                  <button
                    onClick={() => void openEdit(item)}
                    className="flex-1 flex items-center justify-center gap-1 text-[11px] text-teal-400/70 hover:text-teal-400 hover:bg-teal-500/10 rounded-lg py-1 transition-colors"
                  >
                    <EditIcon /> ویرایش
                  </button>
                  <button
                    onClick={() => setConfirmDelete(item.id)}
                    className="flex-1 text-[11px] text-red-400/60 hover:text-red-400 hover:bg-red-500/10 rounded-lg py-1 transition-colors"
                  >حذف</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      </div>{/* end section 1 */}

      {/* Section 2: upload new namayeh */}
      <div className="space-y-3 pt-2 border-t border-white/8">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black text-white">آپلود نمایه جدید</h2>
          <button
            onClick={() => void openUploadModal()}
            className="flex items-center gap-2 bg-teal-500 hover:bg-teal-400 text-black text-sm font-black px-4 py-2 rounded-xl transition-colors"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4"/></svg>
            آپلود
          </button>
        </div>
      </div>

      {/* Upload modal */}
      {showUpload && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-2xl w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-black text-white">آپلود نمایه</h3>
            <div
              onClick={() => fileRef.current?.click()}
              className="border-2 border-dashed border-white/15 hover:border-teal-500/40 rounded-xl p-8 text-center cursor-pointer transition-colors"
            >
              {uploadFile ? (
                <div className="text-teal-400 text-sm font-semibold">{uploadFile.name}</div>
              ) : (
                <>
                  <div className="text-gray-400 text-sm">فایل ویدیو را اینجا بکشید یا کلیک کنید</div>
                  <div className="text-gray-600 text-xs mt-1">mp4 — حداکثر ۲۰۰ مگابایت</div>
                </>
              )}
            </div>
            <input ref={fileRef} type="file" accept=".mp4,.webm,.mov,.m4v,video/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) setUploadFile(f); }} />
            <input value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} placeholder="عنوان نمایه" className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40" />

            {/* Searchable track selector (required) */}
            <div className="space-y-1.5">
              <label className="text-xs text-gray-500 font-semibold">نوحه مرتبط (الزامی)</label>
              {linkedTrack ? (
                <div className="flex items-center gap-2 bg-teal-500/10 border border-teal-500/30 rounded-xl px-3 py-2">
                  <img
                    src={`/api/cover?file=${encodeURIComponent(linkedTrack.path)}`}
                    alt=""
                    className="w-6 h-6 rounded object-cover shrink-0"
                    onError={(e) => { e.currentTarget.src = '/khime.png'; }}
                  />
                  <span className="text-sm text-white flex-1 truncate">{linkedTrack.title || linkedTrack.name}</span>
                  <button type="button" onClick={() => { setLinkedTrack(null); setTrackSearch(''); }} className="text-gray-400 hover:text-white text-xs">×</button>
                </div>
              ) : (
                <>
                  <input
                    value={trackSearch}
                    onChange={(e) => setTrackSearch(e.target.value)}
                    placeholder="جستجوی نوحه..."
                    className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40"
                  />
                  {trackSearch.trim() && (
                    <div className="bg-[#0d0d0d] border border-white/10 rounded-xl overflow-hidden max-h-36 overflow-y-auto">
                      {(() => {
                        const ql = trackSearch.trim().toLowerCase();
                        const matched = allTracks.filter((t) =>
                          `${t.title || ''} ${t.name || ''} ${t.artist || ''} ${t.album || ''}`.toLowerCase().includes(ql),
                        );
                        if (matched.length === 0) {
                          return <p className="text-xs text-gray-500 px-3 py-2">نتیجه‌ای یافت نشد</p>;
                        }
                        return matched.slice(0, 12).map((t) => (
                          <button
                            key={t.path}
                            type="button"
                            onClick={() => { setLinkedTrack(t); setTrackSearch(''); }}
                            className="w-full flex items-center gap-2 px-3 py-2 hover:bg-white/8 text-right"
                          >
                            <img
                              src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                              alt=""
                              className="w-6 h-6 rounded object-cover shrink-0"
                              onError={(e) => { e.currentTarget.src = '/khime.png'; }}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="text-xs text-white truncate">{t.title || t.name}</p>
                              {(t.artist || t.album) && (
                                <p className="text-[10px] text-gray-500 truncate">
                                  {[t.artist, t.album].filter(Boolean).join(' · ')}
                                </p>
                              )}
                            </div>
                          </button>
                        ));
                      })()}
                    </div>
                  )}
                </>
              )}
            </div>

            {albums.length > 0 && (
              <select
                value={uploadAlbum}
                onChange={(e) => setUploadAlbum(e.target.value)}
                className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40"
                style={{ fontFamily: 'Vazirmatn, Vazir, system-ui, sans-serif' }}
              >
                <option value="">آلبوم (اختیاری)</option>
                {albums.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
              </select>
            )}
            {uploading && (
              <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                <div className="h-full bg-teal-500 rounded-full transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={handleUpload} disabled={!uploadFile || !linkedTrack || uploading} className="flex-1 bg-teal-500 hover:bg-teal-400 disabled:opacity-40 text-black font-black text-sm py-2.5 rounded-xl transition-colors">
                {uploading ? 'در حال آپلود...' : 'آپلود'}
              </button>
              <button onClick={() => { setShowUpload(false); setUploadFile(null); setLinkedTrack(null); setTrackSearch(''); }} className="px-4 bg-white/8 hover:bg-white/12 text-gray-300 text-sm rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit modal */}
      {editingItem && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-2xl w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-black text-white">ویرایش نمایه</h3>
            <input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="عنوان نمایه"
              className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40"
            />
            <div className="space-y-1.5">
              <label className="text-xs text-gray-500 font-semibold">نوحه مرتبط</label>
              {editLinkedTrack ? (
                <div className="flex items-center gap-2 bg-teal-500/10 border border-teal-500/30 rounded-xl px-3 py-2">
                  <img src={`/api/cover?file=${encodeURIComponent(editLinkedTrack.path)}`} alt="" className="w-6 h-6 rounded object-cover shrink-0" onError={(e) => { e.currentTarget.src = '/khime.png'; }} />
                  <span className="text-sm text-white flex-1 truncate">{editLinkedTrack.title || editLinkedTrack.name}</span>
                  <button type="button" onClick={() => { setEditLinkedTrack(null); setEditTrackSearch(''); }} className="text-gray-400 hover:text-white text-xs">×</button>
                </div>
              ) : (
                <>
                  <input
                    value={editTrackSearch}
                    onChange={(e) => setEditTrackSearch(e.target.value)}
                    placeholder="جستجوی نوحه..."
                    className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40"
                  />
                  {editTrackSearch.trim() && (
                    <div className="bg-[#0d0d0d] border border-white/10 rounded-xl overflow-hidden max-h-36 overflow-y-auto">
                      {allTracks
                        .filter((t) => (t.title || t.name || '').toLowerCase().includes(editTrackSearch.toLowerCase()))
                        .slice(0, 8)
                        .map((t) => (
                          <button key={t.path} type="button" onClick={() => { setEditLinkedTrack(t); setEditTrackSearch(''); }} className="w-full flex items-center gap-2 px-3 py-2 hover:bg-white/8 text-right">
                            <img src={`/api/cover?file=${encodeURIComponent(t.path)}`} alt="" className="w-6 h-6 rounded object-cover shrink-0" onError={(e) => { e.currentTarget.src = '/khime.png'; }} />
                            <p className="text-xs text-white truncate">{t.title || t.name}</p>
                          </button>
                        ))}
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="flex gap-2">
              <button onClick={() => void handleEditSave()} disabled={editSaving} className="flex-1 bg-teal-500 hover:bg-teal-400 disabled:opacity-40 text-black font-black text-sm py-2.5 rounded-xl transition-colors">
                {editSaving ? 'در حال ذخیره...' : 'ذخیره'}
              </button>
              <button onClick={() => setEditingItem(null)} disabled={editSaving} className="px-4 bg-white/8 hover:bg-white/12 text-gray-300 text-sm rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm delete */}
      {confirmDelete && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-2xl w-full max-w-sm p-6 space-y-4 text-center">
            <div className="text-base font-black text-white">حذف نمایه؟</div>
            <div className="text-sm text-gray-400">این عملیات قابل بازگشت نیست.</div>
            <div className="flex gap-2">
              <button
                onClick={() => void handleDelete(confirmDelete!)}
                disabled={deleting}
                className="flex-1 bg-red-500 hover:bg-red-400 disabled:opacity-60 text-white font-black text-sm py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                {deleting && <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>}
                {deleting ? 'در حال حذف...' : 'حذف'}
              </button>
              <button onClick={() => !deleting && setConfirmDelete(null)} disabled={deleting} className="flex-1 bg-white/8 hover:bg-white/12 disabled:opacity-50 text-gray-300 text-sm py-2.5 rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
