import React, { useCallback, useEffect, useState } from 'react';
import { Clapperboard, Edit3, HardDrive, Loader2, Music, Save, Search, Trash2, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { searchCatalogTracks, type CatalogTrack } from '../../lib/adminCatalogApi';

type NamayehRow = {
  id: string;
  title: string;
  description?: string;
  artistId: string;
  artistDisplayName: string;
  linkedTrackTitle: string;
  linkedTrackArtist?: string;
  linkedTrackPath?: string;
  durationSec: number | null;
  fileSizeBytes: number;
  createdAt: number;
  videoRelPath: string;
  likeCount?: number;
};

type Stats = {
  totalCount: number;
  totalBytes: number;
  artistCount: number;
  storagePath: string;
};

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

function formatBytes(n: number): string {
  if (!n || n < 1) return '۰ بایت';
  const units = ['بایت', 'کیلوبایت', 'مگابایت', 'گیگابایت'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatFaDate(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return '—';
  }
}

export function AdminNamayehPanel({ adminFetch }: Props) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [items, setItems] = useState<NamayehRow[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<NamayehRow | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editArtistName, setEditArtistName] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  // Linked track ("نوحهٔ مرتبط") — searchable picker, not a free-text title.
  const [editLinkedPath, setEditLinkedPath] = useState('');
  const [editLinkedTitle, setEditLinkedTitle] = useState('');
  const [editLinkedArtist, setEditLinkedArtist] = useState('');
  const [trackPickerOpen, setTrackPickerOpen] = useState(false);
  const [trackSearch, setTrackSearch] = useState('');
  const [trackResults, setTrackResults] = useState<CatalogTrack[]>([]);
  const [trackSearching, setTrackSearching] = useState(false);

  const loadStats = useCallback(async () => {
    try {
      const res = await adminFetch('/api/admin/namayeh/stats');
      if (!res.ok) throw new Error('stats');
      setStats(await res.json());
    } catch {
      toast.error('بارگذاری آمار نمایه‌ها ناموفق بود');
    }
  }, [adminFetch]);

  const loadList = useCallback(
    async (reset: boolean) => {
      setLoading(true);
      try {
        const p = reset ? 1 : page;
        const params = new URLSearchParams({ page: String(p), limit: '50' });
        if (q.trim()) params.set('q', q.trim());
        const res = await adminFetch(`/api/admin/namayeh?${params}`);
        if (!res.ok) throw new Error('list');
        const data = await res.json();
        const batch = (data.items || []) as NamayehRow[];
        setItems((prev) => (reset ? batch : [...prev, ...batch]));
        setHasMore(!!data.hasMore);
        setPage(data.page || p);
      } catch {
        toast.error('بارگذاری لیست نمایه‌ها ناموفق بود');
      } finally {
        setLoading(false);
      }
    },
    [adminFetch, q, page],
  );

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    void loadList(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const openEdit = (row: NamayehRow) => {
    setEditing(row);
    setEditTitle(row.title);
    setEditDescription(row.description || '');
    setEditArtistName(row.artistDisplayName);
    setEditLinkedPath(row.linkedTrackPath || '');
    setEditLinkedTitle(row.linkedTrackTitle || '');
    setEditLinkedArtist(row.linkedTrackArtist || '');
    setTrackPickerOpen(false);
    setTrackSearch('');
    setTrackResults([]);
  };

  // Debounced catalog search for the linked-track picker.
  useEffect(() => {
    if (!trackPickerOpen) return;
    const term = trackSearch.trim();
    let cancelled = false;
    setTrackSearching(true);
    const t = setTimeout(async () => {
      try {
        const data = await searchCatalogTracks(term, 25, 0, { sortBy: 'created_date', sortOrder: 'desc' });
        if (!cancelled) setTrackResults(data.tracks || []);
      } catch {
        if (!cancelled) setTrackResults([]);
      } finally {
        if (!cancelled) setTrackSearching(false);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [trackSearch, trackPickerOpen]);

  const pickLinkedTrack = (t: CatalogTrack) => {
    setEditLinkedPath(t.path);
    setEditLinkedTitle(t.title || t.name || '');
    setEditLinkedArtist(t.artist || '');
    setTrackPickerOpen(false);
    setTrackSearch('');
  };

  const clearLinkedTrack = () => {
    setEditLinkedPath('');
    setEditLinkedTitle('');
    setEditLinkedArtist('');
  };

  const saveEdit = async () => {
    if (!editing) return;
    setEditSaving(true);
    try {
      const res = await adminFetch(`/api/admin/namayeh/${encodeURIComponent(editing.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle.trim(),
          // Empty string is intentional — the server clears the description when given "".
          description: editDescription.trim(),
          artistDisplayName: editArtistName.trim(),
          // Send the chosen track path; the server re-resolves title/artist from the index.
          linkedTrackPath: editLinkedPath,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'save_failed');
      const item = (data as { item?: NamayehRow }).item;
      setItems((prev) =>
        prev.map((r) =>
          r.id === editing.id
            ? {
                ...r,
                title: item?.title ?? editTitle.trim(),
                description: item?.description ?? editDescription.trim(),
                artistDisplayName: item?.artistDisplayName ?? editArtistName.trim(),
                linkedTrackPath: item?.linkedTrackPath ?? editLinkedPath,
                linkedTrackTitle: item?.linkedTrackTitle ?? editLinkedTitle,
                linkedTrackArtist: item?.linkedTrackArtist ?? editLinkedArtist,
              }
            : r,
        ),
      );
      toast.success('ذخیره شد');
      setEditing(null);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'ذخیره ناموفق بود');
    } finally {
      setEditSaving(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm('این نمایه حذف شود؟ فایل ویدیو هم پاک می‌شود.')) return;
    setDeletingId(id);
    try {
      const res = await adminFetch(`/api/admin/namayeh/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('delete');
      setItems((prev) => prev.filter((i) => i.id !== id));
      toast.success('نمایه حذف شد');
      void loadStats();
    } catch {
      toast.error('حذف ناموفق بود');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl font-sans" dir="rtl">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 p-5">
          <div className="flex items-center gap-2 text-[var(--kh-accent-hover)] mb-2">
            <Clapperboard size={20} />
            <span className="text-xs font-bold">تعداد نمایه</span>
          </div>
          <p className="text-3xl font-black text-white">{stats?.totalCount?.toLocaleString('fa-IR') ?? '—'}</p>
        </div>
        <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 p-5">
          <div className="flex items-center gap-2 text-teal-400 mb-2">
            <Users size={20} />
            <span className="text-xs font-bold">آرتیست‌های فعال</span>
          </div>
          <p className="text-3xl font-black text-white">{stats?.artistCount?.toLocaleString('fa-IR') ?? '—'}</p>
        </div>
        <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 p-5">
          <div className="flex items-center gap-2 text-amber-400 mb-2">
            <HardDrive size={20} />
            <span className="text-xs font-bold">حجم کل</span>
          </div>
          <p className="text-2xl font-black text-white">{stats ? formatBytes(stats.totalBytes) : '—'}</p>
          <p className="text-[10px] text-slate-500 mt-1 font-mono" dir="ltr">
            {stats?.storagePath || 'storage/Namayeh/'}
          </p>
        </div>
      </div>

      <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 overflow-hidden">
        <div className="p-4 border-b border-white/5 flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <Clapperboard size={20} className="text-[var(--kh-accent-hover)]" /> مدیریت نمایه‌ها
          </h2>
          <div className="relative flex-1 min-w-[200px] max-w-md mr-auto">
            <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              className="w-full bg-black/30 border border-white/10 rounded-xl py-2 pr-9 pl-3 text-sm text-white"
              placeholder="جستجو عنوان یا آرتیست…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="admin-stack w-full text-sm">
            <thead>
              <tr className="text-slate-400 text-xs border-b border-white/5">
                <th className="text-right p-3 font-bold">عنوان</th>
                <th className="text-right p-3 font-bold">آرتیست</th>
                <th className="text-right p-3 font-bold">نوحه</th>
                <th className="text-right p-3 font-bold">لایک</th>
                <th className="text-right p-3 font-bold">حجم</th>
                <th className="text-right p-3 font-bold">تاریخ</th>
                <th className="p-3" />
              </tr>
            </thead>
            <tbody>
              {items.map((row) => (
                <tr key={row.id} className="border-b border-white/5 hover:bg-white/[0.02]">
                  <td className="p-3 text-white font-bold max-w-[180px] truncate">{row.title}</td>
                  <td className="p-3 text-slate-300">
                    <span className="block truncate">{row.artistDisplayName}</span>
                    <span className="text-[10px] text-slate-500 font-mono" dir="ltr">
                      {row.artistId}
                    </span>
                  </td>
                  <td className="p-3 text-slate-400 max-w-[140px] truncate">{row.linkedTrackTitle}</td>
                  <td className="p-3 text-teal-300 font-bold tabular-nums whitespace-nowrap">
                    {(row.likeCount ?? 0).toLocaleString('fa-IR')}
                  </td>
                  <td className="p-3 text-slate-300 whitespace-nowrap">{formatBytes(row.fileSizeBytes)}</td>
                  <td className="p-3 text-slate-500 text-xs whitespace-nowrap">{formatFaDate(row.createdAt)}</td>
                  <td className="p-3">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(row)}
                        className="p-2 rounded-lg text-amber-300 hover:bg-amber-500/10"
                        title="ویرایش"
                      >
                        <Edit3 size={16} />
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === row.id}
                        onClick={() => void remove(row.id)}
                        className="p-2 rounded-lg text-red-400 hover:bg-red-500/10 disabled:opacity-40"
                        title="حذف نمایه"
                      >
                        {deletingId === row.id ? (
                          <Loader2 size={16} className="animate-spin" />
                        ) : (
                          <Trash2 size={16} />
                        )}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {loading ? (
          <div className="py-10 flex justify-center">
            <Loader2 className="animate-spin text-[var(--kh-accent-hover)]" size={28} />
          </div>
        ) : null}

        {!loading && items.length === 0 ? (
          <p className="text-center text-slate-500 py-10 text-sm">نمایه‌ای یافت نشد</p>
        ) : null}

        {hasMore && !loading ? (
          <div className="p-4 text-center">
            <button
              type="button"
              onClick={() => void loadList(false)}
              className="px-4 py-2 rounded-xl bg-white/5 text-white text-sm font-bold hover:bg-white/10"
            >
              بارگذاری بیشتر
            </button>
          </div>
        ) : null}
      </div>

      {editing ? (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-4" dir="rtl">
          <div className="w-full max-w-lg rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-widest font-black text-slate-500">ویرایش نمایه</p>
                <p className="text-white font-black truncate max-w-[280px]">{editing.title}</p>
                <p className="text-[10px] text-slate-500 font-mono" dir="ltr">
                  {editing.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="w-10 h-10 rounded-full hover:bg-white/10 text-slate-300 flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block text-xs font-bold text-slate-400">
                عنوان نمایه
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                <div className="flex items-center justify-between">
                  <span>توضیحات</span>
                  {editDescription.trim() ? (
                    <button
                      type="button"
                      onClick={() => setEditDescription('')}
                      className="text-[11px] font-black text-rose-400 hover:text-rose-300 inline-flex items-center gap-1"
                      title="حذف توضیحات"
                    >
                      <X size={12} /> حذف متن
                    </button>
                  ) : null}
                </div>
                <textarea
                  rows={3}
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white resize-y leading-relaxed"
                  placeholder="بدون توضیحات"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                نام نمایشی آرتیست
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white"
                  value={editArtistName}
                  onChange={(e) => setEditArtistName(e.target.value)}
                />
              </label>
              <div className="block text-xs font-bold text-slate-400">
                نوحهٔ مرتبط
                {/* Currently linked track */}
                <div className="mt-1 flex items-center gap-2 bg-black/30 border border-white/10 rounded-xl px-3 py-2">
                  <Music size={16} className="text-[var(--kh-accent-hover)] shrink-0" />
                  <div className="min-w-0 flex-1">
                    {editLinkedTitle ? (
                      <>
                        <p className="text-white text-sm font-bold truncate">{editLinkedTitle}</p>
                        {editLinkedArtist ? (
                          <p className="text-slate-400 text-[11px] truncate">{editLinkedArtist}</p>
                        ) : null}
                      </>
                    ) : (
                      <p className="text-slate-500 text-sm">نوحه‌ای انتخاب نشده</p>
                    )}
                  </div>
                  {editLinkedTitle ? (
                    <button
                      type="button"
                      onClick={clearLinkedTrack}
                      title="حذف نوحهٔ مرتبط"
                      className="shrink-0 w-7 h-7 rounded-lg hover:bg-white/10 text-slate-400 hover:text-rose-400 flex items-center justify-center"
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => { setTrackPickerOpen((v) => !v); setTrackSearch(''); }}
                    className="shrink-0 px-2.5 py-1 rounded-lg bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-[11px] font-black"
                  >
                    {trackPickerOpen ? 'بستن' : (editLinkedTitle ? 'تغییر' : 'انتخاب')}
                  </button>
                </div>

                {/* Searchable picker */}
                {trackPickerOpen ? (
                  <div className="mt-2 rounded-xl border border-white/10 bg-black/20 p-2">
                    <div className="relative">
                      <Search size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
                      <input
                        autoFocus
                        value={trackSearch}
                        onChange={(e) => setTrackSearch(e.target.value)}
                        placeholder="جستجوی نوحه بر اساس عنوان یا مداح…"
                        className="w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg pr-8 pl-2 py-1.5 text-sm text-white"
                      />
                    </div>
                    <div className="mt-2 max-h-60 overflow-y-auto custom-scrollbar flex flex-col gap-1">
                      {trackSearching ? (
                        <p className="text-center text-slate-500 py-6 text-xs">در حال جستجو…</p>
                      ) : trackResults.length === 0 ? (
                        <p className="text-center text-slate-500 py-6 text-xs">نوحه‌ای یافت نشد.</p>
                      ) : (
                        trackResults.map((t) => (
                          <button
                            type="button"
                            key={t.path}
                            onClick={() => pickLinkedTrack(t)}
                            className={`flex items-center gap-2 text-right rounded-lg px-2 py-1.5 transition-colors ${
                              t.path === editLinkedPath ? 'bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)]' : 'hover:bg-white/5 border border-transparent'
                            }`}
                          >
                            <div className="w-9 h-9 rounded-md shrink-0 overflow-hidden bg-[var(--adm-bg-surface-2)] border border-white/10">
                              {t.hasCover ? (
                                <img src={`/api/cover?file=${encodeURIComponent(t.path)}`} alt="" className="w-full h-full object-cover" loading="lazy" />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-slate-600"><Music size={14} /></div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-white text-[13px] font-bold truncate">{t.title || t.name}</p>
                              <p className="text-slate-400 text-[11px] truncate">{t.artist || 'هنرمند نامشخص'}</p>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="p-5 border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => void saveEdit()}
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {editSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                ذخیره
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
