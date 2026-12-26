import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  ExternalLink,
  Link2,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AdminButton,
  AdminSection,
  adminInputClass,
} from './ui/AdminPrimitives';

type AdminFetchFn = (input: string, init?: RequestInit) => Promise<Response>;

type SiteLinkPlacement = 'drawer' | 'footer' | 'both';

interface SiteLinkItemDto {
  id: string;
  label: string;
  url: string;
  placement: SiteLinkPlacement;
  enabled: boolean;
  order: number;
  openInNewTab: boolean;
}

interface AppDownloadLinksDto {
  androidDirectUrl: string;
  cafeBazaarUrl: string;
  myketUrl: string;
}

interface SiteLinksConfigDto {
  version: 1;
  updatedAt: number;
  links: SiteLinkItemDto[];
  appDownloads: AppDownloadLinksDto;
}

export const AdminSiteLinksSection: React.FC<{ adminFetch: AdminFetchFn }> = ({ adminFetch }) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [links, setLinks] = useState<SiteLinkItemDto[]>([]);
  const [appDownloads, setAppDownloads] = useState<AppDownloadLinksDto>({
    androidDirectUrl: '',
    cafeBazaarUrl: '',
    myketUrl: '',
  });
  const [updatedAt, setUpdatedAt] = useState<number>(0);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/site-links');
      if (!res.ok) throw new Error('load_failed');
      const data = await res.json();
      const cfg = (data?.config || {}) as Partial<SiteLinksConfigDto>;
      setLinks(Array.isArray(cfg.links) ? cfg.links : []);
      setAppDownloads({
        androidDirectUrl: String(cfg.appDownloads?.androidDirectUrl || ''),
        cafeBazaarUrl: String(cfg.appDownloads?.cafeBazaarUrl || ''),
        myketUrl: String(cfg.appDownloads?.myketUrl || ''),
      });
      setUpdatedAt(Number(cfg.updatedAt) || 0);
    } catch {
      toast.error('خطا در دریافت تنظیمات لینک‌های منو و دانلود اپلیکیشن.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const updateLink = (idx: number, patch: Partial<SiteLinkItemDto>) => {
    setLinks((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const moveLink = (idx: number, dir: -1 | 1) => {
    setLinks((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[idx];
      copy[idx] = copy[target];
      copy[target] = temp;
      return copy.map((item, i) => ({ ...item, order: (i + 1) * 10 }));
    });
  };

  const addLink = () => {
    const id = `link-${Date.now().toString(36)}`;
    setLinks((prev) => [
      ...prev,
      {
        id,
        label: 'پیوند جدید',
        url: '',
        placement: 'both',
        enabled: true,
        order: (prev.length + 1) * 10,
        openInNewTab: true,
      },
    ]);
  };

  const removeLink = (idx: number) => {
    setLinks((prev) =>
      prev
        .filter((_, i) => i !== idx)
        .map((item, i) => ({ ...item, order: (i + 1) * 10 })),
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = {
        version: 1,
        links: links.map((item, idx) => ({
          ...item,
          label: item.label.trim() || 'پیوند',
          url: item.url.trim(),
          order: (idx + 1) * 10,
        })),
        appDownloads: {
          androidDirectUrl: appDownloads.androidDirectUrl.trim(),
          cafeBazaarUrl: appDownloads.cafeBazaarUrl.trim(),
          myketUrl: appDownloads.myketUrl.trim(),
        },
      };
      const res = await adminFetch('/api/admin/site-links', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.message || 'ذخیره تنظیمات ناموفق بود.');
        return;
      }
      const cfg = data?.config as SiteLinksConfigDto | undefined;
      if (cfg) {
        setLinks(cfg.links);
        setAppDownloads(cfg.appDownloads);
        setUpdatedAt(cfg.updatedAt || Date.now());
      }
      toast.success('لینک‌های منو، فوتر و دانلود اپلیکیشن ذخیره شد.');
    } catch {
      toast.error('خطا در ارتباط با سرور برای ذخیره تنظیمات.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminSection
      title="لینک‌های منو، فوتر و دانلود اپلیکیشن"
      description="مدیریت پیوندهای وب‌سرویس مستقل (درباره ما، تماس با ما، حمایت، قوانین) در کشوی موبایل و فوتر سایت، همراه با لینک‌های دانلود اندروید."
      actions={
        <div className="flex items-center gap-2">
          <AdminButton
            variant="secondary"
            size="sm"
            onClick={() => void loadConfig()}
            disabled={loading || saving}
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            بارگذاری مجدد
          </AdminButton>
          <AdminButton
            variant="primary"
            size="sm"
            onClick={() => void handleSave()}
            disabled={loading || saving}
          >
            <Save size={14} />
            {saving ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
          </AdminButton>
        </div>
      }
    >
      <div className="space-y-6" dir="rtl">
        {/* Android App Download Links */}
        <div className="rounded-xl border border-white/[0.08] bg-black/25 p-4 space-y-3.5">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Download size={16} className="text-teal-400" />
            <span>لینک‌های دانلود اپلیکیشن اندروید (دکمه «باز کردن اپلیکیشن» موبایل)</span>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            کاربران اندروید با زدن دکمه «باز کردن اپلیکیشن» در هدر موبایل، این گزینه‌ها را می‌بینند. کاربران آیفون به‌صورت خودکار راهنمای افزودن به صفحه اصلی (Add to Home Screen) را دریافت می‌کنند.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="space-y-1.5 text-xs text-slate-300">
              <span className="font-semibold block">دانلود مستقیم (APK)</span>
              <input
                type="url"
                dir="ltr"
                value={appDownloads.androidDirectUrl}
                onChange={(e) =>
                  setAppDownloads((prev) => ({ ...prev, androidDirectUrl: e.target.value }))
                }
                placeholder="https://dl.khime.app/khime.apk"
                className={adminInputClass}
              />
            </label>

            <label className="space-y-1.5 text-xs text-slate-300">
              <span className="font-semibold block">لینک کافه‌بازار</span>
              <input
                type="url"
                dir="ltr"
                value={appDownloads.cafeBazaarUrl}
                onChange={(e) =>
                  setAppDownloads((prev) => ({ ...prev, cafeBazaarUrl: e.target.value }))
                }
                placeholder="https://cafebazaar.ir/app/com.khime.app"
                className={adminInputClass}
              />
            </label>

            <label className="space-y-1.5 text-xs text-slate-300">
              <span className="font-semibold block">لینک مایکت</span>
              <input
                type="url"
                dir="ltr"
                value={appDownloads.myketUrl}
                onChange={(e) =>
                  setAppDownloads((prev) => ({ ...prev, myketUrl: e.target.value }))
                }
                placeholder="https://myket.ir/app/com.khime.app"
                className={adminInputClass}
              />
            </label>
          </div>
        </div>

        {/* Navigation / Drawer / Footer Links */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <Link2 size={16} className="text-teal-400" />
              <span>پیوندهای کشوی موبایل و فوتر سایت</span>
            </div>
            <AdminButton variant="secondary" size="sm" onClick={addLink}>
              <Plus size={14} />
              افزودن پیوند
            </AdminButton>
          </div>

          <div className="space-y-2.5">
            {links.map((item, idx) => (
              <div
                key={item.id}
                className="rounded-xl border border-white/[0.08] bg-black/20 p-3.5 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center"
              >
                <div className="lg:col-span-3 space-y-1">
                  <span className="text-[11px] text-slate-400 block">عنوان</span>
                  <input
                    type="text"
                    value={item.label}
                    onChange={(e) => updateLink(idx, { label: e.target.value })}
                    placeholder="مثلاً: درباره ما"
                    className={adminInputClass}
                  />
                </div>

                <div className="lg:col-span-4 space-y-1">
                  <span className="text-[11px] text-slate-400 block">نشانی (URL)</span>
                  <input
                    type="url"
                    dir="ltr"
                    value={item.url}
                    onChange={(e) => updateLink(idx, { url: e.target.value })}
                    placeholder="https://khime.app/about"
                    className={adminInputClass}
                  />
                </div>

                <div className="lg:col-span-2 space-y-1">
                  <span className="text-[11px] text-slate-400 block">محل نمایش</span>
                  <select
                    value={item.placement}
                    onChange={(e) =>
                      updateLink(idx, { placement: e.target.value as SiteLinkPlacement })
                    }
                    className={adminInputClass}
                  >
                    <option value="both">کشوی موبایل و فوتر</option>
                    <option value="drawer">فقط کشوی موبایل</option>
                    <option value="footer">فقط فوتر</option>
                  </select>
                </div>

                <div className="lg:col-span-3 flex flex-wrap items-center justify-between lg:justify-end gap-2 pt-2 lg:pt-5">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.enabled}
                      onChange={(e) => updateLink(idx, { enabled: e.target.checked })}
                      className="rounded border-white/20 bg-black/40 text-teal-500"
                    />
                    <span>فعال</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={item.openInNewTab}
                      onChange={(e) => updateLink(idx, { openInNewTab: e.target.checked })}
                      className="rounded border-white/20 bg-black/40 text-teal-500"
                    />
                    <ExternalLink size={12} className="text-slate-400" />
                  </label>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveLink(idx, -1)}
                      disabled={idx === 0}
                      className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                      aria-label="بالا"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveLink(idx, 1)}
                      disabled={idx === links.length - 1}
                      className="p-1.5 rounded-lg border border-white/10 text-slate-300 hover:bg-white/10 disabled:opacity-30 cursor-pointer"
                      aria-label="پایین"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeLink(idx)}
                      className="p-1.5 rounded-lg border border-red-500/25 text-red-300 hover:bg-red-500/15 cursor-pointer"
                      aria-label="حذف"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </div>
            ))}

            {links.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 py-6 text-center text-xs text-slate-400">
                هنوز پیوندی اضافه نشده است. روی «افزودن پیوند» کلیک کنید.
              </div>
            ) : null}
          </div>

          <p className="text-[11px] text-slate-500">
            پیوندهایی که نشانی خالی داشته باشند یا غیرفعال شوند، در سایت و کشوی موبایل نمایش داده نمی‌شوند.
            {updatedAt > 0 ? (
              <span className="mr-2 tabular-nums">
                آخرین به‌روزرسانی: {new Date(updatedAt).toLocaleString('fa-IR')}
              </span>
            ) : null}
          </p>
        </div>
      </div>
    </AdminSection>
  );
};
