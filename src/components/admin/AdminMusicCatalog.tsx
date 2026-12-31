import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderPlus,
  ListMusic,
  Loader2,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Sparkles,
  Square,
  Tags,
  Trash2,
  UploadCloud,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  batchAssignGenres,
  batchAssignMetadata,
  createCatalogFolder,
  createCatalogGenre,
  deleteCatalogAlbum,
  deleteCatalogGenre,
  deleteCatalogTrack,
  fetchAdminPlaylistsInfo,
  fetchAllCatalogArtistNames,
  fetchArtistAlbums,
  fetchBatchCatalogPreview,
  fetchBatchCatalogStatus,
  fetchCatalogGenres,
  fetchCatalogSummary,
  patchCatalogTrack,
  publishCatalogToApp,
  renameCatalogGenre,
  searchCatalogTracks,
  startBatchCatalogCompletion,
  stopBatchCatalogCompletion,
  toggleTrackInPlaylist,
  uploadCatalogCover,
  uploadCatalogTrack,
  type AdminPlaylistInfo,
  type BatchCatalogJobStatus,
  type BatchCatalogPreview,
  type BatchCatalogScopes,
  type CatalogGenreRow,
  type CatalogHealthFilter,
  type CatalogTrack,
} from '../../lib/adminCatalogApi';
import { fetchLyricsForPath } from '../../lib/lyricsApi';
import { catalogPathFromLyricsClientInput } from '../../shared/lyricsPath';
import { AdminGenreMultiSelect, AdminGenreSelect } from './AdminGenreSelect';
import { LyricsBadge } from '../khime/components/tracks/LyricsBadge';
import { UnifiedLyricsEditor } from './UnifiedLyricsEditor';
import { CatalogReleaseNotifyModal } from './AdminCatalogModals';

const PAGE_SIZE = 25;

type SortKey = 'created_date_desc' | 'created_date_asc' | 'playCount_desc' | 'title_asc' | 'modified_desc';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'created_date_desc', label: 'جدیدترین انتشار' },
  { value: 'created_date_asc', label: 'قدیمی‌ترین انتشار' },
  { value: 'playCount_desc', label: 'بیشترین پخش' },
  { value: 'title_asc', label: 'نام (الفبا)' },
  { value: 'modified_desc', label: 'آخرین آپلود فایل' },
];

