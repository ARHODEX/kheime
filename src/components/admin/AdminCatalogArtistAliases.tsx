import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, Pencil, Save, Search, Trash2, X } from 'lucide-react';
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
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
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

  const renameArtist = (from: string) => {
    setRenameTarget(from);
    setRenameDraft(from);
  };

  const submitRenameArtist = async (e: React.FormEvent) => {
    e.preventDefault();
    const from = renameTarget;
    const to = renameDraft.trim();
    if (!from || !to || to === from) {
      setRenameTarget(null);
      return;
    }
    setBusyName(from);
    try {
      const res = await adminFetch('/api/admin/catalog-artists/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'rename_failed');
      toast.success(`«${from}» به «${to}» تغییر کرد (${(data as { trackCount?: number }).trackCount || 0} نوا)`);
      setRenameTarget(null);
      await load();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'تغییر نام ناموفق بود');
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
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] text-sm font-bold disabled:opacity-50"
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
          className="w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl pr-10 pl-3 py-2 text-sm text-[var(--kh-accent-ink)]"
        />
      </div>
      {loading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="animate-spin text-[var(--kh-accent-hover)]" size={28} />
        </div>
      ) : (
        <ul className="space-y-2 max-h-[min(50vh,24rem)] overflow-y-auto custom-scrollbar">
          {rows.map((row) => (
            <li
              key={row.aliasKey}
              className="flex flex-col gap-2 p-3 rounded-xl bg-[var(--kh-bg-elevated)] border border-white/5"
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
                      : 'text-[var(--kh-accent-hover)] bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] hover:bg-[var(--kh-accent-soft)]'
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
                className="w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-lg px-3 py-2 text-sm text-white"
                placeholder="نام معادل / نمایشی فارسی در اپ (مثلاً اتصال نام انگلیسی به معادل فارسی)"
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

      {renameTarget ? (
        <div
          className="fixed inset-0 z-[520] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          dir="rtl"
          onClick={() => !busyName && setRenameTarget(null)}
        >
          <form
            onSubmit={(e) => void submitRenameArtist(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/10 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
              <h3 className="text-sm sm:text-base font-black text-white">تغییر نام هنرمند</h3>
              <button
                type="button"
                disabled={Boolean(busyName)}
                onClick={() => setRenameTarget(null)}
                className="w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white"
                aria-label="بستن"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-300 leading-6">
                نام جدید برای <strong className="text-white">«{renameTarget}»</strong> را وارد کنید. اگر شبیه نام دیگری باشد، نواها ادغام می‌شوند.
              </p>
              <input
                type="text"
                autoFocus
                required
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                className="w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl px-3.5 py-2.5 text-sm text-white outline-none focus:border-teal-400"
                placeholder="نام جدید هنرمند"
              />
            </div>
            <div className="px-5 py-3.5 border-t border-white/10 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(busyName)}
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 min-h-[40px]"
              >
                انصراف
              </button>
              <button
                type="submit"
                disabled={Boolean(busyName) || !renameDraft.trim() || renameDraft.trim() === renameTarget}
                className="px-5 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] disabled:opacity-40 text-black text-xs font-black min-h-[40px] inline-flex items-center gap-1.5"
              >
                {busyName ? <Loader2 size={14} className="animate-spin" /> : null}
                ذخیره تغییر نام
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </section>
  );
}
