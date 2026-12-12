import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Music,
  RefreshCw,
  X,
  Save,
  Loader2,
  Tags,
  Pencil,
  Trash2,
  FileText,
  ChevronRight,
  ChevronLeft,
  UploadCloud,
  FolderPlus,
  Plus,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  searchCatalogTracks,
  fetchCatalogSummary,
  fetchCatalogGenres,
  patchCatalogTrack,
  publishCatalogToApp,
  deleteCatalogTrack,
  uploadCatalogTrack,
  createCatalogFolder,
  createCatalogGenre,
  renameCatalogGenre,
  deleteCatalogGenre,
  uploadCatalogCover,
  batchAssignGenres,
  fetchAllCatalogArtistNames,
  fetchArtistAlbums,
  deleteCatalogAlbum,
  fetchAdminPlaylistsInfo,
  toggleTrackInPlaylist,
  type CatalogTrack,
  type CatalogGenreRow,
  type AdminPlaylistInfo,
} from '../../lib/adminCatalogApi';
import { fetchLyricsForPath } from '../../lib/lyricsApi';
import { catalogPathFromLyricsClientInput } from '../../shared/lyricsPath';
import { AdminGenreMultiSelect, AdminGenreBadges, AdminGenreSelect } from './AdminGenreSelect';

const PAGE_SIZE = 25;

type SortKey = 'created_date_desc' | 'created_date_asc' | 'playCount_desc' | 'title_asc' | 'modified_desc';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'created_date_desc', label: 'جدیدترین' },
  { value: 'created_date_asc', label: 'قدیمی‌ترین' },
  { value: 'playCount_desc', label: 'بیشترین پخش' },
  { value: 'title_asc', label: 'نام (الفبا)' },
  { value: 'modified_desc', label: 'تاریخ آپلود' },
];

function sortKeyToApi(sort: SortKey) {
  switch (sort) {
    case 'created_date_desc': return { sortBy: 'created_date' as const, sortOrder: 'desc' as const };
    case 'created_date_asc':  return { sortBy: 'created_date' as const, sortOrder: 'asc' as const };
    case 'playCount_desc':    return { sortBy: 'playCount' as const, sortOrder: 'desc' as const };
    case 'title_asc':         return { sortBy: 'title' as const, sortOrder: 'asc' as const };
    case 'modified_desc':     return { sortBy: 'modified' as const, sortOrder: 'desc' as const };
  }
}

function formatJalali(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  try {
    return new Date(dateStr).toLocaleDateString('fa-IR');
  } catch {
    return dateStr;
  }
}

function formatMtimeJalali(ms: number | undefined): string {
  if (!ms) return '—';
  try {
    return new Date(ms).toLocaleDateString('fa-IR');
  } catch {
    return '—';
  }
}

function artistsFromTrack(track: CatalogTrack): string {
  if (Array.isArray(track.artists) && track.artists.length) {
    return track.artists.map((a) => String(a).trim()).filter(Boolean).join('، ');
  }
  return String(track.artist || '').trim();
}

// ─── Side Drawer ────────────────────────────────────────────────────────────

function Drawer({
  open,
  onClose,
  title,
  subtitle,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[300] flex justify-start bg-black/50 backdrop-blur-sm"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="relative w-full sm:max-w-md h-full bg-[#1e293b] border-l border-white/10 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-white/10 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-black text-white">{title}</h3>
            {subtitle ? (
              <p className="text-[10px] text-slate-400 mt-0.5 truncate leading-relaxed">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:bg-white/5 shrink-0"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto custom-scrollbar px-4 py-4 space-y-3">{children}</div>
        {footer ? (
          <div className="shrink-0 px-4 py-3 border-t border-white/10 flex gap-2">{footer}</div>
        ) : null}
      </div>
    </div>
  );
}

// ─── Edit Drawer ─────────────────────────────────────────────────────────────

function EditDrawer({
  track,
  catalogGenres,
  onClose,
  onSaved,
}: {
  track: CatalogTrack;
  catalogGenres: CatalogGenreRow[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const [form, setForm] = useState({
    title: String(track.title || track.name || ''),
    artistsText: artistsFromTrack(track),
    album: String(track.album || ''),
    created_date: String(track.created_date || ''),
  });
  const [genres, setGenres] = useState<string[]>(
    Array.isArray(track.genres) ? track.genres.map((g) => String(g).trim()).filter(Boolean) : [],
  );
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    setForm({
      title: String(track.title || track.name || ''),
      artistsText: artistsFromTrack(track),
      album: String(track.album || ''),
      created_date: String(track.created_date || ''),
    });
    setGenres(
      Array.isArray(track.genres) ? track.genres.map((g) => String(g).trim()).filter(Boolean) : [],
    );
  }, [track.path]);

  const parseArtists = () =>
    form.artistsText
      .split(/[,&،]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const save = async () => {
    setSaving(true);
    try {
      const artists = parseArtists();
      await patchCatalogTrack(track.path, {
        title: form.title.trim(),
        artist: artists[0] || form.artistsText.trim(),
        artists,
        album: form.album.trim(),
        genres,
        created_date: form.created_date.trim() || null,
      });
      toast.success('ذخیره شد');
      await onSaved();
      onClose();
    } catch {
      toast.error('ذخیره ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const publishApp = async () => {
    setPublishing(true);
    try {
      const r = await publishCatalogToApp([track.path]);
      toast.success(
        `ثبت در اپ: ${r.tracks.toLocaleString('fa-IR')} نوحه · ${r.librarySync.usersUpdated.toLocaleString('fa-IR')} کاربر`,
      );
      await onSaved();
    } catch {
      toast.error('ثبت در اپ ناموفق بود');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title="ویرایش نوحه"
      subtitle={track.title || track.path}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-white/5 text-slate-300 text-sm font-bold"
          >
            انصراف
          </button>
          <button
            type="button"
            disabled={publishing || saving}
            onClick={() => void publishApp()}
            className="flex-1 py-2.5 rounded-xl bg-violet-600/80 text-white text-sm font-black disabled:opacity-50"
          >
            {publishing ? '…' : 'ثبت در اپ'}
          </button>
          <button
            type="button"
            disabled={saving || publishing}
            onClick={() => void save()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-black disabled:opacity-50"
          >
            <Save size={16} /> ذخیره
          </button>
        </>
      }
    >
      <p className="text-[10px] text-slate-400 leading-relaxed">
        عنوان، مداح و کاور داخل فایل صوتی ذخیره می‌شوند. بعد از ویرایش، «ثبت در اپ» را بزنید.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block text-xs font-bold text-slate-500">
          عنوان
          <input
            className="mt-1.5 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          />
        </label>
        <label className="block text-xs font-bold text-slate-500">
          مداح / ذاکر (با «،» جدا کنید)
          <input
            className="mt-1.5 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
            value={form.artistsText}
            onChange={(e) => setForm((f) => ({ ...f, artistsText: e.target.value }))}
            placeholder="مداح ۱، مداح ۲"
          />
        </label>
        <label className="block text-xs font-bold text-slate-500">
          آلبوم
          <input
            className="mt-1.5 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
            value={form.album}
            onChange={(e) => setForm((f) => ({ ...f, album: e.target.value }))}
          />
        </label>
        <label className="block text-xs font-bold text-slate-500">
          تاریخ انتشار (YYYY-MM-DD)
          <input
            type="date"
            className="mt-1.5 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white text-left"
            dir="ltr"
            value={form.created_date}
            onChange={(e) => setForm((f) => ({ ...f, created_date: e.target.value }))}
          />
        </label>
      </div>
      <div className="pt-1">
        <p className="text-xs font-bold text-slate-500 mb-2 flex items-center gap-1">
          <Tags size={14} className="text-violet-400" /> سبک‌ها
        </p>
        <AdminGenreMultiSelect compact genres={catalogGenres} value={genres} onChange={setGenres} />
      </div>
      <div className="pt-1">
        <label className="block">
          <span className="text-xs font-bold text-slate-500 mb-1.5 block">کاور</span>
          <div className="relative flex items-center justify-center p-4 border-2 border-dashed border-slate-700 rounded-xl hover:border-teal-500/50 bg-[#0f172a] cursor-pointer">
            <input
              type="file"
              accept="image/*"
              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  await uploadCatalogCover(track.path, file);
                  toast.success('کاور ذخیره شد');
                  await onSaved();
                } catch {
                  toast.error('آپلود کاور ناموفق بود');
                }
                e.target.value = '';
              }}
            />
            <span className="text-sm font-bold text-teal-400 pointer-events-none">انتخاب فایل عکس</span>
          </div>
        </label>
      </div>
    </Drawer>
  );
}

// ─── Lyrics Drawer ───────────────────────────────────────────────────────────

function LyricsDrawer({
  track,
  onClose,
  onSaved,
}: {
  track: CatalogTrack;
  onClose: () => void;
  onSaved?: () => void | Promise<void>;
}) {
  const [lyricsText, setLyricsText] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchLyricsForPath(track.path)
      .then((d) => {
        if (active) setLyricsText(d.text || '');
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [track.path]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/lyrics', {
        method: 'PUT',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: catalogPathFromLyricsClientInput(track.path),
          text: lyricsText,
        }),
      });
      if (!res.ok) throw new Error('save_failed');
      toast.success('متن شعر ذخیره شد');
      if (onSaved) await onSaved();
      onClose();
    } catch {
      toast.error('خطا در ذخیره متن شعر');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open
      onClose={onClose}
      title="متن شعر"
      subtitle={track.title || track.path}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-2.5 rounded-xl bg-white/5 text-slate-300 text-sm font-bold"
          >
            انصراف
          </button>
          <button
            type="button"
            disabled={loading || saving}
            onClick={() => void save()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-teal-600 text-white text-sm font-black disabled:opacity-50"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} ذخیره
          </button>
        </>
      }
    >
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-teal-400" />
        </div>
      ) : (
        <textarea
          className="w-full h-[calc(100vh-14rem)] min-h-60 bg-[#0f172a] border border-slate-700 rounded-xl p-3 text-sm text-white resize-none leading-8"
          dir="rtl"
          value={lyricsText}
          onChange={(e) => setLyricsText(e.target.value)}
          placeholder="متن شعر را اینجا وارد کنید…"
        />
      )}
    </Drawer>
  );
}

