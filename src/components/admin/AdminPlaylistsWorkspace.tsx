import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  FolderPlus,
  GripVertical,
  Home,
  ListMusic,
  Music,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  createCatalogFolder,
  fetchCatalogGenres,
  searchCatalogTracks,
  type CatalogTrack,
} from '../../lib/adminCatalogApi';
import { AdminTrackPicker } from './AdminTrackPicker';

export type PlaylistSortMode = 'manual' | 'newest' | 'oldest' | 'title';

export type DailyPlaylistEditorRow = {
  id: string;
  name: string;
  genres: string[];
  trackCount: number;
  paths: string[];
  sortMode: PlaylistSortMode;
  coverPath?: string | null;
  coverBust?: number;
  showOnHome: boolean;
  visible?: boolean;
  expanded: boolean;
  trackPickerOpen: boolean;
};

type CreateMode = 'manual' | 'genre' | 'folder';

type Props = {
  rows: DailyPlaylistEditorRow[];
  onChangeRows: React.Dispatch<React.SetStateAction<DailyPlaylistEditorRow[]>>;
  suggestionsMode: 'custom' | 'auto';
  refreshHours: number;
  onChangeRefreshHours: (h: number) => void;
  catalogGenres: { genre: string; count: number }[];
  dailyPreview: { date: string; playlists: any[] } | null;
  musicCatalogTracks: number;
  loading: boolean;
  saving: boolean;
  hasUnsavedChanges: boolean;
  onReload: () => void | Promise<void>;
  onRefreshCache: () => void | Promise<void>;
  onSave: () => void | Promise<void>;
  onResetAuto: () => void | Promise<void>;
  onResetDraft: () => void;
  onUploadCover: (rowIdx: number, file: File) => void;
  onRemoveCover: (rowIdx: number) => void | Promise<void>;
};

const SORT_MODES: { value: PlaylistSortMode; label: string; hint: string }[] = [
  { value: 'manual', label: 'چیدمان دستی', hint: 'ترتیب دقیق بر اساس جابه‌جایی و کشیدن شما' },
  { value: 'newest', label: 'جدیدترین', hint: 'مرتب‌سازی خودکار از تازه‌ترین تاریخ انتشار' },
  { value: 'oldest', label: 'قدیمی‌ترین', hint: 'مرتب‌سازی خودکار از قدیمی‌ترین تاریخ انتشار' },
  { value: 'title', label: 'الفبایی', hint: 'مرتب‌سازی خودکار بر اساس عنوان نوحه' },
];

function trackLabelFromPath(p: string) {
  const base = p.split('/').pop() || p;
  return base.replace(/\.[^.]+$/, '').replace(/^\d+[-_.\s]+/, '').replace(/[-_]+/g, ' ').trim() || p;
}

function playlistKindLabel(row: DailyPlaylistEditorRow): string {
  if (row.id === 'latest-new-uploads') return 'سیستمی';
  if (row.id.startsWith('Playlists/')) return 'پوشه لیست‌پخش';
  if (row.id.startsWith('Albums/')) return 'پوشه آلبوم';
  if (row.paths.length > 0) return 'گلچین دستی';
  if (row.genres.length > 0) return 'گلچین سبک';
  return 'پیش‌نویس';
}

function isSystemOrFolderPlaylist(id: string): boolean {
  return id === 'latest-new-uploads' || id.startsWith('Playlists/') || id.startsWith('Albums/');
}

