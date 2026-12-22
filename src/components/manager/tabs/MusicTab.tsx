import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  FileText,
  ImagePlus,
  Music2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { managerApi, uploadChunkedWithProgress, type ManagerTrack } from '../lib/managerApi';

type EditingTrack = { path: string; title: string; album: string };
type LyricsDrawer = { path: string; title: string; lyrics: string };

function formatBytes(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

function formatDur(s?: number) {
  if (!s) return '';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

export default function MusicTab() {
  const [tracks, setTracks] = useState<ManagerTrack[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [albumFilter, setAlbumFilter] = useState('');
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
  const [deleting, setDeleting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);
  const [coverTarget, setCoverTarget] = useState<string | null>(null);

  const load = useCallback(async (p = 1) => {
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
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAlbums = useCallback(() => {
    managerApi
      .getAlbums()
      .then((d) => setAlbumOptions(d.albums.map((a) => a.name)))
      .catch(() => {});
  }, []);

  const loadGenres = useCallback(() => {
    managerApi.getGenres().then(setGenreOptions).catch(() => {});
  }, []);

  useEffect(() => {
    void load(1);
    loadAlbums();
    loadGenres();
  }, [load, loadAlbums, loadGenres]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void load(page);
      loadAlbums();
      loadGenres();
    };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, loadAlbums, loadGenres, page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading && !saving && !deleting) {
        setShowUploadModal(false);
        setLyricsDrawer(null);
        setConfirmDelete(null);
        setEditing(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [uploading, saving, deleting]);

  const filteredTracks = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tracks.filter((t) => {
      if (albumFilter && (t.album || '') !== albumFilter) return false;
      if (!q) return true;
      return `${t.title || ''} ${t.name || ''} ${t.album || ''}`.toLowerCase().includes(q);
    });
  }, [tracks, query, albumFilter]);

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
      setGenreOptions((prev) =>
        prev.includes(name) ? prev : [...prev, name].sort((a, b) => a.localeCompare(b, 'fa')),
      );
      setUploadCategory(name);
      setCreatingGenre(false);
      setNewGenreName('');
      toast.success('سبک جدید اضافه شد');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در افزودن سبک');
    }
  };

  const handleUploadFile = async () => {
    if (!uploadFile) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      const res = await uploadChunkedWithProgress<{ success?: boolean; error?: string }>(
        'music',
        uploadFile,
        {
          ...(uploadTitle.trim() ? { title: uploadTitle.trim() } : {}),
          ...(uploadAlbum.trim() ? { album: uploadAlbum.trim() } : {}),
          ...(uploadCategory ? { category: uploadCategory } : {}),
        },
        setUploadProgress,
      );
      if (res.success !== false) {
        toast.success('نوا با موفقیت آپلود و منتشر شد');
        setShowUploadModal(false);
        setUploadFile(null);
        setUploadTitle('');
        setUploadAlbum('');
        setUploadCategory('');
        await load(1);
      } else {
        toast.error(res.error || 'خطا در آپلود نوا');
      }
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'خطا در آپلود — دوباره تلاش کنید');
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await managerApi.updateTrack(encodeURIComponent(editing.path), {
        title: editing.title.trim(),
        album: editing.album,
      });
      toast.success('تغییرات نوا ذخیره شد');
      setEditing(null);
      await load(page);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در ذخیره — دوباره تلاش کنید');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (trackPath: string) => {
    setDeleting(true);
    try {
      await managerApi.deleteTrack(encodeURIComponent(trackPath));
      toast.success('نوا حذف شد');
      setConfirmDelete(null);
      await load(page);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در حذف — دوباره تلاش کنید');
    } finally {
      setDeleting(false);
    }
  };

  const handleSaveLyrics = async () => {
    if (!lyricsDrawer) return;
    setSaving(true);
    try {
      await managerApi.setLyrics(encodeURIComponent(lyricsDrawer.path), lyricsDrawer.lyrics);
      toast.success('متن شعر ذخیره و ایندکس شد');
      setLyricsDrawer(null);
      await load(page);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'خطا در ذخیره متن شعر');
    } finally {
      setSaving(false);
    }
  };

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f || !coverTarget) return;
    try {
      await managerApi.uploadCover(encodeURIComponent(coverTarget), f);
      toast.success('کاور نوا به‌روز شد');
      await load(page);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در آپلود کاور');
    } finally {
      setCoverTarget(null);
      if (coverRef.current) coverRef.current.value = '';
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center gap-3 justify-between">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search size={15} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[var(--kh-text-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجو در نواهای این صفحه..."
              className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] py-2.5 pr-9 pl-3 text-sm text-white placeholder:text-[var(--kh-text-muted)] outline-none focus:border-[var(--kh-accent)]/50"
            />
          </div>
          {albumOptions.length > 0 ? (
            <select
              value={albumFilter}
              onChange={(e) => setAlbumFilter(e.target.value)}
              className="rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[var(--kh-accent)]/50"
            >
              <option value="">همه آلبوم‌ها</option>
              {albumOptions.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          ) : null}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-[var(--kh-text-muted)] tabular-nums ml-1">
            {total.toLocaleString('fa-IR')} نوا
          </span>
          <button
            type="button"
            onClick={() => void load(page)}
            aria-label="بروزرسانی نواها"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] text-[var(--kh-text-secondary)] hover:text-white transition-colors cursor-pointer"
          >
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            onClick={openUploadModal}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 text-[#041412] text-xs sm:text-sm font-black px-4 transition-opacity cursor-pointer"
          >
            <Plus size={16} />
            آپلود نوا
          </button>
        </div>
      </div>

      {/* Track List */}
      {loading ? (
        <div className="space-y-2.5 animate-pulse">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-16 rounded-2xl bg-white/[0.05]" />
          ))}
        </div>
      ) : loadError && tracks.length === 0 ? (
        <div className="rounded-2xl border border-red-500/25 bg-red-500/10 p-8 text-center space-y-3">
          <p className="text-sm text-red-200">{loadError}</p>
          <button
            type="button"
            onClick={() => void load(page)}
            className="rounded-xl bg-red-500/20 px-4 py-2 text-xs font-bold text-red-100 cursor-pointer"
          >
            تلاش دوباره
          </button>
        </div>
      ) : filteredTracks.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--kh-border-default)] bg-[var(--kh-bg-elevated)]/40 py-16 text-center space-y-2">
          <Music2 size={34} className="mx-auto text-[var(--kh-text-muted)] opacity-50" />
          <p className="text-sm font-bold text-[var(--kh-text-secondary)]">
            {query || albumFilter ? 'نوایی با این فیلتر یافت نشد.' : 'هنوز نوایی بارگذاری نشده است.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          {filteredTracks.map((t) => (
            <div
              key={t.path}
              className="rounded-2xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)]/75 hover:border-[var(--kh-border-default)] px-3.5 py-3 transition-colors"
            >
              {editing?.path === t.path ? (
                <div className="space-y-2.5">
                  <input
                    value={editing.title}
                    onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                    className="w-full rounded-xl border border-[var(--kh-accent)]/50 bg-black/25 px-3 py-2 text-white text-sm outline-none"
                    placeholder="عنوان نوا"
                    autoFocus
                  />
                  <select
                    value={editing.album}
                    onChange={(e) => setEditing({ ...editing, album: e.target.value })}
                    className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-3 py-2 text-white text-sm outline-none"
                  >
                    <option value="">بدون آلبوم</option>
                    {editing.album && !albumOptions.includes(editing.album) ? (
                      <option value={editing.album}>{editing.album}</option>
                    ) : null}
                    {albumOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSaveEdit()}
                      disabled={saving}
                      className="rounded-xl bg-[var(--kh-accent)] text-[#041412] text-xs font-black px-4 py-2 disabled:opacity-50 cursor-pointer"
                    >
                      {saving ? 'در حال ذخیره...' : 'ذخیره'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      className="rounded-xl bg-white/10 text-gray-200 text-xs px-4 py-2 cursor-pointer"
                    >
                      لغو
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-xl bg-[var(--kh-accent-soft)]/50 overflow-hidden shrink-0 relative flex items-center justify-center border border-white/[0.06]">
                    <Music2 size={18} className="text-[var(--kh-accent)]/60" />
                    <img
                      src={`/api/cover?file=${encodeURIComponent(t.path)}`}
                      alt=""
                      className="w-full h-full object-cover absolute inset-0"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="text-sm font-bold text-white truncate">{t.title || t.name}</div>
                      <span
                        className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                          t.hasLyrics
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/20'
                            : 'bg-white/[0.05] text-[var(--kh-text-muted)]'
                        }`}
                      >
                        {t.hasLyrics ? 'دارای متن' : 'بدون متن'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--kh-text-muted)] flex flex-wrap gap-x-2.5 gap-y-0.5 mt-1 tabular-nums">
                      <span>{t.album || 'تک‌آهنگ'}</span>
                      {t.duration ? <span>{formatDur(t.duration)}</span> : null}
                      {t.size ? <span>{formatBytes(t.size)}</span> : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title="ویرایش"
                      onClick={() => setEditing({ path: t.path, title: t.title || t.name, album: t.album || '' })}
                      className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.04] hover:bg-white/[0.12] text-[var(--kh-text-secondary)] hover:text-white transition-colors cursor-pointer"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      title="متن شعر"
                      onClick={() => setLyricsDrawer({ path: t.path, title: t.title || t.name, lyrics: '' })}
                      className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.04] hover:bg-white/[0.12] text-[var(--kh-text-secondary)] hover:text-white transition-colors cursor-pointer"
                    >
                      <FileText size={13} />
                    </button>
                    <button
                      type="button"
                      title="تغییر کاور"
                      onClick={() => {
                        setCoverTarget(t.path);
                        coverRef.current?.click();
                      }}
                      className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.04] hover:bg-white/[0.12] text-[var(--kh-text-secondary)] hover:text-white transition-colors cursor-pointer"
                    >
                      <ImagePlus size={13} />
                    </button>
                    <button
                      type="button"
                      title="حذف"
                      onClick={() => setConfirmDelete(t.path)}
                      className="w-8 h-8 flex items-center justify-center rounded-lg bg-white/[0.04] hover:bg-red-500/20 text-[var(--kh-text-muted)] hover:text-red-300 transition-colors cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 ? (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => void load(page - 1)}
            className="text-xs font-bold text-gray-300 hover:text-white disabled:opacity-30 px-4 py-2 rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] cursor-pointer"
          >
            قبلی
          </button>
          <span className="text-xs font-semibold text-[var(--kh-text-muted)] tabular-nums">
            صفحه {page.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => void load(page + 1)}
            className="text-xs font-bold text-gray-300 hover:text-white disabled:opacity-30 px-4 py-2 rounded-xl border border-[var(--kh-border-subtle)] bg-[var(--kh-bg-elevated)] cursor-pointer"
          >
            بعدی
          </button>
        </div>
      ) : null}

      {/* Upload Modal */}
      {showUploadModal ? (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4"
          onClick={() => !uploading && setShowUploadModal(false)}
        >
          <div
            className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white">آپلود نوای جدید</h3>
              <button
                type="button"
                onClick={() => !uploading && setShowUploadModal(false)}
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
                  <div className="text-gray-200 text-sm font-semibold">فایل صوتی را انتخاب کنید</div>
                  <div className="text-[var(--kh-text-muted)] text-xs">
                    MP3, M4A, OGG, WAV, FLAC — حداکثر ۱۵۰ مگابایت (آپلود تکه‌ای امن)
                  </div>
                </div>
              )}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".mp3,.m4a,.ogg,.wav,.flac,.aac"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setUploadFile(f);
              }}
            />
            <input
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="عنوان نوا (اختیاری)"
              className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
            />
            <div>
              <input
                list="upload-album-list"
                value={uploadAlbum}
                onChange={(e) => setUploadAlbum(e.target.value)}
                placeholder="آلبوم (اختیاری — انتخاب یا نام جدید)"
                className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
              />
              <datalist id="upload-album-list">
                {albumOptions.map((name) => (
                  <option key={name} value={name} />
                ))}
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
                  className="flex-1 rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateGenre()}
                  disabled={!newGenreName.trim()}
                  className="px-3.5 rounded-xl bg-[var(--kh-accent)] disabled:opacity-40 text-[#041412] text-xs font-black cursor-pointer"
                >
                  افزودن
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingGenre(false);
                    setNewGenreName('');
                  }}
                  className="px-3 rounded-xl bg-white/10 text-gray-200 text-xs cursor-pointer"
                >
                  لغو
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value)}
                  className="flex-1 rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-2.5 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60"
                >
                  <option value="">بدون سبک</option>
                  {uploadCategory && !genreOptions.includes(uploadCategory) ? (
                    <option value={uploadCategory}>{uploadCategory}</option>
                  ) : null}
                  {genreOptions.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingGenre(true);
                    setNewGenreName('');
                  }}
                  className="px-3 rounded-xl bg-white/10 hover:bg-white/15 text-[var(--kh-accent)] text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  + سبک جدید
                </button>
              </div>
            )}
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
                onClick={() => void handleUploadFile()}
                disabled={!uploadFile || uploading}
                className="flex-1 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-40 text-[#041412] font-black text-sm py-2.5 transition-opacity cursor-pointer"
              >
                {uploading ? `در حال آپلود (${uploadProgress}%)` : 'آپلود و انتشار'}
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  setShowUploadModal(false);
                  setUploadFile(null);
                  setUploadTitle('');
                  setUploadAlbum('');
                  setUploadCategory('');
                }}
                className="px-4 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-40 text-gray-200 text-sm cursor-pointer"
              >
                لغو
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Lyrics Drawer */}
      {lyricsDrawer ? (
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-4"
          onClick={() => !saving && setLyricsDrawer(null)}
        >
          <div
            className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-default)] rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-black text-white">ویرایش متن شعر</h3>
                <p className="text-xs text-[var(--kh-text-muted)] truncate mt-0.5">{lyricsDrawer.title}</p>
              </div>
              <button
                type="button"
                onClick={() => !saving && setLyricsDrawer(null)}
                className="p-1.5 rounded-lg text-[var(--kh-text-muted)] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <textarea
              value={lyricsDrawer.lyrics}
              onChange={(e) => setLyricsDrawer({ ...lyricsDrawer, lyrics: e.target.value })}
              rows={10}
              placeholder="متن شعر را اینجا وارد کنید..."
              className="w-full rounded-xl border border-[var(--kh-border-subtle)] bg-black/25 px-4 py-3 text-white text-sm outline-none focus:border-[var(--kh-accent)]/60 resize-none leading-7"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleSaveLyrics()}
                disabled={saving}
                className="flex-1 rounded-xl bg-[var(--kh-accent)] hover:opacity-90 disabled:opacity-40 text-[#041412] font-black text-sm py-2.5 cursor-pointer"
              >
                {saving ? 'در حال ذخیره...' : 'ذخیره و ایندکس'}
              </button>
              <button
                type="button"
                onClick={() => !saving && setLyricsDrawer(null)}
                disabled={saving}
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
            <div className="text-base font-black text-white">حذف این نوا؟</div>
            <div className="text-xs text-[var(--kh-text-secondary)]">
              این فایل صوتی حذف می‌شود و قابل بازگشت نیست.
            </div>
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

      <input ref={coverRef} type="file" accept="image/*" className="hidden" onChange={handleCoverUpload} />
    </div>
  );
}