// ─── Inline Artist Cell ──────────────────────────────────────────────────────

function InlineArtistCell({
  track,
  allArtists,
  saving,
  onSave,
}: {
  track: CatalogTrack;
  allArtists: string[];
  saving: boolean;
  onSave: (artists: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [q, setQ] = useState('');
  const [local, setLocal] = useState<string[]>(() =>
    Array.isArray(track.artists) && track.artists.length
      ? track.artists.map(String).filter(Boolean)
      : String(track.artist || '').trim() ? [String(track.artist).trim()] : [],
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localRef = useRef(local);
  localRef.current = local;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    if (!open) {
      setQ('');
      const src = Array.isArray(track.artists) && track.artists.length
        ? track.artists.map(String).filter(Boolean)
        : String(track.artist || '').trim() ? [String(track.artist).trim()] : [];
      setLocal(src);
    }
  }, [track.artists, track.artist, open]);

  const flushAndClose = useCallback(() => {
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; onSaveRef.current(localRef.current); }
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!triggerRef.current?.contains(e.target as Node) && !dropRef.current?.contains(e.target as Node)) flushAndClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') flushAndClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open, flushAndClose]);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const openDrop = () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    }
    setOpen(true);
  };

  const toggle = (name: string) => {
    const next = local.includes(name) ? local.filter((x) => x !== name) : [...local, name];
    setLocal(next);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { timerRef.current = null; onSaveRef.current(next); }, 350);
  };

  const filtered = q.trim()
    ? allArtists.filter((a) => a.toLowerCase().includes(q.trim().toLowerCase()))
    : allArtists;

  const first = local[0] ?? null;
  const extra = local.length > 1 ? ` +${local.length - 1}` : '';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={open ? flushAndClose : openDrop}
        disabled={saving}
        title="ویرایش ارتیست‌ها"
        className="flex items-center gap-1 min-h-[1.5rem] max-w-[8rem]"
      >
        {saving && <Loader2 size={11} className="animate-spin text-teal-400 shrink-0" />}
        {first ? (
          <span className="text-slate-300 text-[10px] font-medium hover:text-white transition-colors truncate cursor-pointer">
            {first}{extra}
          </span>
        ) : (
          <span className="text-slate-600 text-[10px] italic hover:text-slate-400 transition-colors cursor-pointer">بدون ارتیست</span>
        )}
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          dir="rtl"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
          className="w-52 bg-[#0f172a] border border-white/15 rounded-xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2 py-1.5 border-b border-white/10">
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="جستجوی ارتیست…"
              className="w-full bg-white/5 rounded-lg px-2 py-1 text-[11px] text-white placeholder-slate-500 outline-none"
            />
          </div>
          <div className="max-h-44 overflow-y-auto py-1 custom-scrollbar">
            {filtered.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-slate-500">موردی یافت نشد</p>
            ) : filtered.map((artist) => {
              const checked = local.includes(artist);
              return (
                <button
                  key={artist}
                  type="button"
                  onClick={() => toggle(artist)}
                  className={`w-full text-right px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-white/5 transition-colors ${checked ? 'text-orange-300' : 'text-slate-300'}`}
                >
                  <span className={`w-3 h-3 rounded border shrink-0 flex items-center justify-center text-[7px] font-black transition-colors ${checked ? 'bg-orange-500 border-orange-400 text-white' : 'border-slate-600'}`}>
                    {checked && '✓'}
                  </span>
                  <span className="truncate">{artist}</span>
                </button>
              );
            })}
          </div>
          <div className="border-t border-white/10 px-3 py-1.5 flex justify-between items-center">
            <button type="button" onClick={flushAndClose} className="text-[11px] text-teal-400 font-bold hover:text-teal-300">تأیید</button>
            {local.length > 0 && (
              <button type="button" onClick={() => { setLocal([]); if (timerRef.current) clearTimeout(timerRef.current); timerRef.current = setTimeout(() => { timerRef.current = null; onSaveRef.current([]); }, 350); }} className="text-[11px] text-slate-500 hover:text-red-400 transition-colors">پاک</button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Inline Album Cell ───────────────────────────────────────────────────────

function InlineAlbumCell({
  track,
  saving,
  onSave,
}: {
  track: CatalogTrack;
  saving: boolean;
  onSave: (album: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [albumOptions, setAlbumOptions] = useState<string[]>([]);
  const [newAlbum, setNewAlbum] = useState('');
  const [loadingAlbums, setLoadingAlbums] = useState(false);
  const [deletingAlbum, setDeletingAlbum] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const close = useCallback(() => { setOpen(false); setNewAlbum(''); }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (
        !triggerRef.current?.contains(e.target as Node) &&
        !dropRef.current?.contains(e.target as Node)
      ) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  const openDrop = async () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    }
    setOpen(true);
    const artistName = String(track.artist || (Array.isArray(track.artists) ? track.artists[0] : '') || '').trim();
    if (artistName && albumOptions.length === 0) {
      setLoadingAlbums(true);
      try {
        const albums = await fetchArtistAlbums(artistName);
        setAlbumOptions(albums);
      } finally {
        setLoadingAlbums(false);
      }
    }
    setTimeout(() => inputRef.current?.focus(), 50);
  };

  const pick = (name: string) => {
    onSaveRef.current(name);
    close();
  };

  const submitNew = () => {
    const trimmed = newAlbum.trim();
    if (trimmed) pick(trimmed);
  };

  const albumArtistName = String(track.artist || (Array.isArray(track.artists) ? track.artists[0] : '') || '').trim();

  const removeAlbum = async (name: string) => {
    if (!albumArtistName || deletingAlbum) return;
    if (!window.confirm(`حذف کامل آلبوم «${name}»؟ این آلبوم از همه نواهای این مداح پاک می‌شود.`)) return;
    setDeletingAlbum(name);
    const tid = toast.loading('در حال حذف آلبوم و پاک‌سازی متادیتای نواها…');
    try {
      const cleared = await deleteCatalogAlbum(albumArtistName, name);
      setAlbumOptions((prev) => prev.filter((a) => a !== name));
      toast.success(
        cleared > 0 ? `آلبوم حذف شد — از متادیتای ${cleared.toLocaleString('fa-IR')} نوا پاک شد` : 'آلبوم حذف شد',
        { id: tid },
      );
      if (name === String(track.album || '').trim()) onSaveRef.current(''); // reflect on this row
    } catch (e) {
      toast.error(`✗ ${e instanceof Error ? e.message : 'حذف آلبوم ناموفق بود'}`, { id: tid });
    } finally {
      setDeletingAlbum(null);
    }
  };

  const currentAlbum = String(track.album || '').trim();

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={open ? close : () => void openDrop()}
        disabled={saving}
        title="ویرایش آلبوم"
        className="flex items-center gap-1 min-h-[1.5rem]"
      >
        {saving && <Loader2 size={11} className="animate-spin text-teal-400 shrink-0" />}
        {currentAlbum ? (
          <span className="px-2 py-0.5 rounded-full bg-amber-600/20 text-amber-300 text-[10px] font-bold hover:bg-amber-600/40 transition-colors cursor-pointer truncate max-w-[8rem]">
            {currentAlbum}
          </span>
        ) : (
          <span className="text-slate-600 text-[10px] italic hover:text-slate-400 transition-colors cursor-pointer">بدون آلبوم</span>
        )}
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          dir="rtl"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
          className="w-52 bg-[#0f172a] border border-white/15 rounded-xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-h-44 overflow-y-auto py-1 custom-scrollbar">
            {loadingAlbums ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 size={14} className="animate-spin text-teal-400" />
              </div>
            ) : albumOptions.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-slate-500">آلبومی یافت نشد</p>
            ) : albumOptions.map((name) => (
              <div
                key={name}
                className={`w-full px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-white/5 transition-colors ${name === currentAlbum ? 'text-amber-300' : 'text-slate-300'}`}
              >
                <button type="button" onClick={() => pick(name)} className="flex-1 text-right flex items-center gap-2 min-w-0">
                  <span className={`w-3 h-3 rounded border shrink-0 flex items-center justify-center text-[7px] font-black transition-colors ${name === currentAlbum ? 'bg-amber-600 border-amber-500 text-white' : 'border-slate-600'}`}>
                    {name === currentAlbum && '✓'}
                  </span>
                  <span className="truncate">{name}</span>
                </button>
                <button
                  type="button"
                  title="حذف کامل آلبوم"
                  onClick={(e) => { e.stopPropagation(); void removeAlbum(name); }}
                  disabled={deletingAlbum === name}
                  className="shrink-0 text-slate-600 hover:text-red-400 disabled:opacity-40 transition-colors"
                >
                  {deletingAlbum === name ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
                </button>
              </div>
            ))}
          </div>
          <div className="border-t border-white/10 px-2 py-1.5 flex gap-1.5">
            <input
              ref={inputRef}
              type="text"
              placeholder="آلبوم جدید…"
              value={newAlbum}
              onChange={(e) => setNewAlbum(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); submitNew(); }
                if (e.key === 'Escape') close();
              }}
              className="flex-1 bg-white/5 border border-white/10 rounded px-2 py-1 text-[11px] text-white placeholder-slate-600 focus:outline-none focus:border-teal-500/50"
            />
            <button
              type="button"
              onClick={submitNew}
              disabled={!newAlbum.trim()}
              className="px-2 py-1 rounded bg-teal-600/20 text-teal-400 text-[11px] font-bold hover:bg-teal-600/40 disabled:opacity-40 transition-colors"
            >
              ثبت
            </button>
          </div>
          {currentAlbum && (
            <div className="border-t border-white/5 px-3 py-1">
              <button
                type="button"
                onClick={() => pick('')}
                className="text-[11px] text-slate-500 hover:text-red-400 transition-colors"
              >
                پاک‌کردن آلبوم
              </button>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Inline Genre Cell ───────────────────────────────────────────────────────

function InlineGenreCell({
  track,
  allGenres,
  saving,
  onSave,
}: {
  track: CatalogTrack;
  allGenres: CatalogGenreRow[];
  saving: boolean;
  onSave: (genres: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [local, setLocal] = useState<string[]>(() =>
    Array.isArray(track.genres) ? track.genres.map(String).filter(Boolean) : [],
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Always-current refs so stale closures in effects get latest values
  const localRef = useRef(local);
  localRef.current = local;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  // Sync from parent when not actively editing (e.g. after optimistic rollback)
  useEffect(() => {
    if (!open) {
      setLocal(Array.isArray(track.genres) ? track.genres.map(String).filter(Boolean) : []);
    }
  }, [track.genres, open]);

  const flushAndClose = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      onSaveRef.current(localRef.current);
    }
    setOpen(false);
  }, []);

  // Outside-click + Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (
        !triggerRef.current?.contains(e.target as Node) &&
        !dropRef.current?.contains(e.target as Node)
      ) flushAndClose();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') flushAndClose(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, flushAndClose]);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  const openDrop = () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    }
    setOpen(true);
  };

  const toggle = (g: string) => {
    const next = local.includes(g) ? local.filter((x) => x !== g) : [...local, g];
    setLocal(next);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { timerRef.current = null; onSaveRef.current(next); }, 350);
  };

  const firstGenre = local[0] ?? null;
  const extra = local.length > 1 ? ` +${local.length - 1}` : '';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={open ? flushAndClose : openDrop}
        disabled={saving}
        title="ویرایش سبک"
        className="flex items-center gap-1 min-h-[1.5rem]"
      >
        {saving && <Loader2 size={11} className="animate-spin text-teal-400 shrink-0" />}
        {firstGenre ? (
          <span className="px-2 py-0.5 rounded-full bg-violet-600/20 text-violet-300 text-[10px] font-bold hover:bg-violet-600/40 transition-colors cursor-pointer">
            {firstGenre}{extra}
          </span>
        ) : (
          <span className="text-slate-600 text-[10px] italic hover:text-slate-400 transition-colors cursor-pointer">بدون سبک</span>
        )}
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          dir="rtl"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
          className="w-44 bg-[#0f172a] border border-white/15 rounded-xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-h-48 overflow-y-auto py-1 custom-scrollbar">
            {allGenres.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-slate-500">سبکی تعریف نشده</p>
            ) : allGenres.map((g) => {
              const checked = local.includes(g.name);
              return (
                <button
                  key={g.name}
                  type="button"
                  onClick={() => toggle(g.name)}
                  className={`w-full text-right px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-white/5 transition-colors ${checked ? 'text-violet-300' : 'text-slate-300'}`}
                >
                  <span className={`w-3 h-3 rounded border shrink-0 flex items-center justify-center text-[7px] font-black transition-colors ${checked ? 'bg-violet-600 border-violet-500 text-white' : 'border-slate-600'}`}>
                    {checked && '✓'}
                  </span>
                  {g.name}
                </button>
              );
            })}
          </div>
          <div className="border-t border-white/10 px-3 py-1.5 flex justify-between items-center">
            <button type="button" onClick={flushAndClose} className="text-[11px] text-teal-400 font-bold hover:text-teal-300 transition-colors">
              تأیید
            </button>
            {local.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLocal([]);
                  if (timerRef.current) clearTimeout(timerRef.current);
                  timerRef.current = setTimeout(() => { timerRef.current = null; onSaveRef.current([]); }, 350);
                }}
                className="text-[11px] text-slate-500 hover:text-red-400 transition-colors"
              >
                پاک‌کردن
              </button>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Inline Playlist Cell ────────────────────────────────────────────────────

