import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  Smartphone,
  Trash2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';

type SecretKey =
  | 'vapidPrivateKey'
  | 'fcmPrivateKey'
  | 'smtpPass'
  | 'donationMerchantId'
  | 'smsIrApiKey'
  | 'googleClientSecret';

type IntegrationsConfig = {
  siteName: string;
  siteUrl: string;
  defaultSeoDescription: string;
  googleSiteVerification: string;
  bingSiteVerification: string;
  yandexSiteVerification: string;
  ga4MeasurementId: string;
  robotsIndex: boolean;
  vapidPublicKey: string;
  vapidSubject: string;
  fcmProjectId: string;
  fcmClientEmail: string;
  apnsTopic: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpFrom: string;
  donationEnabled: boolean;
  donationGatewayUrl: string;
  googleClientId: string;
  publicBackupBaseUrl: string;
};

type SecretStatus = {
  key: SecretKey;
  label: string;
  configured: boolean;
  source: 'admin' | 'env' | 'none';
  masked: string;
  updatedAt: number | null;
};

type EnvItem = {
  key: string;
  label: string;
  configured: boolean;
  category: string;
};

type IntegrationsPayload = {
  version: number;
  updatedAt: number;
  updatedBy: string;
  encryptionKeyReady: boolean;
  config: IntegrationsConfig;
  secrets: Record<SecretKey, SecretStatus>;
  envReadiness: EnvItem[];
};

const CLEAR_SENTINEL = '__CLEAR__';

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
};

const inputCls =
  'w-full bg-[var(--kh-bg-canvas)] border border-[var(--kh-border-default)] rounded-xl px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-400/70 transition-colors';

function SourceBadge({ source }: { source: 'admin' | 'env' | 'none' }) {
  if (source === 'admin') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
        <CheckCircle2 size={10} /> ذخیره رمزنگاری‌شده
      </span>
    );
  }
  if (source === 'env') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 border border-sky-500/30 px-2 py-0.5 text-[10px] font-bold text-sky-300">
        <Server size={10} /> متغیر سرور (ENV)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-white/5 border border-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-400">
      تنظیم نشده
    </span>
  );
}

