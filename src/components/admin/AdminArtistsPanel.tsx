import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Edit3, ImagePlus, Loader2, Phone, Save, Search, UserMinus, UserPlus, X } from 'lucide-react';
import { toast } from 'sonner';
import { normalizePhone } from '../../shared/phoneNormalize';
import { UserAvatar } from '../../features/khime/components/UserAvatar';
import { AdminCatalogArtistAliases } from './AdminCatalogArtistAliases';

type ArtistRow = {
  accountId: string;
  displayName: string;
  profilePic: string | null;
  role: string;
  isArtist: boolean;
  stageName: string | null;
  contactPhone: string | null;
  followerCount?: number;
  artistVerification: {
    verifiedAt: number;
    verifiedBy: string;
    contactPhone?: string;
    note?: string;
  } | null;
};

type FoundUser = {
  accountId: string;
  displayName: string;
  phone: string;
  isArtist: boolean;
  stageName: string | null;
  profilePic: string | null;
};

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

export function AdminArtistsPanel({ adminFetch }: Props) {
  const [filter] = useState<'all' | 'verified' | 'pending'>('verified');
  const [listQ, setListQ] = useState('');
  const [artists, setArtists] = useState<ArtistRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);

  const [lookupPhone, setLookupPhone] = useState('');
  const [foundUser, setFoundUser] = useState<FoundUser | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [stageName, setStageName] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [editingArtist, setEditingArtist] = useState<ArtistRow | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editStageName, setEditStageName] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState<Set<string>>(new Set());

  const load = useCallback(
    async (reset: boolean) => {
      setLoading(true);
      try {
        const p = reset ? 1 : page;
        const params = new URLSearchParams({
          page: String(p),
          limit: '40',
          filter,
        });
        if (listQ.trim()) params.set('q', listQ.trim());
        const res = await adminFetch(`/api/admin/artists?${params}`);
        if (!res.ok) throw new Error('load_failed');
        const data = await res.json();
        const batch = (data.artists || []) as ArtistRow[];
        setArtists((prev) => (reset ? batch : [...prev, ...batch]));
        setHasMore(!!data.hasMore);
        setPage(data.page || p);
      } catch {
        toast.error('بارگذاری آرتیست‌ها ناموفق بود');
      } finally {
        setLoading(false);
      }
    },
    [adminFetch, filter, listQ, page],
  );

  useEffect(() => {
    setPage(1);
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter]);

  useEffect(() => {
    const t = window.setTimeout(() => void load(true), 320);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listQ]);

  const findUser = async () => {
    const phone = normalizePhone(lookupPhone);
    if (!phone) {
      toast.error('شماره تماس را وارد کنید');
      return;
    }
    setLookupPhone(phone);
    setLookupLoading(true);
    setFoundUser(null);
    try {
      const res = await adminFetch(`/api/admin/artists/find?phone=${encodeURIComponent(phone)}`);
      const data = await res.json();
      if (!res.ok) throw new Error((data as { message?: string }).message || 'find_failed');
      if (!data.found || !data.user) {
        toast.message('کاربری با این شماره یافت نشد');
        return;
      }
      const u = data.user as FoundUser;
      setFoundUser(u);
      setStageName(u.stageName || u.displayName || '');
      toast.success(`«${u.displayName || 'کاربر'}» پیدا شد`);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'جستجو ناموفق بود');
    } finally {
      setLookupLoading(false);
    }
  };

  const verify = async () => {
    const phone = normalizePhone(lookupPhone);
    if (!phone) {
      toast.error('ابتدا شماره را وارد و کاربر را پیدا کنید');
      return;
    }
    setSubmitting(true);
    try {
      const res = await adminFetch('/api/admin/artists/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone,
          stageName: stageName.trim(),
          note: note.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'verify_failed');
      toast.success(`«${(data as { stageName?: string }).stageName || foundUser?.displayName || 'آرتیست'}» تأیید شد`);
      setFoundUser(null);
      setLookupPhone('');
      setStageName('');
      setNote('');
      void load(true);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'تأیید ناموفق بود');
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (a: ArtistRow) => {
    setEditingArtist(a);
    setEditDisplayName(a.displayName || '');
    setEditStageName(a.stageName || '');
    setEditNote(a.artistVerification?.note || '');
  };

  const saveEdit = async () => {
    const a = editingArtist;
    if (!a) return;
    setEditSaving(true);
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(a.accountId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: editDisplayName.trim(),
          stageName: editStageName.trim(),
          note: editNote.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'save_failed');
      toast.success('ذخیره شد');
      setEditingArtist(null);
      void load(true);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'ذخیره ناموفق بود');
    } finally {
      setEditSaving(false);
    }
  };

  const verifyAccount = async (accountId: string, displayName: string, phone?: string | null) => {
    setSubmitting(true);
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactPhone: phone ? normalizePhone(phone) : '',
          stageName: displayName,
        }),
      });
      if (!res.ok) throw new Error('verify_failed');
      toast.success(`«${displayName}» تأیید شد`);
      void load(true);
    } catch {
      toast.error('تأیید ناموفق بود');
    } finally {
      setSubmitting(false);
    }
  };

  const revoke = async (accountId: string, displayName: string) => {
    if (!confirm(`آرتیست بودن «${displayName}» لغو شود؟`)) return;
    try {
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/revoke`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error('revoke_failed');
      toast.success('نقش آرتیست لغو شد');
      void load(true);
    } catch {
      toast.error('لغو ناموفق بود');
    }
  };

  const uploadArtistPhoto = async (accountId: string, file: File) => {
    setUploadingPhoto((s) => new Set([...s, accountId]));
    try {
      const form = new FormData();
      form.append('photo', file);
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(accountId)}/photo`, {
        method: 'POST',
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((data as { error?: string }).error || 'upload_failed');
      toast.success('عکس پروفایل ذخیره شد');
      void load(true);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'آپلود ناموفق بود');
    } finally {
      setUploadingPhoto((s) => { const n = new Set(s); n.delete(accountId); return n; });
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in">
      <div>
        <h1 className="text-2xl font-black text-white">مدیریت آرتیست‌ها</h1>
        <p className="text-sm text-slate-400 mt-1">
          آرتیست‌های تأییدشده را ببینید؛ برای تأیید آرتیست جدید از فرم زیر استفاده کنید.
        </p>
      </div>

      <div className="bg-[#1e293b] rounded-2xl border border-violet-500/20 p-6 shadow-lg">
        <h2 className="text-sm font-black text-violet-300 uppercase tracking-widest mb-4 flex items-center gap-2">
          <BadgeCheck size={18} /> تأیید آرتیست با شماره تماس
        </h2>
        <div className="flex flex-col sm:flex-row gap-3">
          <label className="block flex-1 text-xs text-slate-500">
            شماره تماس
            <div className="relative mt-1">
              <Phone size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                className="w-full bg-[#0f172a] border border-white/10 rounded-xl pr-9 pl-3 py-2.5 text-sm text-white"
                placeholder="09xxxxxxxxx"
                dir="ltr"
                value={lookupPhone}
                onChange={(e) => {
                  setLookupPhone(e.target.value.replace(/[^\d۰-۹٠-٩+\s-]/g, ''));
                  setFoundUser(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void findUser();
                }}
              />
            </div>
          </label>
          <button
            type="button"
            disabled={lookupLoading}
            onClick={() => void findUser()}
            className="sm:self-end inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-sm font-black border border-white/10 disabled:opacity-50"
          >
            {lookupLoading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
            پیدا کردن کاربر
          </button>
        </div>

        {foundUser ? (
          <div className="mt-4 p-4 rounded-xl bg-[#0f172a] border border-teal-500/20 flex flex-wrap items-center gap-4">
            <UserAvatar
              profilePic={foundUser.profilePic}
              className="w-12 h-12"
              roundedClassName="rounded-xl"
              iconClassName="w-[46%] h-[46%]"
            />
            <div className="flex-1 min-w-[140px]">
              <p className="font-bold text-white text-lg">{foundUser.displayName}</p>
              <p className="text-sm text-teal-400 font-mono mt-0.5" dir="ltr">
                {foundUser.phone}
              </p>
              {foundUser.isArtist ? (
                <p className="text-xs text-amber-400 mt-1">این کاربر از قبل آرتیست است</p>
              ) : null}
            </div>
          </div>
        ) : null}

        {foundUser && !foundUser.isArtist ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
            <label className="block text-xs text-slate-500">
              نام هنری (اختیاری)
              <input
                className="mt-1 w-full bg-[#0f172a] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white"
                value={stageName}
                onChange={(e) => setStageName(e.target.value)}
              />
            </label>
            <label className="block text-xs text-slate-500 md:col-span-2">
              یادداشت داخلی
              <textarea
                className="mt-1 w-full bg-[#0f172a] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white min-h-[72px]"
                placeholder="مثلاً: تماس گرفته شد، نمونه کار تأیید شد"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
          </div>
        ) : null}

        {foundUser && !foundUser.isArtist ? (
          <button
            type="button"
            disabled={submitting}
            onClick={() => void verify()}
            className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-black disabled:opacity-50"
          >
            {submitting ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
            تأیید «{foundUser.displayName}» به‌عنوان آرتیست
          </button>
        ) : null}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={listQ}
            onChange={(e) => setListQ(e.target.value)}
            placeholder="جستجو: نام، شماره…"
            className="w-full bg-[#0f172a] border border-white/10 rounded-xl py-2 pr-9 pl-8 text-sm text-white"
          />
          {listQ ? (
            <button
              type="button"
              onClick={() => setListQ('')}
              className="absolute left-2 top-1/2 -translate-y-1/2 p-1 text-slate-500"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {loading && artists.length === 0 ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="animate-spin text-violet-400" size={32} />
        </div>
      ) : artists.length === 0 ? (
        <p className="text-center text-slate-500 py-12 text-sm">موردی یافت نشد.</p>
      ) : (
        <div className="grid gap-3">
          {artists.map((a) => (
            <div
              key={a.accountId}
              className="flex flex-wrap items-center gap-4 p-4 rounded-2xl bg-[#1e293b] border border-white/5"
            >
              <UserAvatar
                profilePic={a.profilePic}
                className="w-12 h-12"
                roundedClassName="rounded-xl"
                iconClassName="w-[46%] h-[46%]"
              />
              <div className="flex-1 min-w-[140px]">
                <p className="font-bold text-white flex items-center gap-1.5">
                  {a.stageName || a.displayName}
                  {a.isArtist ? (
                    <span className="text-[10px] font-black text-teal-300 bg-teal-500/15 px-1.5 py-0.5 rounded-md">
                      تأییدشده
                    </span>
                  ) : (
                    <span className="text-[10px] font-black text-slate-400 bg-white/5 px-1.5 py-0.5 rounded-md">
                      غیررسمی
                    </span>
                  )}
                </p>
                <p className="text-[10px] text-slate-500 font-mono mt-0.5" dir="ltr">
                  @{a.accountId}
                </p>
                {typeof a.followerCount === 'number' ? (
                  <p className="text-[10px] text-slate-400 mt-1">
                    {a.followerCount.toLocaleString('fa-IR')} دنبال‌کننده
                  </p>
                ) : null}
                {a.contactPhone ? (
                  <p className="text-xs text-teal-400 mt-1 font-mono" dir="ltr">
                    {a.contactPhone}
                  </p>
                ) : null}
                {a.artistVerification?.verifiedAt ? (
                  <p className="text-[10px] text-slate-600 mt-1">
                    وریفای · {new Date(a.artistVerification.verifiedAt).toLocaleDateString('fa-IR')}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => openEdit(a)}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-bold text-amber-200 bg-amber-500/10 border border-amber-500/20"
                >
                  <Edit3 size={14} /> ویرایش
                </button>
                <label
                  className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-bold cursor-pointer ${
                    uploadingPhoto.has(a.accountId)
                      ? 'text-slate-400 bg-white/5 opacity-50'
                      : 'text-blue-300 bg-blue-500/10 border border-blue-500/20 hover:bg-blue-500/20'
                  }`}
                  title="آپلود عکس پروفایل"
                >
                  {uploadingPhoto.has(a.accountId) ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <ImagePlus size={14} />
                  )}
                  عکس
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploadingPhoto.has(a.accountId)}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void uploadArtistPhoto(a.accountId, file);
                      e.target.value = '';
                    }}
                  />
                </label>
                {a.isArtist ? (
                  <button
                    type="button"
                    onClick={() => void revoke(a.accountId, a.stageName || a.displayName)}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-bold text-red-300 bg-red-500/10 border border-red-500/20"
                  >
                    <UserMinus size={14} /> لغو وریفای
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      void verifyAccount(a.accountId, a.stageName || a.displayName, a.contactPhone)
                    }
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-bold text-violet-300 bg-violet-500/10 border border-violet-500/20 disabled:opacity-50"
                  >
                    <UserPlus size={14} /> تأیید آرتیست
                  </button>
                )}
              </div>
            </div>
          ))}
          {hasMore ? (
            <button
              type="button"
              onClick={() => void load(false)}
              className="w-full py-3 rounded-xl text-sm font-bold text-violet-300 bg-violet-500/10 border border-violet-500/20"
            >
              بارگذاری بیشتر
            </button>
          ) : null}
        </div>
      )}

      <AdminCatalogArtistAliases adminFetch={adminFetch} />

      {editingArtist ? (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 p-4" dir="rtl">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0b1220] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[10px] uppercase tracking-widest font-black text-slate-500">ویرایش کاربر</p>
                <p className="text-white font-black">{editingArtist.displayName}</p>
                <p className="text-[10px] text-slate-500 font-mono" dir="ltr">
                  @{editingArtist.accountId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingArtist(null)}
                className="w-10 h-10 rounded-full hover:bg-white/10 text-slate-300 flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block text-xs font-bold text-slate-400">
                نام نمایشی
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white"
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                نام هنری (استیج)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white"
                  value={editStageName}
                  onChange={(e) => setEditStageName(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                یادداشت داخلی
                <textarea
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white min-h-[72px]"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                />
              </label>
            </div>
            <div className="p-5 border-t border-white/10 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingArtist(null)}
                className="px-4 py-2 rounded-xl bg-white/5 text-slate-200 text-xs font-black"
              >
                انصراف
              </button>
              <button
                type="button"
                disabled={editSaving}
                onClick={() => void saveEdit()}
                className="px-4 py-2 rounded-xl bg-teal-600 text-white text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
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