const HEALTH_FILTERS: { id: CatalogHealthFilter; label: string }[] = [
  { id: '', label: 'همه نواها' },
  { id: 'missing_cover', label: 'بدون کاور' },
  { id: 'missing_genre', label: 'بدون سبک' },
  { id: 'missing_lyrics', label: 'بدون متن شعر' },
  { id: 'missing_artist', label: 'بدون مداح' },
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

function formatTimeSec(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function trackUnifiedIsoDate(track: CatalogTrack): string {
  if (track.created_date && String(track.created_date).trim()) {
    return String(track.created_date).trim().slice(0, 10);
  }
  const ms = Number(track.createdAt || track.createdDate || track.modified || 0);
  if (Number.isFinite(ms) && ms > 0) {
    try { return new Date(ms).toISOString().slice(0, 10); } catch { /* ignore */ }
  }
  return '';
}

function formatBytesCompact(bytes: number | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function artistsFromTrack(track: CatalogTrack): string {
  if (Array.isArray(track.artists) && track.artists.length) {
    return track.artists.map((a) => String(a).trim()).filter(Boolean).join('، ');
  }
  return String(track.artist || '').trim();
}

// ─── Unified Slide-Over Inspector Drawer (Metadata + Lyrics) ────────────────

function TrackInspectorDrawer({
  track,
  initialSection,
  catalogGenres,
  catalogArtists,
  onClose,
  onSaved,
  onOpenNotify,
}: {
  track: CatalogTrack;
  initialSection: 'meta' | 'lyrics';
  catalogGenres: CatalogGenreRow[];
  catalogArtists: string[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  onOpenNotify?: (track: CatalogTrack) => void;
}) {
  const [section, setSection] = useState<'meta' | 'lyrics'>(initialSection);
  const [form, setForm] = useState({
    title: String(track.title || track.name || ''),
    titleEn: String(track.titleEn || ''),
    artistsText: artistsFromTrack(track),
    album: String(track.album || ''),
    albumEn: String(track.albumEn || ''),
    created_date: trackUnifiedIsoDate(track),
  });
  const [genres, setGenres] = useState<string[]>(
    Array.isArray(track.genres) ? track.genres.map((g) => String(g).trim()).filter(Boolean) : [],
  );
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [coverUploading, setCoverUploading] = useState(false);
  const [coverBust, setCoverBust] = useState<number>(track.coverBust || 0);

  // Unified lyrics editor bridge ref
  const lyricsEditorRef = useRef<{ loading: boolean; saving: boolean; save: () => Promise<void> } | null>(null);
  const [lyricsBtnState, setLyricsBtnState] = useState({ loading: false, saving: false });

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    setForm({
      title: String(track.title || track.name || ''),
      titleEn: String(track.titleEn || ''),
      artistsText: artistsFromTrack(track),
      album: String(track.album || ''),
      albumEn: String(track.albumEn || ''),
      created_date: trackUnifiedIsoDate(track),
    });
    setGenres(
      Array.isArray(track.genres) ? track.genres.map((g) => String(g).trim()).filter(Boolean) : [],
    );
    setCoverBust(track.coverBust || 0);
  }, [track.path, track.coverBust]);

  const parseArtists = () =>
    form.artistsText
      .split(/[,&،]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const saveMetadata = async () => {
    if (!form.title.trim()) {
      toast.error('عنوان فارسی نوا الزامی است');
      return;
    }
    setSaving(true);
    try {
      const artists = parseArtists();
      await patchCatalogTrack(track.path, {
        title: form.title.trim(),
        titleEn: form.titleEn.trim(),
        artist: artists[0] || form.artistsText.trim(),
        artists,
        album: form.album.trim(),
        albumEn: form.albumEn.trim(),
        genres,
        created_date: form.created_date.trim() || null,
      });
      toast.success('مشخصات نوا ذخیره شد');
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'patch_failed' ? err.message : 'ذخیره ناموفق بود');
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
    <div
      className="fixed inset-0 z-[300] flex justify-start bg-black/65 backdrop-blur-sm"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="relative w-full sm:max-w-lg h-full bg-[var(--kh-bg-elevated)] border-l border-white/[0.1] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-base font-black text-white truncate">
              {track.title || track.name || 'ویرایش نوحه'}
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5 truncate" dir="ltr">
              {track.path}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:bg-white/5 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Section Switcher */}
        <div className="px-5 py-2.5 border-b border-white/[0.06] bg-[var(--kh-bg-canvas)] flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSection('meta')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              section === 'meta'
                ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            مشخصات و کاور
          </button>
          <button
            type="button"
            onClick={() => setSection('lyrics')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              section === 'lyrics'
                ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
            }`}
          >
            متن نوا (شعر)
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-4">
          {section === 'meta' ? (
            <>
              <div className="flex items-center gap-4 p-3.5 rounded-xl bg-[var(--kh-bg-canvas)] border border-white/[0.08]">
                <img
                  key={`${track.path}-${coverBust}`}
                  src={`/api/cover?file=${encodeURIComponent(track.path)}${coverBust ? `&t=${coverBust}` : ''}`}
                  alt=""
                  className="w-20 h-20 rounded-xl object-cover bg-[var(--adm-bg-surface-2)] border border-white/10 shrink-0"
                  onError={(e) => { e.currentTarget.style.opacity = '0.25'; }}
                  onLoad={(e) => { e.currentTarget.style.opacity = '1'; }}
                />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <p className="text-xs font-bold text-slate-200">تصویر کاور فایل</p>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    در خود فایل صوتی و کش کاورها ثبت می‌شود.
                  </p>
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-teal-600/20 hover:bg-teal-600/30 border border-[var(--kh-border-accent)] text-xs font-bold text-teal-200 cursor-pointer">
                    {coverUploading ? <Loader2 size={13} className="animate-spin" /> : <UploadCloud size={13} />}
                    {coverUploading ? 'در حال آپلود…' : 'انتخاب و جایگزینی کاور'}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={coverUploading}
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setCoverUploading(true);
                        try {
                          const r = await uploadCatalogCover(track.path, file);
                          setCoverBust(r.coverBust || Date.now());
                          toast.success('کاور ذخیره شد');
                          await onSaved();
                        } catch (err) {
                          toast.error(err instanceof Error && err.message !== 'cover_failed' ? err.message : 'آپلود کاور ناموفق بود');
                        } finally {
                          setCoverUploading(false);
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <label className="block text-xs font-bold text-slate-400">
                  عنوان فارسی (الزامی)
                  <input
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-teal-500/60"
                    value={form.title}
                    onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                  />
                </label>

                <label className="block text-xs font-bold text-slate-400">
                  عنوان انگلیسی (اختیاری)
                  <input
                    dir="ltr"
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white text-left outline-none focus:border-teal-500/60"
                    value={form.titleEn}
                    onChange={(e) => setForm((f) => ({ ...f, titleEn: e.target.value }))}
                    placeholder="English ID3 title"
                  />
                </label>

                <div className="sm:col-span-2 space-y-2">
                  <label className="block text-xs font-bold text-slate-400">
                    مداحان / ذاکرین (چند مداح را با «،» جدا کنید یا دانه به دانه اضافه کنید)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {form.artistsText
                      .split(/[،,]+/)
                      .map((a) => a.trim())
                      .filter(Boolean)
                      .map((artistChip) => (
                        <span
                          key={artistChip}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] text-xs font-bold text-teal-200"
                        >
                          {artistChip}
                          <button
                            type="button"
                            onClick={() => {
                              const next = form.artistsText
                                .split(/[،,]+/)
                                .map((a) => a.trim())
                                .filter((a) => a && a !== artistChip);
                              setForm((f) => ({ ...f, artistsText: next.join('، ') }));
                            }}
                            className="text-teal-300/70 hover:text-rose-300"
                            title={`حذف ${artistChip}`}
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      list="catalog-artist-suggestions"
                      className="flex-1 bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-teal-500/60"
                      value={form.artistsText}
                      onChange={(e) => setForm((f) => ({ ...f, artistsText: e.target.value }))}
                      placeholder="مثلاً: حاج مهدی رسولی، میثم مطیعی"
                    />
                    <select
                      value=""
                      onChange={(e) => {
                        const chosen = e.target.value.trim();
                        if (!chosen) return;
                        const current = form.artistsText
                          .split(/[،,]+/)
                          .map((a) => a.trim())
                          .filter(Boolean);
                        if (!current.includes(chosen)) {
                          setForm((f) => ({ ...f, artistsText: [...current, chosen].join('، ') }));
                        }
                      }}
                      className="w-36 bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-2.5 py-2 text-xs text-slate-200 outline-none focus:border-teal-500/60"
                    >
                      <option value="">+ افزودن از لیست…</option>
                      {catalogArtists.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>
                  <datalist id="catalog-artist-suggestions">
                    {catalogArtists.map((a) => (
                      <option key={a} value={a} />
                    ))}
                  </datalist>
                </div>

                <label className="block text-xs font-bold text-slate-400">
                  آلبوم (فارسی)
                  <input
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white outline-none focus:border-teal-500/60"
                    value={form.album}
                    onChange={(e) => setForm((f) => ({ ...f, album: e.target.value }))}
                    placeholder="نام فارسی آلبوم"
                  />
                </label>

                <label className="block text-xs font-bold text-slate-400">
                  آلبوم (انگلیسی)
                  <input
                    dir="ltr"
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white text-left outline-none focus:border-teal-500/60"
                    value={form.albumEn}
                    onChange={(e) => setForm((f) => ({ ...f, albumEn: e.target.value }))}
                    placeholder="English album name"
                  />
                </label>

                <label className="block text-xs font-bold text-slate-400 sm:col-span-2">
                  تاریخ انتشار
                  <input
                    type="date"
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-sm text-white text-left outline-none [color-scheme:dark] focus:border-teal-500/60"
                    dir="ltr"
                    value={form.created_date}
                    onChange={(e) => setForm((f) => ({ ...f, created_date: e.target.value }))}
                  />
                  {form.created_date ? (
                    <span className="mt-1 block text-[11px] font-normal text-teal-300">
                      معادل شمسی:{' '}
                      {(() => {
                        const d = new Date(`${form.created_date}T00:00:00Z`);
                        return Number.isNaN(d.getTime())
                          ? '—'
                          : d.toLocaleDateString('fa-IR', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
                      })()}
                    </span>
                  ) : null}
                </label>
              </div>

              <div>
                <p className="text-xs font-bold text-slate-400 mb-2 flex items-center gap-1.5">
                  <Tags size={14} className="text-[var(--kh-accent-hover)]" /> سبک‌های نوا
                </p>
                <AdminGenreMultiSelect compact genres={catalogGenres} value={genres} onChange={setGenres} />
              </div>

              <div className="p-3.5 rounded-xl bg-[var(--kh-bg-canvas)] border border-white/[0.08] space-y-2">
                <p className="text-xs font-bold text-slate-300">اطلاعات فنی فایل و ID3</p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-[11px] text-slate-400 tabular-nums">
                  <div>
                    فرمت / حجم:{' '}
                    <span className="text-slate-200 font-semibold" dir="ltr">
                      {track.format || 'MP3'} · {formatBytesCompact(track.size)}
                    </span>
                  </div>
                  <div>
                    مدت‌زمان:{' '}
                    <span className="text-slate-200 font-semibold" dir="ltr">
                      {formatTimeSec(track.duration)}
                    </span>
                  </div>
                  <div>
                    بیت‌ریت / نرخ نمونه:{' '}
                    <span className="text-slate-200 font-semibold" dir="ltr">
                      {track.bitrate ? `${track.bitrate} kbps` : '—'} · {track.sampleRate ? `${track.sampleRate} Hz` : '—'}
                    </span>
                  </div>
                  <div>
                    کانال / شماره قطعه:{' '}
                    <span className="text-slate-200 font-semibold" dir="ltr">
                      {track.channels === 1 ? 'Mono' : track.channels === 2 ? 'Stereo' : track.channels ? `${track.channels}ch` : '—'}
                      {track.trackLabel ? ` · #${track.trackLabel}` : track.trackNo ? ` · #${track.trackNo}` : ''}
                    </span>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <UnifiedLyricsEditor
              track={track}
              hideFooter
              onSaved={onSaved}
              onReadyStateChange={(s) => {
                lyricsEditorRef.current = s;
                if (s.loading !== lyricsBtnState.loading || s.saving !== lyricsBtnState.saving) {
                  setLyricsBtnState({ loading: s.loading, saving: s.saving });
                }
              }}
            />
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3.5 border-t border-white/[0.08] bg-[var(--kh-bg-canvas)] flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.08] text-slate-300 text-xs font-bold"
          >
            بستن
          </button>
          {section === 'meta' ? (
            <>
              <button
                type="button"
                disabled={publishing || saving}
                onClick={() => void publishApp()}
                className="px-3.5 py-2.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50"
              >
                {publishing ? 'در حال ثبت…' : 'انتشار در اپ'}
              </button>
              {onOpenNotify ? (
                <button
                  type="button"
                  onClick={() => onOpenNotify(track)}
                  title="ارسال اعلان پوش و ایتا برای این نوا"
                  className="inline-flex items-center gap-1 px-3 py-2.5 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 text-teal-200 text-xs font-bold"
                >
                  <Bell size={13} /> اعلان
                </button>
              ) : null}
              <button
                type="button"
                disabled={saving || publishing}
                onClick={() => void saveMetadata()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} ذخیره مشخصات
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={lyricsBtnState.loading || lyricsBtnState.saving}
              onClick={() => void lyricsEditorRef.current?.save()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black disabled:opacity-50"
            >
              {lyricsBtnState.saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} ذخیره متن نوا
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Inline Cells (Clean Zero-Pill Design) ──────────────────────────────────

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
        title="ویرایش مداح"
        className="flex items-center gap-1 min-h-[1.5rem] max-w-[9rem] text-right"
      >
        {saving && <Loader2 size={11} className="animate-spin text-teal-400 shrink-0" />}
        {first ? (
          <span className="text-slate-200 text-xs font-medium hover:text-teal-300 transition-colors truncate">
            {first}{extra}
          </span>
        ) : (
          <span className="text-amber-400/70 text-[11px] hover:text-amber-300 transition-colors">بدون مداح</span>
        )}
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          dir="rtl"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
          className="w-56 bg-[var(--kh-bg-canvas)] border border-white/15 rounded-xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-2.5 py-2 border-b border-white/10">
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="جستجوی مداح…"
              className="w-full bg-white/5 rounded-lg px-2.5 py-1 text-xs text-white placeholder-slate-500 outline-none"
            />
          </div>
          <div className="max-h-48 overflow-y-auto py-1 custom-scrollbar">
            {filtered.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500">موردی یافت نشد</p>
            ) : filtered.map((artist) => {
              const checked = local.includes(artist);
              return (
                <button
                  key={artist}
                  type="button"
                  onClick={() => toggle(artist)}
                  className={`w-full text-right px-3 py-1.5 text-xs flex items-center gap-2 hover:bg-white/5 transition-colors ${checked ? 'text-teal-300 font-bold' : 'text-slate-300'}`}
                >
                  <span className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[8px] font-black transition-colors ${checked ? 'bg-teal-600 border-teal-500 text-white' : 'border-slate-600'}`}>
                    {checked && '✓'}
                  </span>
                  <span className="truncate">{artist}</span>
                </button>
              );
            })}
          </div>
          <div className="border-t border-white/10 px-3 py-1.5 flex justify-between items-center">
            <button type="button" onClick={flushAndClose} className="text-xs text-teal-400 font-bold hover:text-teal-300">تأیید</button>
            {local.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setLocal([]);
                  if (timerRef.current) clearTimeout(timerRef.current);
                  timerRef.current = setTimeout(() => { timerRef.current = null; onSaveRef.current([]); }, 350);
                }}
                className="text-xs text-slate-500 hover:text-red-400"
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

function InlineAlbumCell({
  track,
  saving,
  onSave,
  onAlbumDeleted,
}: {
  track: CatalogTrack;
  saving: boolean;
  onSave: (album: string) => void;
  onAlbumDeleted?: (deletedName: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [albumOptions, setAlbumOptions] = useState<string[]>([]);
  const [newAlbum, setNewAlbum] = useState('');
  const [loadingAlbums, setLoadingAlbums] = useState(false);
  const [deletingAlbum, setDeletingAlbum] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [confirmClearCurrent, setConfirmClearCurrent] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const close = useCallback(() => {
    setOpen(false);
    setNewAlbum('');
    setConfirmDeleteName(null);
    setConfirmClearCurrent(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!triggerRef.current?.contains(e.target as Node) && !dropRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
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
    setConfirmDeleteName(null);
    setDeletingAlbum(name);
    const tid = toast.loading('در حال حذف آلبوم…');
    try {
      const curFa = String(track.album || '').trim();
      const curEn = String(track.albumEn || '').trim();
      const cleared = await deleteCatalogAlbum(
        albumArtistName,
        name,
        name === curFa && curEn ? curEn : undefined,
      );
      setAlbumOptions((prev) => prev.filter((a) => a !== name));
      toast.success(
        cleared > 0 ? `آلبوم حذف شد — از ${cleared.toLocaleString('fa-IR')} نوا پاک شد` : 'آلبوم حذف شد',
        { id: tid },
      );
      onAlbumDeleted?.(name);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'حذف آلبوم ناموفق بود', { id: tid });
    } finally {
      setDeletingAlbum(null);
    }
  };

  const currentAlbum = String(track.album || '').trim();
  const currentAlbumEn = String(track.albumEn || '').trim();
  const displayAlbum = [currentAlbum, currentAlbumEn].filter(Boolean).join(' | ');

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={open ? close : () => void openDrop()}
        disabled={saving}
        title={displayAlbum || 'ویرایش آلبوم'}
        className="flex items-center gap-1 min-h-[1.5rem] max-w-[9.5rem] text-right"
      >
        {saving && <Loader2 size={11} className="animate-spin text-teal-400 shrink-0" />}
        {displayAlbum ? (
          <span className="text-amber-200/90 text-xs font-medium hover:text-amber-200 transition-colors truncate">
            {displayAlbum}
          </span>
        ) : (
          <span className="text-slate-600 text-[11px] hover:text-slate-400 transition-colors">—</span>
        )}
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          dir="rtl"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
          className="w-56 bg-[var(--kh-bg-canvas)] border border-white/15 rounded-xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-h-44 overflow-y-auto py-1 custom-scrollbar">
            {loadingAlbums ? (
              <div className="flex items-center justify-center py-4">
                <Loader2 size={14} className="animate-spin text-teal-400" />
              </div>
            ) : albumOptions.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500">آلبومی یافت نشد</p>
            ) : albumOptions.map((name) => (
              <div
                key={name}
                className={`w-full px-3 py-1.5 text-xs flex items-center gap-2 hover:bg-white/5 ${name === currentAlbum ? 'text-amber-300 font-bold' : 'text-slate-300'}`}
              >
                <button type="button" onClick={() => pick(name)} className="flex-1 text-right flex items-center gap-2 min-w-0">
                  <span className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[8px] font-black ${name === currentAlbum ? 'bg-amber-600 border-amber-500 text-white' : 'border-slate-600'}`}>
                    {name === currentAlbum && '✓'}
                  </span>
                  <span className="truncate">{name}</span>
                </button>
                {confirmDeleteName === name ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); void removeAlbum(name); }}
                      className="px-1.5 py-0.5 rounded bg-red-500/25 text-red-300 text-[10px] font-bold hover:bg-red-500/35"
                    >
                      حذف
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setConfirmDeleteName(null); }}
                      className="px-1.5 py-0.5 rounded bg-white/10 text-slate-300 text-[10px]"
                    >
                      لغو
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    title="حذف کامل آلبوم"
                    onClick={(e) => { e.stopPropagation(); setConfirmDeleteName(name); }}
                    disabled={deletingAlbum === name}
                    className="shrink-0 text-slate-600 hover:text-red-400 disabled:opacity-40"
                  >
                    {deletingAlbum === name ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />}
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="border-t border-white/10 px-2 py-2 flex gap-1.5">
            <input
              ref={inputRef}
              type="text"
              placeholder="نام آلبوم جدید…"
              value={newAlbum}
              onChange={(e) => setNewAlbum(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); submitNew(); }
                if (e.key === 'Escape') close();
              }}
              className="flex-1 bg-white/5 border border-white/10 rounded-lg px-2 py-1 text-xs text-white placeholder-slate-600 outline-none"
            />
            <button
              type="button"
              onClick={submitNew}
              disabled={!newAlbum.trim()}
              className="px-2.5 py-1 rounded-lg bg-teal-600/20 text-teal-300 text-xs font-bold hover:bg-teal-600/40 disabled:opacity-40"
            >
              ثبت
            </button>
          </div>
          {(currentAlbum || currentAlbumEn) && (
            <div className="border-t border-white/5 px-3 py-1.5 flex items-center justify-between gap-2">
              {confirmClearCurrent ? (
                <>
                  <span className="text-[11px] text-rose-300">آلبوم حذف شود؟</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => pick('')}
                      className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold hover:bg-rose-500/30"
                    >
                      بله، حذف
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearCurrent(false)}
                      className="px-2 py-0.5 rounded bg-white/5 text-slate-300 text-[10px]"
                    >
                      لغو
                    </button>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearCurrent(true)}
                  className="text-xs text-slate-500 hover:text-red-400"
                >
                  پاک‌کردن آلبوم
                </button>
              )}
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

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
  const [confirmClear, setConfirmClear] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const [local, setLocal] = useState<string[]>(() =>
    Array.isArray(track.genres) ? track.genres.map(String).filter(Boolean) : [],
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
      setLocal(Array.isArray(track.genres) ? track.genres.map(String).filter(Boolean) : []);
    }
  }, [track.genres, open]);

  const flushAndClose = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
      onSaveRef.current(localRef.current);
    }
    setConfirmClear(false);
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

  const toggle = (g: string) => {
    const next = local.includes(g) ? local.filter((x) => x !== g) : [...local, g];
    setLocal(next);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { timerRef.current = null; onSaveRef.current(next); }, 350);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={open ? flushAndClose : openDrop}
        disabled={saving}
        title="ویرایش سبک"
        className="flex items-center gap-1 min-h-[1.5rem] max-w-[9rem] text-right"
      >
        {saving && <Loader2 size={11} className="animate-spin text-teal-400 shrink-0" />}
        {local.length > 0 ? (
          <span className="text-[var(--kh-accent-hover)] text-xs font-medium hover:text-[var(--kh-accent-hover)] transition-colors truncate">
            {local.join(' · ')}
          </span>
        ) : (
          <span className="text-amber-400/70 text-[11px] hover:text-amber-300 transition-colors">بدون سبک</span>
        )}
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          dir="rtl"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
          className="w-48 bg-[var(--kh-bg-canvas)] border border-white/15 rounded-xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-h-52 overflow-y-auto py-1 custom-scrollbar">
            {allGenres.length === 0 ? (
              <p className="px-3 py-2 text-xs text-slate-500">سبکی تعریف نشده</p>
            ) : allGenres.map((g) => {
              const checked = local.includes(g.name);
              return (
                <button
                  key={g.name}
                  type="button"
                  onClick={() => toggle(g.name)}
                  className={`w-full text-right px-3 py-1.5 text-xs flex items-center gap-2 hover:bg-white/5 ${checked ? 'text-[var(--kh-accent-hover)] font-bold' : 'text-slate-300'}`}
                >
                  <span className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[8px] font-black ${checked ? 'bg-[var(--kh-accent)] border-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'border-slate-600'}`}>
                    {checked && '✓'}
                  </span>
                  {g.name}
                </button>
              );
            })}
          </div>
          <div className="border-t border-white/10 px-3 py-1.5 flex justify-between items-center">
            <button type="button" onClick={flushAndClose} className="text-xs text-teal-400 font-bold hover:text-teal-300">تأیید</button>
            {local.length > 0 && (
              confirmClear ? (
                <div className="flex items-center gap-1">
                  <span className="text-[10px] text-rose-300">حذف شود؟</span>
                  <button
                    type="button"
                    onClick={() => {
                      setLocal([]);
                      setConfirmClear(false);
                      if (timerRef.current) clearTimeout(timerRef.current);
                      timerRef.current = setTimeout(() => { timerRef.current = null; onSaveRef.current([]); }, 350);
                    }}
                    className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold hover:bg-rose-500/30"
                  >
                    بله
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-1.5 py-0.5 rounded bg-white/5 text-slate-300 text-[10px]"
                  >
                    لغو
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="text-xs text-slate-500 hover:text-red-400"
                >
                  پاک‌کردن
                </button>
              )
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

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
        title="تغییر عضویت پلی‌لیست"
        className="flex items-center gap-1 min-h-[1.5rem] max-w-[8.5rem] text-right"
      >
        {saving && <Loader2 size={11} className="animate-spin text-teal-400 shrink-0" />}
        {firstName ? (
          <span className="text-teal-300 text-xs font-medium hover:text-teal-200 transition-colors truncate">
            {firstName}{extra}
          </span>
        ) : (
          <span className="text-slate-600 text-[11px] hover:text-slate-400 transition-colors">افزودن…</span>
        )}
      </button>
      {open && pos && createPortal(
        <div
          ref={dropRef}
          dir="rtl"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 9999 }}
          className="w-52 bg-[var(--kh-bg-canvas)] border border-white/15 rounded-xl shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-h-56 overflow-y-auto py-1 custom-scrollbar">
            {adminPlaylists.length === 0 && (
              <p className="px-3 py-2 text-xs text-slate-500">پلی‌لیستی یافت نشد</p>
            )}
            {adminPlaylists.map((pl) => {
              const checked = currentIds.includes(pl.id);
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => onToggle(pl.id, checked ? 'remove' : 'add')}
                  className={`w-full text-right px-3 py-1.5 text-xs flex items-center gap-2 hover:bg-white/5 ${checked ? 'text-teal-300 font-bold' : 'text-slate-300'}`}
                >
                  <span className={`w-3.5 h-3.5 rounded border shrink-0 flex items-center justify-center text-[8px] font-black ${checked ? 'bg-teal-600 border-teal-500 text-white' : 'border-slate-600'}`}>
                    {checked && '✓'}
                  </span>
                  <span className="truncate">{pl.name}</span>
                </button>
              );
            })}
          </div>
          <div className="border-t border-white/10 px-3 py-1.5">
            <button type="button" onClick={() => setOpen(false)} className="text-xs text-teal-400 font-bold hover:text-teal-300">بستن</button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

// ─── Main Workspace Component ────────────────────────────────────────────────

export default function AdminMusicCatalog() {
  const [tab, setTab] = useState<'library' | 'genres' | 'upload'>('library');

  // Summary
  const [summary, setSummary] = useState<{
    trackCount: number;
    playlists: string[];
    albums: string[];
    version: number;
    lyricsWithCount?: number;
    lyricsWithoutCount?: number;
  } | null>(null);
  const [, setSummaryLoading] = useState(true);

  // Catalog genres
  const [catalogGenres, setCatalogGenres] = useState<CatalogGenreRow[]>([]);

  // Library tab state
  const [search, setSearch] = useState('');
  const [genreFilter, setGenreFilter] = useState('');
  const [healthFilter, setHealthFilter] = useState<CatalogHealthFilter>('');
  const [sort, setSort] = useState<SortKey>('created_date_desc');
  const [artistFilter, setArtistFilter] = useState('');
  const [page, setPage] = useState(0);
  const [tracks, setTracks] = useState<CatalogTrack[]>([]);
  const [total, setTotal] = useState(0);
  const [tracksLoading, setTracksLoading] = useState(false);

  // Multi-selection for batch actions
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const [batchModal, setBatchModal] = useState<null | 'genres' | 'metadata' | 'playlist'>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchGenres, setBatchGenres] = useState<string[]>([]);
  const [batchGenreMode, setBatchGenreMode] = useState<'add' | 'replace' | 'remove'>('add');
  const [batchMeta, setBatchMeta] = useState({ artist: '', album: '', created_date: '' });
  const [batchPlaylistId, setBatchPlaylistId] = useState('');

  // Unified Inspector Drawer
  const [inspector, setInspector] = useState<{ track: CatalogTrack; section: 'meta' | 'lyrics' } | null>(null);
  const [notifyModal, setNotifyModal] = useState<{
    paths?: string[];
    trackTitle?: string;
    allowPublishFirst?: boolean;
  } | null>(null);

  // Inline Audio Audition Bar
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingTrack, setPlayingTrack] = useState<CatalogTrack | null>(null);
  const [audioPaused, setAudioPaused] = useState(true);
  const [audioTime, setAudioTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);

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

  // One-Click Batch Catalog Completion Studio
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchPreview, setBatchPreview] = useState<BatchCatalogPreview | null>(null);
  const [batchPreviewLoading, setBatchPreviewLoading] = useState(false);
  const [batchJob, setBatchJob] = useState<BatchCatalogJobStatus | null>(null);
  const [batchScopes, setBatchScopes] = useState<BatchCatalogScopes>({
    covers: true,
    occasions: true,
    titleEn: true,
    lyrics: false,
  });
  const [batchActionBusy, setBatchActionBusy] = useState(false);
  const prevBatchStatusRef = useRef<BatchCatalogJobStatus['status'] | null>(null);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  const togglePlayTrack = (track: CatalogTrack) => {
    const el = audioRef.current;
    if (!el) return;
    if (playingTrack?.path === track.path) {
      if (audioPaused) {
        void el.play();
        setAudioPaused(false);
      } else {
        el.pause();
        setAudioPaused(true);
      }
      return;
    }
    el.src = `/api/stream?file=${encodeURIComponent(track.path)}`;
    setPlayingTrack(track);
    setAudioTime(0);
    setAudioDuration(Number(track.duration || 0));
    setAudioPaused(false);
    void el.play().catch(() => {
      toast.error('پخش این فایل ناموفق بود');
      setAudioPaused(true);
    });
  };

  const handleQuickCoverUpload = async (file: File) => {
    if (!quickCoverPath) return;
    const targetPath = quickCoverPath;
    setQuickCoverUploading(true);
    try {
      const r = await uploadCatalogCover(targetPath, file);
      const bust = r.coverBust || Date.now();
      setTracks((cur) => cur.map((t) => t.path === targetPath ? { ...t, hasCover: true, coverBust: bust } : t));
      toast.success('کاور ذخیره شد');
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'cover_failed' ? err.message : 'آپلود کاور ناموفق بود');
    } finally {
      setQuickCoverUploading(false);
      setQuickCoverPath(null);
      if (quickCoverInputRef.current) quickCoverInputRef.current.value = '';
    }
  };

  const artistOptions = useMemo(() => {
    const seen = new Set<string>(catalogArtists);
    for (const t of tracks) {
      const a = String(t.artist || '').trim();
      if (a) seen.add(a);
    }
    return [...seen].sort((a, b) => a.localeCompare(b, 'fa'));
  }, [tracks, catalogArtists]);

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
        artist: artistFilter || undefined,
        health: healthFilter || undefined,
        sortBy,
        sortOrder,
      });
      setTracks(d.tracks);
      setTotal(d.total);
    } catch {
      toast.error('بارگذاری نوحه‌ها ناموفق بود');
    } finally {
      setTracksLoading(false);
    }
  }, [search, genreFilter, sort, artistFilter, healthFilter]);

  useEffect(() => {
    void reloadSummary();
    void reloadGenres();
    void fetchAllCatalogArtistNames(500).then(setCatalogArtists).catch(() => {});
    void fetchAdminPlaylistsInfo().then((pls) => {
      setAdminPlaylists(pls);
      if (pls[0]?.id) setBatchPlaylistId((cur) => cur || pls[0].id);
    }).catch(() => {});
  }, [reloadSummary, reloadGenres]);

  useEffect(() => {
    setPage(0);
  }, [search, genreFilter, sort, artistFilter, healthFilter]);

  useEffect(() => {
    if (tab === 'library') void loadTracks(page);
  }, [tab, page, loadTracks]);

  const refreshAll = useCallback(async () => {
    await Promise.all([reloadSummary(), reloadGenres()]);
    await loadTracks(page);
  }, [reloadSummary, reloadGenres, loadTracks, page]);

  const reloadBatchPreview = useCallback(async () => {
    setBatchPreviewLoading(true);
    try {
      const data = await fetchBatchCatalogPreview();
      setBatchPreview(data.preview);
      setBatchJob(data.job);
    } catch {
      toast.error('دریافت گزارش نواقص کاتالوگ ناموفق بود');
    } finally {
      setBatchPreviewLoading(false);
    }
  }, []);

  useEffect(() => {
    if (batchOpen) {
      void reloadBatchPreview();
    }
  }, [batchOpen, reloadBatchPreview]);

  useEffect(() => {
    if (batchJob?.status !== 'running') return;
    const timer = window.setInterval(() => {
      void fetchBatchCatalogStatus()
        .then((res) => {
          setBatchJob(res.job);
        })
        .catch(() => {});
    }, 1500);
    return () => window.clearInterval(timer);
  }, [batchJob?.status]);

  useEffect(() => {
    const prev = prevBatchStatusRef.current;
    const cur = batchJob?.status ?? null;
    prevBatchStatusRef.current = cur;
    if (prev === 'running' && cur && cur !== 'running') {
      if (cur === 'completed') {
        toast.success('تکمیل دسته‌ای کاتالوگ با موفقیت پایان یافت');
      } else if (cur === 'cancelled') {
        toast.info('تکمیل دسته‌ای متوقف شد');
      } else if (cur === 'error') {
        toast.error(batchJob?.errorMessage || 'خطا در تکمیل دسته‌ای کاتالوگ');
      }
      void reloadBatchPreview();
      void refreshAll();
    }
  }, [batchJob?.status, batchJob?.errorMessage, reloadBatchPreview, refreshAll]);

  const handleStartBatchCompletion = async () => {
    if (!batchScopes.covers && !batchScopes.occasions && !batchScopes.titleEn && !batchScopes.lyrics) {
      toast.error('حداقل یک مورد برای تکمیل انتخاب کنید');
      return;
    }
    setBatchActionBusy(true);
    try {
      const res = await startBatchCatalogCompletion(batchScopes);
      setBatchJob(res.job);
      toast.success('تکمیل دسته‌ای کاتالوگ آغاز شد');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'شروع عملیات ناموفق بود');
    } finally {
      setBatchActionBusy(false);
    }
  };

  const handleStopBatchCompletion = async () => {
    setBatchActionBusy(true);
    try {
      const res = await stopBatchCatalogCompletion();
      setBatchJob(res.job);
      toast.info('درخواست توقف ثبت شد');
    } catch {
      toast.error('توقف عملیات ناموفق بود');
    } finally {
      setBatchActionBusy(false);
    }
  };

  const handleReindex = async () => {
    setReindexing(true);
    try {
      const csrfHeaders = { 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' };
      const res = await fetch('/api/admin/music-reindex', { method: 'POST', credentials: 'include', headers: csrfHeaders });
      if (!res.ok) throw new Error('reindex_failed');
      toast.success('بازسازی ایندکس شروع شد');
    } catch {
      toast.error('بازسازی ایندکس ناموفق بود');
    } finally {
      setTimeout(() => setReindexing(false), 3000);
    }
  };

  const handleRefreshMetadata = async () => {
    setRefreshingMeta(true);
    try {
      const csrfHeaders = { 'X-Khime-Client': 'web', 'X-Requested-With': 'XMLHttpRequest' };
      await fetch('/api/admin/music-reindex', { method: 'POST', credentials: 'include', headers: csrfHeaders });
      const cleanRes = await fetch('/api/admin/catalog/cleanup-artists', { method: 'POST', credentials: 'include', headers: csrfHeaders });
      const cleanData = cleanRes.ok ? await cleanRes.json() as { removed?: number } : { removed: 0 };
      toast.success(`ایندکس بازسازی شد · ${cleanData.removed ?? 0} مداح خالی پاک شد`);
      const artists = await fetchAllCatalogArtistNames(500).catch(() => []);
      if (artists.length) setCatalogArtists(artists);
    } catch {
      toast.error('بروزرسانی متادیتا ناموفق بود');
    } finally {
      setTimeout(() => setRefreshingMeta(false), 3000);
    }
  };

  const handleDelete = async (track: CatalogTrack) => {
    const title = track.title || track.name || track.path;
    if (!confirm(`نوحه «${title}» از سرور حذف شود؟ این عمل برگشت‌پذیر نیست.`)) return;
    try {
      await deleteCatalogTrack(track.path);
      setSelectedPaths((prev) => prev.filter((p) => p !== track.path));
      toast.success('نوحه حذف شد');
      await refreshAll();
    } catch {
      toast.error('حذف ناموفق بود');
    }
  };

  // Inline saves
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
      toast.error('ذخیره مداح ناموفق بود');
    } finally {
      setInlineSaving((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  }, []);

  const handleInlineAlbumSave = useCallback(async (track: CatalogTrack, newAlbum: string) => {
    const key = `${track.path}:album`;
    const prev = track.album;
    const prevEn = track.albumEn;
    const clearing = !newAlbum.trim();
    setInlineSaving((s) => new Set([...s, key]));
    setTracks((cur) =>
      cur.map((t) =>
        t.path === track.path
          ? { ...t, album: newAlbum || undefined, ...(clearing ? { albumEn: undefined } : {}) }
          : t,
      ),
    );
    try {
      await patchCatalogTrack(
        track.path,
        clearing ? { album: '', albumEn: '' } : { album: newAlbum },
      );
    } catch {
      setTracks((cur) =>
        cur.map((t) => (t.path === track.path ? { ...t, album: prev, albumEn: prevEn } : t)),
      );
      toast.error('ذخیره آلبوم ناموفق بود');
    } finally {
      setInlineSaving((s) => { const n = new Set(s); n.delete(key); return n; });
    }
  }, []);

  const handlePlaylistToggle = useCallback(async (trackPath: string, playlistId: string, action: 'add' | 'remove') => {
    const key = `${trackPath}:pl:${playlistId}`;
    setPlaylistSaving((s) => new Set([...s, key]));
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
      setAdminPlaylists((pls) => pls.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const paths = action === 'add'
          ? pl.paths.filter((p) => p !== trackPath)
          : pl.paths.includes(trackPath) ? pl.paths : [...pl.paths, trackPath];
        return { ...pl, paths };
      }));
      const msg = err instanceof Error ? err.message : 'unknown';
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
      setTracks((prev) =>
        prev.map((t) =>
          t.path === path
            ? {
                ...t,
                created_date: res.track.created_date ?? trimmed,
                createdDate: res.track.createdDate ?? t.createdDate,
                createdAt: res.track.createdAt ?? t.createdAt,
              }
            : t,
        ),
      );
      toast.success('تاریخ ذخیره شد');
    } catch {
      toast.error('ذخیره تاریخ ناموفق بود');
    } finally {
      setInlineSaving((s) => { const n = new Set(s); n.delete(`date:${path}`); return n; });
    }
  };

  // Batch handlers
  const allOnPageSelected = tracks.length > 0 && tracks.every((t) => selectedSet.has(t.path));
  const toggleSelectAllOnPage = () => {
    if (allOnPageSelected) {
      const onPage = new Set(tracks.map((t) => t.path));
      setSelectedPaths((prev) => prev.filter((p) => !onPage.has(p)));
    } else {
      setSelectedPaths((prev) => Array.from(new Set([...prev, ...tracks.map((t) => t.path)])));
    }
  };

  const applyBatchGenres = async () => {
    if (!selectedPaths.length || !batchGenres.length) return;
    setBatchBusy(true);
    try {
      await batchAssignGenres(selectedPaths, batchGenres, batchGenreMode);
      toast.success(`سبک‌ها روی ${selectedPaths.length.toLocaleString('fa-IR')} نوا اعمال شد`);
      setBatchModal(null);
      setBatchGenres([]);
      await refreshAll();
    } catch {
      toast.error('اعمال سبک گروهی ناموفق بود');
    } finally {
      setBatchBusy(false);
    }
  };

  const applyBatchMetadata = async () => {
    if (!selectedPaths.length) return;
    const payload: { artist?: string; album?: string; created_date?: string | null } = {};
    if (batchMeta.artist.trim()) payload.artist = batchMeta.artist.trim();
    if (batchMeta.album.trim()) payload.album = batchMeta.album.trim();
    if (batchMeta.created_date.trim()) payload.created_date = batchMeta.created_date.trim();
    if (!Object.keys(payload).length) {
      toast.error('حداقل یک فیلد برای ویرایش وارد کنید');
      return;
    }
    setBatchBusy(true);
    try {
      await batchAssignMetadata(selectedPaths, payload);
      toast.success(`مشخصات ${selectedPaths.length.toLocaleString('fa-IR')} نوا بروزرسانی شد`);
      setBatchModal(null);
      setBatchMeta({ artist: '', album: '', created_date: '' });
      await refreshAll();
    } catch {
      toast.error('ویرایش گروهی ناموفق بود');
    } finally {
      setBatchBusy(false);
    }
  };

  const applyBatchPlaylist = async () => {
    if (!selectedPaths.length || !batchPlaylistId) return;
    setBatchBusy(true);
    try {
      for (const p of selectedPaths) {
        await toggleTrackInPlaylist(batchPlaylistId, p, 'add');
      }
      const pls = await fetchAdminPlaylistsInfo();
      setAdminPlaylists(pls);
      toast.success(`${selectedPaths.length.toLocaleString('fa-IR')} نوا به پلی‌لیست اضافه شد`);
      setBatchModal(null);
    } catch {
      toast.error('افزودن گروهی به پلی‌لیست ناموفق بود');
    } finally {
      setBatchBusy(false);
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
      toast.success('بارگذاری با موفقیت انجام شد');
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
    { id: 'library' as const, label: 'کتابخانه و ویرایش سریع' },
    { id: 'genres' as const, label: 'مدیریت سبک‌ها' },
    { id: 'upload' as const, label: 'آپلود و پوشه‌بندی' },
  ];

  return (
    <div className="max-w-[1440px] mx-auto space-y-5 font-sans" dir="rtl">
      <audio
        ref={audioRef}
        onTimeUpdate={() => setAudioTime(audioRef.current?.currentTime || 0)}
        onLoadedMetadata={() => setAudioDuration(audioRef.current?.duration || 0)}
        onEnded={() => setAudioPaused(true)}
        onPause={() => setAudioPaused(true)}
        onPlay={() => setAudioPaused(false)}
      />

      {/* ── Studio Command Header ── */}
      <div className="bg-[var(--kh-bg-elevated)] border border-white/[0.08] rounded-[var(--kh-radius-lg)] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-3">
            <Music size={20} className="text-teal-400 shrink-0" />
            <h2 className="text-xl font-black text-white tracking-tight">استودیو مدیریت نوحه و مناجات</h2>
          </div>
          {summary ? (
            <p className="text-xs text-slate-400 tabular-nums">
              {(summary.trackCount ?? 0).toLocaleString('fa-IR')} نوا در کاتالوگ ·{' '}
              {typeof summary.lyricsWithCount === 'number'
                ? `${summary.lyricsWithCount.toLocaleString('fa-IR')} دارای متن · `
                : ''}
              {catalogGenres.length.toLocaleString('fa-IR')} سبک ·{' '}
              نسخه {(summary.version ?? 1).toLocaleString('fa-IR')}
            </p>
          ) : (
            <p className="text-xs text-slate-500">در حال بارگذاری اطلاعات کاتالوگ…</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('upload')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-bold text-slate-200"
          >
            <UploadCloud size={14} className="text-teal-400" />
            آپلود نوا
          </button>

          <button
            type="button"
            disabled={reindexing}
            onClick={() => void handleReindex()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-xs font-bold text-slate-200 disabled:opacity-50"
          >
            <RefreshCw size={14} className={reindexing ? 'animate-spin' : ''} />
            بازسازی ایندکس
          </button>

          <button
            type="button"
            disabled={refreshingMeta}
            onClick={() => void handleRefreshMetadata()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/25 text-xs font-bold text-amber-200 disabled:opacity-50"
          >
            <Sparkles size={14} className={refreshingMeta ? 'animate-spin' : ''} />
            پاکسازی مداحان خالی
          </button>

          <button
            type="button"
            onClick={() => setBatchOpen((cur) => !cur)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
              batchOpen || batchJob?.status === 'running'
                ? 'bg-teal-500/20 border-teal-400/40 text-teal-100'
                : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-slate-200'
            }`}
          >
            <Wand2 size={14} className={batchJob?.status === 'running' ? 'animate-pulse text-teal-300' : 'text-teal-400'} />
            {batchJob?.status === 'running' ? 'در حال تکمیل دسته‌ای…' : 'تکمیل دسته‌ای یک‌کلیکه'}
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
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-xs font-black text-[var(--kh-accent-ink)] disabled:opacity-50 "
          >
            <Send size={14} />
            {publishing ? 'در حال انتشار…' : 'انتشار تغییرات در اپ'}
          </button>

          <button
            type="button"
            onClick={() => setNotifyModal({ allowPublishFirst: true })}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/30 text-xs font-bold text-teal-100"
          >
            <Bell size={14} />
            اعلان انتشار
          </button>
        </div>
      </div>

      {/* ── One-Click Batch Catalog Completion Studio ── */}
      {batchOpen ? (
        <section className="bg-[var(--adm-bg-surface)] border border-teal-500/25 rounded-[var(--kh-radius-lg)] p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Wand2 size={16} className="text-teal-400 shrink-0" />
                <h3 className="text-sm font-black text-white">استودیو تکمیل دسته‌ای کاتالوگ (غیرمخرب)</h3>
              </div>
              <p className="text-xs text-slate-400">
                فقط موارد خالی را تکمیل می‌کند و به کاورها، عناوین و متن‌های موجود دست نمی‌زند.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={batchPreviewLoading || batchJob?.status === 'running'}
                onClick={() => void reloadBatchPreview()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs font-bold text-slate-200 disabled:opacity-40 whitespace-nowrap"
              >
                <RefreshCw size={13} className={batchPreviewLoading ? 'animate-spin' : ''} />
                اسکن مجدد
              </button>
              <button
                type="button"
                onClick={() => setBatchOpen(false)}
                aria-label="بستن پنل تکمیل دسته‌ای"
                className="w-8 h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 flex items-center justify-center"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.07] cursor-pointer hover:border-teal-500/30">
              <input
                type="checkbox"
                checked={batchScopes.covers}
                disabled={batchJob?.status === 'running'}
                onChange={(e) => setBatchScopes((s) => ({ ...s, covers: e.target.checked }))}
                className="mt-1 accent-teal-500"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-bold text-white">کاور از آلبوم/مداح</p>
                <p className="text-[11px] text-slate-400 tabular-nums">
                  {batchPreview ? `${batchPreview.missingCover.toLocaleString('fa-IR')} نوا بدون کاور` : '—'}
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.07] cursor-pointer hover:border-teal-500/30">
              <input
                type="checkbox"
                checked={batchScopes.occasions}
                disabled={batchJob?.status === 'running'}
                onChange={(e) => setBatchScopes((s) => ({ ...s, occasions: e.target.checked }))}
                className="mt-1 accent-teal-500"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-bold text-white">برچسب مناسبت مذهبی</p>
                <p className="text-[11px] text-slate-400 tabular-nums">
                  {batchPreview
                    ? `${batchPreview.fillableOccasions.toLocaleString('fa-IR')} قابل تشخیص از ${batchPreview.missingOccasions.toLocaleString('fa-IR')}`
                    : '—'}
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.07] cursor-pointer hover:border-teal-500/30">
              <input
                type="checkbox"
                checked={batchScopes.titleEn}
                disabled={batchJob?.status === 'running'}
                onChange={(e) => setBatchScopes((s) => ({ ...s, titleEn: e.target.checked }))}
                className="mt-1 accent-teal-500"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-bold text-white">عنوان انگلیسی (سئو)</p>
                <p className="text-[11px] text-slate-400 tabular-nums">
                  {batchPreview ? `${batchPreview.missingTitleEn.toLocaleString('fa-IR')} نوا بدون عنوان انگلیسی` : '—'}
                </p>
              </div>
            </label>

            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/[0.07] cursor-pointer hover:border-teal-500/30">
              <input
                type="checkbox"
                checked={batchScopes.lyrics}
                disabled={batchJob?.status === 'running'}
                onChange={(e) => setBatchScopes((s) => ({ ...s, lyrics: e.target.checked }))}
                className="mt-1 accent-teal-500"
              />
              <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-xs font-bold text-white">جستجوی خودکار متن (LRCLIB)</p>
                <p className="text-[11px] text-slate-400 tabular-nums">
                  {batchPreview ? `${batchPreview.missingLyrics.toLocaleString('fa-IR')} نوا بدون متن` : '—'}
                </p>
              </div>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {batchJob?.status === 'running' ? (
                <button
                  type="button"
                  disabled={batchActionBusy}
                  onClick={() => void handleStopBatchCompletion()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/35 text-xs font-black text-rose-100 disabled:opacity-50 whitespace-nowrap"
                >
                  <Square size={13} />
                  توقف عملیات
                </button>
              ) : (
                <button
                  type="button"
                  disabled={batchActionBusy || batchPreviewLoading}
                  onClick={() => void handleStartBatchCompletion()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-xs font-black text-slate-950 disabled:opacity-50 whitespace-nowrap"
                >
                  <Wand2 size={14} />
                  شروع تکمیل یک‌کلیکه
                </button>
              )}
            </div>

            {batchJob && batchJob.status !== 'idle' ? (
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300 tabular-nums">
                <span>
                  پیشرفت: {batchJob.processed.toLocaleString('fa-IR')} از {batchJob.total.toLocaleString('fa-IR')}
                </span>
                <span className="text-teal-300">کاور: {batchJob.fixedCovers.toLocaleString('fa-IR')}</span>
                <span className="text-amber-300">مناسبت: {batchJob.fixedOccasions.toLocaleString('fa-IR')}</span>
                <span className="text-sky-300">عنوان انگلیسی: {batchJob.fixedTitleEn.toLocaleString('fa-IR')}</span>
                <span className="text-emerald-300">متن: {batchJob.fixedLyrics.toLocaleString('fa-IR')}</span>
              </div>
            ) : null}
          </div>

          {batchJob && batchJob.total > 0 && batchJob.status !== 'idle' ? (
            <div className="space-y-2">
              <div className="w-full h-2 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    batchJob.status === 'error'
                      ? 'bg-rose-500'
                      : batchJob.status === 'cancelled'
                        ? 'bg-amber-400'
                        : 'bg-teal-400'
                  }`}
                  style={{ width: `${Math.min(100, Math.round((batchJob.processed / Math.max(1, batchJob.total)) * 100))}%` }}
                />
              </div>
              {batchJob.recentLogs?.length ? (
                <div className="max-h-28 overflow-y-auto rounded-xl bg-black/30 border border-white/[0.06] p-2.5 space-y-1 text-[11px] text-slate-300">
                  {batchJob.recentLogs.slice(0, 12).map((log, idx) => (
                    <div key={`${log.at}-${idx}`} className="truncate">
                      {log.text}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* ── Mini Audio Audition Player Bar ── */}
      {playingTrack ? (
        <div className="bg-[var(--kh-bg-elevated)] border border-[var(--kh-border-accent)] rounded-[var(--kh-radius-lg)] px-4 py-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => togglePlayTrack(playingTrack)}
            className="w-9 h-9 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] flex items-center justify-center shrink-0"
          >
            {audioPaused ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <img
            src={`/api/cover?file=${encodeURIComponent(playingTrack.path)}`}
            alt=""
            className="w-9 h-9 rounded-lg object-cover bg-[var(--adm-bg-surface-2)] shrink-0"
            onError={(e) => { e.currentTarget.style.opacity = '0.2'; }}
          />
          <div className="min-w-[8rem] max-w-[14rem]">
            <p className="text-xs font-black text-white truncate">{playingTrack.title || playingTrack.name}</p>
            <p className="text-[11px] text-slate-400 truncate">{artistsFromTrack(playingTrack) || '—'}</p>
          </div>
          <div className="flex-1 min-w-[10rem] flex items-center gap-2" dir="ltr">
            <span className="text-[11px] text-slate-400 tabular-nums">{formatTimeSec(audioTime)}</span>
            <input
              type="range"
              min={0}
              max={audioDuration || 1}
              value={Math.min(audioTime, audioDuration || 1)}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (audioRef.current) audioRef.current.currentTime = next;
                setAudioTime(next);
              }}
              className="flex-1 accent-teal-500 h-1.5 cursor-pointer"
            />
            <span className="text-[11px] text-slate-500 tabular-nums">{formatTimeSec(audioDuration)}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setInspector({ track: playingTrack, section: 'meta' })}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.08] text-xs font-bold text-slate-200"
            >
              ویرایش
            </button>
            <button
              type="button"
              onClick={() => setInspector({ track: playingTrack, section: 'lyrics' })}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.08] text-xs font-bold text-[var(--kh-accent-hover)]"
            >
              متن شعر
            </button>
            <button
              type="button"
              onClick={() => {
                audioRef.current?.pause();
                setPlayingTrack(null);
              }}
              className="p-1.5 rounded-lg text-slate-500 hover:text-white"
              aria-label="بستن پخش‌کننده"
            >
              <X size={15} />
            </button>
          </div>
        </div>
      ) : null}

      {/* ── Workspace Tabs ── */}
      <div className="inline-flex flex-wrap rounded-xl bg-[var(--kh-bg-elevated)] border border-white/[0.08] p-1 gap-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
              tab === t.id
                ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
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
        <div className="space-y-4">
          {/* Search + Filters + Audit Toolbar */}
          <div className="bg-[var(--kh-bg-elevated)] border border-white/[0.08] rounded-[var(--kh-radius-lg)] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[14rem]">
                <Search size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  className="w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl pr-9 pl-3 py-2 text-xs text-white placeholder-slate-500 outline-none focus:border-teal-500/60"
                  placeholder="جستجوی عنوان نوا، مداح، آلبوم یا مسیر…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <select
                className="bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                value={genreFilter}
                onChange={(e) => setGenreFilter(e.target.value)}
              >
                <option value="">همه سبک‌ها</option>
                {catalogGenres.map((g) => (
                  <option key={g.name} value={g.name}>
                    {g.name} ({g.count.toLocaleString('fa-IR')})
                  </option>
                ))}
              </select>

              <select
                className="bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none max-w-[12rem]"
                value={artistFilter}
                onChange={(e) => setArtistFilter(e.target.value)}
              >
                <option value="">همه مداحان</option>
                {artistOptions.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>

              <select
                className="bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
              >
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>

            {/* Metadata Health Audit Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[11px] font-bold text-slate-500 ml-2">فیلتر نقص اطلاعات:</span>
                {HEALTH_FILTERS.map((hf) => {
                  const active = healthFilter === hf.id;
                  return (
                    <button
                      key={hf.id || 'all'}
                      type="button"
                      onClick={() => setHealthFilter(hf.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                        active
                          ? 'bg-teal-600/25 text-teal-200 border border-[var(--kh-border-accent)]'
                          : 'text-slate-400 hover:bg-white/[0.04] border border-transparent'
                      }`}
                    >
                      {hf.label}
                    </button>
                  );
                })}
              </div>

              {(search || genreFilter || artistFilter || healthFilter) ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setGenreFilter('');
                    setArtistFilter('');
                    setHealthFilter('');
                  }}
                  className="text-xs font-bold text-slate-400 hover:text-white"
                >
                  پاک‌کردن فیلترها
                </button>
              ) : null}
            </div>
          </div>

          {/* Floating / Sticky Batch Action Bar */}
          {selectedPaths.length > 0 ? (
            <div className="bg-teal-600/15 border border-[var(--kh-border-accent)] rounded-[var(--kh-radius-lg)] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <CheckSquare size={16} className="text-teal-300" />
                <span className="text-xs font-black text-teal-100 tabular-nums">
                  {selectedPaths.length.toLocaleString('fa-IR')} نوا انتخاب شده
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedPaths([])}
                  className="text-[11px] font-bold text-slate-300 hover:text-white underline"
                >
                  لغو انتخاب
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBatchModal('genres')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kh-bg-elevated)] hover:bg-white/10 border border-white/10 text-xs font-bold text-[var(--kh-accent-hover)]"
                >
                  <Tags size={13} /> تغییر سبک گروهی
                </button>
                <button
                  type="button"
                  onClick={() => setBatchModal('metadata')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kh-bg-elevated)] hover:bg-white/10 border border-white/10 text-xs font-bold text-amber-200"
                >
                  <Users size={13} /> ویرایش مداح / آلبوم
                </button>
                <button
                  type="button"
                  onClick={() => setBatchModal('playlist')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kh-bg-elevated)] hover:bg-white/10 border border-white/10 text-xs font-bold text-teal-200"
                >
                  <ListMusic size={13} /> افزودن به پلی‌لیست
                </button>
                <button
                  type="button"
                  disabled={publishing}
                  onClick={async () => {
                    setPublishing(true);
                    try {
                      const r = await publishCatalogToApp(selectedPaths);
                      toast.success(`انتشار ${r.tracks.toLocaleString('fa-IR')} نوا انجام شد`);
                    } catch {
                      toast.error('انتشار ناموفق بود');
                    } finally {
                      setPublishing(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-xs font-black text-[var(--kh-accent-ink)] disabled:opacity-50"
                >
                  <Send size={13} /> انتشار انتخاب‌ها
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setNotifyModal({
                      paths: selectedPaths,
                      trackTitle: `${selectedPaths.length.toLocaleString('fa-IR')} نوا انتخاب‌شده`,
                      allowPublishFirst: true,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-500/20 hover:bg-teal-500/30 border border-teal-400/35 text-xs font-bold text-teal-100"
                >
                  <Bell size={13} /> اعلان انتشار
                </button>
              </div>
            </div>
          ) : null}

          {/* Track Data Table */}
          <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/[0.08] overflow-hidden">
            {tracksLoading ? (
              <div className="flex flex-col items-center justify-center py-20 gap-2 text-slate-400">
                <RefreshCw size={22} className="animate-spin text-teal-400" />
                <p className="text-xs font-bold">در حال بارگذاری…</p>
              </div>
            ) : tracks.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 gap-2 text-slate-500">
                <Music size={34} />
                <p className="text-sm font-bold">نوحه‌ای با این مشخصات یافت نشد</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="admin-stack w-full text-sm">
                  <thead>
                    <tr className="bg-[var(--kh-bg-canvas)] border-b border-white/[0.07] text-[11px] text-slate-400 font-bold">
                      <th className="px-3 py-3 text-center w-9">
                        <input
                          type="checkbox"
                          checked={allOnPageSelected}
                          onChange={toggleSelectAllOnPage}
                          title="انتخاب همه این صفحه"
                          className="rounded border-slate-600 text-teal-500 cursor-pointer"
                        />
                      </th>
                      <th className="px-2 py-3 text-center w-10">پخش</th>
                      <th className="px-2 py-3 text-right w-12">کاور</th>
                      <th className="px-3 py-3 text-right">عنوان نوحه</th>
                      <th className="px-3 py-3 text-right hidden sm:table-cell">سبک</th>
                      <th className="px-3 py-3 text-right hidden md:table-cell">مداح</th>
                      <th className="px-3 py-3 text-right hidden lg:table-cell">پلی‌لیست</th>
                      <th className="px-3 py-3 text-right hidden xl:table-cell">آلبوم</th>
                      <th className="px-3 py-3 text-right hidden lg:table-cell">انتشار</th>
                      <th className="px-3 py-3 text-right hidden lg:table-cell">پخش</th>
                      <th className="px-3 py-3 text-left w-28">ابزارها</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {tracks.map((track) => {
                      const coverUrl = `/api/cover?file=${encodeURIComponent(track.path)}${track.coverBust ? `&t=${track.coverBust}` : ''}`;
                      const isUploadingThisCover = quickCoverUploading && quickCoverPath === track.path;
                      const isPlaying = playingTrack?.path === track.path && !audioPaused;
                      const isChecked = selectedSet.has(track.path);
                      return (
                        <tr
                          key={track.path}
                          className={`hover:bg-white/[0.03] transition-colors ${isChecked ? 'bg-teal-500/[0.06]' : ''}`}
                        >
                          <td className="px-3 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() =>
                                setSelectedPaths((prev) =>
                                  isChecked ? prev.filter((p) => p !== track.path) : [...prev, track.path],
                                )
                              }
                              className="rounded border-slate-600 text-teal-500 cursor-pointer"
                            />
                          </td>

                          <td className="px-2 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => togglePlayTrack(track)}
                              title={isPlaying ? 'توقف' : 'شنیدن نمونه'}
                              className={`p-1.5 rounded-lg transition-colors ${
                                isPlaying
                                  ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]'
                                  : 'bg-white/[0.04] text-slate-300 hover:bg-teal-600/30 hover:text-white'
                              }`}
                            >
                              {isPlaying ? <Pause size={13} /> : <Play size={13} />}
                            </button>
                          </td>

                          <td className="px-2 py-2.5">
                            <div
                              className="relative w-10 h-10 rounded-lg overflow-hidden cursor-pointer group border border-white/[0.08]"
                              title="کلیک برای تغییر کاور"
                              onClick={() => {
                                if (isUploadingThisCover) return;
                                setQuickCoverPath(track.path);
                                quickCoverInputRef.current?.click();
                              }}
                            >
                              <div className="w-full h-full bg-[var(--kh-bg-canvas)] flex items-center justify-center absolute inset-0">
                                <Music size={15} className="text-slate-600" />
                              </div>
                              <img
                                key={coverUrl}
                                src={coverUrl}
                                alt=""
                                className="w-full h-full object-cover absolute inset-0 z-10"
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                onLoad={(e) => { e.currentTarget.style.display = ''; }}
                              />
                              {isUploadingThisCover ? (
                                <div className="absolute inset-0 bg-black/70 flex items-center justify-center z-20">
                                  <Loader2 size={14} className="text-teal-400 animate-spin" />
                                </div>
                              ) : (
                                <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center z-20">
                                  <UploadCloud size={14} className="text-white" />
                                </div>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 max-w-[15rem]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <p className="text-white font-bold truncate leading-snug text-[13px]">
                                {track.title || track.name || '—'}
                              </p>
                              {track.hasLyrics ? <LyricsBadge kind={track.lyricsKind} /> : null}
                            </div>
                            {track.titleEn ? (
                              <p className="text-[11px] text-slate-400 truncate mt-0.5 text-left" dir="ltr">
                                {track.titleEn}
                              </p>
                            ) : null}
                            <p className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                              {artistsFromTrack(track) || 'بدون مداح'}
                            </p>
                          </td>

                          <td className="px-3 py-2.5 hidden sm:table-cell">
                            <InlineGenreCell
                              track={track}
                              allGenres={catalogGenres}
                              saving={inlineSaving.has(`${track.path}:genre`)}
                              onSave={(genres) => void handleInlineGenreSave(track, genres)}
                            />
                          </td>

                          <td className="px-3 py-2.5 hidden md:table-cell">
                            <InlineArtistCell
                              track={track}
                              allArtists={catalogArtists}
                              saving={inlineSaving.has(`${track.path}:artist`)}
                              onSave={(artists) => void handleInlineArtistSave(track, artists)}
                            />
                          </td>

                          <td className="px-3 py-2.5 hidden lg:table-cell">
                            <InlinePlaylistCell
                              trackPath={track.path}
                              adminPlaylists={adminPlaylists}
                              saving={Array.from(playlistSaving).some((k) => String(k).startsWith(`${track.path}:pl:`))}
                              onToggle={(plId, action) => void handlePlaylistToggle(track.path, plId, action)}
                            />
                          </td>

                          <td className="px-3 py-2.5 hidden xl:table-cell">
                            <InlineAlbumCell
                              track={track}
                              saving={inlineSaving.has(`${track.path}:album`)}
                              onSave={(album) => void handleInlineAlbumSave(track, album)}
                              onAlbumDeleted={() => void loadTracks(page)}
                            />
                          </td>

                          <td className="px-3 py-2.5 hidden lg:table-cell text-xs tabular-nums">
                            {inlineSaving.has(`date:${track.path}`) ? (
                              <Loader2 size={12} className="animate-spin text-teal-400" />
                            ) : inlineDateEdit?.path === track.path ? (
                              <input
                                type="date"
                                autoFocus
                                className="bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-accent)] rounded px-1.5 py-0.5 text-xs text-white w-32 outline-none"
                                value={inlineDateEdit.value}
                                onChange={(e) => setInlineDateEdit({ path: track.path, value: e.target.value })}
                                onBlur={(e) => void saveDateInline(track.path, e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') e.currentTarget.blur();
                                  if (e.key === 'Escape') setInlineDateEdit(null);
                                }}
                              />
                            ) : (
                              <button
                                type="button"
                                title="کلیک برای ویرایش تاریخ انتشار"
                                onClick={() => setInlineDateEdit({ path: track.path, value: trackUnifiedIsoDate(track) })}
                                className="hover:text-teal-300 transition-colors text-right"
                              >
                                {trackUnifiedIsoDate(track) ? (
                                  <span className="text-slate-300">{formatJalali(trackUnifiedIsoDate(track))}</span>
                                ) : (
                                  <span className="text-slate-600">{formatMtimeJalali(track.modified)}</span>
                                )}
                              </button>
                            )}
                          </td>

                          <td className="px-3 py-2.5 hidden lg:table-cell text-slate-400 text-xs tabular-nums">
                            {track.playCount != null ? track.playCount.toLocaleString('fa-IR') : '—'}
                          </td>

                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-1 justify-end">
                              <button
                                type="button"
                                title="ویرایش متادیتا و کاور"
                                onClick={() => setInspector({ track, section: 'meta' })}
                                className="p-2 rounded-lg text-slate-400 hover:bg-teal-600/20 hover:text-teal-300"
                              >
                                <Pencil size={15} />
                              </button>
                              <button
                                type="button"
                                title="متن شعر"
                                onClick={() => setInspector({ track, section: 'lyrics' })}
                                className={`p-2 rounded-lg hover:bg-[var(--kh-accent-soft)] ${
                                  track.hasLyrics ? 'text-[var(--kh-accent-hover)]' : 'text-slate-500 hover:text-[var(--kh-accent-hover)]'
                                }`}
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
              </div>
            )}
          </div>

          {/* Pagination */}
          {!tracksLoading && total > 0 && (
            <div className="flex items-center justify-between text-xs text-slate-400 px-1">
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/[0.08] p-5 space-y-4">
            <p className="text-sm font-black text-white">افزودن سبک جدید</p>
            <div className="flex gap-2">
              <input
                value={newGenreName}
                onChange={(e) => setNewGenreName(e.target.value)}
                className="flex-1 bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-teal-500/60"
                placeholder="نام سبک (مثلاً: زمینه، واحد، شور…)"
                onKeyDown={(e) => e.key === 'Enter' && void handleAddGenre()}
              />
              <button
                type="button"
                onClick={() => void handleAddGenre()}
                className="shrink-0 px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] font-black text-xs inline-flex items-center gap-1.5"
              >
                <Plus size={14} /> افزودن
              </button>
            </div>
            <p className="text-xs text-slate-500 tabular-nums">
              {catalogGenres.length.toLocaleString('fa-IR')} سبک ثبت‌شده
            </p>
            <div className="max-h-[min(60vh,28rem)] overflow-y-auto custom-scrollbar">
              <AdminGenreSelect
                genres={catalogGenres}
                value={mgmtSelected}
                onChange={setMgmtSelected}
                showAll={false}
              />
            </div>
          </div>

          <div className="lg:col-span-7 bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/[0.08] p-5">
            {mgmtSelected ? (
              <div className="space-y-5">
                <div>
                  <p className="text-xl font-black text-white">{mgmtSelected}</p>
                  <p className="text-xs text-slate-400 mt-1 tabular-nums">
                    {(catalogGenres.find((g) => g.name === mgmtSelected)?.count ?? 0).toLocaleString('fa-IR')} نوحه با این سبک
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => { setGenreFilter(mgmtSelected); setTab('library'); }}
                  className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black"
                >
                  مشاهده نواهای این سبک در کتابخانه
                </button>
                <div className="border-t border-white/[0.08] pt-4 space-y-2">
                  <p className="text-xs font-bold text-slate-400">تغییر نام سبک</p>
                  <div className="flex gap-2">
                    <input
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      placeholder="نام جدید"
                      className="flex-1 bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRenameGenre(mgmtSelected)}
                      className="px-4 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.12] text-[var(--kh-accent-ink)] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Pencil size={13} /> ثبت نام جدید
                    </button>
                  </div>
                </div>
                <div className="border-t border-white/[0.08] pt-4">
                  <button
                    type="button"
                    onClick={() => void handleDeleteGenre(mgmtSelected)}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-rose-500/35 text-rose-300 text-xs font-bold hover:bg-rose-500/10"
                  >
                    <Trash2 size={14} /> حذف این سبک از تمام نواها
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-slate-500 text-xs py-20 text-center">یک سبک را از فهرست انتخاب کنید</p>
            )}
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════
          Upload Tab
      ══════════════════════════════════════════════════════════════ */}
      {tab === 'upload' && (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <div className="md:col-span-7 bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/[0.08] p-5 space-y-4">
            <p className="text-sm font-black text-white flex items-center gap-2">
              <UploadCloud size={18} className="text-teal-400" /> بارگذاری نواهای جدید
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs font-bold text-slate-400">
                پوشه مقصد
                <select
                  className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                  value={uploadDest}
                  onChange={(e) => setUploadDest(e.target.value as typeof uploadDest)}
                >
                  <option value="playlist">لیست‌پخش (Playlists/)</option>
                  <option value="album">آلبوم (Albums/)</option>
                  <option value="users-musics">بارگذاری‌های کاربران</option>
                </select>
              </label>

              {uploadDest !== 'users-musics' ? (
                <label className="block text-xs font-bold text-slate-400">
                  نام پوشه
                  <input
                    list="catalog-folder-names"
                    placeholder="انتخاب یا تایپ نام پوشه…"
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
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
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(['title', 'artist', 'album'] as const).map((field) => (
                <label key={field} className="block text-xs font-bold text-slate-400">
                  {field === 'title' ? 'عنوان (اختیاری)' : field === 'artist' ? 'مداح (اختیاری)' : 'آلبوم (اختیاری)'}
                  <input
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                    value={uploadMeta[field]}
                    onChange={(e) => setUploadMeta((m) => ({ ...m, [field]: e.target.value }))}
                  />
                </label>
              ))}
            </div>

            <div>
              <p className="text-xs font-bold text-slate-400 mb-2">سبک‌ها (اختیاری)</p>
              <AdminGenreMultiSelect
                compact
                genres={catalogGenres}
                value={uploadGenres}
                onChange={setUploadGenres}
              />
            </div>

            <label className="flex flex-col items-center justify-center border-2 border-dashed border-white/[0.15] rounded-[var(--kh-radius-lg)] p-10 cursor-pointer hover:border-[var(--kh-border-accent)] bg-[var(--kh-bg-canvas)]/50">
              <UploadCloud size={34} className="text-teal-400 mb-2" />
              <span className="text-xs font-black text-white">
                {uploading ? 'در حال آپلود و ثبت…' : 'برای انتخاب چند فایل صوتی کلیک کنید'}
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

          <div className="md:col-span-5 bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/[0.08] p-5 space-y-4">
            <p className="text-sm font-black text-white flex items-center gap-2">
              <FolderPlus size={18} className="text-[var(--kh-accent-hover)]" /> ساخت پوشه در کاتالوگ
            </p>
            <label className="block text-xs font-bold text-slate-400">
              نوع پوشه
              <select
                className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                value={newFolderKind}
                onChange={(e) => setNewFolderKind(e.target.value as 'playlist' | 'album')}
              >
                <option value="playlist">لیست‌پخش</option>
                <option value="album">آلبوم</option>
              </select>
            </label>
            <label className="block text-xs font-bold text-slate-400">
              نام پوشه
              <input
                className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
              />
            </label>
            <button
              type="button"
              onClick={() => void handleCreateFolder()}
              className="w-full py-2.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] font-black text-xs"
            >
              ایجاد پوشه
            </button>
          </div>
        </div>
      )}

      {/* ── Batch Edit Modals ── */}
      {batchModal ? (
        <div
          className="fixed inset-0 z-[270] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          dir="rtl"
          onClick={() => setBatchModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[var(--kh-bg-elevated)] border border-white/[0.1] rounded-[var(--kh-radius-lg)] shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-white/[0.08] flex items-center justify-between">
              <h3 className="text-sm font-black text-[var(--kh-accent-ink)]">
                {batchModal === 'genres'
                  ? 'تغییر سبک گروهی'
                  : batchModal === 'metadata'
                    ? 'ویرایش گروهی مداح و آلبوم'
                    : 'افزودن گروهی به پلی‌لیست'}
              </h3>
              <button type="button" onClick={() => setBatchModal(null)} className="p-1.5 rounded-lg text-slate-400 hover:bg-white/5">
                <X size={16} />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-slate-400 tabular-nums">
                اعمال روی {selectedPaths.length.toLocaleString('fa-IR')} نوا انتخاب‌شده
              </p>

              {batchModal === 'genres' ? (
                <>
                  <div className="inline-flex rounded-xl bg-[var(--kh-bg-canvas)] border border-white/[0.08] p-1 gap-1 w-full">
                    {([
                      { id: 'add', label: 'افزودن' },
                      { id: 'replace', label: 'جایگزینی کامل' },
                      { id: 'remove', label: 'حذف سبک' },
                    ] as const).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setBatchGenreMode(m.id)}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold ${
                          batchGenreMode === m.id ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-400'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <AdminGenreMultiSelect
                    compact
                    genres={catalogGenres}
                    value={batchGenres}
                    onChange={setBatchGenres}
                  />
                </>
              ) : batchModal === 'metadata' ? (
                <div className="space-y-3">
                  <label className="block text-xs font-bold text-slate-400">
                    نام مداح (خالی = بدون تغییر)
                    <input
                      list="catalog-artist-suggestions"
                      value={batchMeta.artist}
                      onChange={(e) => setBatchMeta((m) => ({ ...m, artist: e.target.value }))}
                      className="mt-1 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                    />
                  </label>
                  <label className="block text-xs font-bold text-slate-400">
                    نام آلبوم (خالی = بدون تغییر)
                    <input
                      value={batchMeta.album}
                      onChange={(e) => setBatchMeta((m) => ({ ...m, album: e.target.value }))}
                      className="mt-1 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                    />
                  </label>
                  <label className="block text-xs font-bold text-slate-400">
                    تاریخ انتشار (خالی = بدون تغییر)
                    <input
                      type="date"
                      dir="ltr"
                      value={batchMeta.created_date}
                      onChange={(e) => setBatchMeta((m) => ({ ...m, created_date: e.target.value }))}
                      className="mt-1 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white text-left outline-none"
                    />
                  </label>
                </div>
              ) : (
                <label className="block text-xs font-bold text-slate-400">
                  پلی‌لیست مقصد
                  <select
                    value={batchPlaylistId}
                    onChange={(e) => setBatchPlaylistId(e.target.value)}
                    className="mt-1.5 w-full bg-[var(--kh-bg-canvas)] border border-white/[0.1] rounded-xl px-3 py-2 text-xs text-white outline-none"
                  >
                    {adminPlaylists.map((pl) => (
                      <option key={pl.id} value={pl.id}>{pl.name}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.08] flex justify-end gap-2">
              <button type="button" onClick={() => setBatchModal(null)} className="px-4 py-2 rounded-xl bg-white/[0.05] text-xs font-bold text-slate-300">
                انصراف
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => {
                  if (batchModal === 'genres') void applyBatchGenres();
                  else if (batchModal === 'metadata') void applyBatchMetadata();
                  else void applyBatchPlaylist();
                }}
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-xs font-black text-[var(--kh-accent-ink)] disabled:opacity-50"
              >
                {batchBusy ? 'در حال اعمال…' : 'اعمال تغییرات'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── Unified Slide-Over Inspector Drawer ── */}
      {inspector ? (
        <TrackInspectorDrawer
          track={inspector.track}
          initialSection={inspector.section}
          catalogGenres={catalogGenres}
          catalogArtists={catalogArtists}
          onClose={() => setInspector(null)}
          onSaved={refreshAll}
          onOpenNotify={(tr) =>
            setNotifyModal({
              paths: [tr.path],
              trackTitle: tr.title || tr.name || tr.path,
              allowPublishFirst: true,
            })
          }
        />
      ) : null}

      {notifyModal ? (
        <CatalogReleaseNotifyModal
          paths={notifyModal.paths}
          trackTitle={notifyModal.trackTitle}
          allowPublishFirst={notifyModal.allowPublishFirst}
          onClose={() => setNotifyModal(null)}
          onCompleted={reloadSummary}
        />
      ) : null}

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