export function AdminIntegrationsPanel({ adminFetch, isOwner }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<IntegrationsPayload | null>(null);
  const [draft, setDraft] = useState<IntegrationsConfig | null>(null);
  const [secretDrafts, setSecretDrafts] = useState<Partial<Record<SecretKey, string>>>({});
  const [showSecrets, setShowSecrets] = useState<Partial<Record<SecretKey, boolean>>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/integrations');
      if (!res.ok) throw new Error('دریافت پیکربندی ناموفق بود.');
      const json = (await res.json()) as IntegrationsPayload;
      setData(json);
      setDraft({ ...json.config });
      setSecretDrafts({});
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در بارگذاری پیکربندی');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const setField = <K extends keyof IntegrationsConfig>(key: K, value: IntegrationsConfig[K]) => {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const save = async () => {
    if (!draft || !isOwner) return;
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/integrations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: draft,
          secrets: secretDrafts,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.message || 'ذخیره تنظیمات با خطا مواجه شد.');
      }
      setData(json as IntegrationsPayload);
      setDraft({ ...(json as IntegrationsPayload).config });
      setSecretDrafts({});
      toast.success('پیکربندی و کلیدهای API با موفقیت ذخیره شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در ذخیره تنظیمات');
    } finally {
      setSaving(false);
    }
  };

  const clearSecret = async (key: SecretKey, label: string) => {
    if (!isOwner) return;
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/integrations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secrets: { [key]: CLEAR_SENTINEL } }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.message || 'پاک‌سازی ناموفق بود.');
      setData(json as IntegrationsPayload);
      setSecretDrafts((prev) => ({ ...prev, [key]: '' }));
      toast.success(`کلید «${label}» حذف شد.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در حذف کلید');
    } finally {
      setSaving(false);
    }
  };

  const renderSecretRow = (key: SecretKey) => {
    if (!data) return null;
    const status = data.secrets[key];
    if (!status) return null;
    const visible = Boolean(showSecrets[key]);
    return (
      <div key={key} className="space-y-1.5 rounded-xl bg-black/20 border border-white/10 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
            <Lock size={12} className="text-teal-300" />
            {status.label}
          </label>
          <div className="flex items-center gap-2">
            <SourceBadge source={status.source} />
            {status.masked ? (
              <span className="text-[10px] font-mono text-slate-400" dir="ltr">
                {status.masked}
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <input
              type={visible ? 'text' : 'password'}
              dir="ltr"
              disabled={!isOwner}
              autoComplete="new-password"
              value={secretDrafts[key] || ''}
              onChange={(e) => setSecretDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
              placeholder={
                status.configured
                  ? 'برای تغییر / چرخش کلید، مقدار جدید وارد کنید...'
                  : 'مقدار کلید جدید را وارد کنید...'
              }
              className={`${inputCls} pl-9 font-mono text-xs disabled:opacity-50`}
            />
            <button
              type="button"
              onClick={() => setShowSecrets((prev) => ({ ...prev, [key]: !prev[key] }))}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              aria-label="نمایش یا مخفی‌سازی کلید"
            >
              {visible ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          {isOwner && status.source === 'admin' ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void clearSecret(key, status.label)}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-red-500/30 bg-red-500/10 text-red-200 hover:bg-red-500/20 text-xs font-bold shrink-0 disabled:opacity-50"
              title="حذف کلید ذخیره‌شده"
            >
              <Trash2 size={13} />
            </button>
          ) : null}
        </div>
      </div>
    );
  };

  if (loading || !draft || !data) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="animate-spin text-teal-400" size={32} />
      </div>
    );
  }

  return (
    <div className="space-y-6 font-sans" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <KeyRound size={20} className="text-teal-300" />
            پیکربندی و کلیدهای API
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            مدیریت یکپارچه کدهای تأیید سرچ کنسول، آنالیتیکس، اعلان‌های پوش، ایمیل، درگاه حمایت و نشانی دانلود بکاپ. کلیدهای محرمانه به‌صورت رمزنگاری‌شده (AES-256-GCM) ذخیره می‌شوند و هرگز در پاسخ‌های API بازگردانده نمی‌شوند.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading || saving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10 text-xs font-bold"
          >
            <RefreshCw size={14} /> بازخوانی
          </button>
          {isOwner ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void save()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--kh-accent)] text-[var(--kh-accent-ink)] font-bold text-sm disabled:opacity-50"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              ذخیره تغییرات
            </button>
          ) : null}
        </div>
      </div>

      {!isOwner ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center gap-2">
          <ShieldAlert size={16} className="shrink-0" />
          مشاهده وضعیت تنظیمات برای همه ادمین‌ها فعال است، اما ویرایش و چرخش کلیدهای API فقط در اختیار مالک سیستم (Owner) است.
        </div>
      ) : null}

      {!data.encryptionKeyReady ? (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200 flex items-center gap-2">
          <ShieldAlert size={16} className="shrink-0" />
          متغیر محیطی <code dir="ltr">TELEGRAM_TOKEN_ENCRYPTION_KEY</code> یا <code dir="ltr">BACKUP_ENCRYPTION_KEY</code> روی سرور تنظیم نشده است. برای ذخیره امن کلیدهای محرمانه (رمزهای جدید)، این کلید ۳۲ بایتی را روی سرور تعریف کنید.
        </div>
      ) : null}

      {/* SEO & Search Console */}
      <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-4">
        <h3 className="text-sm font-black text-teal-300 flex items-center gap-2">
          <Globe size={16} /> سرچ کنسول، وب‌مستر و آنالیتیکس
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">نام نمایشی رسانه</span>
            <input
              disabled={!isOwner}
              value={draft.siteName}
              onChange={(e) => setField('siteName', e.target.value)}
              className={inputCls}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">نشانی اصلی سایت (Site URL)</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.siteUrl}
              onChange={(e) => setField('siteUrl', e.target.value)}
              placeholder="https://khime.ir"
              className={inputCls}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">کد تأیید Google Search Console</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.googleSiteVerification}
              onChange={(e) => setField('googleSiteVerification', e.target.value)}
              placeholder="google-site-verification token"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">کد تأیید Bing Webmaster</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.bingSiteVerification}
              onChange={(e) => setField('bingSiteVerification', e.target.value)}
              placeholder="msvalidate.01 token"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">کد تأیید Yandex Webmaster</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.yandexSiteVerification}
              onChange={(e) => setField('yandexSiteVerification', e.target.value)}
              placeholder="yandex-verification token"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">شناسه Google Analytics 4</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.ga4MeasurementId}
              onChange={(e) => setField('ga4MeasurementId', e.target.value)}
              placeholder="G-XXXXXXXXXX"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5 md:col-span-2">
            <span className="text-xs font-bold text-slate-300">توضیحات پیش‌فرض متای SEO</span>
            <input
              disabled={!isOwner}
              value={draft.defaultSeoDescription}
              onChange={(e) => setField('defaultSeoDescription', e.target.value)}
              className={inputCls}
            />
          </label>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            disabled={!isOwner}
            checked={draft.robotsIndex}
            onChange={(e) => setField('robotsIndex', e.target.checked)}
            className="accent-teal-400"
          />
          اجازه ایندکس صفحات عمومی توسط موتورهای جستجو (Robots Index)
        </label>
      </section>

      {/* Push & Notifications */}
      <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-4">
        <h3 className="text-sm font-black text-teal-300 flex items-center gap-2">
          <Smartphone size={16} /> اعلان‌های پوش (Web Push / FCM / APNs) و پیامک
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">VAPID Public Key</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.vapidPublicKey}
              onChange={(e) => setField('vapidPublicKey', e.target.value)}
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">VAPID Subject</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.vapidSubject}
              onChange={(e) => setField('vapidSubject', e.target.value)}
              placeholder="mailto:admin@khime.ir"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">Firebase FCM Project ID</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.fcmProjectId}
              onChange={(e) => setField('fcmProjectId', e.target.value)}
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">Firebase Client Email</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.fcmClientEmail}
              onChange={(e) => setField('fcmClientEmail', e.target.value)}
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5 md:col-span-2">
            <span className="text-xs font-bold text-slate-300">Apple APNs Topic (Bundle ID)</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.apnsTopic}
              onChange={(e) => setField('apnsTopic', e.target.value)}
              placeholder="ir.khime.app"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
        </div>
        <div className="space-y-3 pt-1">
          {renderSecretRow('vapidPrivateKey')}
          {renderSecretRow('fcmPrivateKey')}
          {renderSecretRow('smsIrApiKey')}
        </div>
      </section>

      {/* SMTP / Email */}
      <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-4">
        <h3 className="text-sm font-black text-teal-300 flex items-center gap-2">
          <Mail size={16} /> تنظیمات ایمیل و SMTP
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">SMTP Host</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.smtpHost}
              onChange={(e) => setField('smtpHost', e.target.value)}
              placeholder="smtp.example.com"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">SMTP Port</span>
            <input
              type="number"
              dir="ltr"
              disabled={!isOwner}
              value={draft.smtpPort}
              onChange={(e) => setField('smtpPort', Number(e.target.value) || 587)}
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">نام کاربری SMTP</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.smtpUser}
              onChange={(e) => setField('smtpUser', e.target.value)}
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">آدرس فرستنده (From)</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.smtpFrom}
              onChange={(e) => setField('smtpFrom', e.target.value)}
              placeholder="no-reply@khime.ir"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
        </div>
        {renderSecretRow('smtpPass')}
      </section>

      {/* Payments, OAuth & Backup Base URL */}
      <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-4">
        <h3 className="text-sm font-black text-teal-300 flex items-center gap-2">
          <CreditCard size={16} /> درگاه حمایت مالی، OAuth و دامنه دانلود بکاپ
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">نشانی درگاه حمایت مالی</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.donationGatewayUrl}
              onChange={(e) => setField('donationGatewayUrl', e.target.value)}
              placeholder="https://pay.example.com/..."
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300">Google OAuth Client ID</span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.googleClientId}
              onChange={(e) => setField('googleClientId', e.target.value)}
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
          <label className="space-y-1.5 md:col-span-2">
            <span className="text-xs font-bold text-slate-300">
              دامنه لینک دانلود امن بکاپ (برای ارسال لینک بکاپ‌های بالای ۵۰MB به تلگرام)
            </span>
            <input
              dir="ltr"
              disabled={!isOwner}
              value={draft.publicBackupBaseUrl}
              onChange={(e) => setField('publicBackupBaseUrl', e.target.value)}
              placeholder="https://khime.ir (در صورت خالی بودن از نشانی سایت یا APP_URL استفاده می‌شود)"
              className={`${inputCls} font-mono text-xs`}
            />
          </label>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            disabled={!isOwner}
            checked={draft.donationEnabled}
            onChange={(e) => setField('donationEnabled', e.target.checked)}
            className="accent-teal-400"
          />
          فعال‌بودن بخش حمایت مالی در اپلیکیشن
        </label>
        <div className="space-y-3 pt-1">
          {renderSecretRow('donationMerchantId')}
          {renderSecretRow('googleClientSecret')}
        </div>
      </section>

      {/* Read-only Environment Readiness */}
      <section className="bg-[var(--kh-bg-elevated)] rounded-2xl border border-white/10 p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-black text-slate-200 flex items-center gap-2">
          <Server size={16} className="text-teal-300" /> وضعیت متغیرهای اصلی سرور (فقط‌خواندنی)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {data.envReadiness.map((item) => (
            <div
              key={item.key}
              className="flex items-center justify-between gap-2 rounded-xl bg-black/20 border border-white/10 px-3 py-2.5"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-200 truncate">{item.label}</div>
                <div className="text-[10px] font-mono text-slate-500 truncate" dir="ltr">
                  {item.key}
                </div>
              </div>
              {item.configured ? (
                <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
              ) : (
                <XCircle size={16} className="text-slate-500 shrink-0" />
              )}
            </div>
          ))}
        </div>
        {data.updatedAt ? (
          <p className="text-[11px] text-slate-500">
            آخرین بروزرسانی: {new Date(data.updatedAt).toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' })} توسط{' '}
            <span className="text-slate-300 font-bold">{data.updatedBy || 'owner'}</span>
          </p>
        ) : null}
      </section>
    </div>
  );
}