function InlinePlaylistCell({
  trackPath,
  adminPlaylists,
  saving,
  onToggle,
}: {
  trackPath: string;
  adminPlaylists: AdminPlaylistInfo[];
  saving: boolean;
  onToggle: (playlistId: string, action: 'add' | 'remove') => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  const currentIds = adminPlaylists.filter((p) => p.paths.includes(trackPath)).map((p) => p.id);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!triggerRef.current?.contains(e.target as Node) && !dropRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const openDrop = () => {
    if (triggerRef.current) {
      const r = triggerRef.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, right: window.innerWidth - r.right });
    }
    setOpen(true);
  };

  const toggle = (playlistId: string) => {
    onToggle(playlistId, currentIds.includes(playlistId) ? 'remove' : 'add');
  };

  const firstName = currentIds.length > 0
    ? (adminPlaylists.find((p) => p.id === currentIds[0])?.name ?? null)
    : null;
  const extra = currentIds.length > 1 ? ` +${currentIds.length - 1}` : '';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={open ? () => setOpen(false) : openDrop}
        disabled={saving}
        title="تغییر پلی‌لیست"
        className="flex items-center gap-1 min-h-[1.5rem]"
      >
        {saving && <Loader2 size={11} className="animate-spin text-teal-400 shrink-0" />}
        {firstName ? (
          <span className="px-2 py-0.5 rounded-full bg-teal-600/20 text-teal-300 text-[10px] font-bold hover:bg-teal-600/40 transition-colors cursor-pointer">
            {firstName}{extra}
          </span>
        ) : (
          <span className="text-slate-600 text-[10px] italic hover:text-slate-400 transition-colors cursor-pointer">بدون پلی‌لیست</span>
        )}
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          dir="rtl"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
          className="w-48 bg-[#0f172a] border border-white/15 rounded-xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-h-52 overflow-y-auto py-1 custom-scrollbar">
            {adminPlaylists.length === 0 && (
              <p className="px-3 py-2 text-[11px] text-slate-500">پلی‌لیستی یافت نشد</p>
            )}
            {adminPlaylists.map((pl) => {
              const checked = currentIds.includes(pl.id);
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => toggle(pl.id)}
                  className={`w-full text-right px-3 py-1.5 text-[11px] flex items-center gap-2 hover:bg-white/5 transition-colors ${checked ? 'text-teal-300' : 'text-slate-300'}`}
                >
                  <span className={`w-3 h-3 rounded border shrink-0 flex items-center justify-center text-[7px] font-black transition-colors ${checked ? 'bg-teal-600 border-teal-500 text-white' : 'border-slate-600'}`}>
                    {checked && '✓'}
                  </span>
                  {pl.name}
                </button>
              );
            })}
          </div>
          <div className="border-t border-white/10 px-3 py-1.5">
            <button type="button" onClick={() => setOpen(false)} className="text-[11px] text-teal-400 font-bold hover:text-teal-300">بستن</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

