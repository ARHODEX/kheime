import { useEffect, useRef, useState } from 'react';
import { adminFetch } from '../../lib/adminFetch';

type ManagerPermissions = {
  uploadMusic: boolean;
  uploadNamayeh: boolean;
  editProfile: boolean;
  editLyrics: boolean;
  manageAlbums: boolean;
  editBanner: boolean;
};

type ManagerRow = {
  username: string;
  displayName: string;
  artistUsername: string;
  assignedBy: string;
  assignedAt: number;
  permissions: ManagerPermissions;
};

const PERM_LABELS: { key: keyof ManagerPermissions; label: string }[] = [
  { key: 'uploadMusic', label: 'آپلود موزیک' },
  { key: 'uploadNamayeh', label: 'آپلود نمایه' },
  { key: 'editProfile', label: 'ویرایش پروفایل' },
  { key: 'editLyrics', label: 'ویرایش لیریکس' },
  { key: 'manageAlbums', label: 'مدیریت آلبوم' },
  { key: 'editBanner', label: 'ویرایش بنر' },
];

function defaultAdminFetch(url: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type') && init?.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  return adminFetch(url, { ...init, headers });
}

function PermBadges({ permissions }: { permissions: ManagerPermissions }) {
  const active = PERM_LABELS.filter((p) => permissions[p.key]);
  return (
    <div className="flex flex-wrap gap-1.5">
      {active.map((p) => (
        <span key={p.key} className="px-2 py-0.5 text-[10px] bg-[var(--kh-accent-soft)] text-teal-400 border border-[var(--kh-border-accent)] rounded-md">{p.label}</span>
      ))}
    </div>
  );
}

type CatalogArtist = {
  name: string;
  displayName: string;
  username: string | null;
  verified: boolean;
  count: number;
};

export type AdminManagersTabProps = {
  adminFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  preselectArtist?: { accountId: string; displayName: string; verified: boolean } | null;
  onClearPreselect?: () => void;
  onChanged?: () => void;
  onOpenArtist?: (accountId: string) => void;
};

