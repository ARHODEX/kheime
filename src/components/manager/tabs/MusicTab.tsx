import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { toast } from 'sonner';
import { managerApi, uploadWithProgress, type ManagerTrack } from '../lib/managerApi';

type EditingTrack = { path: string; title: string; album: string };
type LyricsDrawer = { path: string; lyrics: string };

function formatBytes(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

function formatDur(s?: number) {
  if (!s) return '';
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

export default function MusicTab() {
  const [tracks, setTracks] = useState<ManagerTrack[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadAlbum, setUploadAlbum] = useState('');
  const [uploadCategory, setUploadCategory] = useState('');
  const [albumOptions, setAlbumOptions] = useState<string[]>([]);
  const [genreOptions, setGenreOptions] = useState<string[]>([]);
  const [creatingGenre, setCreatingGenre] = useState(false);
  const [newGenreName, setNewGenreName] = useState('');
  const [editing, setEditing] = useState<EditingTrack | null>(null);
  const [lyricsDrawer, setLyricsDrawer] = useState<LyricsDrawer | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const [coverTarget, setCoverTarget] = useState<string | null>(null);

  const load = async (p = page) => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await managerApi.getMusic(p, 20);
      setTracks(data.tracks);
      setTotal(data.total);
      setTotalPages(data.totalPages);
      setPage(data.page);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'بارگذاری نواها ناموفق بود';
      setLoadError(message);
      toast.error(message);
    } finally { setLoading(false); }
  };

  const loadAlbums = () => {
    managerApi.getAlbums().then((d) => setAlbumOptions(d.albums.map((a) => a.name))).catch(() => {});
  };

  const loadGenres = () => {
    managerApi.getGenres().then(setGenreOptions).catch(() => {});
  };

  useEffect(() => { void load(1); loadAlbums(); loadGenres(); }, []);

  // Live-ish sync: re-fetch when the operator returns to this tab/window, so
  // track/album changes made on the admin side (shared catalog) show up here.
  useEffect(() => {
    const refresh = () => { void load(page); loadAlbums(); loadGenres(); };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [page]);

  const openUploadModal = () => {
    setShowUploadModal(true);
    setCreatingGenre(false);
    setNewGenreName('');
    loadAlbums();
    loadGenres();
  };

  const handleCreateGenre = async () => {
    const name = newGenreName.trim();
    if (!name) return;
    try {
      await managerApi.createGenre(name);
      setGenreOptions((prev) => (prev.includes(name) ? prev : [...prev, name].sort((a, b) => a.localeCompare(b, 'fa'))));
      setUploadCategory(name);
      setCreatingGenre(false);
      setNewGenreName('');
      toast.success('✓ سبک جدید اضافه شد');
    } catch {
      toast.error('✗ خطا در افزودن سبک');
    }
  };

  const handleUploadFile = async () => {
    if (!uploadFile) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      if (uploadTitle) fd.append('title', uploadTitle);
      if (uploadAlbum) fd.append('album', uploadAlbum);
      if (uploadCategory) fd.append('category', uploadCategory);
      const res = await uploadWithProgress<{ success?: boolean; error?: string }>(
        '/api/manager/music/upload',
        fd,
        setUploadProgress,
      );
      if (res.success !== false) {
        toast.success('✓ نوا با موفقیت آپلود شد');
        setShowUploadModal(false);
        setUploadFile(null); setUploadTitle(''); setUploadAlbum(''); setUploadCategory('');
        void load(1);
      } else {
        toast.error(`✗ ${res.error || 'خطا در آپلود'}`);
      }
    } catch (err) {
      toast.error('✗ خطا در آپلود — دوباره تلاش کنید');
    } finally { setUploading(false); setUploadProgress(0); }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await managerApi.updateTrack(encodeURIComponent(editing.path), { title: editing.title, album: editing.album });
      toast.success('✓ تغییرات ذخیره شد');
      setEditing(null);
      void load(page);
    } catch {
      toast.error('✗ خطا در ذخیره — دوباره تلاش کنید');
    } finally { setSaving(false); }
  };

  const [deleting, setDeleting] = useState(false);
  const handleDelete = async (trackPath: string) => {
    setDeleting(true);
    try {
      await managerApi.deleteTrack(encodeURIComponent(trackPath));
      toast.success('✓ نوا حذف شد');
      setConfirmDelete(null);
      void load(page);
    } catch {
      toast.error('✗ خطا در حذف — دوباره تلاش کنید');
    } finally { setDeleting(false); }
  };

  const handleSaveLyrics = async () => {
    if (!lyricsDrawer) return;
    setSaving(true);
    try {
      await managerApi.setLyrics(encodeURIComponent(lyricsDrawer.path), lyricsDrawer.lyrics);
      toast.success('✓ متن شعر ذخیره و ایندکس شد');
      setLyricsDrawer(null); // close only on success
    } catch {
      toast.error('✗ خطا در ذخیره متن شعر'); // drawer stays open on error
    } finally { setSaving(false); }
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f || !coverTarget) return;
    try {
      await managerApi.uploadCover(encodeURIComponent(coverTarget), f);
      toast.success('✓ کاور به‌روز شد');
    } catch {
      toast.error('✗ خطا در آپلود کاور');
    } finally {
      setCoverTarget(null);
      if (coverRef.current) coverRef.current.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Upload button — kept at the top for quick access */}
      <button
        onClick={openUploadModal}
        className="w-full flex items-center justify-center gap-2 bg-teal-500 hover:bg-teal-400 text-black text-sm font-black px-4 py-3 rounded-xl transition-colors"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4"/></svg>
        آپلود نوا جدید
      </button>

      {/* Section 1: existing tracks */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black text-white">نواهای موجود</h2>
          <span className="text-xs text-gray-500">{total} نوا</span>
        </div>

      {loading ? (
        <div className="text-center text-gray-400 py-12 text-sm">در حال بارگذاری...</div>
      ) : loadError && tracks.length === 0 ? (
        <div className="text-center py-10 space-y-3">
          <p className="text-sm text-red-300">{loadError}</p>
          <button type="button" onClick={() => void load(page)} className="text-xs font-bold text-teal-300 underline">تلاش دوباره</button>
        </div>
      ) : tracks.length === 0 ? (
        <div className="text-center text-gray-500 py-10 text-sm">هنوز نوایی در فهرست یافت نشد.</div>
      ) : (
        <div className="space-y-2">
          {tracks.map((t) => (
            <div key={t.path} className="bg-white/4 border border-white/6 rounded-xl px-4 py-3">
              {editing?.path === t.path ? (
                <div className="space-y-2">
                  <input
                    value={editing.title}
                    onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                    className="w-full bg-white/8 border border-white/12 rounded-lg px-3 py-2 text-white text-sm outline-none focus:border-teal-500/50"
                    placeholder="عنوان"
                  />
                  <select
                    value={editing.album}
                    onChange={(e) => setEditing({ ...editing, album: e.target.value })}
                    className="w-full bg-white/8 border border-white/12 rounded-lg px-3 py-2 text-white text-sm outline-none focus:border-teal-500/50"
                  >
                    <option value="">بدون آلبوم</option>
                    {editing.album && !albumOptions.includes(editing.album) && (
                      <option value={editing.album}>{editing.album}</option>
                    )}
                    {albumOptions.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <button onClick={handleSaveEdit} disabled={saving} className="bg-teal-500 hover:bg-teal-400 text-black text-xs font-black px-3 py-1.5 rounded-lg transition-colors disabled:opacity-50">ذخیره</button>
                    <button onClick={() => setEditing(null)} className="bg-white/8 hover:bg-white/12 text-gray-300 text-xs px-3 py-1.5 rounded-lg transition-colors">لغو</button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-white/10 overflow-hidden shrink-0 relative flex items-center justify-center">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" className="text-gray-600 absolute z-0"><path d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2z"/></svg>
                    <img
                      src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                      alt=""
                      className="w-full h-full object-cover absolute inset-0 z-10"
                      onError={(e) => { e.currentTarget.src = '/khime.png'; }}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <div className="text-sm font-semibold text-white truncate">{t.title || t.name}</div>
                      <span className={`shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded ${t.hasLyrics ? 'bg-green-500/20 text-green-400' : 'bg-white/6 text-gray-600'}`}>
                        {t.hasLyrics ? '✓ دارای متن' : 'بدون متن'}
                      </span>
                    </div>
                    <div className="text-xs text-gray-500 flex gap-2 mt-0.5">
                      {t.album && <span>{t.album}</span>}
                      {t.duration && <span>{formatDur(t.duration)}</span>}
                      {t.size && <span>{formatBytes(t.size)}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      title="ویرایش"
                      onClick={() => setEditing({ path: t.path, title: t.title || t.name, album: t.album || '' })}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white/10 text-gray-400 hover:text-white transition-colors"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                    </button>
                    <button
                      title="متن شعر"
                      onClick={() => setLyricsDrawer({ path: t.path, lyrics: '' })}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white/10 text-gray-400 hover:text-white transition-colors"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
                    </button>
                    <button
                      title="کاور"
                      onClick={() => { setCoverTarget(t.path); coverRef.current?.click(); }}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white/10 text-gray-400 hover:text-white transition-colors"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                    </button>
                    <button
                      title="حذف"
                      onClick={() => setConfirmDelete(t.path)}
                      className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-500/15 text-gray-500 hover:text-red-400 transition-colors"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path strokeLinecap="round" strokeLinejoin="round" d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button disabled={page <= 1} onClick={() => void load(page - 1)} className="text-sm text-gray-400 hover:text-white disabled:opacity-30 px-3 py-1.5 rounded-lg hover:bg-white/8 transition-colors">قبلی</button>
          <span className="text-sm text-gray-400">{page} / {totalPages}</span>
          <button disabled={page >= totalPages} onClick={() => void load(page + 1)} className="text-sm text-gray-400 hover:text-white disabled:opacity-30 px-3 py-1.5 rounded-lg hover:bg-white/8 transition-colors">بعدی</button>
        </div>
      )}
      </div>{/* end section 1 */}

      {/* Upload modal */}
      {showUploadModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-2xl w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-black text-white">آپلود موزیک</h3>
            <div
              onClick={() => fileRef.current?.click()}
              className="border-2 border-dashed border-white/15 hover:border-teal-500/40 rounded-xl p-8 text-center cursor-pointer transition-colors"
            >
              {uploadFile ? (
                <div className="text-teal-400 text-sm font-semibold">{uploadFile.name}</div>
              ) : (
                <>
                  <div className="text-gray-400 text-sm">فایل صوتی را اینجا بکشید یا کلیک کنید</div>
                  <div className="text-gray-600 text-xs mt-1">mp3, m4a, ogg — حداکثر ۱۰۰ مگابایت</div>
                </>
              )}
            </div>
            <input ref={fileRef} type="file" accept=".mp3,.m4a,.ogg,.wav,.flac,.aac" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) setUploadFile(f); }} />
            <input value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} placeholder="عنوان (اختیاری)" className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40" />
            <div>
              <input
                list="upload-album-list"
                value={uploadAlbum}
                onChange={(e) => setUploadAlbum(e.target.value)}
                placeholder="آلبوم (اختیاری — از لیست انتخاب یا نام جدید وارد کنید)"
                className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40"
              />
              <datalist id="upload-album-list">
                {albumOptions.map((name) => <option key={name} value={name} />)}
              </datalist>
            </div>
            {creatingGenre ? (
              <div className="flex gap-2">
                <input
                  value={newGenreName}
                  onChange={(e) => setNewGenreName(e.target.value)}
                  placeholder="نام سبک جدید"
                  autoFocus
                  onKeyDown={(e) => e.key === 'Enter' && void handleCreateGenre()}
                  className="flex-1 bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40"
                />
                <button type="button" onClick={handleCreateGenre} disabled={!newGenreName.trim()} className="px-3 bg-teal-500 disabled:opacity-40 text-black text-sm font-black rounded-xl">افزودن</button>
                <button type="button" onClick={() => { setCreatingGenre(false); setNewGenreName(''); }} className="px-3 bg-white/8 text-gray-300 text-sm rounded-xl">لغو</button>
              </div>
            ) : (
              <div className="flex gap-2">
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value)}
                  className="flex-1 bg-white/6 border border-white/10 rounded-xl px-4 py-2.5 text-white text-sm outline-none focus:border-teal-500/40"
                >
                  <option value="">بدون سبک</option>
                  {uploadCategory && !genreOptions.includes(uploadCategory) && (
                    <option value={uploadCategory}>{uploadCategory}</option>
                  )}
                  {genreOptions.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
                <button type="button" onClick={() => { setCreatingGenre(true); setNewGenreName(''); }} className="px-3 bg-white/8 hover:bg-white/12 text-teal-400 text-sm font-bold rounded-xl whitespace-nowrap">+ سبک جدید</button>
              </div>
            )}
            {uploading && (
              <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
                <div className="h-full bg-teal-500 rounded-full transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
            )}
            <div className="flex gap-2">
              <button onClick={handleUploadFile} disabled={!uploadFile || uploading} className="flex-1 bg-teal-500 hover:bg-teal-400 disabled:opacity-40 text-black font-black text-sm py-2.5 rounded-xl transition-colors">
                {uploading ? 'در حال آپلود...' : 'آپلود'}
              </button>
              <button onClick={() => { setShowUploadModal(false); setUploadFile(null); setUploadTitle(''); setUploadAlbum(''); setUploadCategory(''); }} className="px-4 bg-white/8 hover:bg-white/12 text-gray-300 text-sm rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}

      {/* Lyrics drawer */}
      {lyricsDrawer && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-2xl w-full max-w-lg p-6 space-y-4">
            <h3 className="text-base font-black text-white">ویرایش متن شعر</h3>
            <textarea
              value={lyricsDrawer.lyrics}
              onChange={(e) => setLyricsDrawer({ ...lyricsDrawer, lyrics: e.target.value })}
              rows={10}
              placeholder="متن شعر را اینجا وارد کنید..."
              className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-3 text-white text-sm outline-none focus:border-teal-500/40 resize-none leading-7"
              style={{ fontFamily: 'Vazirmatn, Vazir, system-ui, sans-serif' }}
            />
            <div className="flex gap-2">
              <button onClick={handleSaveLyrics} disabled={saving} className="flex-1 bg-teal-500 hover:bg-teal-400 disabled:opacity-40 text-black font-black text-sm py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2">
                {saving && <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>}
                {saving ? 'در حال ذخیره...' : 'ذخیره'}
              </button>
              <button onClick={() => !saving && setLyricsDrawer(null)} disabled={saving} className="px-4 bg-white/8 hover:bg-white/12 disabled:opacity-50 text-gray-300 text-sm rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm delete */}
      {confirmDelete && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-2xl w-full max-w-sm p-6 space-y-4 text-center">
            <div className="text-base font-black text-white">آیا مطمئن هستید؟</div>
            <div className="text-sm text-gray-400">این ترک حذف می‌شود و قابل بازگشت نیست.</div>
            <div className="flex gap-2">
              <button
                onClick={() => void handleDelete(confirmDelete)}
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

      {/* Hidden cover input */}
      <input ref={coverRef} type="file" accept="image/*" className="hidden" onChange={handleCoverUpload} />
    </div>
  );
}
