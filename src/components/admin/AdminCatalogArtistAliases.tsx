import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, Pencil, Save, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';

type Row = {
  name: string;
  displayName: string;
  trackCount: number;
  aliasKey: string;
  image?: string | null;
  coverUrl?: string | null;
};

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

export function AdminCatalogArtistAliases({ adminFetch }: Props) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyName, setBusyName] = useState<string | null>(null);
  const [uploadingCover, setUploadingCover] = useState<string | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const pendingCoverArtist = useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      const [listRes, curRes] = await Promise.all([
        adminFetch(`/api/admin/home-explore/catalog-artists?${params}`),
        adminFetch('/api/admin/home-explore/curation'),
      ]);
      if (!listRes.ok || !curRes.ok) throw new Error('load_failed');
      const listData = await listRes.json();
      const curData = await curRes.json();
      setRows(listData.artists || []);
      setAliases(curData.curation?.catalogArtistAliases || {});
    } catch {
      toast.error('بارگذاری نام هنرمندان ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, q]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(), 280);
    return () => window.clearTimeout(t);
  }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      const curRes = await adminFetch('/api/admin/home-explore/curation');
      const curData = await curRes.json();
      const curation = curData.curation || {};
      const res = await adminFetch('/api/admin/home-explore/curation', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          featuredArtists: curation.featuredArtists || [],
          newReleases: [],
          catalogArtistAliases: aliases,
        }),
      });
      if (!res.ok) throw new Error('save_failed');
      toast.success('نام‌های نمایشی ذخیره شد');
    } catch {
      toast.error('ذخیره ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const renameArtist = async (from: string) => {
    const to = window.prompt(`نام جدید برای «${from}» — اگر شبیه نام دیگری باشد نواها ادغام می‌شوند:`, from);
    if (!to || !to.trim() || to.trim() === from) return;
    setBusyName(from);
    try {
      const res = await adminFetch('/api/admin/catalog-artists/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: to.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'rename_failed');
      toast.success(`«${from}» به «${to.trim()}» تغییر کرد (${(data as { trackCount?: number }).trackCount || 0} نوا)`);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'تغییر نام ناموفق بود');
    } finally {
      setBusyName(null);
    }
  };

  const uploadCover = async (file: File, artistName: string) => {
    setUploadingCover(artistName);
    try {
      const fd = new FormData();
      fd.append('cover', file);
      fd.append('artistName', artistName);
      const res = await adminFetch('/api/admin/catalog-artist-cover', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'upload_failed');
      const url = (data as { coverUrl?: string }).coverUrl;
      setRows((prev) => prev.map((r) => r.name === artistName ? { ...r, coverUrl: url ?? r.coverUrl } : r));
      toast.success('کاور هنرمند به‌روز شد');
    } catch {
      toast.error('آپلود کاور ناموفق بود');
    } finally {
      setUploadingCover(null);
      if (coverInputRef.current) coverInputRef.current.value = '';
    }
  };

  const deleteArtist = async (name: string, trackCount: number) => {
    if (
      !window.confirm(
        `حذف هنرمند «${name}»؟\n${trackCount.toLocaleString('fa-IR')} نوا به «نامشخص» منتقل می‌شود.`,
      )
    ) {
      return;
    }
    setBusyName(name);
    try {
      const res = await adminFetch('/api/admin/catalog-artists/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'delete_failed');
      toast.success(`هنرمند «${name}» حذف شد`);
      await load();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'حذف ناموفق بود');
    } finally {
      setBusyName(null);
    }
  };

  return (
    <section className="mt-8 pt-6 border-t border-white/10 space-y-4" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-black text-white">هنرمندان بدون حساب تأییدشده</h3>
          <p className="text-xs text-slate-400 mt-1">
            تغییر نام نمایشی، تغییر نام کاتالوگ (با ادغام نام‌های مشابه) یا حذف هنرمند از کاتالوگ.
          </p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 text-white text-sm font-bold disabled:opacity-50"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          ذخیره نام‌های نمایشی
        </button>
      </div>
      <div className="relative max-w-md">
        <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="جستجو…"
          className="w-full bg-[#0f172a] border border-slate-700 rounded-xl pr-10 pl-3 py-2 text-sm text-white"
        />
      </div>
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="animate-spin text-violet-400" size={28} />
        </div>
      ) : (
        <ul className="space-y-2 max-h-[min(50vh,24rem)] overflow-y-auto custom-scrollbar">
          {rows.map((row) => (
            <li
              key={row.aliasKey}
              className="flex flex-col gap-2 p-3 rounded-xl bg-[#1e293b] border border-white/5"
            >
              <div className="flex flex-wrap items-center gap-2">
                {/* Cover thumbnail */}
                <div className="w-10 h-10 rounded-lg overflow-hidden bg-white/5 shrink-0 flex items-center justify-center">
                  <img
                    src={row.coverUrl || row.image || '/khime.png'}
                    alt=""
                    className="w-full h-full object-cover"
                    onError={(e) => { e.currentTarget.src = '/khime.png'; }}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-bold text-white truncate">{row.name}</p>
                  <p className="text-[10px] text-slate-500">{row.trackCount.toLocaleString('fa-IR')} نوا</p>
                </div>
                <label
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    uploadingCover === row.name
                      ? 'text-slate-400 bg-white/5 opacity-50'
                      : 'text-blue-300 bg-blue-500/10 border border-blue-500/20 hover:bg-blue-500/20'
                  }`}
                  title="آپلود کاور"
                >
                  {uploadingCover === row.name ? <Loader2 size={12} className="animate-spin" /> : <ImagePlus size={12} />}
                  کاور
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploadingCover !== null}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadCover(file, row.name);
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={busyName === row.name}
                  onClick={() => void renameArtist(row.name)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-bold text-teal-200"
                >
                  <Pencil size={12} />
                  تغییر نام
                </button>
                <button
                  type="button"
                  disabled={busyName === row.name}
                  onClick={() => void deleteArtist(row.name, row.trackCount)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-xs font-bold text-red-300"
                >
                  <Trash2 size={12} />
                  حذف
                </button>
              </div>
              <input
                className="w-full bg-[#0f172a] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
                placeholder="نام نمایشی در اپ (بدون تغییر فایل‌ها)"
                value={aliases[row.aliasKey] ?? ''}
                onChange={(e) =>
                  setAliases((prev) => {
                    const next = { ...prev };
                    const v = e.target.value.trim();
                    if (!v) delete next[row.aliasKey];
                    else next[row.aliasKey] = v;
                    return next;
                  })
                }
              />
            </li>
          ))}
          {rows.length === 0 ? (
            <li className="text-center text-sm text-slate-500 py-8">موردی یافت نشد</li>
          ) : null}
        </ul>
      )}
    </section>
  );
}
