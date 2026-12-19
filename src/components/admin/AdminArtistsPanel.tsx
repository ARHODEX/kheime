import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  ChevronLeft,
  Disc3,
  Edit3,
  Film,
  Headphones,
  ImagePlus,
  Loader2,
  Music2,
  Phone,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { normalizePhone } from '../../shared/phoneNormalize';
import { UserAvatar } from '../../features/khime/components/UserAvatar';
import { AdminArtistDetailView } from './AdminArtistDetailView';
import AdminManagersTab from './AdminManagersTab';

type ArtistFilter = 'verified' | 'official' | 'auto' | 'pending';

type ArtistRow = {
  accountId: string;
  displayName: string;
  profilePic: string | null;
  role: string;
  isArtist: boolean;
  autoCreated?: boolean;
  stageName: string | null;
  contactPhone: string | null;
  followerCount?: number;
  trackCount?: number;
  totalPlays?: number;
  namayehCount?: number;
  aliases?: string[];
  artistVerification: {
    verifiedAt: number;
    verifiedBy: string;
    contactPhone?: string;
    note?: string;
  } | null;
};

type ArtistCounts = {
  totalArtists: number;
  officialVerified: number;
  autoCreated: number;
};

type FoundUser = {
  accountId: string;
  displayName: string;
  phone: string;
  isArtist: boolean;
  stageName: string | null;
  profilePic: string | null;
};

type ManagerSummary = {
  username: string;
  displayName: string;
  artistUsername: string;
};

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  isOwner?: boolean;
  initialSubTab?: 'artists' | 'managers';
  onSubTabChange?: (sub: 'artists' | 'managers') => void;
};

function fmtNum(n?: number): string {
  return Number(n || 0).toLocaleString('fa-IR');
}