export default function AdminManagersTab({
  adminFetch: customAdminFetch,
  preselectArtist,
  onClearPreselect,
  onChanged,
  onOpenArtist,
}: AdminManagersTabProps = {}) {
  const reqFetch = (url: string, init?: RequestInit) => {
    const fn = customAdminFetch || defaultAdminFetch;
    return fn(url, {
      ...init,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init?.headers || {}),
      },
    });
  };

  const [managers, setManagers] = useState<ManagerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<ManagerRow | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Artist dropdown
  const [artistOptions, setArtistOptions] = useState<CatalogArtist[]>([]);
  const [artistsLoading, setArtistsLoading] = useState(false);
  const [artistSearch, setArtistSearch] = useState('');
  const [artistDropdownOpen, setArtistDropdownOpen] = useState(false);
  const [selectedArtist, setSelectedArtist] = useState<CatalogArtist | null>(null);
  const artistSearchRef = useRef<HTMLInputElement>(null);

  // Create form
  const [fUsername, setFUsername] = useState('');
  const [fPassword, setFPassword] = useState('');
  const [fDisplay, setFDisplay] = useState('');
  const fArtist = selectedArtist ? (selectedArtist.username || selectedArtist.name) : '';
  const [fPerms, setFPerms] = useState<ManagerPermissions>({ uploadMusic: true, uploadNamayeh: true, editProfile: true, editLyrics: true, manageAlbums: true, editBanner: true });

  // Edit form
  const [ePerms, setEPerms] = useState<ManagerPermissions>({ uploadMusic: true, uploadNamayeh: true, editProfile: true, editLyrics: true, manageAlbums: true, editBanner: true });
  const [eNewPass, setENewPass] = useState('');
  const [eDisplayName, setEDisplayName] = useState('');
  const [eUsername, setEUsername] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const r = await reqFetch('/api/admin/managers');
      if (r.ok) { const d = await r.json(); setManagers(d.managers || []); }
    } finally { setLoading(false); }
  };

  const loadArtists = async () => {
    setArtistsLoading(true);
    try {
      const r = await reqFetch('/api/admin/artists?filter=official&limit=500');
      if (r.ok) {
        const d = await r.json();
        const mapped: CatalogArtist[] = (d.artists || [])
          .filter((a: Record<string, unknown>) => Boolean(a.artistVerification))
          .map((a: Record<string, unknown>) => ({
            name: String(a.stageName || a.displayName || a.accountId || ''),
            displayName: String(a.stageName || a.displayName || a.accountId || ''),
            username: String(a.accountId || ''),
            verified: true,
            count: Number(a.trackCount || 0),
          }));
        mapped.sort((x, y) => x.displayName.localeCompare(y.displayName, 'fa'));
        setArtistOptions(mapped);
      }
    } finally { setArtistsLoading(false); }
  };

  useEffect(() => {
    void load();
    void loadArtists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!preselectArtist) return;
    if (!preselectArtist.verified) {
      setError('فقط هنرمندان تأییدشده (رسمی) مجاز به داشتن مدیر برنامه هستند.');
      return;
    }
    setSelectedArtist({
      name: preselectArtist.displayName,
      displayName: preselectArtist.displayName,
      username: preselectArtist.accountId,
      verified: true,
      count: 0,
    });
    setFDisplay(`مدیر برنامه ${preselectArtist.displayName}`);
    setError('');
    setShowCreate(true);
  }, [preselectArtist]);

  const openCreate = () => {
    setShowCreate(true);
    setError('');
    setSelectedArtist(null);
    setArtistSearch('');
    setArtistDropdownOpen(false);
    if (artistOptions.length === 0) void loadArtists();
  };

  const assignedSet = new Set(managers.map((m) => String(m.artistUsername || '').toLowerCase()));

  const filteredArtists = artistOptions
    .map((a) => ({
      ...a,
      assigned: assignedSet.has(String(a.username || a.name || '').toLowerCase()),
    }))
    .filter((a) => {
      if (!a.verified) return false;
      const q = artistSearch.toLowerCase();
      return (
        a.displayName.toLowerCase().includes(q) ||
        (a.username || '').toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q)
      );
    });

  const handleCreate = async () => {
    setError('');
    if (!fUsername || !fPassword || !fDisplay || !fArtist) { setError('همه فیلدهای ضروری را پر کنید.'); return; }
    setBusy(true);
    try {
      const r = await reqFetch('/api/admin/managers', {
        method: 'POST',
        body: JSON.stringify({ username: fUsername, password: fPassword, displayName: fDisplay, artistUsername: fArtist, permissions: fPerms }),
      });
      const data = await r.json();
      if (!r.ok) { setError(data?.error?.message || 'خطا در ایجاد مدیر'); return; }
      setShowCreate(false);
      setFUsername(''); setFPassword(''); setFDisplay('');
      setSelectedArtist(null); setArtistSearch('');
      onClearPreselect?.();
      await load();
      onChanged?.();
    } finally { setBusy(false); }
  };

  const handleEdit = async () => {
    if (!editing) return;
    setError('');
    const cleanNew = eUsername.trim().toLowerCase();
    if (cleanNew && cleanNew !== editing.username && !/^[a-z0-9_.-]{3,32}$/.test(cleanNew)) {
      setError('نام کاربری باید ۳–۳۲ کاراکتر لاتین (a-z, 0-9, _, ., -) باشد.');
      return;
    }
    setBusy(true);
    try {
      const body: Record<string, unknown> = { permissions: ePerms };
      if (eNewPass.length >= 8) body.newPassword = eNewPass;
      if (eDisplayName.trim()) body.displayName = eDisplayName.trim();
      if (cleanNew && cleanNew !== editing.username) body.newUsername = cleanNew;
      const r = await reqFetch(`/api/admin/managers/${editing.username}`, { method: 'PUT', body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) { setError(data?.error?.message || data?.message || 'خطا در ذخیره تغییرات'); return; }
      setEditing(null); setENewPass(''); setEDisplayName(''); setEUsername('');
      await load();
      onChanged?.();
    } finally { setBusy(false); }
  };

  const handleRevoke = async (username: string) => {
    setBusy(true);
    try {
      const r = await reqFetch(`/api/admin/managers/${username}`, { method: 'DELETE' });
      if (r.ok) {
        setConfirmRevoke(null);
        await load();
        onChanged?.();
      }
    } finally { setBusy(false); }
  };

  const formatDate = (ts: number) => new Date(ts).toLocaleDateString('fa-IR', { year: 'numeric', month: 'short', day: 'numeric' });

  return (
    <div style={{ fontFamily: 'Vazirmatn, Vazir, system-ui, sans-serif', direction: 'rtl' }} className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-black text-white">مدیران برنامه</h2>
          <p className="text-xs text-gray-500 mt-0.5">{managers.length} مدیر فعال</p>
        </div>
        <button
          onClick={openCreate}
          className="flex items-center gap-2 bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] text-black text-sm font-black px-4 py-2 rounded-xl transition-colors"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4"/></svg>
          افزودن مدیر
        </button>
      </div>

      {loading ? (
        <div className="text-center text-gray-500 py-12 text-sm">در حال بارگذاری...</div>
      ) : managers.length === 0 ? (
        <div className="text-center text-gray-600 py-16 text-sm">هنوز مدیری تعریف نشده است.</div>
      ) : (
        <div className="space-y-3">
          {managers.map((m) => (
            <div key={m.username} className="bg-white/3 border border-white/8 rounded-[var(--kh-radius-lg)] p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-black text-[var(--kh-accent-ink)]">{m.displayName}</span>
                    <span className="text-xs text-gray-500 font-mono">{m.username}</span>
                  </div>
                  {onOpenArtist ? (
                    <button
                      type="button"
                      onClick={() => onOpenArtist(m.artistUsername)}
                      className="text-xs text-teal-400 hover:text-teal-300 mt-0.5 inline-flex items-center gap-1 underline-offset-2 hover:underline"
                    >
                      آرتیست: @{m.artistUsername}
                    </button>
                  ) : (
                    <div className="text-xs text-teal-400 mt-0.5">آرتیست: @{m.artistUsername}</div>
                  )}
                  <div className="text-xs text-gray-600 mt-0.5">اختصاص توسط {m.assignedBy} • {formatDate(m.assignedAt)}</div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => { setEditing(m); setEPerms({ ...m.permissions }); setENewPass(''); setEDisplayName(m.displayName); setEUsername(m.username); setError(''); }}
                    className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white/10 text-gray-400 hover:text-white transition-colors"
                    title="ویرایش"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg>
                  </button>
                  <button
                    onClick={() => setConfirmRevoke(m.username)}
                    className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-red-500/15 text-gray-500 hover:text-red-400 transition-colors"
                    title="لغو دسترسی"
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"/></svg>
                  </button>
                </div>
              </div>
              <PermBadges permissions={m.permissions} />
            </div>
          ))}
        </div>
      )}

      {/* Create modal */}
      {showCreate && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-[var(--kh-radius-lg)] w-full max-w-md p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="text-base font-black text-white">افزودن مدیر جدید</h3>
            {error && <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-2.5 text-red-400 text-sm">{error}</div>}
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block text-xs font-semibold text-gray-500 mb-1">نام کاربری (لاتین)</label>
                <input value={fUsername} onChange={(e) => setFUsername(e.target.value)} placeholder="username" className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2 text-white text-sm outline-none focus:border-[var(--kh-border-accent)]" style={{ direction: 'ltr' }} />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-semibold text-gray-500 mb-1">رمز عبور (حداقل ۸ کاراکتر)</label>
                <input type="password" value={fPassword} onChange={(e) => setFPassword(e.target.value)} placeholder="••••••••" className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2 text-white text-sm outline-none focus:border-[var(--kh-border-accent)]" style={{ direction: 'ltr' }} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">نام نمایشی</label>
                <input value={fDisplay} onChange={(e) => setFDisplay(e.target.value)} placeholder="نام مدیر" className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2 text-white text-sm outline-none focus:border-[var(--kh-border-accent)]" />
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-semibold text-gray-500 mb-1">
                  هنرمند تأییدشده (اختصاص یک‌به‌یک)
                </label>
                <div className="relative">
                  {selectedArtist && !artistDropdownOpen ? (
                    <button
                      type="button"
                      onClick={() => { setArtistDropdownOpen(true); setArtistSearch(''); setTimeout(() => artistSearchRef.current?.focus(), 50); }}
                      className="w-full flex items-center justify-between bg-[var(--kh-accent-soft)] border border-[var(--kh-border-accent)] rounded-xl px-4 py-2 text-sm text-white text-right"
                    >
                      <span className="flex items-center gap-2">
                        <span>{selectedArtist.displayName}</span>
                        <span className="text-[10px] bg-[var(--kh-accent-soft)] text-teal-400 border border-[var(--kh-border-accent)] rounded-md px-1.5 py-0.5">تأیید شده</span>
                        {selectedArtist.username && <span className="text-xs text-gray-500 font-mono">@{selectedArtist.username}</span>}
                      </span>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-gray-400 shrink-0"><path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6"/></svg>
                    </button>
                  ) : (
                    <input
                      ref={artistSearchRef}
                      value={artistSearch}
                      onChange={(e) => { setArtistSearch(e.target.value); setArtistDropdownOpen(true); }}
                      onFocus={() => setArtistDropdownOpen(true)}
                      onBlur={() => { setTimeout(() => setArtistDropdownOpen(false), 150); }}
                      placeholder={artistsLoading ? 'در حال بارگذاری...' : 'جستجوی هنرمند تأییدشده...'}
                      className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2 text-white text-sm outline-none focus:border-[var(--kh-border-accent)]"
                      autoComplete="off"
                    />
                  )}

                  {artistDropdownOpen && (
                    <div className="absolute z-20 top-full mt-1 w-full bg-[var(--adm-bg-surface)] border border-white/12 rounded-xl shadow-2xl max-h-48 overflow-y-auto">
                      {filteredArtists.length === 0 ? (
                        <div className="px-4 py-3 text-sm text-gray-500 text-center">
                          {artistsLoading ? 'در حال بارگذاری...' : 'هنرمند تأییدشده‌ی بدون مدیر یافت نشد'}
                        </div>
                      ) : (
                        filteredArtists.slice(0, 80).map((a) => (
                          <button
                            key={a.username || a.name}
                            type="button"
                            disabled={!!a.assigned}
                            onMouseDown={(e) => { if (a.assigned) return; e.preventDefault(); setSelectedArtist(a); setArtistDropdownOpen(false); setArtistSearch(''); }}
                            className={`w-full flex items-center gap-2 px-4 py-2.5 transition-colors text-right ${a.assigned ? 'opacity-40 cursor-not-allowed' : 'hover:bg-white/8'}`}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="text-sm text-white truncate flex items-center gap-1.5">
                                {a.displayName}
                                <span className="text-[9px] bg-[var(--kh-accent-soft)] text-teal-400 border border-[var(--kh-border-accent)] rounded-md px-1.5 shrink-0">رسمی</span>
                                {a.assigned && <span className="text-[9px] bg-orange-500/15 text-orange-400 border border-orange-500/25 rounded-md px-1.5 shrink-0">دارای مدیر</span>}
                              </div>
                              {a.username && <div className="text-xs text-gray-600 font-mono">@{a.username}</div>}
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-gray-500 mt-1.5">
                  تنها هنرمندان تأییدشدهٔ بدون مدیر در فهرست نمایش داده می‌شوند.
                </p>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-2">دسترسی‌ها</label>
              <div className="grid grid-cols-2 gap-2">
                {PERM_LABELS.map((p) => (
                  <label key={p.key} className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fPerms[p.key]}
                      onChange={(e) => setFPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))}
                      className="rounded accent-teal-500"
                    />
                    {p.label}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={handleCreate} disabled={busy} className="flex-1 bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] disabled:opacity-40 text-black font-black text-sm py-2.5 rounded-xl transition-colors">ایجاد مدیر</button>
              <button onClick={() => { setShowCreate(false); setError(''); setSelectedArtist(null); setArtistSearch(''); onClearPreselect?.(); }} className="px-4 bg-white/8 hover:bg-white/12 text-gray-300 text-sm rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}

      {/* Edit modal */}
      {editing && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-[var(--kh-radius-lg)] w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-black text-white">ویرایش مدیر — {editing.displayName}</h3>
            {error && <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-2.5 text-red-400 text-sm">{error}</div>}
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">نام کاربری (لاتین)</label>
              <input value={eUsername} onChange={(e) => setEUsername(e.target.value)} placeholder="username" className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2 text-white text-sm outline-none focus:border-[var(--kh-border-accent)]" style={{ direction: 'ltr' }} />
              <p className="text-[10px] text-gray-600 mt-1">با تغییر نام کاربری، مدیر باید با نام جدید دوباره وارد شود.</p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">نام نمایشی</label>
              <input value={eDisplayName} onChange={(e) => setEDisplayName(e.target.value)} placeholder="نام نمایشی" className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2 text-white text-sm outline-none focus:border-[var(--kh-border-accent)]" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-2">دسترسی‌ها</label>
              <div className="grid grid-cols-2 gap-2">
                {PERM_LABELS.map((p) => (
                  <label key={p.key} className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ePerms[p.key]}
                      onChange={(e) => setEPerms((prev) => ({ ...prev, [p.key]: e.target.checked }))}
                      className="rounded accent-teal-500"
                    />
                    {p.label}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">رمز عبور جدید (اختیاری)</label>
              <input type="password" value={eNewPass} onChange={(e) => setENewPass(e.target.value)} placeholder="خالی بگذارید تا تغییر نکند" className="w-full bg-white/6 border border-white/10 rounded-xl px-4 py-2 text-white text-sm outline-none focus:border-[var(--kh-border-accent)]" style={{ direction: 'ltr' }} />
            </div>
            <div className="flex gap-2">
              <button onClick={handleEdit} disabled={busy} className="flex-1 bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] disabled:opacity-40 text-black font-black text-sm py-2.5 rounded-xl transition-colors">ذخیره</button>
              <button onClick={() => { setEditing(null); setENewPass(''); setEDisplayName(''); }} className="px-4 bg-white/8 hover:bg-white/12 text-gray-300 text-sm rounded-xl transition-colors">لغو</button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm revoke */}
      {confirmRevoke && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[var(--kh-bg-elevated)] border border-white/10 rounded-[var(--kh-radius-lg)] w-full max-w-sm p-6 space-y-4 text-center">
            <div className="text-base font-black text-white">لغو دسترسی "{confirmRevoke}"؟</div>
            <div className="text-sm text-gray-400">مدیر دیگر نمی‌تواند وارد پنل شود.</div>
            <div className="flex gap-2">
              <button onClick={() => void handleRevoke(confirmRevoke!)} disabled={busy} className="flex-1 bg-red-500 hover:bg-red-400 disabled:opacity-40 text-white font-black text-sm py-2.5 rounded-xl transition-colors">لغو دسترسی</button>
              <button onClick={() => setConfirmRevoke(null)} className="flex-1 bg-white/8 hover:bg-white/12 text-gray-300 text-sm py-2.5 rounded-xl transition-colors">انصراف</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
