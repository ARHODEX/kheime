import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  KeyRound,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  UserCog,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  PANEL_PERMISSION_META,
  TELEGRAM_PERMISSION_META,
  createDefaultLimitedPermissions,
  type AdminPermissions,
} from '../../../lib/utils/adminPermissions';
import { readAdminErrorMessage } from '../../lib/adminFetch';
import {
  AdminButton,
  AdminModal,
  AdminPageHeader,
  AdminSection,
  adminInputClass,
} from './ui/AdminPrimitives';

type AdminRow = {
  username: string;
  displayName?: string;
  role: 'owner' | 'limited';
  telegramUserId?: string;
  permissions: AdminPermissions;
  twoFactorEnabled?: boolean;
  createdAt: number;
};

type AntiScraperConfig = {
  enabled: boolean;
  blockEmptyUaOnStream: boolean;
  rateLimitBurstMax: number;
};

type AntiScraperStats = {
  totalBlocked: number;
  lastBlockedAt: number | null;
  byReason: Record<string, number>;
};

export function AdminAdminsSecurityPanel({
  adminFetch,
  isOwner,
  onOpenSecurityTab,
}: {
  adminFetch: (input: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
  onOpenSecurityTab?: () => void;
}) {
  const [admins, setAdmins] = useState<AdminRow[]>([]);
  const [loading, setLoading] = useState(false);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newTelegramId, setNewTelegramId] = useState('');
  const [newPermissions, setNewPermissions] = useState<AdminPermissions>(() => createDefaultLimitedPermissions());
  const [saving, setSaving] = useState(false);

  // Edit permissions modal
  const [editingAdmin, setEditingAdmin] = useState<AdminRow | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editTelegramId, setEditTelegramId] = useState('');
  const [editPermissions, setEditPermissions] = useState<AdminPermissions>(() => createDefaultLimitedPermissions());

  // Reset password modal
  const [pwTarget, setPwTarget] = useState<AdminRow | null>(null);
  const [pwDraft, setPwDraft] = useState('');

  // Anti-Scraper Guard state
  const [guardCfg, setGuardCfg] = useState<AntiScraperConfig>({
    enabled: true,
    blockEmptyUaOnStream: true,
    rateLimitBurstMax: 90,
  });
  const [guardStats, setGuardStats] = useState<AntiScraperStats>({
    totalBlocked: 0,
    lastBlockedAt: null,
    byReason: {},
  });
  const [savingGuard, setSavingGuard] = useState(false);

  const loadAll = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const [adminsRes, guardRes] = await Promise.all([
        adminFetch('/api/admin/admins'),
        adminFetch('/api/admin/security/anti-scraper'),
      ]);
      if (adminsRes.ok) {
        const d = await adminsRes.json();
        setAdmins(Array.isArray(d.admins) ? d.admins : []);
      }
      if (guardRes.ok) {
        const g = await guardRes.json();
        if (g.config) setGuardCfg(g.config);
        if (g.stats) setGuardStats(g.stats);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, [adminFetch, isOwner]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreate = async () => {
    if (!newUsername.trim() || !newPassword.trim()) {
      toast.error('نام کاربری و رمز عبور الزامی است');
      return;
    }
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/admins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername.trim(),
          displayName: newDisplayName.trim() || undefined,
          password: newPassword,
          role: 'limited',
          telegramUserId: newTelegramId.trim() || undefined,
          permissions: newPermissions,
        }),
      });
      if (!res.ok) throw new Error(await readAdminErrorMessage(res, 'ایجاد مدیر ناموفق بود'));
      toast.success('مدیر جدید با دسترسی‌های مشخص ایجاد شد');
      setCreateOpen(false);
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewTelegramId('');
      setNewPermissions(createDefaultLimitedPermissions());
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ایجاد مدیر ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const openEditPermissions = (admin: AdminRow) => {
    setEditingAdmin(admin);
    setEditDisplayName(admin.displayName || admin.username);
    setEditTelegramId(admin.telegramUserId || '');
    setEditPermissions(admin.permissions || createDefaultLimitedPermissions());
  };

  const handleSavePermissions = async () => {
    if (!editingAdmin) return;
    setSaving(true);
    try {
      const res = await adminFetch(`/api/admin/admins/${encodeURIComponent(editingAdmin.username)}/permissions`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: editDisplayName.trim() || editingAdmin.username,
          telegramUserId: editTelegramId.trim(),
          permissions: editPermissions,
        }),
      });
      if (!res.ok) throw new Error(await readAdminErrorMessage(res, 'ذخیره دسترسی‌ها ناموفق بود'));
      toast.success('دسترسی‌های پنل و ربات تلگرام ذخیره شد');
      setEditingAdmin(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره دسترسی‌ها ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const handleResetPassword = async () => {
    if (!pwTarget || !pwDraft.trim()) return;
    setSaving(true);
    try {
      const res = await adminFetch(`/api/admin/admins/${encodeURIComponent(pwTarget.username)}/password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pwDraft }),
      });
      if (!res.ok) throw new Error(await readAdminErrorMessage(res, 'تغییر رمز ناموفق بود'));
      toast.success('رمز مدیر به‌روز شد و نشست‌های قبلی باطل شدند');
      setPwTarget(null);
      setPwDraft('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'تغییر رمز ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteAdmin = async (admin: AdminRow) => {
    if (!confirm(`مدیر «${admin.displayName || admin.username}» حذف شود؟`)) return;
    try {
      const res = await adminFetch(`/api/admin/admins/${encodeURIComponent(admin.username)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(await readAdminErrorMessage(res, 'حذف مدیر ناموفق بود'));
      toast.success('مدیر حذف شد');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف مدیر ناموفق بود');
    }
  };

  const handleSaveGuard = async (patch: Partial<AntiScraperConfig>) => {
    const next = { ...guardCfg, ...patch };
    setGuardCfg(next);
    setSavingGuard(true);
    try {
      const res = await adminFetch('/api/admin/security/anti-scraper', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      if (!res.ok) throw new Error(await readAdminErrorMessage(res, 'ذخیره تنظیمات ضدربات ناموفق بود'));
      const d = await res.json();
      if (d.config) setGuardCfg(d.config);
      if (d.stats) setGuardStats(d.stats);
      toast.success('تنظیمات محافظت هوشمند ذخیره شد');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره تنظیمات ناموفق بود');
    } finally {
      setSavingGuard(false);
    }
  };

  const renderPermissionMatrix = (
    perms: AdminPermissions,
    onChange: (next: AdminPermissions) => void,
  ) => (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="rounded-lg border border-[var(--kh-border-subtle)] bg-black/20 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
          <span className="flex items-center gap-1.5 text-xs font-bold text-white">
            <Sliders size={14} className="text-teal-400" />
            دسترسی‌های پنل ادمین
          </span>
          <button
            type="button"
            onClick={() => {
              const allOn = PANEL_PERMISSION_META.every((m) => perms.panel[m.key]);
              const nextPanel = { ...perms.panel };
              PANEL_PERMISSION_META.forEach((m) => { nextPanel[m.key] = !allOn; });
              onChange({ ...perms, panel: nextPanel });
            }}
            className="text-[11px] font-semibold text-teal-300 hover:text-teal-200 cursor-pointer"
          >
            انتخاب / لغو همه
          </button>
        </div>
        <div className="space-y-1.5 max-h-72 overflow-y-auto pl-1 custom-scrollbar">
          {PANEL_PERMISSION_META.map((item) => (
            <label
              key={item.key}
              className="flex items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-white/[0.04] cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(perms.panel[item.key])}
                onChange={(e) =>
                  onChange({
                    ...perms,
                    panel: { ...perms.panel, [item.key]: e.target.checked },
                  })
                }
                className="mt-0.5 h-3.5 w-3.5 rounded accent-teal-500"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-100">{item.label}</span>
                <span className="block text-[11px] text-slate-400">{item.description}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <div className="rounded-lg border border-[var(--kh-border-subtle)] bg-black/20 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
          <span className="flex items-center gap-1.5 text-xs font-bold text-white">
            <Bot size={14} className="text-sky-400" />
            دسترسی‌های ربات تلگرام
          </span>
          <button
            type="button"
            onClick={() => {
              const allOn = TELEGRAM_PERMISSION_META.every((m) => perms.telegramBot[m.key]);
              const nextBot = { ...perms.telegramBot };
              TELEGRAM_PERMISSION_META.forEach((m) => { nextBot[m.key] = !allOn; });
              onChange({ ...perms, telegramBot: nextBot });
            }}
            className="text-[11px] font-semibold text-sky-300 hover:text-sky-200 cursor-pointer"
          >
            انتخاب / لغو همه
          </button>
        </div>
        <div className="space-y-1.5 max-h-72 overflow-y-auto pl-1 custom-scrollbar">
          {TELEGRAM_PERMISSION_META.map((item) => (
            <label
              key={item.key}
              className="flex items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-white/[0.04] cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(perms.telegramBot[item.key])}
                onChange={(e) =>
                  onChange({
                    ...perms,
                    telegramBot: { ...perms.telegramBot, [item.key]: e.target.checked },
                  })
                }
                className="mt-0.5 h-3.5 w-3.5 rounded accent-sky-500"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-100">{item.label}</span>
                <span className="block text-[11px] text-slate-400">{item.description}</span>
              </span>
            </label>
          ))}
        </div>
      </div>
    </div>
  );

  if (!isOwner) {
    return (
      <AdminSection title="دسترسی محدود">
        <p className="text-xs text-slate-400">مدیریت نقش‌های ادمین و تنظیمات امنیتی فقط توسط مالک کل مجاز است.</p>
      </AdminSection>
    );
  }

  return (
    <div className="space-y-5" dir="rtl">
      <AdminPageHeader
        icon={<Shield size={18} />}
        title="مدیران، دسترسی‌ها و امنیت"
        description="تعریف ادمین‌های محدود با سطح دسترسی تفکیک‌شده برای پنل ادمین و ربات تلگرام، همراه با تنظیمات محافظت هوشمند در برابر استخراج."
        meta={`${admins.length.toLocaleString('fa-IR')} مدیر`}
        actions={
          <>
            <AdminButton variant="secondary" size="sm" onClick={() => void loadAll()}>
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              به‌روزرسانی
            </AdminButton>
            {onOpenSecurityTab ? (
              <AdminButton variant="secondary" size="sm" onClick={onOpenSecurityTab}>
                <KeyRound size={13} />
                نشست‌ها و رمزها
              </AdminButton>
            ) : null}
            <AdminButton variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus size={14} />
              افزودن مدیر جدید
            </AdminButton>
          </>
        }
      />

      {/* Smart Anti-Scraper Guard Control */}
      <AdminSection
        title="مقابله هوشمند با ربات‌ها و ابزارهای استخراج (Anti-Scraper Guard)"
        description="ابزارهای دانلود و کتابخانه‌های پایتون/اسکرپینگ را روی مسیرهای صوتی و کاتالوگ مسدود می‌کند؛ بدون هیچ اختلالی در کاربران واقعی، مرورگرها، ایتا، اپلیکیشن موبایل و به‌روزرسانی سایت."
        actions={
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <span className={`text-xs font-semibold ${guardCfg.enabled ? 'text-emerald-300' : 'text-slate-400'}`}>
              {guardCfg.enabled ? 'فعال' : 'غیرفعال'}
            </span>
            <input
              type="checkbox"
              checked={guardCfg.enabled}
              disabled={savingGuard}
              onChange={(e) => void handleSaveGuard({ enabled: e.target.checked })}
              className="h-4 w-4 accent-teal-500"
            />
          </label>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
          <div className="rounded-lg border border-white/[0.06] bg-black/20 p-3.5">
            <p className="text-[11px] text-slate-400">درخواست‌های مسدودشده (نشست فعلی)</p>
            <p className="mt-1 text-xl font-bold text-teal-300 tabular-nums">
              {guardStats.totalBlocked.toLocaleString('fa-IR')}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {guardStats.lastBlockedAt
                ? `آخرین مورد: ${new Date(guardStats.lastBlockedAt).toLocaleTimeString('fa-IR')}`
                : 'هنوز تلاش مشکوکی ثبت نشده'}
            </p>
          </div>

          <label className="flex items-start gap-2.5 rounded-lg border border-white/[0.06] bg-black/20 p-3.5 cursor-pointer">
            <input
              type="checkbox"
              checked={guardCfg.blockEmptyUaOnStream}
              disabled={savingGuard}
              onChange={(e) => void handleSaveGuard({ blockEmptyUaOnStream: e.target.checked })}
              className="mt-0.5 h-4 w-4 accent-teal-500"
            />
            <span>
              <span className="block text-xs font-semibold text-white">مسدودسازی استریم بدون شناسه مرورگر</span>
              <span className="block mt-0.5 text-[11px] text-slate-400">
                فقط روی مسیرهای مستقیم صوتی اعمال می‌شود.
              </span>
            </span>
          </label>

          <div className="rounded-lg border border-white/[0.06] bg-black/20 p-3.5">
            <label className="block text-[11px] text-slate-400 mb-1">
              سقف درخواست مهمان در دقیقه (ضد اسکرپ سریع)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={30}
                max={600}
                value={guardCfg.rateLimitBurstMax}
                onChange={(e) => setGuardCfg({ ...guardCfg, rateLimitBurstMax: Number(e.target.value) || 90 })}
                className={`${adminInputClass} min-h-[34px] py-1 text-xs kh-ltr kh-num`}
              />
              <AdminButton
                size="sm"
                variant="secondary"
                disabled={savingGuard}
                onClick={() => void handleSaveGuard({ rateLimitBurstMax: guardCfg.rateLimitBurstMax })}
              >
                ذخیره
              </AdminButton>
            </div>
          </div>
        </div>
      </AdminSection>

      {/* Admins List */}
      <AdminSection title="فهرست مدیران و سطوح دسترسی" noPadding>
        <div className="divide-y divide-white/[0.06]">
          {admins.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {loading ? 'در حال بارگذاری…' : 'مدیری ثبت نشده است.'}
            </div>
          ) : (
            admins.map((admin) => {
              const panelActive = PANEL_PERMISSION_META.filter((m) => admin.permissions?.panel?.[m.key]);
              const botActive = TELEGRAM_PERMISSION_META.filter((m) => admin.permissions?.telegramBot?.[m.key]);
              return (
                <div
                  key={admin.username}
                  className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 px-5 py-4 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {admin.role === 'owner' ? (
                        <ShieldCheck size={16} className="text-teal-400 shrink-0" />
                      ) : (
                        <UserCog size={16} className="text-sky-400 shrink-0" />
                      )}
                      <span className="font-bold text-sm text-white">
                        {admin.displayName || admin.username}
                      </span>
                      <span className="font-mono text-xs text-slate-400" dir="ltr">
                        @{admin.username}
                      </span>
                      <span className="text-slate-600">·</span>
                      <span className={`text-xs font-semibold ${admin.role === 'owner' ? 'text-teal-300' : 'text-sky-300'}`}>
                        {admin.role === 'owner' ? 'مالک کل' : 'مدیر محدود'}
                      </span>
                      {admin.telegramUserId ? (
                        <>
                          <span className="text-slate-600">·</span>
                          <span className="inline-flex items-center gap-1 text-xs text-slate-300 font-mono" dir="ltr">
                            <Bot size={12} className="text-sky-400" />
                            {admin.telegramUserId}
                          </span>
                        </>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                      <span>
                        پنل: <strong className="text-slate-200">{admin.role === 'owner' ? 'همه بخش‌ها' : `${panelActive.length.toLocaleString('fa-IR')} بخش مجاز`}</strong>
                      </span>
                      <span className="text-slate-700">·</span>
                      <span>
                        ربات تلگرام: <strong className="text-slate-200">{admin.role === 'owner' ? 'دسترسی کامل' : `${botActive.length.toLocaleString('fa-IR')} قابلیت مجاز`}</strong>
                      </span>
                      {admin.twoFactorEnabled ? (
                        <>
                          <span className="text-slate-700">·</span>
                          <span className="text-emerald-300">۲FA فعال</span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {admin.role === 'limited' ? (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <AdminButton size="sm" variant="secondary" onClick={() => openEditPermissions(admin)}>
                        <Sliders size={13} />
                        ویرایش دسترسی‌ها
                      </AdminButton>
                      <AdminButton
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setPwTarget(admin);
                          setPwDraft('');
                        }}
                      >
                        <KeyRound size={13} />
                        تغییر رمز
                      </AdminButton>
                      <AdminButton size="sm" variant="danger" onClick={() => void handleDeleteAdmin(admin)}>
                        <Trash2 size={13} />
                        حذف
                      </AdminButton>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-500 shrink-0">دسترسی کامل سیستم</span>
                  )}
                </div>
              );
            })
          )}
        </div>
      </AdminSection>

      {/* Create Limited Admin Modal */}
      <AdminModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="افزودن مدیر محدود جدید"
        subtitle="دسترسی‌های پنل ادمین و ربات تلگرام را دقیقاً مشخص کنید."
        maxWidth="max-w-3xl"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setCreateOpen(false)}>انصراف</AdminButton>
            <AdminButton variant="primary" disabled={saving} onClick={() => void handleCreate()}>
              {saving ? 'در حال ثبت…' : 'ایجاد مدیر'}
            </AdminButton>
          </>
        }
      >
        <div className="space-y-4 max-h-[68vh] overflow-y-auto pl-1 custom-scrollbar">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">نام کاربری (انگلیسی)</label>
              <input
                type="text"
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="editor_ali"
                className={`${adminInputClass} kh-ltr`}
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">نام نمایشی</label>
              <input
                type="text"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
                placeholder="علی محمدی"
                className={adminInputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">رمز عبور قوی (حداقل ۱۰ کاراکتر، عدد و حروف کوچک/بزرگ)</label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="StrongPass123"
                className={`${adminInputClass} kh-ltr`}
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">شناسه یا یوزرنیم تلگرام (اختیاری)</label>
              <input
                type="text"
                value={newTelegramId}
                onChange={(e) => setNewTelegramId(e.target.value)}
                placeholder="123456789 یا @username"
                className={`${adminInputClass} kh-ltr`}
              />
            </div>
          </div>
          {renderPermissionMatrix(newPermissions, setNewPermissions)}
        </div>
      </AdminModal>

      {/* Edit Permissions Modal */}
      <AdminModal
        open={Boolean(editingAdmin)}
        onClose={() => setEditingAdmin(null)}
        title={`ویرایش دسترسی‌های ${editingAdmin?.displayName || editingAdmin?.username || ''}`}
        subtitle="تغییرات بلافاصله روی پنل ادمین و ربات تلگرام اعمال می‌شود."
        maxWidth="max-w-3xl"
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setEditingAdmin(null)}>انصراف</AdminButton>
            <AdminButton variant="primary" disabled={saving} onClick={() => void handleSavePermissions()}>
              {saving ? 'در حال ذخیره…' : 'ذخیره دسترسی‌ها'}
            </AdminButton>
          </>
        }
      >
        <div className="space-y-4 max-h-[68vh] overflow-y-auto pl-1 custom-scrollbar">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">نام نمایشی</label>
              <input
                type="text"
                value={editDisplayName}
                onChange={(e) => setEditDisplayName(e.target.value)}
                className={adminInputClass}
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">شناسه یا یوزرنیم تلگرام</label>
              <input
                type="text"
                value={editTelegramId}
                onChange={(e) => setEditTelegramId(e.target.value)}
                placeholder="123456789 یا @username"
                className={`${adminInputClass} kh-ltr`}
              />
            </div>
          </div>
          {renderPermissionMatrix(editPermissions, setEditPermissions)}
        </div>
      </AdminModal>

      {/* Password Reset Modal */}
      <AdminModal
        open={Boolean(pwTarget)}
        onClose={() => setPwTarget(null)}
        title={`تغییر رمز ${pwTarget?.displayName || pwTarget?.username || ''}`}
        subtitle="پس از تغییر رمز، نشست‌های فعال این مدیر لغو می‌شوند."
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setPwTarget(null)}>انصراف</AdminButton>
            <AdminButton variant="primary" disabled={saving || !pwDraft.trim()} onClick={() => void handleResetPassword()}>
              تغییر رمز
            </AdminButton>
          </>
        }
      >
        <div className="space-y-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-300">
            <ShieldAlert size={13} className="text-amber-300" />
            رمز قوی جدید (حداقل ۱۰ کاراکتر با حرف بزرگ، کوچک و عدد)
          </label>
          <input
            type="password"
            value={pwDraft}
            onChange={(e) => setPwDraft(e.target.value)}
            className={`${adminInputClass} kh-ltr`}
            placeholder="NewStrongPass123"
          />
        </div>
      </AdminModal>
    </div>
  );
}
