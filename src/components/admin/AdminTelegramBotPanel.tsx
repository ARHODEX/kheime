import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Cpu,
  HardDrive,
  Loader2,
  MemoryStick,
  Plus,
  RefreshCw,
  Save,
  Send,
  Shield,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AdminButton,
  AdminPageHeader,
  AdminSection,
  adminInputClass,
  adminSelectClass,
  adminTextareaClass,
} from './ui/AdminPrimitives';

type TelegramBackupType = 'full' | 'database' | 'incremental' | 'media' | 'config';

type LogEntry = {
  id: string;
  at: number;
  level: 'info' | 'warn' | 'error';
  category: string;
  actor: string;
  message: string;
};

type BotConfigPayload = {
  enabled: boolean;
  botTokenConfigured: boolean;
  botTokenSource: 'admin' | 'env' | 'none';
  tokenStorageState?: 'env' | 'encrypted' | 'legacy_plaintext' | 'key_unavailable' | 'none';
  tokenEncryptionKeyConfigured?: boolean;
  tokenKeyId?: string | null;
  botTokenMasked: string;
  ownerIds: string[];
  adminIds: string[];
  channelId: string;
  backupEnabled: boolean;
  backupIntervalHours: number;
  backupType: TelegramBackupType;
  lastBackupAt: number | null;
  nextBackupAt: number | null;
  lastBackupStatus: 'idle' | 'success' | 'failed';
  lastBackupError: string | null;
  uploadEnabled: boolean;
  defaultUploadPlaylist: string;
  hashtagPlaylistMap: Record<string, string>;
  monitoringEnabled: boolean;
  monitorIntervalMinutes: number;
  cpuThresholdPercent: number;
  ramThresholdPercent: number;
  diskThresholdPercent: number;
  alertCooldownMinutes: number;
  periodicReportEnabled?: boolean;
  periodicReportIntervalHours?: number;
  lastPeriodicReportAt?: number | null;
  activityLog: LogEntry[];
  runtime: {
    running: boolean;
    polling: boolean;
    botUsername: string | null;
    lastError: string | null;
    activeUploadSessions: number;
  };
  playlists: string[];
};

type ServerMetrics = {
  hostname: string;
  platform: string;
  uptimeSeconds: number;
  cpuPercent: number;
  loadAvg?: [number, number, number];
  ramTotalBytes: number;
  ramUsedBytes: number;
  ramPercent: number;
  diskTotalBytes: number;
  diskUsedBytes: number;
  diskPercent: number;
  networkRxBytesPerSec?: number;
  networkTxBytesPerSec?: number;
  processRssBytes: number;
  nodeVersion: string;
  services?: {
    botPolling: boolean;
    backupScheduler: boolean;
    uploadSessions: number;
    processUptimeSeconds: number;
  };
};

type Props = {
  adminFetch: (input: string, init?: RequestInit) => Promise<Response>;
  isOwner: boolean;
};

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtDate(ts: number | null): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('fa-IR');
  } catch {
    return '—';
  }
}