export function AdminArtistsPanel({
  adminFetch,
  isOwner = true,
  initialSubTab = 'artists',
  onSubTabChange,
}: Props) {
  const [subTab, setSubTab] = useState<'artists' | 'managers'>(initialSubTab);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [preselectArtistForManager, setPreselectArtistForManager] = useState<{
    accountId: string;
    displayName: string;
    verified: boolean;
  } | null>(null);
  const [managersByArtist, setManagersByArtist] = useState<Record<string, ManagerSummary>>({});
  const [filter, setFilter] = useState<ArtistFilter>('verified');
  const [listQ, setListQ] = useState('');
  const [artists, setArtists] = useState<ArtistRow[]>([]);
  const [counts, setCounts] = useState<ArtistCounts>({
    totalArtists: 0,
    officialVerified: 0,
    autoCreated: 0,
  });
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [syncingCatalog, setSyncingCatalog] = useState(false);

  // Verify-by-phone box
  const [showPhoneVerify, setShowPhoneVerify] = useState(false);
  const [lookupPhone, setLookupPhone] = useState('');
  const [foundUser, setFoundUser] = useState<FoundUser | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [stageName, setStageName] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Quick edit modal
  const [editingArtist, setEditingArtist] = useState<ArtistRow | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editStageName, setEditStageName] = useState('');
  const [editAliases, setEditAliases] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const switchSubTab = (next: 'artists' | 'managers') => {
    setSubTab(next);
    setSelectedAccountId(null);
    onSubTabChange?.(next);
  };

  const loadManagersMap = useCallback(async () => {
    if (!isOwner) return;
    try {
      const r = await adminFetch('/api/admin/managers');
      if (!r.ok) return;
      const d = await r.json().catch(() => ({}));
      const map: Record<string, ManagerSummary> = {};
      for (const m of (d.managers || []) as ManagerSummary[]) {
        if (m.artistUsername) map[String(m.artistUsername).toLowerCase()] = m;
      }
      setManagersByArtist(map);
    } catch {
      /* ignore */
    }
  }, [adminFetch, isOwner]);

  useEffect(() => {
    void loadManagersMap();
  }, [loadManagersMap]);

  const load = useCallback(
    async (reset: boolean) => {
      setLoading(true);
      try {
        const p = reset ? 1 : page;
        const params = new URLSearchParams({
          page: String(p),
          limit: '60',
          filter,
        });
        if (listQ.trim()) params.set('q', listQ.trim());
        const res = await adminFetch(`/api/admin/artists?${params}`);
        if (!res.ok) throw new Error('load_failed');
        const data = await res.json();
        const batch = (data.artists || []) as ArtistRow[];
        setArtists((prev) => (reset ? batch : [...prev, ...batch]));
        if (data.counts) {
          setCounts({
            totalArtists: Number(data.counts.totalArtists || 0),
            officialVerified: Number(data.counts.officialVerified || 0),
            autoCreated: Number(data.counts.autoCreated || 0),
          });
        }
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
    const t = window.setTimeout(() => void load(true), 280);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listQ]);

  const syncFromCatalog = async () => {
    setSyncingCatalog(true);
    try {
      const res = await adminFetch('/api/admin/artists/sync-catalog', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        message?: string;
        createdArtists?: number;
        createdCount?: number;
        linkedTracks?: number;
        linkedCount?: number;
      };
      if (!res.ok) {
        const errMsg =
          data.message ||
          (data.error && data.error !== 'sync_failed'
            ? data.error
            : 'خطا در همگام‌سازی خودکار آرتیست‌ها از کاتالوگ');
        throw new Error(errMsg);
      }
      const created = Number(data.createdArtists ?? data.createdCount ?? 0);
      const linked = Number(data.linkedTracks ?? data.linkedCount ?? 0);
      toast.success(
        `همگام‌سازی کامل شد · ${fmtNum(created)} آرتیست جدید ساخته شد و ${fmtNum(linked)} نوا متصل گردید`,
      );
      void load(true);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'همگام‌سازی ناموفق بود';
      toast.error(msg === 'sync_failed' ? 'خطا در همگام‌سازی خودکار آرتیست‌ها از کاتالوگ' : msg);
    } finally {
      setSyncingCatalog(false);
    }
  };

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
      setShowPhoneVerify(false);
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
    setEditAliases((a.aliases || []).join('، '));
    setEditNote(a.artistVerification?.note || '');
  };

  const saveEdit = async () => {
    const a = editingArtist;
    if (!a) return;
    setEditSaving(true);
    try {
      const aliases = editAliases
        .split(/[،,\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await adminFetch(`/api/admin/artists/${encodeURIComponent(a.accountId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: editDisplayName.trim(),
          stageName: editStageName.trim(),
          aliases,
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
      toast.success(`«${displayName}» به‌صورت رسمی تأیید شد`);
      void load(true);
    } catch {
      toast.error('تأیید ناموفق بود');
    } finally {
      setSubmitting(false);
    }
  };

  const revoke = async (accountId: string, displayName: string) => {
    if (!confirm(`نقش آرتیست «${displayName}» لغو شود؟`)) return;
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
      setUploadingPhoto((s) => {
        const n = new Set(s);
        n.delete(accountId);
        return n;
      });
    }
  };

  const allArtistOptions = useMemo(
    () =>
      artists
        .filter((a) => a.isArtist)
        .map((a) => ({
          accountId: a.accountId,
          displayName: a.displayName,
          stageName: a.stageName,
          trackCount: a.trackCount,
        })),
    [artists],
  );

  if (selectedAccountId && subTab === 'artists') {
    return (
      <AdminArtistDetailView
        accountId={selectedAccountId}
        adminFetch={adminFetch}
        allArtists={allArtistOptions}
        onBack={() => {
          setSelectedAccountId(null);
          void load(true);
          void loadManagersMap();
        }}
        onChanged={() => {
          void load(true);
          void loadManagersMap();
        }}
      />
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in" dir="rtl">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-white">مدیریت آرتیست‌ها، مداحان و مدیران برنامه</h1>
          <p className="text-sm text-slate-400 mt-1">
            پروفایل رسمی مداحان، همگام‌سازی خودکار نواها و مدیریت دسترسی مدیران برنامه هر آرتیست در یک بخش یکپارچه.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isOwner ? (
            <div className="inline-flex items-center rounded-xl bg-[var(--kh-bg-canvas)] border border-white/10 p-1">
              <button
                type="button"
                onClick={() => switchSubTab('artists')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-colors inline-flex items-center gap-1.5 ${
                  subTab === 'artists' ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-400 hover:text-white'
                }`}
              >
                <BadgeCheck size={14} />
                آرتیست‌ها و مداحان
              </button>
              <button
                type="button"
                onClick={() => switchSubTab('managers')}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition-colors inline-flex items-center gap-1.5 ${
                  subTab === 'managers' ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-400 hover:text-white'
                }`}
              >
                <ShieldCheck size={14} />
                مدیران برنامه
                {Object.keys(managersByArtist).length > 0 ? (
                  <span className="tabular-nums opacity-85">({fmtNum(Object.keys(managersByArtist).length)})</span>
                ) : null}
              </button>
            </div>
          ) : null}

          {subTab === 'artists' ? (
            <>
              <button
                type="button"
                disabled={syncingCatalog}
                onClick={() => void syncFromCatalog()}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black transition-colors disabled:opacity-50"
                title="تمام نواهای کاتالوگ را اسکن می‌کند، القاب مثل حاج/کربلایی را یکپارچه کرده و پروفایل‌های جاافتاده را می‌سازد"
              >
                {syncingCatalog ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                همگام‌سازی هوشمند آرتیست‌ها از نواها
              </button>

              <button
                type="button"
                onClick={() => setShowPhoneVerify((v) => !v)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black border transition-colors ${
                  showPhoneVerify
                    ? 'bg-[var(--kh-accent-soft)] text-[var(--kh-accent-hover)] border-[var(--kh-border-accent)]'
                    : 'bg-white/5 hover:bg-white/10 text-slate-200 border-white/10'
                }`}
              >
                <BadgeCheck size={15} />
                تأیید با شماره تماس
              </button>

              <button
                type="button"
                onClick={() => void load(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-bold border border-white/10"
                title="بازخوانی"
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
              </button>
            </>
          ) : null}
        </div>
      </div>

      {subTab === 'managers' && isOwner ? (
        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/[0.06] p-5">
          <AdminManagersTab
            adminFetch={adminFetch}
            preselectArtist={preselectArtistForManager}
            onClearPreselect={() => setPreselectArtistForManager(null)}
            onChanged={() => {
              void loadManagersMap();
              void load(true);
            }}
            onOpenArtist={(artistId) => {
              switchSubTab('artists');
              setSelectedAccountId(artistId);
            }}
          />
        </div>
      ) : (
        <>

      {/* Overview KPI Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/[0.06] px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-400">کل آرتیست‌های فعال</p>
            <p className="text-2xl font-black text-white tabular-nums mt-1">{fmtNum(counts.totalArtists)}</p>
          </div>
          <Users size={22} className="text-teal-400/80" />
        </div>
        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/[0.06] px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-400">تأیید رسمی ادمین</p>
            <p className="text-2xl font-black text-emerald-300 tabular-nums mt-1">{fmtNum(counts.officialVerified)}</p>
          </div>
          <BadgeCheck size={22} className="text-emerald-400/80" />
        </div>
        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/[0.06] px-5 py-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-400">ساخته‌شده هوشمند از کاتالوگ</p>
            <p className="text-2xl font-black text-sky-300 tabular-nums mt-1">{fmtNum(counts.autoCreated)}</p>
          </div>
          <Disc3 size={22} className="text-sky-400/80" />
        </div>
      </div>

      {/* Optional Phone Verification Form */}
      {showPhoneVerify ? (
        <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-[var(--kh-border-accent)] p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-black text-[var(--kh-accent-hover)] flex items-center gap-2">
              <BadgeCheck size={17} /> تأیید آرتیست با شماره تماس
            </h2>
            <button
              type="button"
              onClick={() => setShowPhoneVerify(false)}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
            >
              <X size={16} />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <label className="block flex-1 text-xs text-slate-400">
              شماره تماس کاربر
              <div className="relative mt-1">
                <Phone size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
                <input
                  className="w-full bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl pr-9 pl-3 py-2.5 text-sm text-white"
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
            <div className="mt-4 p-4 rounded-xl bg-[var(--adm-bg-surface)] border border-[var(--kh-border-accent)] flex flex-wrap items-center gap-4">
              <UserAvatar
                profilePic={foundUser.profilePic}
                className="w-12 h-12"
                roundedClassName="rounded-xl"
                iconClassName="w-[46%] h-[46%]"
              />
              <div className="flex-1 min-w-[140px]">
                <p className="font-bold text-white text-base">{foundUser.displayName}</p>
                <p className="text-xs text-teal-400 font-mono mt-0.5" dir="ltr">
                  {foundUser.phone}
                </p>
                {foundUser.isArtist ? (
                  <p className="text-xs text-amber-400 mt-1">این کاربر از قبل آرتیست است</p>
                ) : null}
              </div>
            </div>
          ) : null}

          {foundUser && !foundUser.isArtist ? (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                <label className="block text-xs text-slate-400">
                  نام هنری (اختیاری)
                  <input
                    className="mt-1 w-full bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white"
                    value={stageName}
                    onChange={(e) => setStageName(e.target.value)}
                  />
                </label>
                <label className="block text-xs text-slate-400 md:col-span-2">
                  یادداشت داخلی
                  <textarea
                    className="mt-1 w-full bg-[var(--adm-bg-surface)] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-white min-h-[68px]"
                    placeholder="مثلاً: تماس گرفته شد، نمونه کار تأیید شد"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void verify()}
                className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-sm font-black disabled:opacity-50"
              >
                {submitting ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
                تأیید «{foundUser.displayName}» به‌عنوان آرتیست
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {/* Filter Tabs & Search */}
      <div className="flex flex-col md:flex-row gap-3 md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-1.5 bg-[var(--kh-bg-canvas)] p-1 rounded-xl border border-white/[0.06] w-fit">
          {(
            [
              { id: 'verified', label: 'همه آرتیست‌ها', count: counts.totalArtists },
              { id: 'official', label: 'تأیید رسمی', count: counts.officialVerified },
              { id: 'auto', label: 'خودکار از کاتالوگ', count: counts.autoCreated },
              { id: 'pending', label: 'سایر کاربران', count: null },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ${
                  active ? 'bg-[var(--kh-accent)] text-[var(--kh-accent-ink)]' : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== null ? (
                  <span className={`tabular-nums text-[11px] ${active ? 'text-white/90' : 'text-slate-500'}`}>
                    ({fmtNum(tab.count)})
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="relative flex-1 max-w-md">
          <Search size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={listQ}
            onChange={(e) => setListQ(e.target.value)}
            placeholder="جستجو: نام، نام هنری، القاب یا شماره…"
            className="w-full bg-[var(--kh-bg-canvas)] border border-white/10 rounded-xl py-2.5 pr-9 pl-8 text-sm text-white placeholder:text-slate-500"
          />
          {listQ ? (
            <button
              type="button"
              onClick={() => setListQ('')}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Artists List */}
      {loading && artists.length === 0 ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="animate-spin text-teal-400" size={32} />
        </div>
      ) : artists.length === 0 ? (
        <div className="rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] border border-white/[0.06] py-14 text-center space-y-3">
          <p className="text-slate-400 text-sm">آرتیستی با این فیلتر یافت نشد.</p>
          {filter !== 'pending' ? (
            <button
              type="button"
              disabled={syncingCatalog}
              onClick={() => void syncFromCatalog()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-600/20 text-teal-300 border border-[var(--kh-border-accent)] text-xs font-bold hover:bg-teal-600/30"
            >
              <Sparkles size={14} />
              ساخت خودکار آرتیست‌ها از نواهای کاتالوگ
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-3">
          {artists.map((a) => {
            const title = a.stageName || a.displayName;
            const extraAliases = (a.aliases || []).filter((al) => al !== title);
            const assignedManager = managersByArtist[a.accountId.toLowerCase()];
            return (
              <div
                key={a.accountId}
                onClick={() => setSelectedAccountId(a.accountId)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedAccountId(a.accountId);
                  }
                }}
                className="group flex flex-col md:flex-row md:items-center gap-4 p-4 rounded-[var(--kh-radius-lg)] bg-[var(--kh-bg-elevated)] hover:bg-[var(--adm-bg-surface)] border border-white/[0.06] hover:border-[var(--kh-border-accent)] transition-all cursor-pointer text-right"
              >
                <div className="flex items-center gap-3.5 flex-1 min-w-0">
                  <UserAvatar
                    profilePic={a.profilePic}
                    className="w-13 h-13 shrink-0"
                    roundedClassName="rounded-xl"
                    iconClassName="w-[46%] h-[46%]"
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-black text-white text-base truncate group-hover:text-teal-300 transition-colors">
                        {title}
                      </p>
                      {a.artistVerification ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300">
                          <BadgeCheck size={13} />
                          تأیید رسمی
                        </span>
                      ) : a.isArtist ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-300">
                          <Sparkles size={12} />
                          خودکار از کاتالوگ
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-slate-400">کاربر عادی</span>
                      )}
                      {assignedManager ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--kh-accent-hover)]">
                          <ShieldCheck size={12} />
                          مدیر: {assignedManager.displayName}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 mt-1">
                      <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                        @{a.accountId}
                      </span>
                      {a.contactPhone ? (
                        <span className="font-mono text-[11px] text-teal-400" dir="ltr">
                          {a.contactPhone}
                        </span>
                      ) : null}
                      {extraAliases.length > 0 ? (
                        <span className="text-[11px] text-slate-400 truncate max-w-md">
                          معادل‌ها: {extraAliases.slice(0, 3).join('، ')}
                          {extraAliases.length > 3 ? ` +${fmtNum(extraAliases.length - 3)}` : ''}
                        </span>
                      ) : null}
                    </div>

                    {/* Real Unboxed Stats Row */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2.5 text-xs text-slate-300 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Music2 size={13} className="text-teal-400" />
                        <strong className="font-bold text-white">{fmtNum(a.trackCount)}</strong>
                        <span className="text-slate-400">نوا</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Headphones size={13} className="text-sky-400" />
                        <strong className="font-bold text-white">{fmtNum(a.totalPlays)}</strong>
                        <span className="text-slate-400">پخش</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Users size={13} className="text-[var(--kh-accent-hover)]" />
                        <strong className="font-bold text-white">{fmtNum(a.followerCount)}</strong>
                        <span className="text-slate-400">دنبال‌کننده</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Film size={13} className="text-amber-400" />
                        <strong className="font-bold text-white">{fmtNum(a.namayehCount)}</strong>
                        <span className="text-slate-400">نمایه</span>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Inline Actions */}
                <div
                  className="flex flex-wrap items-center gap-2 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedAccountId(a.accountId)}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-black text-teal-200 bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] hover:bg-teal-500/25 transition-colors"
                  >
                    صفحه و آمار
                    <ChevronLeft size={14} />
                  </button>

                  <button
                    type="button"
                    onClick={() => openEdit(a)}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold text-amber-200 bg-amber-500/10 border border-amber-500/20 hover:bg-amber-500/20"
                  >
                    <Edit3 size={13} />
                    ویرایش
                  </button>

                  <label
                    className={`inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                      uploadingPhoto.has(a.accountId)
                        ? 'text-slate-400 bg-white/5 opacity-50'
                        : 'text-[var(--kh-accent-hover)] bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] hover:bg-[var(--kh-accent-soft)]'
                    }`}
                    title="آپلود عکس پروفایل"
                  >
                    {uploadingPhoto.has(a.accountId) ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <ImagePlus size={13} />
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

                  {isOwner && a.isArtist && Boolean(a.artistVerification) && !assignedManager ? (
                    <button
                      type="button"
                      onClick={() => {
                        setPreselectArtistForManager({
                          accountId: a.accountId,
                          displayName: title,
                          verified: true,
                        });
                        switchSubTab('managers');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold text-[var(--kh-accent-hover)] bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] hover:bg-[var(--kh-accent-soft)]"
                    >
                      <ShieldCheck size={13} /> مدیر
                    </button>
                  ) : null}

                  {!a.artistVerification ? (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void verifyAccount(a.accountId, title, a.contactPhone)}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      <UserPlus size={13} /> تأیید رسمی
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void revoke(a.accountId, title)}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-bold text-red-300 bg-red-500/10 border border-red-500/20 hover:bg-red-500/20"
                    >
                      <UserMinus size={13} /> لغو
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {hasMore ? (
            <button
              type="button"
              onClick={() => void load(false)}
              className="w-full py-3 rounded-xl text-sm font-bold text-teal-300 bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] hover:bg-[var(--kh-accent-soft)]"
            >
              بارگذاری بیشتر
            </button>
          ) : null}
        </div>
      )}

      {/* Quick Edit Modal */}
      {editingArtist ? (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/75 p-4" dir="rtl">
          <div className="w-full max-w-lg rounded-[var(--kh-radius-lg)] border border-white/10 bg-[var(--kh-bg-canvas)] shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <p className="text-[11px] font-black text-slate-400">ویرایش اطلاعات آرتیست</p>
                <p className="text-white font-black mt-0.5">{editingArtist.stageName || editingArtist.displayName}</p>
                <p className="text-[11px] text-slate-500 font-mono" dir="ltr">
                  @{editingArtist.accountId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingArtist(null)}
                className="w-9 h-9 rounded-full hover:bg-white/10 text-slate-300 flex items-center justify-center"
              >
                <X size={18} />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <label className="block text-xs font-bold text-slate-400">
                نام نمایشی
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={editDisplayName}
                  onChange={(e) => setEditDisplayName(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                نام هنری رسمی (استیج)
                <input
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm"
                  value={editStageName}
                  onChange={(e) => setEditStageName(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                نام‌های معادل و القاب (با کاما یا خط جدید جدا کنید)
                <textarea
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm min-h-[68px]"
                  placeholder="مثلاً: حاج مهدی رسولی، کربلایی مهدی رسولی"
                  value={editAliases}
                  onChange={(e) => setEditAliases(e.target.value)}
                />
              </label>
              <label className="block text-xs font-bold text-slate-400">
                یادداشت داخلی
                <textarea
                  className="mt-1 w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-white text-sm min-h-[68px]"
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
                className="px-4 py-2 rounded-xl bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-[var(--kh-accent-ink)] text-xs font-black inline-flex items-center gap-2 disabled:opacity-50"
              >
                {editSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                ذخیره
              </button>
            </div>
          </div>
        </div>
      ) : null}
        </>
      )}
    </div>
  );
}