export default function AdminPlaylistsWorkspace({
  rows,
  onChangeRows,
  suggestionsMode,
  refreshHours,
  onChangeRefreshHours,
  catalogGenres,
  dailyPreview,
  musicCatalogTracks,
  loading,
  saving,
  hasUnsavedChanges,
  onReload,
  onRefreshCache,
  onSave,
  onResetAuto,
  onResetDraft,
  onUploadCover,
  onRemoveCover,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [listQuery, setListQuery] = useState('');
  const [listFilter, setListFilter] = useState<'all' | 'home' | 'hidden' | 'custom' | 'folder'>('all');
  const [trackSearchInPlaylist, setTrackSearchInPlaylist] = useState('');

  // Modal states
  const [pickerModalOpen, setPickerModalOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>('manual');
  const [createTitle, setCreateTitle] = useState('');
  const [createId, setCreateId] = useState('');
  const [createGenres, setCreateGenres] = useState<string[]>([]);
  const [createCount, setCreateCount] = useState(24);
  const [createShowOnHome, setCreateShowOnHome] = useState(true);
  const [createFolderKind, setCreateFolderKind] = useState<'playlist' | 'album'>('playlist');
  const [creatingFolder, setCreatingFolder] = useState(false);

  // Drag states
  const [dragPlaylistId, setDragPlaylistId] = useState<string | null>(null);
  const playlistDropLockRef = useRef(false);
  const [dragTrackIdx, setDragTrackIdx] = useState<number | null>(null);

  // Track metadata lookup cache for rich titles/artists/durations inside editor
  const [trackMetaMap, setTrackMetaMap] = useState<Record<string, CatalogTrack>>({});
  const fetchedQueriesRef = useRef<Set<string>>(new Set());

  // Mini audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingPath, setPlayingPath] = useState<string | null>(null);
  const [audioPaused, setAudioPaused] = useState(true);

  // Instant cover blob preview + genre fallback
  const [localPreviewMap, setLocalPreviewMap] = useState<Record<string, string>>({});
  const localPreviewRef = useRef<Record<string, string>>({});
  const [coverBrokenId, setCoverBrokenId] = useState<string | null>(null);
  const [fallbackGenres, setFallbackGenres] = useState<{ genre: string; count: number }[]>([]);
  const [customGenreDraft, setCustomGenreDraft] = useState('');

  useEffect(() => {
    localPreviewRef.current = localPreviewMap;
  }, [localPreviewMap]);

  useEffect(() => {
    return () => {
      for (const k of Object.keys(localPreviewRef.current)) {
        const u = localPreviewRef.current[k];
        if (typeof u === 'string') {
          try { URL.revokeObjectURL(u); } catch { /* ignore */ }
        }
      }
    };
  }, []);

  useEffect(() => {
    if (catalogGenres.length > 0 || fallbackGenres.length > 0) return;
    let alive = true;
    void fetchCatalogGenres()
      .then((res) => {
        if (!alive) return;
        const rows = (res.genres || []).map((g) => ({ genre: g.name, count: g.count }));
        if (rows.length > 0) setFallbackGenres(rows);
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [catalogGenres.length, fallbackGenres.length, createModalOpen]);

  useEffect(() => {
    if (!rows.length) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !rows.some((r) => r.id === selectedId)) {
      setSelectedId(rows[0].id);
    }
  }, [rows, selectedId]);

  const activeIdx = useMemo(() => rows.findIndex((r) => r.id === selectedId), [rows, selectedId]);
  const activeRow = activeIdx >= 0 ? rows[activeIdx] : null;

  const effectiveGenres = useMemo(() => {
    const map = new Map<string, number>();
    for (const cg of catalogGenres) {
      if (cg.genre?.trim()) map.set(cg.genre.trim(), cg.count);
    }
    for (const fg of fallbackGenres) {
      if (fg.genre?.trim() && !map.has(fg.genre.trim())) map.set(fg.genre.trim(), fg.count);
    }
    for (const g of createGenres) {
      if (g.trim() && !map.has(g.trim())) map.set(g.trim(), 0);
    }
    if (activeRow) {
      for (const g of activeRow.genres) {
        if (g.trim() && !map.has(g.trim())) map.set(g.trim(), 0);
      }
    }
    return Array.from(map.entries())
      .map(([genre, count]) => ({ genre, count }))
      .sort((a, b) => b.count - a.count || a.genre.localeCompare(b.genre, 'fa'));
  }, [catalogGenres, fallbackGenres, createGenres, activeRow]);

  // Hydrate metadata for paths of currently selected playlist
  useEffect(() => {
    if (!activeRow || activeRow.paths.length === 0) return;
    const missing = activeRow.paths.filter((p) => !trackMetaMap[p]);
    if (missing.length === 0) return;

    // Fetch top pages once so most curated tracks resolve to crisp artist + title
    const key = 'catalog-meta-bulk';
    if (fetchedQueriesRef.current.has(key)) return;
    fetchedQueriesRef.current.add(key);

    void (async () => {
      try {
        const next: Record<string, CatalogTrack> = {};
        for (let off = 0; off < 300; off += 100) {
          const d = await searchCatalogTracks('', 100, off, { sortBy: 'created_date', sortOrder: 'desc' });
          for (const t of d.tracks) next[t.path] = t;
          if (d.tracks.length < 100) break;
        }
        setTrackMetaMap((prev) => ({ ...prev, ...next }));
      } catch {
        /* fallback gracefully to trackLabelFromPath */
      }
    })();
  }, [activeRow, trackMetaMap]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const togglePlayTrack = (trackPath: string) => {
    if (!audioRef.current) return;
    if (playingPath === trackPath) {
      if (audioPaused) {
        void audioRef.current.play();
        setAudioPaused(false);
      } else {
        audioRef.current.pause();
        setAudioPaused(true);
      }
      return;
    }
    audioRef.current.src = `/api/stream?file=${encodeURIComponent(trackPath)}`;
    setPlayingPath(trackPath);
    setAudioPaused(false);
    void audioRef.current.play().catch(() => {
      toast.error('پخش فایل ناموفق بود');
      setAudioPaused(true);
    });
  };

  const updateRowAt = useCallback(
    (idx: number, updater: (row: DailyPlaylistEditorRow) => DailyPlaylistEditorRow) => {
      onChangeRows((prev) => {
        if (idx < 0 || idx >= prev.length) return prev;
        const next = prev.slice();
        next[idx] = updater(next[idx]);
        return next;
      });
    },
    [onChangeRows],
  );

  const movePlaylistOrder = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || toIdx >= rows.length) return;
    onChangeRows((prev) => {
      const next = prev.slice();
      const [item] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, item);
      return next;
    });
  };

  const moveTrackInActive = (from: number, to: number) => {
    if (activeIdx < 0 || from === to || from < 0 || to < 0) return;
    updateRowAt(activeIdx, (row) => {
      if (from >= row.paths.length || to >= row.paths.length) return row;
      const nextPaths = row.paths.slice();
      const [moved] = nextPaths.splice(from, 1);
      nextPaths.splice(to, 0, moved);
      return { ...row, paths: nextPaths, sortMode: 'manual' };
    });
  };

  const duplicatePlaylist = (idx: number) => {
    const src = rows[idx];
    if (!src) return;
    const newId = `pl-${Date.now().toString(36)}`;
    const clone: DailyPlaylistEditorRow = {
      ...src,
      id: newId,
      name: `${src.name || 'پلی‌لیست'} (کپی)`,
      coverPath: null,
      expanded: false,
      trackPickerOpen: false,
    };
    onChangeRows((prev) => {
      const next = prev.slice();
      next.splice(idx + 1, 0, clone);
      return next;
    });
    setSelectedId(newId);
    toast.success('پلی‌لیست تکثیر شد — برای ثبت نهایی ذخیره کنید');
  };

  const deletePlaylist = (idx: number) => {
    const target = rows[idx];
    if (!target) return;
    if (target.id === 'latest-new-uploads') {
      toast.error('پلی‌لیست سیستمی «تازه‌ها» قابل حذف نیست؛ می‌توانید آن را مخفی کنید.');
      return;
    }
    if (!window.confirm(`پلی‌لیست «${target.name || target.id}» حذف شود؟`)) return;
    onChangeRows((prev) => prev.filter((_, i) => i !== idx));
    toast.success('از فهرست حذف شد — برای اعمال نهایی ذخیره کنید');
  };

  const handleCreatePlaylist = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = createTitle.trim();
    if (!title) {
      toast.error('عنوان پلی‌لیست را وارد کنید');
      return;
    }

    if (createMode === 'folder') {
      setCreatingFolder(true);
      try {
        await createCatalogFolder(createFolderKind, title);
        const prefix = createFolderKind === 'album' ? 'Albums' : 'Playlists';
        const id = `${prefix}/${title}`;
        const newRow: DailyPlaylistEditorRow = {
          id,
          name: title,
          genres: createGenres,
          trackCount: Math.max(1, Math.min(200, createCount)),
          paths: [],
          sortMode: 'newest',
          coverPath: null,
          showOnHome: createShowOnHome,
          visible: true,
          expanded: false,
          trackPickerOpen: false,
        };
        onChangeRows((prev) => (prev.some((r) => r.id === id) ? prev : [newRow, ...prev]));
        setSelectedId(id);
        setCreateModalOpen(false);
        setCreateTitle('');
        setCreateId('');
        setCreateGenres([]);
        toast.success('پوشه کاتالوگ ساخته شد و به لیست اضافه شد');
      } catch (err) {
        toast.error(err instanceof Error && err.message ? err.message : 'ساخت پوشه در کاتالوگ ناموفق بود');
      } finally {
        setCreatingFolder(false);
      }
      return;
    }

    if (createMode === 'genre' && createGenres.length === 0) {
      toast.error('برای گلچین خودکار حداقل یک سبک انتخاب کنید');
      return;
    }

    const cleanSlug =
      createId
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/(^-|-$)/g, '') || `pl-${Date.now().toString(36)}`;

    if (rows.some((r) => r.id === cleanSlug)) {
      toast.error('این شناسه قبلاً استفاده شده است');
      return;
    }

    const newRow: DailyPlaylistEditorRow = {
      id: cleanSlug,
      name: title,
      genres: createGenres,
      trackCount: Math.max(1, Math.min(200, createCount)),
      paths: [],
      sortMode: createMode === 'manual' ? 'manual' : 'newest',
      coverPath: null,
      showOnHome: createShowOnHome,
      visible: true,
      expanded: false,
      trackPickerOpen: false,
    };
    onChangeRows((prev) => [newRow, ...prev]);
    setSelectedId(cleanSlug);
    setCreateModalOpen(false);
    setCreateTitle('');
    setCreateId('');
    setCreateGenres([]);
    if (createMode === 'manual') {
      setPickerModalOpen(true);
    }
    toast.success('پلی‌لیست ساخته شد');
  };

  // Filtered playlist sidebar items
  const filteredRows = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    return rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => {
        if (listFilter === 'home' && !row.showOnHome) return false;
        if (listFilter === 'hidden' && row.visible !== false) return false;
        if (listFilter === 'custom' && isSystemOrFolderPlaylist(row.id)) return false;
        if (listFilter === 'folder' && !isSystemOrFolderPlaylist(row.id)) return false;
        if (q) {
          const hay = [row.name, row.id, ...row.genres].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
  }, [rows, listFilter, listQuery]);

  // Summary counts
  const homeCount = useMemo(() => rows.filter((r) => r.visible !== false && r.showOnHome).length, [rows]);
  const hiddenCount = useMemo(() => rows.filter((r) => r.visible === false).length, [rows]);

  // Preview playlist matching active row from server preview (useful for auto/genre/folder playlists)
  const activePreviewPl = useMemo(() => {
    if (!activeRow || !dailyPreview?.playlists) return null;
    return (
      dailyPreview.playlists.find(
        (p: any) => p.curatorId === activeRow.id || p.id === activeRow.id || String(p.id).endsWith(`:${activeRow.id}`),
      ) || null
    );
  }, [activeRow, dailyPreview]);

  // Filtered tracks inside active manual playlist
  const activeManualTracks = useMemo(() => {
    if (!activeRow) return [];
    const q = trackSearchInPlaylist.trim().toLowerCase();
    return activeRow.paths
      .map((p, idx) => ({ path: p, idx, meta: trackMetaMap[p] }))
      .filter((item) => {
        if (!q) return true;
        const label = [item.meta?.title, item.meta?.artist, item.meta?.album, trackLabelFromPath(item.path)]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return label.includes(q);
      });
  }, [activeRow, trackMetaMap, trackSearchInPlaylist]);

  return (
    <div className="max-w-[1440px] mx-auto space-y-5 font-sans" dir="rtl">
      <audio
        ref={audioRef}
        onEnded={() => setAudioPaused(true)}
        onPause={() => setAudioPaused(true)}
        onPlay={() => setAudioPaused(false)}
      />

      {/* ── Sticky / Top Command Header ── */}
      <div className="bg-[var(--kh-bg-elevated)] border border-white/[0.08] rounded-[var(--kh-radius-lg)] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-3">
            <ListMusic size={20} className="text-[var(--kh-accent-hover)] shrink-0" />
            <h2 className="text-xl font-black text-white tracking-tight">استودیو مدیریت پلی‌لیست‌ها</h2>
            <span className="text-xs font-bold text-slate-400">
              حالت فعلی: <strong className="text-slate-200">{suggestionsMode === 'custom' ? 'سفارشی و چیدمان‌دار' : 'خودکار'}</strong>
            </span>
          </div>
          <p className="text-xs text-slate-400 tabular-nums">
            {rows.length.toLocaleString('fa-IR')} پلی‌لیست کل ·{' '}
            {homeCount.toLocaleString('fa-IR')} در صفحهٔ خانه ·{' '}
            {hiddenCount.toLocaleString('fa-IR')} مخفی ·{' '}
            {musicCatalogTracks.toLocaleString('fa-IR')} نوا در کاتالوگ
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 bg-[var(--kh-bg-canvas)] border border-white/[0.08] rounded-xl px-3 py-1.5 text-xs text-slate-300">
            <span>چرخه‌ تازه‌سازی (ساعت)</span>
            <input
              type="number"
              min={1}
              max={168}
              value={refreshHours}
              onChange={(e) => onChangeRefreshHours(Math.max(1, Math.min(168, Number(e.target.value) || 1)))}
              className="w-14 bg-transparent text-white font-bold tabular-nums text-center outline-none border-b border-white/15 focus:border-[var(--kh-accent)]"
            />
          </label>

          <button
            type="button"
            onClick={() => void onReload()}
            disabled={loading}
            title="بارگذاری مجدد از سرور"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-bold text-slate-200 disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            بروزرسانی
          </button>

          <button
            type="button"
            onClick={() => void onRefreshCache()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 text-xs font-bold text-amber-200"
          >
            <Sparkles size={14} />
            تازه‌سازی کش
          </button>

          <button
            type="button"
            onClick={() => void onResetAuto()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-xs font-bold text-rose-200"
          >
            <RotateCcw size={14} />
            خودکار
          </button>

          <button
            type="button"
            onClick={() => void onSave()}
            disabled={saving}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-black transition-all disabled:opacity-50 ${
              hasUnsavedChanges
                ? 'bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] '
                : 'bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)]'
            }`}
          >
            {saving ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
            {saving ? 'در حال ذخیره…' : 'ذخیره و انتشار'}
          </button>
        </div>
      </div>

      {/* Dirty changes prompt bar */}
      {hasUnsavedChanges ? (
        <div className="bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-bold text-violet-100">
            تغییراتی در چیدمان یا مشخصات پلی‌لیست‌ها دارید که هنوز ذخیره نشده‌اند.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onResetDraft}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300"
            >
              بازگردانی
            </button>
            <button
              type="button"
              onClick={() => void onSave()}
              disabled={saving}
              className="px-3 py-1.5 rounded-lg bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-xs font-black text-[var(--kh-accent-ink)]"
            >
              ذخیره نهایی
            </button>
          </div>
        </div>
      ) : null}

      {musicCatalogTracks === 0 ? (
        <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl px-4 py-3 text-xs text-amber-200">
          کاتالوگ موسیقی در این فرایند سرور خالی است (۰ نوا). اگر ایندکس در حال ساخت است، پس از پایان روی بروزرسانی بزنید.
        </div>
      ) : null}

      {/* ── Main 2-Pane Studio ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* RIGHT PANE: Playlist Navigator */}
        <aside className="lg:col-span-4 bg-[var(--kh-bg-elevated)] border border-white/[0.08] rounded-[var(--kh-radius-lg)] overflow-hidden flex flex-col lg:sticky lg:top-4 lg:max-h-[calc(100vh-11rem)]">
          <div className="p-3.5 border-b border-white/[0.07] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black text-slate-200">
                فهرست پلی‌لیست‌ها ({filteredRows.length.toLocaleString('fa-IR')})
              </span>
              <button
                type="button"
                onClick={() => {
                  setCreateMode('manual');
                  setCreateTitle('');
                  setCreateId('');
                  setCreateGenres([]);
                  setCreateCount(24);
                  setCreateShowOnHome(true);
                  setCreateModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black"
              >
                <Plus size={14} /> پلی‌لیست جدید
              </button>
            </div>

            <div className="relative">
              <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                value={listQuery}
                onChange={(e) => setListQuery(e.target.value)}
                placeholder="جستجوی نام، شناسه یا سبک…"
                className="w-full bg-[var(--kh-bg-canvas)] border border-white/[0.08] rounded-xl pr-9 pl-3 py-2 text-xs text-[var(--kh-accent-ink)] placeholder-slate-500 outline-none focus:border-[var(--kh-border-accent)]"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {([
                { id: 'all', label: 'همه' },
                { id: 'home', label: 'خانه' },
                { id: 'custom', label: 'سفارشی' },
                { id: 'folder', label: 'پوشه‌ها' },
                { id: 'hidden', label: 'مخفی' },
              ] as const).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setListFilter(f.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                    listFilter === f.id
                      ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)] border border-[var(--kh-border-accent)]'
                      : 'text-slate-400 hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-white/[0.05]">
            {filteredRows.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <p className="text-xs text-slate-500">پلی‌لیستی با این فیلتر پیدا نشد.</p>
                {listFilter !== 'all' || listQuery ? (
                  <button
                    type="button"
                    onClick={() => { setListFilter('all'); setListQuery(''); }}
                    className="text-xs font-bold text-[var(--kh-accent-hover)] hover:underline"
                  >
                    پاک کردن فیلترها
                  </button>
                ) : null}
              </div>
            ) : (
              filteredRows.map(({ row, index }) => {
                const isSelected = row.id === selectedId;
                const coverSrc = row.coverPath
                  ? `/api/cover?file=${encodeURIComponent(row.coverPath)}${row.coverBust ? `&t=${row.coverBust}` : ''}`
                  : '/playlist.png';
                return (
                  <div
                    key={row.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/x-khime-pl-id', row.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDragPlaylistId(row.id);
                    }}
                    onDragEnd={() => setDragPlaylistId(null)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (playlistDropLockRef.current) return;
                      const dragged = e.dataTransfer.getData('application/x-khime-pl-id');
                      if (!dragged || dragged === row.id) return;
                      playlistDropLockRef.current = true;
                      window.setTimeout(() => { playlistDropLockRef.current = false; }, 120);
                      const from = rows.findIndex((r) => r.id === dragged);
                      if (from !== -1) movePlaylistOrder(from, index);
                      setDragPlaylistId(null);
                    }}
                    onClick={() => setSelectedId(row.id)}
                    className={`group flex items-center gap-2.5 px-3 py-2.5 cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[var(--kh-accent-soft)]'
                        : 'hover:bg-white/[0.03]'
                    } ${dragPlaylistId === row.id ? 'opacity-50' : ''}`}
                  >
                    <span
                      className="text-slate-600 group-hover:text-slate-400 cursor-grab active:cursor-grabbing shrink-0"
                      title="بکشید برای تغییر ترتیب"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <GripVertical size={15} />
                    </span>

                    <img
                      src={coverSrc}
                      alt=""
                      className="w-10 h-10 rounded-lg object-cover bg-[var(--adm-bg-surface-2)] shrink-0 border border-white/[0.08]"
                    />

                    <div className="min-w-0 flex-1">
                      <p className={`text-xs font-black truncate ${isSelected ? 'text-white' : 'text-slate-200'}`}>
                        {row.name || 'بدون عنوان'}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                        {playlistKindLabel(row)} ·{' '}
                        {row.paths.length > 0
                          ? `${row.paths.length.toLocaleString('fa-IR')} نوا`
                          : `حداکثر ${row.trackCount.toLocaleString('fa-IR')}`}
                        {row.visible === false ? ' · مخفی' : row.showOnHome ? ' · خانه' : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => movePlaylistOrder(index, index - 1)}
                        disabled={index === 0}
                        title="بالا بردن در ترتیب"
                        className="p-1 rounded-md text-slate-500 hover:text-white hover:bg-white/10 disabled:opacity-20"
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => movePlaylistOrder(index, index + 1)}
                        disabled={index === rows.length - 1}
                        title="پایین آوردن در ترتیب"
                        className="p-1 rounded-md text-slate-500 hover:text-white hover:bg-white/10 disabled:opacity-20"
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateRowAt(index, (r) => ({ ...r, showOnHome: !r.showOnHome }))
                        }
                        title={row.showOnHome ? 'در صفحه خانه نمایش داده می‌شود' : 'فقط در فهرست همه'}
                        className={`p-1 rounded-md transition-colors ${
                          row.showOnHome ? 'text-[var(--kh-accent-hover)] hover:bg-[var(--kh-accent-soft)]' : 'text-slate-600 hover:text-slate-300'
                        }`}
                      >
                        <Home size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateRowAt(index, (r) => ({ ...r, visible: r.visible === false ? true : false }))
                        }
                        title={row.visible === false ? 'مخفی در اپ' : 'فعال در اپ'}
                        className={`p-1 rounded-md transition-colors ${
                          row.visible === false ? 'text-rose-400 hover:bg-rose-500/20' : 'text-emerald-400 hover:bg-emerald-500/15'
                        }`}
                      >
                        {row.visible === false ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* LEFT PANE: Active Playlist Studio */}
        <section className="lg:col-span-8 bg-[var(--kh-bg-elevated)] border border-white/[0.08] rounded-[var(--kh-radius-lg)] overflow-hidden">
          {!activeRow ? (
            <div className="py-24 px-6 text-center space-y-3">
              <ListMusic size={36} className="mx-auto text-slate-600" />
              <p className="text-sm font-bold text-slate-300">یک پلی‌لیست را از فهرست انتخاب کنید یا بسازید</p>
              <button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-xs font-black text-[var(--kh-accent-ink)]"
              >
                <Plus size={14} /> ساخت اولین پلی‌لیست
              </button>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.07]">
              {/* Playlist Header + Cover + Status Actions */}
              <div className="p-5 flex flex-col sm:flex-row items-start gap-4">
                {/* Cover Uploader */}
                <div className="flex flex-col items-center gap-2 shrink-0">
                  <div className="relative group w-28 h-28 rounded-xl overflow-hidden bg-[var(--kh-bg-canvas)] border border-white/[0.12] ">
                    <img
                      src={
                        localPreviewMap[activeRow.id]
                          ? localPreviewMap[activeRow.id]
                          : activeRow.coverPath && coverBrokenId !== `${activeRow.id}:${activeRow.coverBust || 0}`
                            ? `/api/cover?file=${encodeURIComponent(activeRow.coverPath)}${activeRow.coverBust ? `&t=${activeRow.coverBust}` : ''}`
                            : '/playlist.png'
                      }
                      alt={activeRow.name || 'کاور پلی‌لیست'}
                      onError={() => setCoverBrokenId(`${activeRow.id}:${activeRow.coverBust || 0}`)}
                      className="w-full h-full object-cover"
                    />
                    <label className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1 cursor-pointer text-[10px] font-bold text-white">
                      <UploadCloud size={16} />
                      <span>تغییر کاور</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            const blobUrl = URL.createObjectURL(f);
                            setLocalPreviewMap((prev) => {
                              const old = prev[activeRow.id];
                              if (old) {
                                try { URL.revokeObjectURL(old); } catch { /* ignore */ }
                              }
                              return { ...prev, [activeRow.id]: blobUrl };
                            });
                            setCoverBrokenId(null);
                            onUploadCover(activeIdx, f);
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <label className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-[var(--kh-accent-soft)] border border-white/[0.1] text-[11px] font-bold text-slate-200 cursor-pointer inline-flex items-center gap-1">
                      <UploadCloud size={12} />
                      <span>تغییر کاور</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) {
                            const blobUrl = URL.createObjectURL(f);
                            setLocalPreviewMap((prev) => {
                              const old = prev[activeRow.id];
                              if (old) {
                                try { URL.revokeObjectURL(old); } catch { /* ignore */ }
                              }
                              return { ...prev, [activeRow.id]: blobUrl };
                            });
                            setCoverBrokenId(null);
                            onUploadCover(activeIdx, f);
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {(activeRow.coverPath || localPreviewMap[activeRow.id]) ? (
                      <button
                        type="button"
                        onClick={() => {
                          setLocalPreviewMap((prev) => {
                            const next = { ...prev };
                            if (next[activeRow.id]) {
                              try { URL.revokeObjectURL(next[activeRow.id]); } catch { /* ignore */ }
                              delete next[activeRow.id];
                            }
                            return next;
                          });
                          void onRemoveCover(activeIdx);
                        }}
                        title="حذف کاور سفارشی"
                        className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 border border-rose-500/25 text-rose-300"
                      >
                        <Trash2 size={12} />
                      </button>
                    ) : null}
                  </div>
                </div>

                {/* Title + ID + Quick Actions */}
                <div className="flex-1 min-w-0 w-full space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <label className="sm:col-span-7 block">
                      <span className="text-[11px] font-bold text-slate-400">عنوان پلی‌لیست</span>
                      <input
                        value={activeRow.name}
                        onChange={(e) =>
                          updateRowAt(activeIdx, (r) => ({ ...r, name: e.target.value }))
                        }
                        placeholder="نام نمایشی در اپ"
                        className="mt-1 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm font-bold text-white outline-none focus:border-[var(--kh-border-accent)]"
                      />
                    </label>
                    <label className="sm:col-span-5 block">
                      <span className="text-[11px] font-bold text-slate-400">شناسه ثابت (URL Slug)</span>
                      <input
                        dir="ltr"
                        disabled={isSystemOrFolderPlaylist(activeRow.id)}
                        value={activeRow.id}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          updateRowAt(activeIdx, (r) => ({ ...r, id: nextId }));
                          setSelectedId(nextId);
                        }}
                        className="mt-1 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs font-mono text-slate-200 outline-none focus:border-[var(--kh-border-accent)] disabled:opacity-50"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
                        <input
                          type="checkbox"
                          checked={activeRow.visible !== false}
                          onChange={(e) =>
                            updateRowAt(activeIdx, (r) => ({ ...r, visible: e.target.checked }))
                          }
                          className="rounded border-slate-600 text-emerald-500"
                        />
                        <span>فعال و قابل مشاهده</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
                        <input
                          type="checkbox"
                          checked={activeRow.showOnHome}
                          onChange={(e) =>
                            updateRowAt(activeIdx, (r) => ({ ...r, showOnHome: e.target.checked }))
                          }
                          className="rounded border-slate-600 text-[var(--kh-accent-hover)]"
                        />
                        <span>نمایش در صفحهٔ اصلی</span>
                      </label>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => duplicatePlaylist(activeIdx)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-bold text-slate-300"
                      >
                        <Copy size={13} /> تکثیر
                      </button>
                      {activeRow.id !== 'latest-new-uploads' ? (
                        <button
                          type="button"
                          onClick={() => deletePlaylist(activeIdx)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-xs font-bold text-rose-300"
                        >
                          <Trash2 size={13} /> حذف
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              {/* Rules & Genres Configuration */}
              <div className="p-5 grid grid-cols-1 md:grid-cols-12 gap-4 bg-[var(--adm-bg-surface-2)]">
                <div className="md:col-span-4 space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-400">سقف تعداد نوا در پلی‌لیست</span>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={activeRow.trackCount}
                    onChange={(e) =>
                      updateRowAt(activeIdx, (r) => ({
                        ...r,
                        trackCount: Math.max(1, Math.min(200, Number(e.target.value) || 1)),
                      }))
                    }
                    className="w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white tabular-nums outline-none focus:border-[var(--kh-border-accent)]"
                  />
                  <p className="text-[10px] text-slate-500">
                    نوع منبع: <span className="text-slate-300">{playlistKindLabel(activeRow)}</span>
                  </p>
                </div>

                <div className="md:col-span-8 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-400">
                      سبک‌های مرتبط (برای پر کردن خودکار یا دسته‌بندی)
                    </span>
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        const g = e.target.value;
                        if (!g) return;
                        updateRowAt(activeIdx, (r) =>
                          r.genres.includes(g) ? r : { ...r, genres: [...r.genres, g] },
                        );
                        e.target.value = '';
                      }}
                      className="bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-lg px-2.5 py-1 text-xs text-slate-200 outline-none"
                    >
                      <option value="">+ افزودن سبک…</option>
                      {effectiveGenres.map((cg) => (
                        <option key={cg.genre} value={cg.genre}>
                          {cg.genre} ({cg.count.toLocaleString('fa-IR')})
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeRow.genres.length === 0 ? (
                    <p className="text-xs text-slate-500 py-1.5">
                      سبکی انتخاب نشده — در صورت وجود نواهای دستی، فقط همان‌ها نمایش داده می‌شوند.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {activeRow.genres.map((g) => (
                        <span
                          key={g}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] text-xs font-bold text-slate-200"
                        >
                          {g}
                          <button
                            type="button"
                            onClick={() =>
                              updateRowAt(activeIdx, (r) => ({
                                ...r,
                                genres: r.genres.filter((x) => x !== g),
                              }))
                            }
                            className="text-slate-500 hover:text-rose-300"
                            aria-label={`حذف سبک ${g}`}
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Track Ordering + Curation Section */}
              <div className="p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-black text-white">مرتب‌سازی و مدیریت قطعات</h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {SORT_MODES.find((s) => s.value === (activeRow.sortMode || 'manual'))?.hint}
                    </p>
                  </div>

                  <div className="inline-flex flex-wrap rounded-xl bg-[var(--kh-bg-canvas)] border border-white/[0.08] p-1 gap-1">
                    {SORT_MODES.map((opt) => {
                      const active = (activeRow.sortMode || 'manual') === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            updateRowAt(activeIdx, (r) => ({ ...r, sortMode: opt.value }))
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                            active
                              ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                              : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Curation Controls */}
                {activeRow.id !== 'latest-new-uploads' ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--kh-bg-canvas)] border border-white/[0.08] rounded-xl p-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPickerModalOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-xs font-black text-[var(--kh-accent-ink)]"
                        >
                          <Plus size={14} /> انتخاب و افزودن نوحه ({activeRow.paths.length.toLocaleString('fa-IR')})
                        </button>

                        {activeRow.paths.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => {
                              updateRowAt(activeIdx, (r) => ({
                                ...r,
                                sortMode: 'manual',
                                paths: [...r.paths].reverse(),
                              }));
                              toast.success('ترتیب معکوس شد');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-xs font-bold text-slate-300"
                          >
                            معکوس کردن
                          </button>
                        ) : null}

                        {activeRow.paths.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (!window.confirm('تمام نواهای دستی این پلی‌لیست پاک شوند؟')) return;
                              updateRowAt(activeIdx, (r) => ({ ...r, paths: [] }));
                            }}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-rose-300 hover:bg-rose-500/10"
                          >
                            پاک کردن همه
                          </button>
                        ) : null}
                      </div>

                      {activeRow.paths.length > 4 ? (
                        <div className="relative min-w-[11rem]">
                          <Search size={12} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                          <input
                            value={trackSearchInPlaylist}
                            onChange={(e) => setTrackSearchInPlaylist(e.target.value)}
                            placeholder="فیلتر در لیست…"
                            className="w-full bg-[var(--kh-bg-elevated)] border border-white/[0.08] rounded-lg pr-7 pl-2 py-1 text-xs text-white outline-none"
                          />
                        </div>
                      ) : null}
                    </div>

                    {/* Track List */}
                    {activeRow.paths.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-white/[0.1] bg-[var(--kh-bg-canvas)]/50 py-10 px-4 text-center space-y-2">
                        <Music size={28} className="mx-auto text-slate-600" />
                        {activePreviewPl && Array.isArray(activePreviewPl.tracks) && activePreviewPl.tracks.length > 0 ? (
                          <>
                            <p className="text-xs font-bold text-slate-300">
                              این لیست در حال حاضر {activePreviewPl.tracks.length.toLocaleString('fa-IR')} نوا از{' '}
                              {activeRow.id.startsWith('Playlists/') || activeRow.id.startsWith('Albums/')
                                ? 'پوشه کاتالوگ'
                                : 'سبک‌های انتخاب‌شده'}{' '}
                              دارد.
                            </p>
                            <div className="max-h-56 overflow-y-auto custom-scrollbar text-right mt-3 divide-y divide-white/[0.05] border border-white/[0.06] rounded-xl bg-[var(--kh-bg-canvas)]">
                              {activePreviewPl.tracks.slice(0, 15).map((pt: any, pi: number) => (
                                <div key={pt.path} className="flex items-center gap-3 px-3 py-2 text-xs">
                                  <span className="text-slate-500 tabular-nums w-5 text-center">
                                    {(pi + 1).toLocaleString('fa-IR')}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => togglePlayTrack(pt.path)}
                                    className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-[var(--kh-accent-soft)] text-slate-300 hover:text-white"
                                  >
                                    {playingPath === pt.path && !audioPaused ? <Pause size={12} /> : <Play size={12} />}
                                  </button>
                                  <span className="text-slate-200 font-bold truncate flex-1">{pt.title || pt.name}</span>
                                  <span className="text-slate-500 truncate max-w-[10rem]">{pt.artist || '—'}</span>
                                </div>
                              ))}
                            </div>
                          </>
                        ) : (
                          <p className="text-xs text-slate-500">
                            هنوز نوحه‌ای به‌صورت دستی اضافه نشده است. دکمه «انتخاب و افزودن نوحه» را بزنید.
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="border border-white/[0.08] rounded-xl overflow-hidden bg-[var(--kh-bg-canvas)]">
                        <div className="max-h-[28rem] overflow-y-auto custom-scrollbar divide-y divide-white/[0.05]">
                          {activeManualTracks.map(({ path, idx, meta }) => {
                            const isManual = (activeRow.sortMode || 'manual') === 'manual';
                            const isPlaying = playingPath === path && !audioPaused;
                            return (
                              <div
                                key={`${path}-${idx}`}
                                draggable={isManual}
                                onDragStart={(e) => {
                                  if (!isManual) return;
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', String(idx));
                                  setDragTrackIdx(idx);
                                }}
                                onDragOver={(e) => {
                                  if (!isManual) return;
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'move';
                                }}
                                onDrop={(e) => {
                                  if (!isManual) return;
                                  e.preventDefault();
                                  if (dragTrackIdx != null) moveTrackInActive(dragTrackIdx, idx);
                                  setDragTrackIdx(null);
                                }}
                                onDragEnd={() => setDragTrackIdx(null)}
                                className={`flex items-center gap-2.5 px-3 py-2 text-xs hover:bg-white/[0.03] transition-colors ${
                                  dragTrackIdx === idx ? 'opacity-40' : ''
                                }`}
                              >
                                {isManual ? (
                                  <span className="text-slate-600 hover:text-slate-300 cursor-grab shrink-0">
                                    <GripVertical size={14} />
                                  </span>
                                ) : null}

                                <span className="w-6 text-center text-[11px] tabular-nums text-slate-500 shrink-0">
                                  {(idx + 1).toLocaleString('fa-IR')}
                                </span>

                                <button
                                  type="button"
                                  onClick={() => togglePlayTrack(path)}
                                  title={isPlaying ? 'توقف' : 'پخش نمونه'}
                                  className={`p-1.5 rounded-lg shrink-0 transition-colors ${
                                    isPlaying
                                      ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                                      : 'bg-white/[0.04] text-slate-300 hover:bg-[var(--kh-accent-soft)] hover:text-white'
                                  }`}
                                >
                                  {isPlaying ? <Pause size={12} /> : <Play size={12} />}
                                </button>

                                <img
                                  src={`/api/cover?file=${encodeURIComponent(path)}`}
                                  alt=""
                                  onError={(e) => { e.currentTarget.style.opacity = '0.2'; }}
                                  className="w-9 h-9 rounded-lg object-cover bg-[var(--adm-bg-surface-2)] shrink-0 border border-white/[0.06]"
                                />

                                <div className="min-w-0 flex-1">
                                  <p className="font-bold text-slate-100 truncate">
                                    {meta?.title || trackLabelFromPath(path)}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {meta?.artist || '—'}
                                    {meta?.album ? ` · ${meta.album}` : ''}
                                  </p>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  {isManual ? (
                                    <>
                                      <button
                                        type="button"
                                        disabled={idx === 0}
                                        onClick={() => moveTrackInActive(idx, idx - 1)}
                                        className="p-1 rounded text-slate-500 hover:text-white disabled:opacity-20"
                                        title="انتقال به بالا"
                                      >
                                        <ArrowUp size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={idx === activeRow.paths.length - 1}
                                        onClick={() => moveTrackInActive(idx, idx + 1)}
                                        className="p-1 rounded text-slate-500 hover:text-white disabled:opacity-20"
                                        title="انتقال به پایین"
                                      >
                                        <ArrowDown size={13} />
                                      </button>
                                    </>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateRowAt(activeIdx, (r) => ({
                                        ...r,
                                        paths: r.paths.filter((_, j) => j !== idx),
                                      }))
                                    }
                                    className="p-1 rounded text-slate-500 hover:text-rose-400"
                                    title="حذف از پلی‌لیست"
                                  >
                                    <X size={14} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="rounded-xl border border-white/[0.07] bg-[var(--kh-bg-canvas)] p-4 text-xs text-slate-400 leading-6">
                    این پلی‌لیست به‌صورت خودکار ۵۰ نوای جدیداً منتشرشده را نمایش می‌دهد. می‌توانید عنوان، کاور اختصاصی، نمایش در خانه و وضعیت فعال‌بودن آن را مدیریت کنید.
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* ── Track Picker Modal ── */}
      {pickerModalOpen && activeRow ? (
        <div
          className="fixed inset-0 z-[260] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-6"
          dir="rtl"
          onClick={() => setPickerModalOpen(false)}
        >
          <div
            className="w-full max-w-4xl h-[min(86vh,54rem)] bg-[var(--kh-bg-elevated)] border border-white/[0.1] rounded-[var(--kh-radius-lg)] shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black text-white">انتخاب نوحه برای «{activeRow.name || activeRow.id}»</h3>
                <p className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                  {activeRow.paths.length.toLocaleString('fa-IR')} مورد انتخاب شده
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerModalOpen(false)}
                className="px-4 py-1.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-xs font-black text-[var(--kh-accent-ink)]"
              >
                تأیید و بستن
              </button>
            </div>
            <div className="flex-1 min-h-0 p-4 flex flex-col">
              <AdminTrackPicker
                selectedPaths={activeRow.paths}
                onChangeSelected={(paths) =>
                  updateRowAt(activeIdx, (r) => ({
                    ...r,
                    paths,
                    trackCount: Math.max(paths.length, r.trackCount),
                  }))
                }
                filterGenre={activeRow.genres[0]}
                catalogGenres={effectiveGenres.map((cg) => ({ name: cg.genre, count: cg.count }))}
                maxHeightClass="flex-1 min-h-0"
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* ── Create Playlist Modal ── */}
      {createModalOpen ? (
        <div
          className="fixed inset-0 z-[260] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          dir="rtl"
          onClick={() => setCreateModalOpen(false)}
        >
          <form
            onSubmit={handleCreatePlaylist}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-[var(--kh-bg-elevated)] border border-white/[0.1] rounded-[var(--kh-radius-lg)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
              <h3 className="text-base font-black text-[var(--kh-accent-ink)] flex items-center gap-2">
                <FolderPlus size={18} className="text-[var(--kh-accent-hover)]" />
                ساخت پلی‌لیست جدید
              </h3>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-white/5"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Creation Type */}
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'manual', title: 'گلچین دستی', desc: 'انتخاب و چیدمان ترک‌ها' },
                  { id: 'genre', title: 'بر اساس سبک', desc: 'تولید هوشمند روزانه' },
                  { id: 'folder', title: 'پوشه کاتالوگ', desc: 'پوشه در سرور' },
                ] as const).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCreateMode(m.id)}
                    className={`p-3 rounded-xl border text-right transition-colors ${
                      createMode === m.id
                        ? 'bg-[var(--kh-accent-soft)] border-[var(--kh-border-accent)] text-white'
                        : 'bg-[var(--kh-bg-canvas)] border-white/[0.08] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <p className="text-xs font-black">{m.title}</p>
                    <p className="text-[10px] opacity-75 mt-0.5">{m.desc}</p>
                  </button>
                ))}
              </div>

              <label className="block text-xs font-bold text-slate-300">
                عنوان پلی‌لیست
                <input
                  autoFocus
                  value={createTitle}
                  onChange={(e) => setCreateTitle(e.target.value)}
                  placeholder="مثلاً: شب‌های محرم، گلچین شور و واحد…"
                  className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-[var(--kh-border-accent)]"
                />
              </label>

              {createMode === 'folder' ? (
                <label className="block text-xs font-bold text-slate-300">
                  نوع پوشه در کاتالوگ
                  <select
                    value={createFolderKind}
                    onChange={(e) => setCreateFolderKind(e.target.value as 'playlist' | 'album')}
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white outline-none"
                  >
                    <option value="playlist">لیست‌پخش (Playlists/)</option>
                    <option value="album">آلبوم (Albums/)</option>
                  </select>
                </label>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-xs font-bold text-slate-300">
                    شناسه URL (اختیاری)
                    <input
                      dir="ltr"
                      value={createId}
                      onChange={(e) => setCreateId(e.target.value)}
                      placeholder="moharram-nights"
                      className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs font-mono text-white outline-none focus:border-[var(--kh-border-accent)]"
                    />
                  </label>
                  <label className="block text-xs font-bold text-slate-300">
                    سقف تعداد نوحه
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={createCount}
                      onChange={(e) => setCreateCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                      className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white tabular-nums outline-none"
                    />
                  </label>
                </div>
              )}

              {createMode !== 'folder' ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-300">
                      سبک‌ها {createMode === 'genre' ? '(الزامی)' : '(اختیاری)'}
                    </p>
                    {createGenres.length > 0 ? (
                      <span className="text-[11px] font-bold text-[var(--kh-accent-hover)] tabular-nums">
                        {createGenres.length.toLocaleString('fa-IR')} انتخاب‌شده
                      </span>
                    ) : null}
                  </div>
                  <div className="flex gap-1.5">
                    <input
                      value={customGenreDraft}
                      onChange={(e) => setCustomGenreDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const g = customGenreDraft.trim();
                          if (!g) return;
                          setCreateGenres((prev) => (prev.includes(g) ? prev : [...prev, g]));
                          setCustomGenreDraft('');
                        }
                      }}
                      placeholder="نام سبک را تایپ کنید (مثلاً: شور، زمینه، واحد)…"
                      className="flex-1 bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-white outline-none focus:border-[var(--kh-border-accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const g = customGenreDraft.trim();
                        if (!g) return;
                        setCreateGenres((prev) => (prev.includes(g) ? prev : [...prev, g]));
                        setCustomGenreDraft('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[var(--kh-accent-soft)] hover:bg-[var(--kh-accent)]/25 text-[var(--kh-accent-hover)] text-xs font-bold shrink-0"
                    >
                      + افزودن
                    </button>
                  </div>
                  <div className="max-h-32 overflow-y-auto custom-scrollbar flex flex-wrap gap-1.5 p-2 rounded-xl bg-[var(--kh-bg-canvas)] border border-white/[0.08]">
                    {effectiveGenres.length === 0 ? (
                      <p className="text-[11px] text-slate-500 px-1">
                        هنوز سبکی در کاتالوگ ثبت نشده است؛ از کادر بالا نام سبک را وارد و اضافه کنید.
                      </p>
                    ) : (
                      effectiveGenres.map((cg) => {
                        const active = createGenres.includes(cg.genre);
                        return (
                          <button
                            key={cg.genre}
                            type="button"
                            onClick={() =>
                              setCreateGenres((prev) =>
                                active ? prev.filter((x) => x !== cg.genre) : [...prev, cg.genre],
                              )
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                              active
                                ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                                : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]'
                            }`}
                          >
                            {cg.genre} {cg.count > 0 ? `(${cg.count.toLocaleString('fa-IR')})` : ''}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : null}

              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createShowOnHome}
                  onChange={(e) => setCreateShowOnHome(e.target.checked)}
                  className="rounded border-slate-600 text-[var(--kh-accent-hover)]"
                />
                نمایش بلافاصله در صفحهٔ اصلی اپلیکیشن
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.08] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-white/[0.05] text-xs font-bold text-slate-300"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={creatingFolder}
                className="px-5 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-xs font-black text-[var(--kh-accent-ink)] disabled:opacity-50"
              >
                {creatingFolder ? 'در حال ساخت…' : createMode === 'manual' ? 'ساخت و انتخاب نوحه' : 'ساخت پلی‌لیست'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
