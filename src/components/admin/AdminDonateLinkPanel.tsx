import React, { useCallback, useEffect, useState } from 'react';
import { Coffee, ExternalLink, Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';

type DonateConfig = {
  enabled: boolean;
  url: string;
  label: string;
};

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

export function AdminDonateLinkPanel({ adminFetch }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState<DonateConfig>({
    enabled: false,
    url: '',
    label: 'حمایت مالی',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/donate-link');
      if (!res.ok) throw new Error('load_failed');
      const data = await res.json();
      const c = data.config || {};
      setConfig({
        enabled: c.enabled === true,
        url: String(c.url || ''),
        label: String(c.label || 'حمایت مالی'),
      });
    } catch {
      toast.error('بارگذاری تنظیمات دونیت ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/donate-link', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(String(data.message || 'ذخیره ناموفق بود'));
        return;
      }
      toast.success('لینک دونیت ذخیره شد');
      void load();
    } catch {
      toast.error('ذخیره ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="animate-spin text-teal-400" size={32} />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-2xl" dir="rtl">
      <div>
        <h2 className="text-2xl font-black text-white flex items-center gap-2">
          <Coffee size={24} className="text-amber-400" />
          لینک دونیت / حمایت مالی
        </h2>
        <p className="text-slate-400 text-sm mt-1">
          وقتی فعال باشد، گزینه «{config.label || 'حمایت مالی'}» در منوی پروفایل اپ برای کاربران نمایش داده می‌شود و به سایت خارجی هدایت می‌کند.
        </p>
      </div>

      <div className="bg-[var(--kh-bg-elevated)] rounded-[var(--kh-radius-lg)] border border-white/5 p-6 space-y-5">
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={config.enabled}
            onChange={(e) => setConfig((c) => ({ ...c, enabled: e.target.checked }))}
            className="w-4 h-4 rounded accent-teal-500"
          />
          <span className="font-bold text-white">نمایش در منوی اپ</span>
        </label>

        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">عنوان در منو</label>
          <input
            type="text"
            value={config.label}
            onChange={(e) => setConfig((c) => ({ ...c, label: e.target.value }))}
            placeholder="حمایت مالی"
            maxLength={80}
            className="w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-[var(--kh-border-accent)]"
          />
        </div>

        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">آدرس لینک</label>
          <input
            type="url"
            dir="ltr"
            value={config.url}
            onChange={(e) => setConfig((c) => ({ ...c, url: e.target.value }))}
            placeholder="https://example.com/donate"
            className="w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-[var(--kh-border-accent)] font-mono"
          />
          <p className="text-[11px] text-slate-500">فقط http یا https — در تب جدید باز می‌شود.</p>
        </div>

        {config.url.trim() ? (
          <a
            href={config.url.startsWith('http') ? config.url : `https://${config.url}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 text-xs text-teal-400 hover:text-teal-300"
          >
            <ExternalLink size={14} />
            پیش‌نمایش لینک
          </a>
        ) : null}

        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className="inline-flex items-center gap-2 bg-[var(--kh-accent)] hover:bg-[var(--kh-accent-hover)] disabled:opacity-50 text-[var(--kh-accent-ink)] px-5 py-2.5 rounded-xl text-sm font-bold transition"
        >
          {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
          ذخیره
        </button>
      </div>
    </div>
  );
}
