import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Megaphone,
  RefreshCw,
  Save,
  Send,
  Shield,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AdminButton,
  AdminPageHeader,
  AdminSection,
  adminInputClass,
  adminTextareaClass,
} from './ui/AdminPrimitives';

type LogEntry = {
  id: string;
  at: number;
  level: 'info' | 'warn' | 'error';
  category: string;
  actor: string;
  message: string;
};

type EitaaBotConfigPayload = {
  enabled: boolean;
  botTokenConfigured: boolean;
  botTokenSource: 'admin' | 'env' | 'none';
  botTokenMasked: string;
  tokenStorageState: 'encrypted' | 'env' | 'key_unavailable' | 'none';
  tokenEncryptionKeyConfigured: boolean;
  appUsername: string;
  appUsernameSource: 'admin' | 'env' | 'none';
  supportId: string;
  supportIdSource: 'admin' | 'env' | 'none';
  channelId: string;
  channelIdSource: 'admin' | 'env' | 'none';
  miniAppUrl: string;
  authMaxAgeSeconds: number;
  autoRegistrationEnabled: boolean;
  writeAccessPromptEnabled: boolean;
  welcomeMessageEnabled: boolean;
  welcomeMessageText: string;
  lastTestAt: number | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  activityLog: LogEntry[];
  updatedAt: number;
};

type EitaaBotStats = {
  totalEitaaUsers: number;
  autoRegisteredLast7Days: number;
  writeAccessOptInCount: number;
  transitionalUsersCount: number;
  suspendedEitaaCount: number;
};

type Props = {
  adminFetch: (input: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
};

function faNum(n: number | null | undefined): string {
  return Number(n || 0).toLocaleString('fa-IR');
}

function fmtDate(ts: number | null): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('fa-IR');
  } catch {
    return '—';
  }
}

type ParsedApiJson = {
  ok?: boolean;
  viewerRole?: 'owner' | 'limited';
  message?: string;
  error?: string | { code?: string; message?: string };
  attempted?: number;
  sent?: number;
  failed?: number;
  config?: EitaaBotConfigPayload;
  stats?: EitaaBotStats;
};

async function readApiResponse(res: Response): Promise<{ json: ParsedApiJson; rawText: string }> {
  const rawText = await res.text().catch(() => '');
  try {
    const parsed = rawText ? (JSON.parse(rawText) as ParsedApiJson) : {};
    return { json: parsed && typeof parsed === 'object' ? parsed : {}, rawText };
  } catch {
    return { json: {}, rawText };
  }
}

function formatApiFailure(
  res: Response,
  json: ParsedApiJson,
  rawText: string,
  fallback: string,
): string {
  const errObj = json.error && typeof json.error === 'object' ? json.error : null;
  const errCode = errObj?.code ? String(errObj.code).trim() : '';
  const errMsg = errObj?.message ? String(errObj.message).trim() : '';
  const raw = String(json.message || (typeof json.error === 'string' ? json.error : '') || errMsg || '').trim();

  if (raw === 'csrf_origin_denied' || raw === 'csrf_referer_denied' || raw === 'csrf_cross_site_denied') {
    return 'درخواست توسط محافظ امنیتی دامنه (CSRF) رد شد. دامنه فعلی پنل را در متغیر MONTIBOX_ALLOWED_HOSTS سرور تنظیم کنید.';
  }
  if (raw === 'csrf_header_required') {
    return 'هدر امنیتی درخواست ارسال نشده است؛ صفحه را رفرش کنید.';
  }
  if (raw === 'session_revoked' || res.status === 401) {
    return 'نشست ادمین منقضی یا لغو شده است؛ از پنل خارج شده و دوباره وارد شوید.';
  }
  if (res.status === 404) {
    return 'مسیر API ربات ایتا روی سرور یافت نشد (سرور را با بیلد جدید ری‌استارت کنید).';
  }
  if (raw) {
    return raw;
  }
  if (errCode) {
    return `${fallback} (${errCode} · HTTP ${res.status})`;
  }
  if (res.status === 403) {
    const looksHtml = /<\s*(?:!doctype|html|head|body|title|h1)/i.test(rawText);
    return looksHtml
      ? 'فایروال یا وب‌سرور (Nginx/WAF/CDN) درخواست را با کد ۴۰۳ مسدود کرد؛ تنظیمات WAF سرور یا لاگ پروکسی را بررسی کنید.'
      : `دسترسی به این درخواست با خطای HTTP 403 رد شد (پاسخ سرور فاقد جزئیات JSON بود).`;
  }
  return `${fallback} (HTTP ${res.status})`;
}