export function AdminTelegramBotPanel({ adminFetch, isOwner }: Props) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const [serverData, setServerData] = useState<BotConfigPayload | null>(null);
  const [metrics, setMetrics] = useState<ServerMetrics | null>(null);

  const [enabled, setEnabled] = useState(false);
  const [tokenDraft, setTokenDraft] = useState('');
  const [ownersDraft, setOwnersDraft] = useState('');
  const [adminsDraft, setAdminsDraft] = useState('');
  const [channelId, setChannelId] = useState('');
  const [backupEnabled, setBackupEnabled] = useState(false);
  const [backupIntervalHours, setBackupIntervalHours] = useState(24);
  const [backupType, setBackupType] = useState<TelegramBackupType>('database');
  const [uploadEnabled, setUploadEnabled] = useState(true);
  const [defaultUploadPlaylist, setDefaultUploadPlaylist] = useState('Users-Musics');
  const [hashtagRows, setHashtagRows] = useState<Array<{ tag: string; playlist: string }>>([]);
  const [monitoringEnabled, setMonitoringEnabled] = useState(true);
  const [cpuThreshold, setCpuThreshold] = useState(90);
  const [ramThreshold, setRamThreshold] = useState(90);
  const [diskThreshold, setDiskThreshold] = useState(90);
  const [alertCooldown, setAlertCooldown] = useState(30);
  const [periodicReportEnabled, setPeriodicReportEnabled] = useState(false);
  const [periodicReportIntervalHours, setPeriodicReportIntervalHours] = useState(24);

  const applyPayload = useCallback((cfg: BotConfigPayload) => {
    setServerData(cfg);
    setEnabled(cfg.enabled);
    setOwnersDraft((cfg.ownerIds || []).join('\n'));
    setAdminsDraft((cfg.adminIds || []).join('\n'));
    setChannelId(cfg.channelId || '');
    setBackupEnabled(cfg.backupEnabled);
    setBackupIntervalHours(cfg.backupIntervalHours || 24);
    setBackupType(cfg.backupType || 'database');
    setUploadEnabled(cfg.uploadEnabled !== false);
    setDefaultUploadPlaylist(cfg.defaultUploadPlaylist || 'Users-Musics');
    setHashtagRows(
      Object.entries(cfg.hashtagPlaylistMap || {}).map(([tag, playlist]) => ({ tag, playlist })),
    );
    setMonitoringEnabled(cfg.monitoringEnabled !== false);
    setCpuThreshold(cfg.cpuThresholdPercent || 90);
    setRamThreshold(cfg.ramThresholdPercent || 90);
    setDiskThreshold(cfg.diskThresholdPercent || 90);
    setAlertCooldown(cfg.alertCooldownMinutes || 30);
    setPeriodicReportEnabled(Boolean(cfg.periodicReportEnabled));
    setPeriodicReportIntervalHours(cfg.periodicReportIntervalHours || 24);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, metRes] = await Promise.all([
        adminFetch('/api/admin/telegram-bot/config'),
        adminFetch('/api/admin/telegram-bot/metrics'),
      ]);
      if (cfgRes.ok) {
        const d = await cfgRes.json();
        if (d.config) applyPayload(d.config);
      }
      if (metRes.ok) {
        const m = await metRes.json();
        if (m.metrics) setMetrics(m.metrics);
      }
    } catch {
      toast.error('خطا در دریافت تنظیمات ربات تلگرام');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, applyPayload]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const hashtagPlaylistMap: Record<string, string> = {};
      for (const row of hashtagRows) {
        const k = row.tag.trim().replace(/^#+/, '');
        const v = row.playlist.trim();
        if (k && v) hashtagPlaylistMap[k] = v;
      }
      const payload: Record<string, unknown> = {
        enabled,
        channelId: channelId.trim(),
        backupEnabled,
        backupIntervalHours: Math.min(168, Math.max(1, Number(backupIntervalHours) || 24)),
        backupType,
        uploadEnabled,
        defaultUploadPlaylist: defaultUploadPlaylist.trim() || 'Users-Musics',
        hashtagPlaylistMap,
        monitoringEnabled,
        cpuThresholdPercent: Number(cpuThreshold) || 90,
        ramThresholdPercent: Number(ramThreshold) || 90,
        diskThresholdPercent: Number(diskThreshold) || 90,
        alertCooldownMinutes: Number(alertCooldown) || 30,
        periodicReportEnabled,
        periodicReportIntervalHours: Math.min(168, Math.max(1, Number(periodicReportIntervalHours) || 24)),
      };
      if (isOwner) {
        if (tokenDraft.trim()) payload.botToken = tokenDraft.trim();
        payload.ownerIds = ownersDraft;
        payload.adminIds = adminsDraft;
      }
      const res = await adminFetch('/api/admin/telegram-bot/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'خطا در ذخیره تنظیمات');
      if (data.config) applyPayload(data.config);
      setTokenDraft('');
      toast.success('تنظیمات ربات تلگرام ذخیره و اعمال شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره ناموفق بود');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (sendTestToChannel: boolean) => {
    setTesting(true);
    try {
      const res = await adminFetch('/api/admin/telegram-bot/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sendTestToChannel }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'آزمایش اتصال ناموفق بود');
      toast.success(
        sendTestToChannel && data.channelTested
          ? `اتصال به @${data.bot?.username || 'bot'} و ارسال پیام تست به «${data.channelTitle || data.resolvedChannelId || channelId}» موفق بود.`
          : `اتصال به ربات @${data.bot?.username || 'bot'} برقرار است.`,
      );
      void loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در آزمایش اتصال');
    } finally {
      setTesting(false);
    }
  };

  const handleBackupNow = async () => {
    setBackingUp(true);
    try {
      const res = await adminFetch('/api/admin/telegram-bot/backup-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: backupType }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || 'ارسال بکاپ ناموفق بود');
      toast.success(`بکاپ با موفقیت به کانال ارسال شد (${data.filename || ''}).`);
      void loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در ارسال بکاپ');
    } finally {
      setBackingUp(false);
    }
  };

  const handleRestart = async () => {
    setRestarting(true);
    try {
      const res = await adminFetch('/api/admin/telegram-bot/restart', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'راه‌اندازی مجدد ناموفق بود');
      if (data.config) applyPayload(data.config);
      toast.success('پولینگ ربات تلگرام مجدداً راه‌اندازی شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'خطا در راه‌اندازی مجدد');
    } finally {
      setRestarting(false);
    }
  };

  if (loading && !serverData) {
    return (
      <div className="flex items-center justify-center py-24 text-teal-400">
        <Loader2 className="animate-spin" size={28} />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl" dir="rtl">
      <AdminPageHeader
        title="ربات تلگرام و دستیار سرور"
        description="مدیریت توکن، مالکان و ادمین‌ها، ارسال خودکار بکاپ به کانال، آپلودر هوشمند موزیک با هشتگ و پایش لحظه‌ای منابع سرور."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <AdminButton variant="secondary" onClick={() => void loadAll()} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              بروزرسانی
            </AdminButton>
            {isOwner ? (
              <AdminButton variant="secondary" onClick={() => void handleRestart()} disabled={restarting}>
                <Bot size={15} />
                راه‌اندازی مجدد
              </AdminButton>
            ) : null}
            <AdminButton variant="primary" onClick={() => void handleSave()} disabled={saving}>
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              ذخیره تنظیمات
            </AdminButton>
          </div>
        }
      />

      {/* Runtime summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-xs text-gray-400">وضعیت ربات</p>
          <p className="text-sm font-black mt-1 text-white">
            {serverData?.runtime.running ? 'فعال و متصل' : 'متوقف'}
            {serverData?.runtime.botUsername ? (
              <span dir="ltr" className="text-teal-400 mr-1.5 font-mono text-xs">
                @{serverData.runtime.botUsername}
              </span>
            ) : null}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-xs text-gray-400">مصرف پردازنده (CPU)</p>
          <p className="text-sm font-black mt-1 text-white tabular-nums">
            {metrics ? `${metrics.cpuPercent}%` : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-xs text-gray-400">مصرف حافظه (RAM)</p>
          <p className="text-sm font-black mt-1 text-white tabular-nums">
            {metrics ? `${metrics.ramPercent}% · ${fmtBytes(metrics.ramUsedBytes)}` : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p className="text-xs text-gray-400">فضای دیسک</p>
          <p className="text-sm font-black mt-1 text-white tabular-nums">
            {metrics ? `${metrics.diskPercent}% · ${fmtBytes(metrics.diskUsedBytes)}` : '—'}
          </p>
        </div>
      </div>

      {serverData?.runtime.lastError ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          آخرین خطای ارتباط با تلگرام: <span dir="ltr" className="font-mono">{serverData.runtime.lastError}</span>
        </div>
      ) : null}

      {/* 1. Connection & Roles */}
      <AdminSection
        title="اتصال ربات، مالکان و ادمین‌ها"
        description="توکن ربات فقط توسط مالک اصلی سیستم قابل تغییر است و هیچ‌گاه به صورت متن خام برگردانده نمی‌شود."
      >
        <div className="space-y-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="w-4 h-4 accent-teal-500"
            />
            <span className="text-sm font-bold text-white">فعال‌سازی ربات تلگرام</span>
          </label>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1.5">
                <Shield size={13} className="text-teal-400" />
                توکن ربات (Bot Token)
              </span>
              <input
                type="password"
                dir="ltr"
                disabled={!isOwner}
                value={tokenDraft}
                onChange={(e) => setTokenDraft(e.target.value)}
                placeholder={
                  serverData?.botTokenConfigured
                    ? `ذخیره شده (${serverData.botTokenMasked}) — برای تغییر وارد کنید`
                    : '123456789:AAH...'
                }
                className={adminInputClass}
              />
              <span className="text-[11px] text-gray-500 block">
                منبع فعلی: {serverData?.botTokenSource === 'admin' ? 'پنل مدیریت' : serverData?.botTokenSource === 'env' ? 'متغیر محیطی سرور' : 'تنظیم نشده'}
                {serverData?.tokenStorageState === 'encrypted' ? ' · رمزنگاری‌شده (AES-256-GCM)' : ''}
                {serverData?.tokenStorageState === 'legacy_plaintext' ? ' · نیازمند رمزنگاری مجدد' : ''}
                {serverData?.tokenStorageState === 'key_unavailable' ? ' · کلید رمزگشایی در دسترس نیست' : ''}
              </span>
              {serverData && serverData.tokenEncryptionKeyConfigured === false ? (
                <span className="text-[11px] text-amber-300 block">
                  برای ذخیره امن توکن جدید در پنل، متغیر محیطی TELEGRAM_TOKEN_ENCRYPTION_KEY (یا BACKUP_ENCRYPTION_KEY) باید روی سرور تنظیم شود.
                </span>
              ) : null}
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300">آیدی یا یوزرنیم کانال مقصد بکاپ</span>
              <input
                type="text"
                dir="ltr"
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                placeholder="@khime_backups یا -1001234567890"
                className={adminInputClass}
              />
              <span className="text-[11px] text-gray-500 block leading-5">
                ربات باید در این کانال مدیر (Admin) با مجوز ارسال فایل و پیام باشد. برای کانال خصوصی می‌توانید آیدی عددی (با یا بدون پیشوند <span dir="ltr" className="font-mono">-100</span>) یا لینک <span dir="ltr" className="font-mono">t.me/c/...</span> را وارد کنید؛ سیستم به صورت خودکار آن را استاندارد می‌کند.
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300">مالکان ربات (هر خط یک شناسه عددی یا یوزرنیم)</span>
              <textarea
                dir="ltr"
                disabled={!isOwner}
                rows={3}
                value={ownersDraft}
                onChange={(e) => setOwnersDraft(e.target.value)}
                placeholder={'123456789\nmy_owner_username'}
                className={adminTextareaClass}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300">ادمین‌های مجاز ربات (هر خط یک شناسه عددی یا یوزرنیم)</span>
              <textarea
                dir="ltr"
                disabled={!isOwner}
                rows={3}
                value={adminsDraft}
                onChange={(e) => setAdminsDraft(e.target.value)}
                placeholder={'987654321\ncontent_admin'}
                className={adminTextareaClass}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <AdminButton variant="secondary" onClick={() => void handleTest(false)} disabled={testing || !isOwner}>
              {testing ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
              تست اتصال ربات
            </AdminButton>
            <AdminButton variant="secondary" onClick={() => void handleTest(true)} disabled={testing || !isOwner || !channelId.trim()}>
              <Send size={14} />
              ارسال پیام تست به کانال
            </AdminButton>
            {!isOwner ? (
              <span className="text-[11px] text-gray-500">اجرای تست و بکاپ فوری مخصوص مالک اصلی است.</span>
            ) : null}
          </div>
        </div>
      </AdminSection>

      {/* 2. Automated Backups */}
      <AdminSection
        title="بکاپ‌گیری خودکار و ارسال به کانال تلگرام"
        description="تنظیم بازه ساعتی (هر N ساعت) و نوع بکاپ جهت ارسال مستقیم به کانال معرفی‌شده."
      >
        <div className="space-y-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={backupEnabled}
              onChange={(e) => setBackupEnabled(e.target.checked)}
              className="w-4 h-4 accent-teal-500"
            />
            <span className="text-sm font-bold text-white">فعال‌سازی زمان‌بندی خودکار ارسال بکاپ</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300">فاصله زمانی (ساعت)</span>
              <input
                type="number"
                min={1}
                max={168}
                value={backupIntervalHours}
                onChange={(e) => setBackupIntervalHours(Number(e.target.value) || 1)}
                className={adminInputClass}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold text-gray-300">نوع بکاپ</span>
              <select
                value={backupType}
                onChange={(e) => setBackupType(e.target.value as TelegramBackupType)}
                className={adminSelectClass}
              >
                <option value="database">دیتابیس (پیشنهادی برای تلگرام)</option>
                <option value="incremental">افزایشی (تغییرات جدید)</option>
                <option value="config">فقط تنظیمات و متادیتا</option>
                <option value="full">کامل (دیتابیس + رسانه + تنظیمات)</option>
                <option value="media">رسانه‌ها</option>
              </select>
            </label>

            <div className="flex items-end">
              <AdminButton
                variant="primary"
                onClick={() => void handleBackupNow()}
                disabled={backingUp || !isOwner}
                className="w-full justify-center"
              >
                {backingUp ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
                ارسال فوری بکاپ به کانال
              </AdminButton>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-gray-400 pt-1">
            <div>آخرین بکاپ: <strong className="text-gray-200">{fmtDate(serverData?.lastBackupAt || null)}</strong></div>
            <div>بکاپ بعدی: <strong className="text-gray-200">{fmtDate(serverData?.nextBackupAt || null)}</strong></div>
            <div>
              وضعیت:{' '}
              <strong
                className={
                  serverData?.lastBackupStatus === 'success'
                    ? 'text-teal-300'
                    : serverData?.lastBackupStatus === 'failed'
                      ? 'text-red-300'
                      : 'text-gray-300'
                }
              >
                {serverData?.lastBackupStatus === 'success'
                  ? 'موفق'
                  : serverData?.lastBackupStatus === 'failed'
                    ? `ناموفق (${serverData.lastBackupError || ''})`
                    : 'آماده'}
              </strong>
            </div>
          </div>
        </div>
      </AdminSection>

      {/* 3. Smart Music Uploader */}
      <AdminSection
        title="آپلودر هوشمند موزیک با هشتگ"
        description="متادیتای آلبوم تمامی فایل‌های ارسالی از طریق ربات به صورت خودکار پاک می‌شود. ربات هشتگ‌ها و توضیحات (مثل #امام_حسین، #محرم، #امام_علی، #غدیر) را با پلی‌لیست‌های موجود تطبیق می‌دهد و هرگز پلی‌لیست جدید نمی‌سازد."
      >
        <div className="space-y-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={uploadEnabled}
              onChange={(e) => setUploadEnabled(e.target.checked)}
              className="w-4 h-4 accent-teal-500"
            />
            <span className="text-sm font-bold text-white flex items-center gap-1.5">
              <UploadCloud size={15} className="text-teal-400" />
              فعال‌سازی دریافت و انتشار موزیک از طریق ربات
            </span>
          </label>

          <label className="block space-y-1.5 max-w-sm">
            <span className="text-xs font-bold text-gray-300">پلی‌لیست پیش‌فرض (در صورت رد کردن با /skip)</span>
            <input
              type="text"
              value={defaultUploadPlaylist}
              onChange={(e) => setDefaultUploadPlaylist(e.target.value)}
              className={adminInputClass}
            />
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-gray-300">نگاشت هشتگ به پلی‌لیست مقصد</span>
              <AdminButton
                variant="secondary"
                onClick={() => setHashtagRows((prev) => [...prev, { tag: '', playlist: '' }])}
              >
                <Plus size={14} />
                افزودن نگاشت
              </AdminButton>
            </div>
            <div className="space-y-2">
              {hashtagRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-2 items-center">
                  <input
                    type="text"
                    value={row.tag}
                    onChange={(e) =>
                      setHashtagRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, tag: e.target.value } : r)),
                      )
                    }
                    placeholder="هشتگ (مثلاً محرم)"
                    className={adminInputClass}
                  />
                  <input
                    type="text"
                    value={row.playlist}
                    onChange={(e) =>
                      setHashtagRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, playlist: e.target.value } : r)),
                      )
                    }
                    placeholder="نام پلی‌لیست مقصد"
                    className={adminInputClass}
                  />
                  <button
                    type="button"
                    onClick={() => setHashtagRows((prev) => prev.filter((_, i) => i !== idx))}
                    className="min-h-[40px] min-w-[40px] rounded-lg border border-white/10 hover:bg-red-500/15 text-gray-400 hover:text-red-300 flex items-center justify-center"
                    aria-label="حذف ردیف"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </AdminSection>

      {/* 4. Server Monitoring & Alerts */}
      <AdminSection
        title="مانیتورینگ سرور و هشدارهای هوشمند"
        description="در صورت عبور مصرف CPU، RAM یا دیسک از آستانه‌های زیر، هشدار به کانال و مالکان ارسال می‌شود. دستورات /status، /cpu، /ram و /disk نیز همیشه فعال‌اند."
      >
        <div className="space-y-4">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={monitoringEnabled}
              onChange={(e) => setMonitoringEnabled(e.target.checked)}
              className="w-4 h-4 accent-teal-500"
            />
            <span className="text-sm font-bold text-white flex items-center gap-1.5">
              <Activity size={15} className="text-teal-400" />
              ارسال خودکار هشدارهای منابع سرور
            </span>
          </label>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1">
                <Cpu size={13} /> آستانه CPU (%)
              </span>
              <input
                type="number"
                min={20}
                max={99}
                value={cpuThreshold}
                onChange={(e) => setCpuThreshold(Number(e.target.value) || 90)}
                className={adminInputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1">
                <MemoryStick size={13} /> آستانه RAM (%)
              </span>
              <input
                type="number"
                min={20}
                max={99}
                value={ramThreshold}
                onChange={(e) => setRamThreshold(Number(e.target.value) || 90)}
                className={adminInputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-gray-300 flex items-center gap-1">
                <HardDrive size={13} /> آستانه دیسک (%)
              </span>
              <input
                type="number"
                min={20}
                max={99}
                value={diskThreshold}
                onChange={(e) => setDiskThreshold(Number(e.target.value) || 90)}
                className={adminInputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-bold text-gray-300">فاصله هشدار (دقیقه)</span>
              <input
                type="number"
                min={5}
                max={1440}
                value={alertCooldown}
                onChange={(e) => setAlertCooldown(Number(e.target.value) || 30)}
                className={adminInputClass}
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-white/10">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={periodicReportEnabled}
                onChange={(e) => setPeriodicReportEnabled(e.target.checked)}
                className="w-4 h-4 accent-teal-500"
              />
              <span className="text-xs font-bold text-white">ارسال گزارش دوره‌ای سلامت سرور</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-gray-300">
              <span>هر</span>
              <input
                type="number"
                min={1}
                max={168}
                value={periodicReportIntervalHours}
                onChange={(e) => setPeriodicReportIntervalHours(Number(e.target.value) || 24)}
                className={`${adminInputClass} w-20`}
              />
              <span>ساعت</span>
            </label>
            {serverData?.lastPeriodicReportAt ? (
              <span className="text-[11px] text-gray-500">
                آخرین گزارش: {fmtDate(serverData.lastPeriodicReportAt)}
              </span>
            ) : null}
          </div>

          {metrics ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-gray-400 pt-1">
              <div>بار سیستم: <strong dir="ltr" className="text-gray-200">{(metrics.loadAvg || [0, 0, 0]).join(' / ')}</strong></div>
              <div>دریافت شبکه: <strong dir="ltr" className="text-gray-200">{fmtBytes(metrics.networkRxBytesPerSec || 0)}/s</strong></div>
              <div>ارسال شبکه: <strong dir="ltr" className="text-gray-200">{fmtBytes(metrics.networkTxBytesPerSec || 0)}/s</strong></div>
              <div>پولینگ ربات: <strong className={metrics.services?.botPolling ? 'text-teal-300' : 'text-gray-300'}>{metrics.services?.botPolling ? 'فعال' : 'متوقف'}</strong></div>
            </div>
          ) : null}
        </div>
      </AdminSection>

      {/* 5. Recent Activity Log */}
      <AdminSection title="آخرین رویدادهای ربات">
        {(serverData?.activityLog || []).length === 0 ? (
          <p className="text-xs text-gray-500">هنوز رویدادی ثبت نشده است.</p>
        ) : (
          <div className="divide-y divide-white/5 max-h-80 overflow-y-auto custom-scrollbar">
            {(serverData?.activityLog || []).slice(0, 40).map((entry) => (
              <div key={entry.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`font-bold shrink-0 ${
                      entry.level === 'error'
                        ? 'text-red-300'
                        : entry.level === 'warn'
                          ? 'text-amber-300'
                          : 'text-teal-300'
                    }`}
                  >
                    {entry.category}
                  </span>
                  <span className="text-gray-200 truncate">{entry.message}</span>
                </div>
                <span className="text-gray-500 tabular-nums shrink-0">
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