export default function AdminMusicCatalog() {
  const [tab, setTab] = useState<'library' | 'genres' | 'upload'>('library');

  // Summary
  const [summary, setSummary] = useState<{
    trackCount: number; playlists: string[]; albums: string[]; version: number;
  } | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);

  // Catalog genres
  const [catalogGenres, setCatalogGenres] = useState<CatalogGenreRow[]>([]);

  // Library tab state
  const [search, setSearch] = useState('');
  const [genreFilter, setGenreFilter] = useState('');
  const [sort, setSort] = useState<SortKey>('created_date_desc');
  const [artistFilter, setArtistFilter] = useState('');
  const [page, setPage] = useState(0);
  const [tracks, setTracks] = useState<CatalogTrack[]>([]);
  const [total, setTotal] = useState(0);
  const [tracksLoading, setTracksLoading] = useState(false);

  // Drawers
  const [editTrack, setEditTrack] = useState<CatalogTrack | null>(null);
  const [lyricsTrack, setLyricsTrack] = useState<CatalogTrack | null>(null);

  // Inline editing
  const [inlineSaving, setInlineSaving] = useState<Set<string>>(new Set());
  const [inlineDateEdit, setInlineDateEdit] = useState<{ path: string; value: string } | null>(null);
  const [catalogArtists, setCatalogArtists] = useState<string[]>([]);
  const [adminPlaylists, setAdminPlaylists] = useState<AdminPlaylistInfo[]>([]);
  const [playlistSaving, setPlaylistSaving] = useState<Set<string>>(new Set());
  const [refreshingMeta, setRefreshingMeta] = useState(false);

  // Quick cover upload
  const [quickCoverPath, setQuickCoverPath] = useState<string | null>(null);
  const [quickCoverUploading, setQuickCoverUploading] = useState(false);
  const quickCoverInputRef = useRef<HTMLInputElement>(null);

  const handleQuickCoverUpload = async (file: File) => {
    if (!quickCoverPath) return;
    const targetPath = quickCoverPath;
    setQuickCoverUploading(true);
    try {
      const form = new FormData();
      form.append('path', targetPath);
      form.append('file', file);
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/admin/catalog/cover');
        xhr.withCredentials = true;
        xhr.responseType = 'json';
        xhr.onload = () => xhr.status < 300 ? resolve() : reject(new Error('upload_failed'));
        xhr.onerror = () => reject(new Error('network'));
        xhr.send(form);
      });
      setTracks((cur) => cur.map((t) => t.path === targetPath ? { ...t, hasCover: true, coverBust: Date.now() } : t));
      toast.success('کاور ذخیره شد');
    } catch {
      toast.error('آپلود کاور ناموفق بود');
    } finally {
      setQuickCoverUploading(false);
      setQuickCoverPath(null);
      if (quickCoverInputRef.current) quickCoverInputRef.current.value = '';
    }
  };

  // Genres tab
  const [mgmtSelected, setMgmtSelected] = useState<string | null>(null);
  const [newGenreName, setNewGenreName] = useState('');
  const [renameDraft, setRenameDraft] = useState('');

  // Upload tab
  const [uploadDest, setUploadDest] = useState<'playlist' | 'album' | 'users-musics'>('playlist');
  const [uploadDestName, setUploadDestName] = useState('');
  const [uploadGenres, setUploadGenres] = useState<string[]>([]);
  const [uploadMeta, setUploadMeta] = useState({ title: '', artist: '', album: '' });
  const [uploading, setUploading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [newFolderKind, setNewFolderKind] = useState<'playlist' | 'album'>('playlist');
  const [newFolderName, setNewFolderName] = useState('');
  const [reindexing, setReindexing] = useState(false);

  // Unique artists from current page for the artist filter dropdown
  const artistOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of tracks) {
      const a = String(t.artist || '').trim();
      if (a && !seen.has(a)) { seen.add(a); out.push(a); }
    }
    return out.sort((a, b) => a.localeCompare(b, 'fa'));
  }, [tracks]);

  const reloadSummary = useCallback(async () => {
    setSummaryLoading(true);
    try {
      const s = await fetchCatalogSummary();
      setSummary(s);
    } catch {
      toast.error('بارگذاری خلاصه کتابخانه ناموفق بود');
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  const reloadGenres = useCallback(async () => {
    try {
      const d = await fetchCatalogGenres();
      setCatalogGenres(d.genres);
    } catch {
      toast.error('بارگذاری سبک‌ها ناموفق بود');
    }
  }, []);

  const loadTracks = useCallback(async (pg: number) => {
    setTracksLoading(true);
    try {
      const { sortBy, sortOrder } = sortKeyToApi(sort);
      const d = await searchCatalogTracks(search, PAGE_SIZE, pg * PAGE_SIZE, {
        genre: genreFilter || undefined,
        sortBy,
        sortOrder,
      });
      const filtered = artistFilter
        ? d.tracks.filter((t) => String(t.artist || '').trim() === artistFilter)
        : d.tracks;
      setTracks(filtered);
      setTotal(artistFilter ? filtered.length : d.total);
    } catch {
      toast.error('بارگذاری نوحه‌ها ناموفق بود');
    } finally {
      setTracksLoading(false);
    }
  }, [search, genreFilter, sort, artistFilter]);

  useEffect(() => {
    void reloadSummary();
    void reloadGenres();
    void fetchAllCatalogArtistNames(500).then(setCatalogArtists).catch(() => {});
    void fetchAdminPlaylistsInfo().then(setAdminPlaylists).catch(() => {});
  }, [reloadSummary, reloadGenres]);

  useEffect(() => {
    setPage(0);
  }, [search, genreFilter, sort, artistFilter]);

  useEffect(() => {
    if (tab === 'library') void loadTracks(page);
  }, [tab, page, loadTracks]);

  const refreshAll = useCallback(async () => {
    await Promise.all([reloadSummary(), reloadGenres()]);
    await loadTracks(page);
  }, [reloadSummary, reloadGenres, loadTracks, page]);

  const handleReindex = async () => {
    setReindexing(true);
    try {
      const res = await fetch('/api/admin/music-reindex', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) throw new Error('reindex_failed');
      toast.success('بازسازی ایندکس شروع شد');
    } catch {
      toast.error('بازسازی ایندکس ناموفق بود');
    } finally {
      setTimeout(() => setReindexing(false), 3000);
    }
  };

  const handleDelete = async (track: CatalogTrack) => {
    const title = track.title || track.name || track.path;
    if (!confirm(`نوحه «${title}» از سرور حذف شود؟ این عمل برگشت‌پذیر نیست.`)) return;
    try {
      await deleteCatalogTrack(track.path);
      toast.success('نوحه حذف شد');
      await refreshAll();
    } catch {
      toast.error('حذف ناموفق بود');
    }
  };

  // Inline save handlers (optimistic update + revert on error)
  const handleInlineGenreSave = useCallback(async (track: CatalogTrack, newGenres: string[]) => {
    const key = `${track.path}:genre`;
    const prev = track.genres;
    setInlineSaving((s) => new Set([...s, key]));
    setTracks((cur) => cur.map((t) => t.path === track.path ? { ...t, genres: newGenres } : t));
    try {
      await patchCatalogTrack(track.path, { genres: newGenres });
    } catch {
      setTracks((cur) => cur.map((t) => t.path === track.path ? { ...t, genres: prev } : t));
      toast.error('ذخیره سبک ناموفق بود');
    } finally {
      setInlineSaving((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  }, []);

  const handleInlineArtistSave = useCallback(async (track: CatalogTrack, newArtists: string[]) => {
    const key = `${track.path}:artist`;
    const prevArtist = track.artist;
    const prevArtists = track.artists;
    const first = newArtists[0] ?? '';
    setInlineSaving((s) => new Set([...s, key]));
    setTracks((cur) => cur.map((t) => t.path === track.path ? { ...t, artist: first, artists: newArtists } : t));
    try {
      await patchCatalogTrack(track.path, { artist: first, artists: newArtists });
    } catch {
      setTracks((cur) => cur.map((t) => t.path === track.path ? { ...t, artist: prevArtist, artists: prevArtists } : t));
      toast.error('ذخیره ارتیست ناموفق بود');
    } finally {
      setInlineSaving((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  }, []);

  const handleInlineAlbumSave = useCallback(async (track: CatalogTrack, newAlbum: string) => {
    const key = `${track.path}:album`;
    const prev = track.album;
    setInlineSaving((s) => new Set([...s, key]));
    setTracks((cur) => cur.map((t) => t.path === track.path ? { ...t, album: newAlbum || undefined } : t));
    try {
      await patchCatalogTrack(track.path, { album: newAlbum });
    } catch {
      setTracks((cur) => cur.map((t) => t.path === track.path ? { ...t, album: prev } : t));
      toast.error('ذخیره آلبوم ناموفق بود');
    } finally {
      setInlineSaving((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  }, []);

  const handleRefreshMetadata = async () => {
    setRefreshingMeta(true);
    try {
      // 1. Trigger reindex
      await fetch('/api/admin/music-reindex', { method: 'POST', credentials: 'include' });
      // 2. Clean up artist index entries with no tracks
      const cleanRes = await fetch('/api/admin/catalog/cleanup-artists', { method: 'POST', credentials: 'include' });
      const cleanData = cleanRes.ok ? await cleanRes.json() as { removed?: number } : { removed: 0 };
      toast.success(`ایندکس بازسازی شد · ${cleanData.removed ?? 0} ارتیست خالی پاک شد`);
      // 3. Reload artists list
      const artists = await fetchAllCatalogArtistNames(500).catch(() => []);
      if (artists.length) setCatalogArtists(artists);
    } catch {
      toast.error('بروزرسانی متادیتا ناموفق بود');
    } finally {
      setTimeout(() => setRefreshingMeta(false), 3000);
    }
  };

  const handlePlaylistToggle = useCallback(async (trackPath: string, playlistId: string, action: 'add' | 'remove') => {
    const key = `${trackPath}:pl:${playlistId}`;
    setPlaylistSaving((s) => new Set([...s, key]));
    // Optimistic: update local adminPlaylists paths
    setAdminPlaylists((pls) => pls.map((pl) => {
      if (pl.id !== playlistId) return pl;
      const paths = action === 'add'
        ? pl.paths.includes(trackPath) ? pl.paths : [...pl.paths, trackPath]
        : pl.paths.filter((p) => p !== trackPath);
      return { ...pl, paths };
    }));
    try {
      await toggleTrackInPlaylist(playlistId, trackPath, action);
    } catch (err) {
      // Revert
      setAdminPlaylists((pls) => pls.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const paths = action === 'add'
          ? pl.paths.filter((p) => p !== trackPath)
          : pl.paths.includes(trackPath) ? pl.paths : [...pl.paths, trackPath];
        return { ...pl, paths };
      }));
      const msg = err instanceof Error ? err.message : 'unknown';
      console.error('[playlist-toggle]', msg, { trackPath, playlistId, action });
      toast.error(`ذخیره پلی‌لیست ناموفق بود (${msg})`);
    } finally {
      setPlaylistSaving((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  }, []);

  const saveDateInline = async (path: string, newDate: string) => {
    const trimmed = newDate.trim();
    setInlineDateEdit(null);
    if (!trimmed) return;
    setInlineSaving((s) => new Set([...s, `date:${path}`]));
    try {
      const res = await patchCatalogTrack(path, { created_date: trimmed });
      setTracks((prev) => prev.map((t) => t.path === path ? { ...t, created_date: res.track.created_date ?? trimmed } : t));
      toast.success('تاریخ ذخیره شد ✓');
    } catch {
      toast.error('ذخیره تاریخ ناموفق بود');
    } finally {
      setInlineSaving((s) => { const n = new Set(s); n.delete(`date:${path}`); return n; });
    }
  };

  // Genre management
  const handleAddGenre = async () => {
    const name = newGenreName.trim();
    if (!name) return;
    try {
      await createCatalogGenre(name);
      setNewGenreName('');
      await reloadGenres();
      toast.success('سبک اضافه شد');
    } catch {
      toast.error('افزودن سبک ناموفق بود');
    }
  };

  const handleRenameGenre = async (from: string) => {
    const to = renameDraft.trim();
    if (!to || from === to) { setRenameDraft(''); return; }
    try {
      await renameCatalogGenre(from, to);
      if (genreFilter === from) setGenreFilter(to);
      if (mgmtSelected === from) setMgmtSelected(to);
      setRenameDraft('');
      await reloadGenres();
      toast.success('نام سبک به‌روز شد');
    } catch {
      toast.error('تغییر نام ناموفق بود');
    }
  };

  const handleDeleteGenre = async (name: string) => {
    if (!confirm(`سبک «${name}» از همهٔ نوحه‌ها حذف شود؟`)) return;
    try {
      await deleteCatalogGenre(name);
      if (genreFilter === name) setGenreFilter('');
      if (mgmtSelected === name) setMgmtSelected(null);
      await reloadGenres();
      toast.success('سبک حذف شد');
    } catch {
      toast.error('حذف ناموفق بود');
    }
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append('file', file);
        form.append('destKind', uploadDest);
        if (uploadDest !== 'users-musics') form.append('destName', uploadDestName.trim());
        if (uploadMeta.title) form.append('title', uploadMeta.title);
        if (uploadMeta.artist) form.append('artist', uploadMeta.artist);
        if (uploadMeta.album) form.append('album', uploadMeta.album);
        if (uploadGenres.length) form.append('genres', uploadGenres.join(','));
        await uploadCatalogTrack(form);
      }
      toast.success('بارگذاری انجام شد');
      await reloadSummary();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'بارگذاری ناموفق بود');
    } finally {
      setUploading(false);
    }
  };

  const handleCreateFolder = async () => {
    if (!newFolderName.trim()) return;
    try {
      await createCatalogFolder(newFolderKind, newFolderName.trim());
      toast.success('پوشه ساخته شد');
      setNewFolderName('');
      await reloadSummary();
    } catch {
      toast.error('ساخت پوشه ناموفق بود');
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const fromIdx = page * PAGE_SIZE + 1;
  const toIdx = Math.min((page + 1) * PAGE_SIZE, total);

  const tabs = [
    { id: 'library' as const, label: 'کتابخانه و ویرایش' },
    { id: 'genres' as const, label: 'سبک‌ها' },
    { id: 'upload' as const, label: 'آپلود' },
  ];

  return (
    <div className="space-y-4 max-w-[96rem] font-sans" dir="rtl">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <Music size={22} className="text-teal-400" /> مدیریت نوحه و مناجات
          </h2>
          {summary ? (
            <span className="px-2.5 py-1 rounded-full bg-teal-600/20 text-teal-300 text-xs font-black tabular-nums">
              {summary.trackCount.toLocaleString('fa-IR')} نوحه
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={reindexing}
            onClick={() => void handleReindex()}
            className="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-white text-xs font-black disabled:opacity-50 flex items-center gap-1.5"
          >
            <RefreshCw size={14} className={reindexing ? 'animate-spin' : ''} />
            بازسازی ایندکس
          </button>
          <button
            type="button"
            disabled={refreshingMeta}
            onClick={() => void handleRefreshMetadata()}
            className="px-3 py-2 rounded-xl bg-amber-700/80 hover:bg-amber-600/80 text-white text-xs font-black disabled:opacity-50 flex items-center gap-1.5"
          >
            <RefreshCw size={14} className={refreshingMeta ? 'animate-spin' : ''} />
            بروزرسانی + پاکسازی ارتیست‌ها
          </button>
          <button
            type="button"
            disabled={publishing}
            onClick={async () => {
              setPublishing(true);
              try {
                const r = await publishCatalogToApp();
                toast.success(
                  `ثبت در اپ: ${r.tracks.toLocaleString('fa-IR')} نوحه · ${r.librarySync.usersUpdated.toLocaleString('fa-IR')} کاربر`,
                );
                await reloadSummary();
              } catch {
                toast.error('ثبت در اپ ناموفق بود');
              } finally {
                setPublishing(false);
              }
            }}
            className="px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-black disabled:opacity-50"
          >
            {publishing ? 'در حال ثبت…' : 'ثبت و به‌روزرسانی اپ'}
          </button>
        </div>
      </div>

      {/* ── Tabs ── */}
      <div className="flex flex-wrap gap-2 border-b border-white/10 pb-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-xl text-sm font-bold transition-colors ${
              tab === t.id ? 'bg-teal-600 text-white' : 'text-slate-400 hover:bg-white/5'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════════════
          Library Tab
      ══════════════════════════════════════════════════════════════ */}
      {tab === 'library' && (
        <div className="space-y-3">
          {/* Filter + Sort toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Search */}
            <input
              className="flex-1 min-w-48 bg-[#1e293b] border border-white/10 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-teal-500/50"
              placeholder="جستجوی نوحه، مداح، آلبوم…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />

            {/* Genre tabs */}
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setGenreFilter('')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  !genreFilter ? 'bg-teal-600 text-white' : 'text-slate-400 hover:bg-white/5'
                }`}
              >
                همه
              </button>
              {catalogGenres.slice(0, 6).map((g) => (
                <button
                  key={g.name}
                  type="button"
                  onClick={() => setGenreFilter(g.name === genreFilter ? '' : g.name)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    genreFilter === g.name ? 'bg-teal-600 text-white' : 'text-slate-400 hover:bg-white/5'
                  }`}
                >
                  {g.name}
                </button>
              ))}
            </div>

            {/* Sort */}
            <select
              className="bg-[#1e293b] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-500/50"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
            >
              {SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>

            {/* Artist filter */}
            <select
              className="bg-[#1e293b] border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-teal-500/50"
              value={artistFilter}
              onChange={(e) => setArtistFilter(e.target.value)}
            >
              <option value="">همه مداحان</option>
              {artistOptions.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>

          {/* Track list */}
          <div className="bg-[#1e293b] rounded-2xl border border-white/5 overflow-hidden">
            {tracksLoading ? (
              <div className="flex flex-col items-center justify-center py-20 gap-2 text-slate-400">
                <RefreshCw size={22} className="animate-spin text-teal-400" />
                <p className="text-xs font-bold">در حال بارگذاری…</p>
              </div>
            ) : tracks.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 gap-2 text-slate-500">
                <Music size={36} />
                <p className="text-sm font-bold">نوحه‌ای یافت نشد</p>
              </div>
            ) : (
              <table className="admin-stack w-full text-sm">
                <thead>
                  <tr className="border-b border-white/5 text-[11px] text-slate-500 font-bold">
                    <th className="px-4 py-2.5 text-right w-10"></th>
                    <th className="px-4 py-2.5 text-right">نوحه / مداح</th>
                    <th className="px-4 py-2.5 text-right hidden sm:table-cell" title="کلیک برای تغییر سبک">سبک ↓</th>
                    <th className="px-4 py-2.5 text-right hidden md:table-cell" title="کلیک برای تغییر ارتیست">ارتیست ↓</th>
                    <th className="px-4 py-2.5 text-right hidden lg:table-cell" title="کلیک برای تغییر پلی‌لیست">پلی‌لیست ↓</th>
                    <th className="px-4 py-2.5 text-right hidden xl:table-cell" title="کلیک برای تغییر آلبوم">آلبوم ↓</th>
                    <th className="px-4 py-2.5 text-right hidden lg:table-cell" title="تاریخ انتشار (سفید) یا تاریخ آپلود (خاکستری)">انتشار</th>
                    <th className="px-4 py-2.5 text-right hidden lg:table-cell">پخش</th>
                    <th className="px-4 py-2.5 text-left w-28"></th>
                  </tr>
                </thead>
                <tbody>
                  {tracks.map((track) => {
                    // Always attempt the cover endpoint (it serves embedded OR sidecar
                    // covers) and fall back on error — same as the app. Gating on hasCover
                    // hid covers that exist as sidecars or after a metadata edit.
                    const coverUrl = `/api/cover?file=${encodeURIComponent(track.path)}${track.coverBust ? `&t=${track.coverBust}` : ''}`;
                    const isUploadingThisCover = quickCoverUploading && quickCoverPath === track.path;
                    return (
                      <tr
                        key={track.path}
                        className="border-b border-white/5 hover:bg-white/[0.03] transition-colors cover-row"
                      >
                        {/* Cover — click to quick-upload */}
                        <td className="px-3 py-2">
                          <div
                            className="relative w-10 h-10 rounded overflow-hidden cursor-pointer group"
                            title="کلیک برای تغییر کاور"
                            onClick={() => {
                              if (isUploadingThisCover) return;
                              setQuickCoverPath(track.path);
                              quickCoverInputRef.current?.click();
                            }}
                          >
                            <div className="w-full h-full bg-white/5 flex items-center justify-center absolute inset-0">
                              <Music size={16} className="text-slate-600" />
                            </div>
                            <img
                              src={coverUrl}
                              alt=""
                              className="w-full h-full object-cover bg-white/5 absolute inset-0 z-10"
                              onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              onLoad={(e) => { e.currentTarget.style.display = ''; }}
                            />
                            {isUploadingThisCover ? (
                              <div className="absolute inset-0 bg-black/70 flex items-center justify-center">
                                <Loader2 size={14} className="text-teal-400 animate-spin" />
                              </div>
                            ) : (
                              <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                                <UploadCloud size={14} className="text-white" />
                              </div>
                            )}
                          </div>
                        </td>
                        {/* Title + Artist */}
                        <td className="px-4 py-2 max-w-[14rem]">
                          <p className="text-white font-bold truncate leading-tight flex items-center gap-1.5">
                            <span className="truncate">{track.title || track.name || '—'}</span>
                            {track.hasLyrics && (
                              <span title="دارای متن شعر" className="shrink-0 inline-flex items-center justify-center w-4 h-4 rounded text-[9px] font-black bg-teal-600/30 text-teal-300 border border-teal-500/30 leading-none select-none">E</span>
                            )}
                          </p>
                          <p className="text-slate-400 text-xs truncate mt-0.5">
                            {artistsFromTrack(track) || '—'}
                          </p>
                        </td>
                        {/* Genre — inline editable */}
                        <td className="px-4 py-2 hidden sm:table-cell">
                          <InlineGenreCell
                            track={track}
                            allGenres={catalogGenres}
                            saving={inlineSaving.has(`${track.path}:genre`)}
                            onSave={(genres) => void handleInlineGenreSave(track, genres)}
                          />
                        </td>
                        {/* Artist — inline multi-select */}
                        <td className="px-4 py-2 hidden md:table-cell">
                          <InlineArtistCell
                            track={track}
                            allArtists={catalogArtists}
                            saving={inlineSaving.has(`${track.path}:artist`)}
                            onSave={(artists) => void handleInlineArtistSave(track, artists)}
                          />
                        </td>
                        {/* Playlist — inline multi-select from suggestions config */}
                        <td className="px-4 py-2 hidden lg:table-cell">
                          <InlinePlaylistCell
                            trackPath={track.path}
                            adminPlaylists={adminPlaylists}
                            saving={Array.from(playlistSaving).some((k) => String(k).startsWith(`${track.path}:pl:`))}
                            onToggle={(plId, action) => void handlePlaylistToggle(track.path, plId, action)}
                          />
                        </td>
                        {/* Album — inline editable */}
                        <td className="px-4 py-2 hidden xl:table-cell">
                          <InlineAlbumCell
                            track={track}
                            saving={inlineSaving.has(`${track.path}:album`)}
                            onSave={(album) => void handleInlineAlbumSave(track, album)}
                          />
                        </td>
                        {/* Created date — click to edit inline */}
                        <td className="px-4 py-2 hidden lg:table-cell text-xs tabular-nums">
                          {inlineSaving.has(`date:${track.path}`) ? (
                            <Loader2 size={12} className="animate-spin text-teal-400" />
                          ) : inlineDateEdit?.path === track.path ? (
                            <input
                              type="date"
                              autoFocus
                              className="bg-black/50 border border-teal-500/50 rounded px-1 py-0.5 text-xs text-white w-32 focus:outline-none focus:ring-1 focus:ring-teal-500"
                              value={inlineDateEdit.value}
                              onChange={(e) => setInlineDateEdit({ path: track.path, value: e.target.value })}
                              onBlur={(e) => void saveDateInline(track.path, e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') { e.currentTarget.blur(); }
                                if (e.key === 'Escape') { setInlineDateEdit(null); }
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              title="کلیک برای ویرایش تاریخ انتشار"
                              onClick={() => setInlineDateEdit({ path: track.path, value: track.created_date || '' })}
                              className="hover:text-teal-300 transition-colors text-right"
                            >
                              {track.created_date ? (
                                <span className="text-slate-300">{formatJalali(track.created_date)}</span>
                              ) : (
                                <span className="text-slate-600">{formatMtimeJalali(track.modified)}</span>
                              )}
                            </button>
                          )}
                        </td>
                        {/* Play count */}
                        <td className="px-4 py-2 hidden lg:table-cell text-slate-400 text-xs tabular-nums">
                          {track.playCount != null
                            ? track.playCount.toLocaleString('fa-IR')
                            : '—'}
                        </td>
                        {/* Actions */}
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-1 justify-end">
                            <button
                              type="button"
                              title="ویرایش متادیتا"
                              onClick={() => setEditTrack(track)}
                              className="p-2 rounded-lg text-slate-400 hover:bg-teal-600/20 hover:text-teal-300"
                            >
                              <Pencil size={15} />
                            </button>
                            <button
                              type="button"
                              title="ویرایش متن شعر"
                              onClick={() => setLyricsTrack(track)}
                              className="p-2 rounded-lg text-slate-400 hover:bg-violet-600/20 hover:text-violet-300"
                            >
                              <FileText size={15} />
                            </button>
                            <button
                              type="button"
                              title="حذف نوحه"
                              onClick={() => void handleDelete(track)}
                              className="p-2 rounded-lg text-slate-400 hover:bg-red-500/20 hover:text-red-400"
                            >
                              <Trash2 size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* Pagination */}
          {!tracksLoading && total > 0 && (
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span className="tabular-nums">
                نمایش {fromIdx.toLocaleString('fa-IR')} تا {toIdx.toLocaleString('fa-IR')} از{' '}
                {total.toLocaleString('fa-IR')} نوحه
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                  className="p-1.5 rounded-lg hover:bg-white/5 disabled:opacity-30"
                >
                  <ChevronRight size={16} />
                </button>
                <span className="px-2 tabular-nums">
                  {(page + 1).toLocaleString('fa-IR')} / {totalPages.toLocaleString('fa-IR')}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages - 1}
                  onClick={() => setPage((p) => p + 1)}
                  className="p-1.5 rounded-lg hover:bg-white/5 disabled:opacity-30"
                >
                  <ChevronLeft size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════
          Genres Tab
      ══════════════════════════════════════════════════════════════ */}
      {tab === 'genres' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 bg-[#1e293b] rounded-2xl border border-white/5 p-4 space-y-3">
            <p className="text-sm font-bold text-white">افزودن سبک جدید</p>
            <div className="flex gap-2">
              <input
                value={newGenreName}
                onChange={(e) => setNewGenreName(e.target.value)}
                className="flex-1 bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                placeholder="نام سبک"
                onKeyDown={(e) => e.key === 'Enter' && void handleAddGenre()}
              />
              <button
                type="button"
                onClick={() => void handleAddGenre()}
                className="shrink-0 px-4 py-2 rounded-lg bg-violet-600 text-white font-bold text-sm inline-flex items-center gap-1"
              >
                <Plus size={16} /> افزودن
              </button>
            </div>
            <p className="text-xs text-slate-500">{catalogGenres.length.toLocaleString('fa-IR')} سبک</p>
            <div className="max-h-[min(60vh,28rem)] overflow-y-auto custom-scrollbar">
              <AdminGenreSelect
                genres={catalogGenres}
                value={mgmtSelected}
                onChange={setMgmtSelected}
                showAll={false}
              />
            </div>
          </div>

          <div className="lg:col-span-7 bg-[#1e293b] rounded-2xl border border-white/5 p-5">
            {mgmtSelected ? (
              <div className="space-y-4">
                <p className="text-lg font-black text-white">{mgmtSelected}</p>
                <p className="text-sm text-slate-400">
                  {(catalogGenres.find((g) => g.name === mgmtSelected)?.count ?? 0).toLocaleString('fa-IR')} نوحه
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => { setGenreFilter(mgmtSelected); setTab('library'); }}
                    className="px-4 py-2 rounded-xl bg-teal-600 text-white text-sm font-bold"
                  >
                    نمایش در کتابخانه
                  </button>
                </div>
                <div className="border-t border-white/10 pt-4 space-y-2">
                  <p className="text-xs font-bold text-slate-500">تغییر نام</p>
                  <div className="flex gap-2">
                    <input
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      placeholder="نام جدید"
                      className="flex-1 bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRenameGenre(mgmtSelected)}
                      className="px-4 py-2 rounded-lg bg-white/10 text-white text-sm font-bold inline-flex items-center gap-1"
                    >
                      <Pencil size={14} /> ویرایش
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteGenre(mgmtSelected)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-red-500/40 text-red-300 text-sm font-bold hover:bg-red-500/10"
                >
                  <Trash2 size={16} /> حذف سبک
                </button>
              </div>
            ) : (
              <p className="text-slate-500 text-sm py-16 text-center">یک سبک از فهرست انتخاب کنید</p>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════
          Upload Tab
      ══════════════════════════════════════════════════════════════ */}
      {tab === 'upload' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-[#1e293b] rounded-2xl border border-white/5 p-5 space-y-4">
            <p className="text-sm font-black text-white flex items-center gap-2">
              <UploadCloud size={18} className="text-teal-400" /> آپلود فایل
            </p>
            <label className="block text-xs text-slate-400">
              مقصد
              <select
                className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                value={uploadDest}
                onChange={(e) => setUploadDest(e.target.value as typeof uploadDest)}
              >
                <option value="playlist">لیست‌پخش</option>
                <option value="album">آلبوم</option>
                <option value="users-musics">بارگذاری‌های کاربران</option>
              </select>
            </label>
            {uploadDest !== 'users-musics' ? (
              <label className="block text-xs text-slate-400">
                نام پوشه
                <input
                  list="catalog-folder-names"
                  className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  value={uploadDestName}
                  onChange={(e) => setUploadDestName(e.target.value)}
                />
                <datalist id="catalog-folder-names">
                  {(uploadDest === 'playlist' ? summary?.playlists : summary?.albums)?.map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              </label>
            ) : null}
            <div>
              <p className="text-xs text-slate-400 mb-2">سبک‌ها (اختیاری)</p>
              <AdminGenreMultiSelect
                compact
                genres={catalogGenres}
                value={uploadGenres}
                onChange={setUploadGenres}
              />
            </div>
            {(['title', 'artist', 'album'] as const).map((field) => (
              <label key={field} className="block text-xs text-slate-400">
                {field === 'title' ? 'عنوان' : field === 'artist' ? 'مداح' : 'آلبوم'}
                <input
                  className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                  value={uploadMeta[field]}
                  onChange={(e) => setUploadMeta((m) => ({ ...m, [field]: e.target.value }))}
                />
              </label>
            ))}
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-white/15 rounded-2xl p-10 cursor-pointer hover:border-teal-500/50">
              <UploadCloud size={36} className="text-teal-400 mb-2" />
              <span className="text-sm font-bold text-white">
                {uploading ? 'در حال آپلود…' : 'انتخاب فایل صوتی'}
              </span>
              <input
                type="file"
                accept="audio/*"
                multiple
                className="hidden"
                disabled={uploading}
                onChange={(e) => void handleUpload(e.target.files)}
              />
            </label>
          </div>
          <div className="bg-[#1e293b] rounded-2xl border border-white/5 p-5 space-y-4">
            <p className="text-sm font-black text-white flex items-center gap-2">
              <FolderPlus size={18} className="text-violet-400" /> ساخت پوشه
            </p>
            <label className="block text-xs text-slate-400">
              نوع
              <select
                className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                value={newFolderKind}
                onChange={(e) => setNewFolderKind(e.target.value as 'playlist' | 'album')}
              >
                <option value="playlist">لیست‌پخش</option>
                <option value="album">آلبوم</option>
              </select>
            </label>
            <label className="block text-xs text-slate-400">
              نام
              <input
                className="mt-1 w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
              />
            </label>
            <button
              type="button"
              onClick={() => void handleCreateFolder()}
              className="w-full py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-sm"
            >
              ایجاد پوشه
            </button>
          </div>
        </div>
      )}

      {/* ── Drawers ── */}
      {editTrack ? (
        <EditDrawer
          track={editTrack}
          catalogGenres={catalogGenres}
          onClose={() => setEditTrack(null)}
          onSaved={refreshAll}
        />
      ) : null}
      {lyricsTrack ? (
        <LyricsDrawer
          track={lyricsTrack}
          onClose={() => setLyricsTrack(null)}
          onSaved={refreshAll}
        />
      ) : null}
      {/* Hidden input for quick cover upload */}
      <input
        ref={quickCoverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleQuickCoverUpload(f);
        }}
      />
    </div>
  );
}