export function AdminEitaaBotPanel({ adminFetch, isOwner }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [confirmBroadcast, setConfirmBroadcast] = useState(false);

  const [serverData, setServerData] = useState<EitaaBotConfigPayload | null>(null);
  const [serverRole, setServerRole] = useState<'owner' | 'limited' | null>(null);
  const [actionError, setActionError] = useState('');
  const [stats, setStats] = useState<EitaaBotStats | null>(null);

  const effectiveIsOwner = serverRole ? serverRole === 'owner' : isOwner;

  const [enabled, setEnabled] = useState(true);
  const [tokenDraft, setTokenDraft] = useState('');
  const [appUsername, setAppUsername] = useState('');
  const [supportId, setSupportId] = useState('');
  const [channelId, setChannelId] = useState('');
  const [miniAppUrl, setMiniAppUrl] = useState('https://web.khime.app/eitaa');
  const [authMaxAgeSeconds, setAuthMaxAgeSeconds] = useState(86400);
  const [autoRegistrationEnabled, setAutoRegistrationEnabled] = useState(true);
  const [writeAccessPromptEnabled, setWriteAccessPromptEnabled] = useState(true);
  const [welcomeMessageEnabled, setWelcomeMessageEnabled] = useState(false);
  const [welcomeMessageText, setWelcomeMessageText] = useState('');

  const [msgTarget, setMsgTarget] = useState('');
  const [msgText, setMsgText] = useState('');
  const [broadcastText, setBroadcastText] = useState('');

  const applyPayload = useCallback((cfg: EitaaBotConfigPayload) => {
    setServerData(cfg);
    setEnabled(cfg.enabled !== false);
    setAppUsername(cfg.appUsername || '');
    setSupportId(cfg.supportId || '');
    setChannelId(cfg.channelId || '');
    setMiniAppUrl(cfg.miniAppUrl || 'https://web.khime.app/eitaa');
    setAuthMaxAgeSeconds(cfg.authMaxAgeSeconds || 86400);
    setAutoRegistrationEnabled(cfg.autoRegistrationEnabled !== false);
    setWriteAccessPromptEnabled(cfg.writeAccessPromptEnabled !== false);
    setWelcomeMessageEnabled(cfg.welcomeMessageEnabled === true);
    setWelcomeMessageText(cfg.welcomeMessageText || '');
    setMsgTarget((prev) => prev || cfg.channelId || '');
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, statsRes] = await Promise.all([
        adminFetch('/api/admin/eitaa-bot/config'),
        adminFetch('/api/admin/eitaa-bot/stats'),
      ]);
      if (cfgRes.ok) {
        const { json: cfgJson } = await readApiResponse(cfgRes);
        if (cfgJson.viewerRole) setServerRole(cfgJson.viewerRole);
        if (cfgJson.config) applyPayload(cfgJson.config);
      } else {
        const { json, rawText } = await readApiResponse(cfgRes);
        const msg = formatApiFailure(cfgRes, json, rawText, 'خواندن تنظیمات ربات ایتا ناموفق بود.');
        setActionError(msg);
        toast.error(msg);
      }
      if (statsRes.ok) {
        const { json: statsJson } = await readApiResponse(statsRes);
        if (statsJson.stats) setStats(statsJson.stats);
      }
    } catch {
      toast.error('خطا در دریافت اطلاعات ربات ایتا');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, applyPayload]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async () => {
    setSaving(true);
    setActionError('');
    try {
      const body: Record<string, unknown> = {
        enabled,
        appUsername: appUsername.trim(),
        supportId: supportId.trim(),
        channelId: channelId.trim(),
        miniAppUrl: miniAppUrl.trim(),
        autoRegistrationEnabled,
        writeAccessPromptEnabled,
        welcomeMessageEnabled,
        welcomeMessageText: welcomeMessageText.trim(),
      };
      if (effectiveIsOwner) {
        body.authMaxAgeSeconds = Number(authMaxAgeSeconds) || 86400;
        if (tokenDraft.trim()) {
          body.botToken = tokenDraft.trim();
        }
      }
      const res = await adminFetch('/api/admin/eitaa-bot/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const { json, rawText } = await readApiResponse(res);
      if (!res.ok || json.ok === false) {
        const msg = formatApiFailure(res, json, rawText, 'ذخیره تنظیمات ربات ایتا ناموفق بود.');
        setActionError(msg);
        toast.error(msg);
        return;
      }
      setTokenDraft('');
      if (json.viewerRole) setServerRole(json.viewerRole);
      if (json.config) applyPayload(json.config);
      toast.success('تنظیمات ربات ایتا ذخیره و بلافاصله اعمال شد.');
    } catch {
      const msg = 'خطای شبکه هنگام ذخیره تنظیمات ایتا';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleClearToken = async () => {
    if (!effectiveIsOwner) return;
    setSaving(true);
    setActionError('');
    try {
      const res = await adminFetch('/api/admin/eitaa-bot/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearBotToken: true }),
      });
      const { json, rawText } = await readApiResponse(res);
      if (!res.ok || json.ok === false) {
        const msg = formatApiFailure(res, json, rawText, 'حذف توکن انجام نشد.');
        setActionError(msg);
        toast.error(msg);
        return;
      }
      setTokenDraft('');
      if (json.viewerRole) setServerRole(json.viewerRole);
      if (json.config) applyPayload(json.config);
      toast.success('توکن ذخیره‌شده در پنل حذف شد (در صورت وجود، متغیر محیطی استفاده می‌شود).');
    } catch {
      const msg = 'خطای شبکه هنگام حذف توکن ایتا';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (sendTestToChannel: boolean) => {
    setTesting(true);
    setActionError('');
    try {
      const payload: Record<string, unknown> = { sendTestToChannel };
      if (effectiveIsOwner && tokenDraft.trim()) payload.botToken = tokenDraft.trim();
      if (channelId.trim()) payload.channelId = channelId.trim();
      const res = await adminFetch('/api/admin/eitaa-bot/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const { json, rawText } = await readApiResponse(res);
      if (json.config) applyPayload(json.config);
      if (res.ok && json.ok) {
        toast.success(json.message || 'اتصال به ربات ایتا برقرار است.');
      } else {
        const msg = formatApiFailure(res, json, rawText, 'تست اتصال ربات ایتا ناموفق بود.');
        setActionError(msg);
        toast.error(msg);
      }
    } catch {
      const msg = 'خطا در اجرای تست اتصال ایتا';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  };

  const handleSendMessage = async () => {
    if (!msgText.trim()) {
      toast.error('متن پیام را وارد کنید.');
      return;
    }
    setSendingMsg(true);
    setActionError('');
    try {
      const res = await adminFetch('/api/admin/eitaa-bot/send-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: msgTarget.trim() || channelId.trim(),
          text: msgText.trim(),
        }),
      });
      const { json, rawText } = await readApiResponse(res);
      if (json.config) applyPayload(json.config);
      if (res.ok && json.ok) {
        toast.success('پیام در ایتا ارسال شد.');
        setMsgText('');
      } else {
        const msg = formatApiFailure(res, json, rawText, 'ارسال پیام در ایتا ناموفق بود.');
        setActionError(msg);
        toast.error(msg);
      }
    } catch {
      const msg = 'خطای شبکه هنگام ارسال پیام';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setSendingMsg(false);
    }
  };

  const handleBroadcast = async () => {
    if (!broadcastText.trim()) {
      toast.error('متن اطلاع‌رسانی همگانی را وارد کنید.');
      return;
    }
    setBroadcasting(true);
    setConfirmBroadcast(false);
    setActionError('');
    try {
      const res = await adminFetch('/api/admin/eitaa-bot/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: broadcastText.trim() }),
      });
      const { json, rawText } = await readApiResponse(res);
      if (json.config) applyPayload(json.config);
      if (res.ok && json.ok) {
        toast.success(`ارسال شد: ${faNum(json.sent)} موفق، ${faNum(json.failed)} ناموفق از ${faNum(json.attempted)} کاربر دارای مجوز.`);
        setBroadcastText('');
      } else {
        const msg = formatApiFailure(res, json, rawText, 'ارسال همگانی ناموفق بود.');
        setActionError(msg);
        toast.error(msg);
      }
    } catch {
      const msg = 'خطای شبکه در ارسال همگانی';
      setActionError(msg);
      toast.error(msg);
    } finally {
      setBroadcasting(false);
    }
  };

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} کپی شد.`);
    } catch {
      toast.error('کپی انجام نشد.');
    }
  };

  if (loading && !serverData) {
    return (
      <div className="flex items-center justify-center py-24 text-orange-400">
        <Loader2 className="animate-spin" size={28} />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl" dir="rtl">
      <AdminPageHeader
        title="ربات و برنامک ایتا"
        description="مقداردهی امن EITAA_BOT_TOKEN، یوزرنیم برنامک (EITAA_APP_USERNAME)، آیدی پشتیبانی (EITAA_SUPPORT_ID)، ورود خودکار، ارسال پیام و پایش کاربران ایتا."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <AdminButton variant="secondary" onClick={() => void loadAll()} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              بروزرسانی
            </AdminButton>
            <AdminButton variant="primary" onClick={() => void handleSave()} disabled={saving}>
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              ذخیره تنظیمات
            </AdminButton>
          </div>
        }
      />

      {/* KPI summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-xs text-gray-400">وضعیت برنامک و توکن</p>
          <p className="text-sm font-black mt-1 text-white">
            {!serverData?.enabled
              ? 'غیرفعال'
              : serverData?.botTokenConfigured
                ? 'آماده و فعال'
                : 'نیازمند توکن'}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">
            {serverData?.botTokenSource === 'admin'
              ? 'توکن از پنل مدیریت'
              : serverData?.botTokenSource === 'env'
                ? 'توکن از متغیر محیطی'
                : 'EITAA_BOT_TOKEN خالی است'}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-xs text-gray-400">کل کاربران ایتا</p>
          <p className="text-sm font-black mt-1 text-white tabular-nums">
            {stats ? faNum(stats.totalEitaaUsers) : '—'}
          </p>
          <p className="text-[11px] text-gray-500 mt-1 tabular-nums">
            {stats ? `۷ روز اخیر: +${faNum(stats.autoRegisteredLast7Days)}` : '—'}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-xs text-gray-400">مجوز ارسال پیام (Opt-In)</p>
          <p className="text-sm font-black mt-1 text-white tabular-nums">
            {stats ? faNum(stats.writeAccessOptInCount) : '—'}
          </p>
          <p className="text-[11px] text-gray-500 mt-1">مطابق قوانین ایتا</p>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-xs text-gray-400">کاربران انتقالی</p>
          <p className="text-sm font-black mt-1 text-white tabular-nums">
            {stats ? faNum(stats.transitionalUsersCount) : '—'}
          </p>
          <p className="text-[11px] text-gray-500 mt-1 tabular-nums">
            {stats && stats.suspendedEitaaCount > 0
              ? `مسدودشده: ${faNum(stats.suspendedEitaaCount)}`
              : 'متصل به حساب شماره موبایل'}
          </p>
        </div>
      </div>

      {actionError ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-100"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle size={16} className="text-rose-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed break-words">{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            aria-label="بستن خطا"
            className="text-rose-300 hover:text-white shrink-0"
          >
            <X size={15} />
          </button>
        </div>
      ) : null}

      {serverData?.lastTestError ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          آخرین خطای تست اتصال ({fmtDate(serverData.lastTestAt)}):{' '}
          <span dir="ltr" className="font-mono">{serverData.lastTestError}</span>
        </div>
      ) : null}

      {/* 1. Core Credentials & Env Variables */}
      <AdminSection
        title="متغیرها و اطلاعات اتصال ایتا"
        description="تغییرات بلافاصله و بدون نیاز به ری‌استارت سرور اعمال می‌شوند. توکن ربات با AES-256-GCM رمزنگاری شده و هرگز به صورت متن خام برگردانده نمی‌شود."
      >
        <div className="space-y-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 accent-orange-500"
            />
            <span className="text-sm font-bold text-white">فعال‌سازی ربات و برنامک ایتا</span>
          </label>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                  <Shield size={13} className="text-orange-400" />
                  توکن ربات ایتا <span dir="ltr" className="font-mono text-[11px] text-gray-500">EITAA_BOT_TOKEN</span>
                </span>
                <input
                  type="password"
                  dir="ltr"
                  disabled={!effectiveIsOwner}
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  placeholder={
                    serverData?.botTokenConfigured
                      ? `ذخیره شده (${serverData.botTokenMasked}) — برای تغییر وارد کنید`
                      : 'bot123456:...'
                  }
                  className={adminInputClass}
                />
              </label>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-500">
                <span>
                  منبع: {serverData?.botTokenSource === 'admin' ? 'پنل مدیریت' : serverData?.botTokenSource === 'env' ? 'متغیر محیطی سرور' : 'تنظیم نشده'}
                  {serverData?.tokenStorageState === 'encrypted' ? ' · رمزنگاری‌شده' : ''}
                  {serverData?.tokenStorageState === 'key_unavailable' ? ' · کلید رمزگشایی در دسترس نیست' : ''}
                </span>
                {effectiveIsOwner && serverData?.botTokenSource === 'admin' ? (
                  <button
                    type="button"
                    onClick={() => void handleClearToken()}
                    disabled={saving}
                    className="inline-flex items-center gap-1 text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 size={12} />
                    حذف توکن پنل
                  </button>
                ) : null}
              </div>
              {serverData && serverData.tokenEncryptionKeyConfigured === false ? (
                <p className="text-[11px] text-amber-300">
                  برای ذخیره امن توکن جدید در پنل، متغیر محیطی TELEGRAM_TOKEN_ENCRYPTION_KEY (یا BACKUP_ENCRYPTION_KEY) با حداقل ۳۲ بایت باید روی سرور تنظیم شود؛ در غیر این صورت از EITAA_BOT_TOKEN در .env استفاده کنید.
                </p>
              ) : null}
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                نام کاربری برنامک <span dir="ltr" className="font-mono text-[11px] text-gray-500">EITAA_APP_USERNAME</span>
              </span>
              <input
                type="text"
                dir="ltr"
                value={appUsername}
                onChange={(e) => setAppUsername(e.target.value)}
                placeholder="khime_app_bot"
                className={adminInputClass}
              />
              <span className="text-[11px] text-gray-500 block">
                بدون @ وارد شود. لینک برنامک: <span dir="ltr" className="font-mono">{appUsername ? `https://eitaa.com/${appUsername.replace(/^@+/, '')}` : '—'}</span>
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                آیدی پشتیبانی در ایتا <span dir="ltr" className="font-mono text-[11px] text-gray-500">EITAA_SUPPORT_ID</span>
              </span>
              <input
                type="text"
                dir="ltr"
                value={supportId}
                onChange={(e) => setSupportId(e.target.value)}
                placeholder="khime_support"
                className={adminInputClass}
              />
              <span className="text-[11px] text-gray-500 block">
                در بخش قوانین و تنظیمات برنامک ایتا نمایش داده می‌شود.
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                شناسه/آیدی کانال ایتا <span dir="ltr" className="font-mono text-[11px] text-gray-500">EITAA_CHANNEL_ID</span>
              </span>
              <input
                type="text"
                dir="ltr"
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                placeholder="khime_channel یا شناسه عددی"
                className={adminInputClass}
              />
              <span className="text-[11px] text-gray-500 block">
                برای تست اتصال و ارسال پیام به کانال رسمی ایتا (از طریق ایتایار).
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-gray-300">آدرس وب برنامک (Mini App URL)</span>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    dir="ltr"
                    value={miniAppUrl}
                    onChange={(e) => setMiniAppUrl(e.target.value)}
                    placeholder="https://web.khime.app/eitaa"
                    className={adminInputClass}
                  />
                  <AdminButton
                    variant="secondary"
                    onClick={() => void copyText(miniAppUrl, 'آدرس برنامک')}
                    aria-label="کپی آدرس برنامک"
                  >
                    <Copy size={14} />
                  </AdminButton>
                </div>
              </label>
              <a
                href={miniAppUrl || '/eitaa'}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-orange-400 hover:text-orange-300"
              >
                <ExternalLink size={12} />
                باز کردن پیش‌نمایش برنامک ایتا
              </a>
            </div>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                حداکثر اعتبار نشست (ثانیه) <span dir="ltr" className="font-mono text-[11px] text-gray-500">EITAA_AUTH_MAX_AGE_SECONDS</span>
              </span>
              <input
                type="number"
                dir="ltr"
                min={60}
                max={604800}
                disabled={!effectiveIsOwner}
                value={authMaxAgeSeconds}
                onChange={(e) => setAuthMaxAgeSeconds(Number(e.target.value))}
                className={adminInputClass}
              />
              <span className="text-[11px] text-gray-500 block">
                پیش‌فرض: ۸۶۴۰۰ ثانیه (۲۴ ساعت). بازه مجاز: ۶۰ تا ۶۰۴۸۰۰ ثانیه.
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <AdminButton variant="secondary" onClick={() => void handleTest(false)} disabled={testing || !effectiveIsOwner}>
              {testing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              تست اتصال ربات
            </AdminButton>
            <AdminButton
              variant="secondary"
              onClick={() => void handleTest(true)}
              disabled={testing || !effectiveIsOwner || !channelId.trim()}
            >
              <Send size={14} />
              ارسال پیام تست به کانال
            </AdminButton>
            {serverData?.lastTestAt ? (
              <span className={`text-[11px] ${serverData.lastTestOk ? 'text-emerald-400' : 'text-amber-300'}`}>
                آخرین تست: {fmtDate(serverData.lastTestAt)} ({serverData.lastTestOk ? 'موفق' : 'ناموفق'})
              </span>
            ) : null}
            {!effectiveIsOwner ? (
              <span className="text-[11px] text-gray-500">تغییر توکن و اجرای تست مخصوص مالک اصلی است.</span>
            ) : null}
          </div>
        </div>
      </AdminSection>

      {/* 2. Automatic Registration & Compliance */}
      <AdminSection
        title="ورود خودکار، مجوزها و قوانین ایتا"
        description="تنظیم رفتار ثبت‌نام خودکار و پیام خوش‌آمدگویی مطابق مستندات رسمی برنامک‌های ایتا."
      >
        <div className="space-y-3.5">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRegistrationEnabled}
              onChange={(e) => setAutoRegistrationEnabled(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-orange-500"
            />
            <div>
              <span className="text-sm font-bold text-white block">ثبت‌نام خودکار کاربران جدید ایتا</span>
              <span className="text-xs text-gray-400">
                کاربر با امضای معتبر HMAC-SHA256 در اولین ورود بدون هیچ فرم مسدودکننده‌ای عضو می‌شود.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={writeAccessPromptEnabled}
              onChange={(e) => setWriteAccessPromptEnabled(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-orange-500"
            />
            <div>
              <span className="text-sm font-bold text-white block">امکان درخواست مجوز ارسال پیام (اختیاری)</span>
              <span className="text-xs text-gray-400">
                کاربر می‌تواند با اختیار خود گزینه دریافت پیام از ربات را فعال یا غیرفعال کند.
              </span>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={welcomeMessageEnabled}
              onChange={(e) => setWelcomeMessageEnabled(e.target.checked)}
              className="w-4 h-4 mt-0.5 accent-orange-500"
            />
            <div className="w-full space-y-2">
              <div>
                <span className="text-sm font-bold text-white block">ارسال پیام خوش‌آمدگویی پس از ثبت‌نام خودکار</span>
                <span className="text-xs text-gray-400">
                  فقط برای کاربرانی ارسال می‌شود که مجوز دریافت پیام (`allows_write_to_pm`) را داده‌اند.
                </span>
              </div>
              {welcomeMessageEnabled ? (
                <textarea
                  rows={2}
                  value={welcomeMessageText}
                  onChange={(e) => setWelcomeMessageText(e.target.value)}
                  placeholder="متن پیام خوش‌آمدگویی..."
                  className={adminTextareaClass}
                />
              ) : null}
            </div>
          </label>
        </div>
      </AdminSection>

      {/* 3. Messaging & Opt-In Broadcast */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <AdminSection
          title="ارسال پیام مستقیم یا به کانال"
          description="ارسال سریع اعلان به کانال رسمی یا شناسه یک کاربر ایتا."
        >
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300">آیدی کانال یا شناسه عددی کاربر</span>
              <input
                type="text"
                dir="ltr"
                value={msgTarget}
                onChange={(e) => setMsgTarget(e.target.value)}
                placeholder={channelId || 'khime_channel یا 123456789'}
                className={adminInputClass}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300">متن پیام</span>
              <textarea
                rows={4}
                value={msgText}
                onChange={(e) => setMsgText(e.target.value)}
                placeholder="متن پیام برای ارسال در ایتا..."
                className={adminTextareaClass}
              />
            </label>
            <AdminButton
              variant="primary"
              onClick={() => void handleSendMessage()}
              disabled={sendingMsg || !effectiveIsOwner || !msgText.trim()}
            >
              {sendingMsg ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
              ارسال پیام
            </AdminButton>
          </div>
        </AdminSection>

        <AdminSection
          title="ارسال همگانی به کاربران دارای مجوز"
          description={`پیام فقط برای کاربرانی که مجوز ارسال پیام را فعال کرده‌اند (${faNum(stats?.writeAccessOptInCount)} نفر) ارسال می‌شود.`}
        >
          <div className="space-y-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                <Users size={13} className="text-orange-400" />
                متن اطلاع‌رسانی
              </span>
              <textarea
                rows={5}
                value={broadcastText}
                onChange={(e) => {
                  setBroadcastText(e.target.value);
                  setConfirmBroadcast(false);
                }}
                placeholder="اطلاع‌رسانی درباره نواها یا امکانات جدید..."
                className={adminTextareaClass}
              />
            </label>

            {confirmBroadcast ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
                <span className="flex-1 min-w-[180px]">
                  پیام برای حداکثر {faNum(Math.min(200, stats?.writeAccessOptInCount || 0))} کاربر دارای مجوز ارسال می‌شود. تأیید می‌کنید؟
                </span>
                <AdminButton variant="primary" onClick={() => void handleBroadcast()} disabled={broadcasting}>
                  {broadcasting ? <Loader2 size={14} className="animate-spin" /> : <Megaphone size={14} />}
                  بله، ارسال شود
                </AdminButton>
                <AdminButton variant="secondary" onClick={() => setConfirmBroadcast(false)} disabled={broadcasting}>
                  انصراف
                </AdminButton>
              </div>
            ) : (
              <AdminButton
                variant="secondary"
                onClick={() => setConfirmBroadcast(true)}
                disabled={broadcasting || !effectiveIsOwner || !broadcastText.trim() || !stats?.writeAccessOptInCount}
              >
                <Megaphone size={14} />
                ارسال همگانی (Opt-In)
              </AdminButton>
            )}
          </div>
        </AdminSection>
      </div>

      {/* 4. Activity Log */}
      <AdminSection
        title="گزارش رویدادهای ربات ایتا"
        description="آخرین تغییرات تنظیمات، تست‌های اتصال و پیام‌های ارسالی (تمام توکن‌ها و اسرار پنهان می‌شوند)."
      >
        {!serverData?.activityLog?.length ? (
          <p className="text-xs text-gray-500 py-4">هنوز رویدادی ثبت نشده است.</p>
        ) : (
          <div className="divide-y divide-white/[0.06] max-h-72 overflow-y-auto">
            {serverData.activityLog.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                <div className="min-w-0 flex-1">
                  <span
                    className={`font-bold ${
                      entry.level === 'error'
                        ? 'text-rose-400'
                        : entry.level === 'warn'
                          ? 'text-amber-300'
                          : 'text-emerald-400'
                    }`}
                  >
                    [{entry.category}]
                  </span>{' '}
                  <span className="text-gray-200">{entry.message}</span>
                </div>
                <span className="text-[11px] text-gray-500 tabular-nums shrink-0">
                  {entry.actor} · {fmtDate(entry.at)}
                </span>
              </div>
            ))}
          </div>
        )}
      </AdminSection>
    </div>
  );
}
