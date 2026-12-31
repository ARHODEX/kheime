import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Bell,
  CalendarClock,
  CheckCircle2,
  Edit3,
  Eye,
  FlaskConical,
  Info,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  Users,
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

type Props = {
  adminFetch: (url: string, init?: RequestInit) => Promise<Response>;
};

type PushPlatform = 'android' | 'ios' | 'web' | 'pwa';

type ProviderStatusPayload = {
  providers: {
    webpush: {
      configured: boolean;
      keyValid?: boolean;
      keyPairMatched?: boolean;
      source: string;
      publicKeyFingerprint?: string | null;
      backupPresent?: boolean;
      backupEncrypted?: boolean;
      receiptCapability: string;
      warning?: string;
      note?: string;
    };
    androidWebPush?: {
      configured: boolean;
      ready: boolean;
      optional: false;
      note: string;
    };
    fcm: {
      configured: boolean;
      optional?: boolean;
      missingEnv: string[];
      statusLabel?: string;
      note: string;
    };
    apns: {
      configured: boolean;
      mode: string;
      statusLabel?: string;
      note: string;
    };
  };
  devices: {
    total: number;
    active: number;
    inactive: number;
    uniqueUsers?: number;
    activeUniqueUsers?: number;
    byPlatform: Record<string, number>;
    byProvider?: Record<string, number>;
    byPlatformProvider?: Record<string, Record<string, number>>;
  };
};

type SanitizedDeviceItem = {
  deviceId: string;
  username: string;
  platform: string;
  provider: string;
  deviceName?: string;
  appVersion?: string;
  lastSeenAt: number;
  active: boolean;
};

type TestSendMode =
  | 'user'
  | 'device'
  | 'android_all'
  | 'android_webpush'
  | 'web_pwa'
  | 'all_active';

type TestSendResult = {
  ok: boolean;
  notificationId?: string;
  mode?: TestSendMode;
  targetedDevices: number;
  accepted: number;
  failed: number;
  invalidRegistration: number;
  expired: number;
  skippedUnconfigured: number;
  skippedOptOut: number;
  errors: Array<{
    deviceId: string;
    username: string;
    platform: string;
    provider: string;
    status: string;
    errorCode?: string;
    errorMessage: string;
  }>;
  error?: string;
};

type NotificationItem = {
  id: string;
  title: string;
  message: string;
  body?: string;
  type: string;
  category?: string;
  priority?: string;
  imageUrl?: string;
  actionUrl?: string;
  deepLink?: string;
  timestamp: number;
  updatedAt?: number;
  scheduledAt?: number;
  status?: string;
  inAppStatus?: string;
  isTest?: boolean;
  channels?: { inApp: boolean; push: boolean };
  target?: { mode: string; platforms?: string[]; providers?: string[]; usernames?: string[]; segment?: Record<string, unknown> };
  pushSummary?: {
    targetedDevices: number;
    queued?: number;
    processing?: number;
    submitted: number;
    accepted: number;
    delivered?: number;
    opened?: number;
    failed: number;
    expired: number;
    invalidRegistration: number;
    skippedUnconfigured: number;
    skippedOptOut: number;
    skippedFrequencyCap: number;
    receiptNote?: string;
  };
};

type DeliveryLog = {
  deliveryId: string;
  notificationId: string;
  username: string;
  deviceId?: string;
  platform?: string;
  provider?: string;
  status: string;
  attempts: number;
  errorCode?: string;
  errorMessage?: string;
  receiptNote: string;
  createdAt: number;
};

const faNum = (n: number) => Number(n || 0).toLocaleString('fa-IR');

const STATUS_LABEL: Record<string, string> = {
  draft: 'پیش‌نویس',
  scheduled: 'زمان‌بندی‌شده',
  queued: 'در صف ارسال',
  sending: 'در حال ارسال',
  sent: 'ارسال‌شده',
  partially_failed: 'خطای جزئی',
  failed: 'ناموفق',
  cancelled: 'لغوشده',
};

const DELIVERY_STATUS_LABEL: Record<string, string> = {
  queued: 'در صف ارسال',
  processing: 'در حال ارسال',
  submitted: 'در حال ارسال',
  accepted: 'پذیرفته‌شده توسط سرویس‌دهنده',
  delivered: 'دریافت تأییدشده توسط اپلیکیشن',
  opened: 'بازشده توسط کاربر',
  failed: 'ناموفق',
  expired: 'منقضی‌شده',
  invalid_registration: 'اشتراک نامعتبر',
  skipped_unconfigured: 'سرویس پیکربندی‌نشده',
  skipped_opt_out: 'لغو عضویت کاربر',
  skipped_frequency_cap: 'سقف روزانه / ساعت سکوت',
};

export function AdminNotificationsPanel({ adminFetch }: Props) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [providerStatus, setProviderStatus] = useState<ProviderStatusPayload | null>(null);
  const [deviceList, setDeviceList] = useState<SanitizedDeviceItem[]>([]);
  const [editing, setEditing] = useState<NotificationItem | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Composer state
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [type, setType] = useState('info');
  const [category, setCategory] = useState('announcement');
  const [priority, setPriority] = useState('normal');
  const [channelInApp, setChannelInApp] = useState(true);
  const [channelPush, setChannelPush] = useState(true);
  const [targetMode, setTargetMode] = useState<'all' | 'users' | 'platforms' | 'segment'>('all');
  const [targetUsersText, setTargetUsersText] = useState('');
  const [selectedPlatforms, setSelectedPlatforms] = useState<PushPlatform[]>(['android', 'ios', 'web', 'pwa']);
  const [segStyles, setSegStyles] = useState('');
  const [segArtists, setSegArtists] = useState('');
  const [segMinConfidence, setSegMinConfidence] = useState('0');
  const [segActiveDays, setSegActiveDays] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [actionUrl, setActionUrl] = useState('');
  const [deepLink, setDeepLink] = useState('');
  const [scheduledLocal, setScheduledLocal] = useState('');
  const [estimate, setEstimate] = useState<{ estimatedCount: number; totalUsersScanned: number; excludedBreakdown: Record<string, number> } | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [showPreview, setShowPreview] = useState(false);

  // Test send state
  const [testMode, setTestMode] = useState<TestSendMode>('android_webpush');
  const [testUsername, setTestUsername] = useState('');
  const [testDeviceId, setTestDeviceId] = useState('');
  const [testTitle, setTestTitle] = useState('');
  const [testBody, setTestBody] = useState('');
  const [testingPush, setTestingPush] = useState(false);
  const [testResult, setTestResult] = useState<TestSendResult | null>(null);

  // Delivery report viewer
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryLog[]>([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, statusRes, devicesRes] = await Promise.all([
        adminFetch('/api/admin/notifications', { cache: 'no-store' }),
        adminFetch('/api/admin/notifications/providers/status', { cache: 'no-store' }),
        adminFetch('/api/admin/notifications/devices?limit=150', { cache: 'no-store' }),
      ]);
      if (listRes.ok) {
        const data = await listRes.json();
        setNotifications(data.notifications || []);
      }
      if (statusRes.ok) {
        const data = await statusRes.json();
        setProviderStatus(data);
      }
      if (devicesRes.ok) {
        const data = await devicesRes.json();
        setDeviceList(Array.isArray(data.devices) ? data.devices : []);
      }
    } catch {
      toast.error('بارگذاری اعلان‌ها ناموفق بود');
    } finally {
      setLoading(false);
    }
  }, [adminFetch]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const togglePlatform = (p: PushPlatform) => {
    setSelectedPlatforms((prev) =>
      prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p],
    );
  };

  const buildSegmentCriteria = () => {
    const includeStyles = segStyles.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
    const includeArtists = segArtists.split(/[,،]/).map((s) => s.trim()).filter(Boolean);
    const minConfidence = Number(segMinConfidence) > 0 ? Number(segMinConfidence) / 100 : undefined;
    const activeWithinDays = Number(segActiveDays) > 0 ? Number(segActiveDays) : undefined;
    return {
      ...(includeStyles.length ? { includeStyles } : {}),
      ...(includeArtists.length ? { includeArtists } : {}),
      ...(minConfidence !== undefined ? { minConfidence } : {}),
      ...(activeWithinDays !== undefined ? { activeWithinDays } : {}),
      ...(selectedPlatforms.length > 0 && selectedPlatforms.length < 4 ? { platforms: selectedPlatforms } : {}),
      category,
    };
  };

  const handleEstimateAudience = async () => {
    setEstimating(true);
    try {
      const res = await adminFetch('/api/admin/notifications/segments/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ segment: buildSegmentCriteria() }),
      });
      if (res.ok) {
        const data = await res.json();
        setEstimate(data);
      } else {
        toast.error('برآورد مخاطبان ناموفق بود');
      }
    } finally {
      setEstimating(false);
    }
  };

  const resetForm = () => {
    setTitle('');
    setBody('');
    setImageUrl('');
    setActionUrl('');
    setDeepLink('');
    setScheduledLocal('');
    setEstimate(null);
    setEditing(null);
  };

  const handleSend = async () => {
    if (!title.trim() || !body.trim()) {
      toast.error('عنوان و متن پیام الزامی است');
      return;
    }
    if (!channelInApp && !channelPush) {
      toast.error('حداقل یک کانال (درون‌برنامه یا پوش) را انتخاب کنید');
      return;
    }

    setSubmitting(true);
    try {
      if (editing) {
        const res = await adminFetch(`/api/admin/notifications/${editing.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: title.trim(),
            body: body.trim(),
            message: body.trim(),
            type,
            category,
            priority,
            imageUrl: imageUrl.trim() || undefined,
            actionUrl: actionUrl.trim() || undefined,
            deepLink: deepLink.trim() || undefined,
          }),
        });
        if (res.ok) {
          toast.success('اعلان به‌روزرسانی شد');
          resetForm();
          void loadAll();
        } else {
          toast.error('به‌روزرسانی اعلان ناموفق بود');
        }
        return;
      }

      const scheduledAt = scheduledLocal ? new Date(scheduledLocal).getTime() : undefined;
      const target: Record<string, unknown> = { mode: targetMode };
      if (targetMode === 'users') {
        target.usernames = targetUsersText.split(/[,،\s]+/).map((u) => u.trim()).filter(Boolean);
      }
      if (targetMode === 'platforms' || selectedPlatforms.length < 4) {
        target.platforms = selectedPlatforms;
      }
      if (targetMode === 'segment') {
        target.segment = buildSegmentCriteria();
      }

      const payload = {
        title: title.trim(),
        body: body.trim(),
        message: body.trim(),
        type,
        category,
        priority,
        imageUrl: imageUrl.trim() || undefined,
        actionUrl: actionUrl.trim() || undefined,
        deepLink: deepLink.trim() || undefined,
        channels: { inApp: channelInApp, push: channelPush },
        target,
        ...(scheduledAt && scheduledAt > Date.now() + 5000 ? { scheduledAt } : {}),
        idempotencyKey: `admin_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      };

      const res = await adminFetch('/api/admin/notifications/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        toast.success(data.scheduled ? 'اعلان برای ارسال در زمان مشخص زمان‌بندی شد' : 'عملیات ارسال اعلان ثبت شد');
        resetForm();
        void loadAll();
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || 'ارسال اعلان ناموفق بود');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTestSend = async () => {
    if (testMode === 'user' && !testUsername.trim()) {
      toast.error('نام کاربری مقصد را وارد کنید');
      return;
    }
    if (testMode === 'device' && !testDeviceId.trim()) {
      toast.error('شناسه دستگاه مقصد را انتخاب یا وارد کنید');
      return;
    }
    setTestingPush(true);
    try {
      const res = await adminFetch('/api/admin/notifications/test-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: testMode,
          ...(testMode === 'user' ? { username: testUsername.trim() } : {}),
          ...(testMode === 'device' ? { deviceId: testDeviceId.trim() } : {}),
          ...(testTitle.trim() ? { title: testTitle.trim() } : {}),
          ...(testBody.trim() ? { body: testBody.trim() } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as TestSendResult;
      if (res.ok && data.ok) {
        setTestResult(data);
        toast.success('تست ارسال اجرا شد');
        void loadAll();
      } else {
        toast.error(data.error || 'تست ارسال ناموفق بود');
      }
    } finally {
      setTestingPush(false);
    }
  };

  const openDeliveries = async (id: string) => {
    setActiveReportId(id);
    setDeliveriesLoading(true);
    try {
      const res = await adminFetch(`/api/admin/notifications/deliveries?notificationId=${encodeURIComponent(id)}&limit=100`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        setDeliveries(data.deliveries || []);
      }
    } finally {
      setDeliveriesLoading(false);
    }
  };

  const handleRetry = async (id: string) => {
    const res = await adminFetch(`/api/admin/notifications/${id}/retry`, { method: 'POST' });
    if (res.ok) {
      toast.success('تلاش مجدد برای موارد ناموفق انجام شد');
      void loadAll();
      if (activeReportId === id) void openDeliveries(id);
    } else {
      toast.error('تلاش مجدد ناموفق بود');
    }
  };

  const handleCancel = async (id: string) => {
    const res = await adminFetch(`/api/admin/notifications/${id}/cancel`, { method: 'POST' });
    if (res.ok) {
      toast.success('اعلان لغو شد');
      void loadAll();
    } else {
      toast.error('لغو اعلان امکان‌پذیر نبود');
    }
  };

  const handleResend = async (id: string) => {
    const res = await adminFetch(`/api/admin/notifications/${id}/resend`, { method: 'POST' });
    if (res.ok) {
      toast.success('اعلان دوباره در صف ارسال قرار گرفت');
      void loadAll();
    } else {
      toast.error('ارسال مجدد ناموفق بود');
    }
  };

  const handleDelete = async (id: string) => {
    const res = await adminFetch(`/api/admin/notifications/${id}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success('اعلان حذف شد');
      void loadAll();
    }
  };

  const startEdit = (n: NotificationItem) => {
    setEditing(n);
    setTitle(n.title);
    setBody(n.body ?? n.message);
    setType(n.type || 'info');
    setCategory(n.category || 'announcement');
    setPriority(n.priority || 'normal');
    setImageUrl(n.imageUrl || '');
    setActionUrl(n.actionUrl || '');
    setDeepLink(n.deepLink || '');
  };

  const webpushReady = Boolean(providerStatus?.providers.webpush.configured && providerStatus?.providers.webpush.keyPairMatched !== false);
  const androidWebpushCount = providerStatus?.devices.byPlatformProvider?.android?.webpush ?? 0;
  const androidFcmCount = providerStatus?.devices.byPlatformProvider?.android?.fcm ?? 0;
  const webCount = providerStatus?.devices.byPlatform?.web ?? 0;
  const pwaCount = providerStatus?.devices.byPlatform?.pwa ?? 0;
  const iosCount = providerStatus?.devices.byPlatform?.ios ?? 0;

  return (
    <div className="khime-notification-ui max-w-[1280px] mx-auto space-y-6">
      <AdminPageHeader
        title="اعلان‌ها و پوش چندپلتفرمه"
        description="مدیریت مستقل سرویس‌های UnifiedPush + Web Push (اندروید بدون نیاز به Firebase)، وب/PWA، FCM اختیاری و گزارش واقعی ارسال."
      />

      {providerStatus && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Android (Web Push / UnifiedPush) */}
            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5">
              <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)]">
                <span>Android (Web Push)</span>
                <span className={webpushReady ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
                  {webpushReady ? 'آماده' : 'نیازمند بررسی'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--kh-text-secondary)] mt-1.5 kh-num">
                دستگاه فعال: {faNum(androidWebpushCount)} · UnifiedPush / VAPID
              </p>
              <p className="text-[10px] text-[var(--kh-text-muted)] mt-1">
                {webpushReady ? 'بدون نیاز به پروژه Firebase آماده ارسال است.' : 'تطابق کلید VAPID را بررسی کنید.'}
              </p>
            </div>

            {/* Android (FCM v1 - Optional) */}
            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5">
              <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)]">
                <span>Android (FCM v1)</span>
                <span className={providerStatus.providers.fcm.configured ? 'text-emerald-400 font-medium' : 'text-[var(--kh-text-muted)]'}>
                  {providerStatus.providers.fcm.configured ? 'آماده' : 'اختیاری، تنظیم‌نشده'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--kh-text-secondary)] mt-1.5 kh-num">
                دستگاه فعال FCM: {faNum(androidFcmCount)}
              </p>
              <p className="text-[10px] text-[var(--kh-text-muted)] mt-1">
                {providerStatus.providers.fcm.configured
                  ? 'مسیر FCM HTTP v1 نیز فعال است.'
                  : 'تنظیم اختیاری؛ ارسال اندروید از Web Push انجام می‌شود.'}
              </p>
            </div>

            {/* Web / PWA */}
            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5">
              <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)]">
                <span>Web / PWA</span>
                <span className={webpushReady ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
                  {webpushReady ? 'آماده' : 'تنظیم‌نشده'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--kh-text-secondary)] mt-1.5 kh-num">
                وب: {faNum(webCount)} · PWA: {faNum(pwaCount)}
              </p>
              <p className="text-[10px] text-[var(--kh-text-muted)] mt-1">
                منبع VAPID: {providerStatus.providers.webpush.source === 'env' ? 'متغیر محیطی' : 'دیتابیس پایدار'}
                {providerStatus.providers.webpush.backupPresent ? ' (پشتیبان فعال)' : ''}
              </p>
            </div>

            {/* iOS (APNs) */}
            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5">
              <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)]">
                <span>iOS (APNs)</span>
                <span className={providerStatus.providers.apns.configured ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'}>
                  {providerStatus.providers.apns.configured ? 'آماده' : 'نیازمند تنظیم'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--kh-text-secondary)] mt-1.5 kh-num">
                دستگاه فعال iOS: {faNum(iosCount)}
              </p>
              <p className="text-[10px] text-[var(--kh-text-muted)] mt-1">
                {providerStatus.providers.apns.configured ? 'ارسال از مسیر APNs-over-FCM فعال است.' : 'نیازمند کلید APNs/Firebase.'}
              </p>
            </div>
          </div>

          {/* Devices, Unique Users & VAPID Integrity Strip */}
          <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
              <span className="inline-flex items-center gap-1.5 text-[var(--kh-text-primary)] font-medium kh-num">
                <Smartphone size={14} className="text-[var(--kh-accent)]" />
                کل دستگاه‌ها: {faNum(providerStatus.devices.total)}
              </span>
              <span className="text-emerald-400 kh-num">
                فعال: {faNum(providerStatus.devices.active)}
              </span>
              <span className="text-[var(--kh-text-muted)] kh-num">
                غیرفعال/منقضی: {faNum(providerStatus.devices.inactive)}
              </span>
              {typeof providerStatus.devices.uniqueUsers === 'number' && (
                <span className="inline-flex items-center gap-1.5 text-[var(--kh-text-secondary)] kh-num">
                  <Users size={13} className="text-[var(--kh-accent)]" />
                  کاربران یکتا (دارای دستگاه فعال / کل): {faNum(providerStatus.devices.activeUniqueUsers ?? providerStatus.devices.uniqueUsers)} / {faNum(providerStatus.devices.uniqueUsers)}
                </span>
              )}
            </div>
            {providerStatus.providers.webpush.publicKeyFingerprint && (
              <div className="inline-flex items-center gap-1.5 text-[11px] text-[var(--kh-text-muted)] kh-ltr">
                <ShieldCheck size={13} className="text-emerald-400" />
                <span>VAPID: {providerStatus.providers.webpush.publicKeyFingerprint}</span>
              </div>
            )}
          </div>

          {providerStatus.providers.webpush.warning && (
            <div className="rounded-[var(--kh-radius-md)] border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0" />
              <span>{providerStatus.providers.webpush.warning}</span>
            </div>
          )}
        </div>
      )}

      {/* Test Push Section */}
      <AdminSection title="تست ارسال پوش (بررسی عملیاتی)">
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">گروه هدف تست</label>
              <select
                value={testMode}
                onChange={(e) => setTestMode(e.target.value as TestSendMode)}
                className={`${adminSelectClass} w-full`}
              >
                <option value="android_webpush">فقط Android Web Push (UnifiedPush)</option>
                <option value="android_all">تمام دستگاه‌های اندرویدی</option>
                <option value="web_pwa">فقط Web و PWA</option>
                <option value="all_active">تمام دستگاه‌های فعال</option>
                <option value="user">یک کاربر مشخص</option>
                <option value="device">یک دستگاه مشخص</option>
              </select>
            </div>
            {testMode === 'user' && (
              <div>
                <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">نام کاربری</label>
                <input
                  type="text"
                  value={testUsername}
                  onChange={(e) => setTestUsername(e.target.value)}
                  className={`${adminInputClass} kh-ltr`}
                  placeholder="مثال: ali"
                />
              </div>
            )}
            {testMode === 'device' && (
              <div>
                <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">انتخاب یا شناسه دستگاه</label>
                <select
                  value={testDeviceId}
                  onChange={(e) => setTestDeviceId(e.target.value)}
                  className={`${adminSelectClass} w-full kh-ltr`}
                >
                  <option value="">-- انتخاب دستگاه فعال --</option>
                  {deviceList.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.username} · {d.platform}/{d.provider} ({d.deviceId})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">عنوان تست (اختیاری)</label>
              <input
                type="text"
                value={testTitle}
                onChange={(e) => setTestTitle(e.target.value)}
                className={adminInputClass}
                placeholder="تست سیستم اعلان خیمه"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">متن پیام تست (اختیاری)</label>
            <input
              type="text"
              value={testBody}
              onChange={(e) => setTestBody(e.target.value)}
              className={adminInputClass}
              placeholder="این یک اعلان آزمایشی برای بررسی صحت اتصال و ارسال است."
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <AdminButton variant="secondary" onClick={handleTestSend} disabled={testingPush}>
              <FlaskConical size={15} />
              {testingPush ? 'در حال ارسال تست…' : 'ارسال اعلان آزمایشی'}
            </AdminButton>
            <span className="text-[11px] text-[var(--kh-text-muted)]">
              تست ارسال فقط از مسیر پوش انجام می‌شود و در تاریخچه اعلان‌های عمومی کاربران نمایش داده نمی‌شود.
            </span>
          </div>

          {testResult && (
            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-white/[0.02] p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 kh-num">
                <span>دستگاه هدف: <strong className="text-[var(--kh-text-primary)]">{faNum(testResult.targetedDevices)}</strong></span>
                <span className="text-emerald-400">پذیرش موفق: <strong>{faNum(testResult.accepted)}</strong></span>
                <span className={testResult.failed > 0 ? 'text-red-400' : 'text-[var(--kh-text-muted)]'}>
                  خطا: <strong>{faNum(testResult.failed)}</strong>
                </span>
                <span className={testResult.invalidRegistration > 0 ? 'text-amber-300' : 'text-[var(--kh-text-muted)]'}>
                  اشتراک نامعتبر: <strong>{faNum(testResult.invalidRegistration)}</strong>
                </span>
                {testResult.expired > 0 && (
                  <span className="text-amber-300">منقضی‌شده: <strong>{faNum(testResult.expired)}</strong></span>
                )}
              </div>
              {testResult.errors.length > 0 && (
                <div className="space-y-1 pt-2 border-t border-[var(--kh-border-subtle)]">
                  <p className="text-[11px] text-amber-300 font-medium">علت خطاها / موارد ارسال‌نشده:</p>
                  {testResult.errors.map((err, idx) => (
                    <div key={`${err.deviceId}-${idx}`} className="text-[11px] text-[var(--kh-text-secondary)] flex flex-wrap gap-2">
                      <span className="kh-ltr text-[var(--kh-text-primary)]">{err.username} ({err.platform}/{err.provider})</span>
                      <span>· {DELIVERY_STATUS_LABEL[err.status] || err.status}</span>
                      {err.errorCode && <span className="kh-ltr text-amber-300">[{err.errorCode}]</span>}
                      <span className="text-[var(--kh-text-muted)]">{err.errorMessage}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </AdminSection>

      <AdminSection title={editing ? 'ویرایش اعلان' : 'ارسال یا زمان‌بندی اعلان جدید'}>
        <div className="space-y-4">
          {!editing && (
            <div className="rounded-[var(--kh-radius-md)] border border-white/[0.07] bg-white/[0.02] p-3 space-y-2">
              <p className="text-[11px] font-semibold text-slate-400">قالب‌های سریع مناسبتی و یادآور</p>
              <div className="flex flex-wrap gap-2">
                {[
                  {
                    label: 'شب جمعه و دعای کمیل',
                    title: 'شب جمعه؛ زمزمه دعای کمیل و یادآوری کربلا',
                    body: 'در این شب زیارتی، گلچینی از مناجات‌ها و نواهای شب جمعه در خیمه آماده است.',
                    category: 'recommendation',
                    actionUrl: '/explore',
                    deepLink: 'khime://explore',
                    nextThursday: true,
                  },
                  {
                    label: 'گلچین انتشار گروهی',
                    title: 'گلچین نواهای جدید منتشر شد',
                    body: 'مجموعه تازه‌ای از نواهای برگزیده هم‌اکنون در خیمه در دسترس است. بشنوید.',
                    category: 'release',
                    actionUrl: '/latest',
                    deepLink: 'khime://latest',
                    nextThursday: false,
                  },
                  {
                    label: 'مناسبت مذهبی',
                    title: 'ویژه‌نامه نواهای مناسبتی در خیمه',
                    body: 'گزیده‌ای از بهترین نواها و روضه‌های این مناسبت را یکجا بشنوید.',
                    category: 'announcement',
                    actionUrl: '/explore',
                    deepLink: 'khime://explore',
                    nextThursday: false,
                  },
                ].map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() => {
                      setTitle(tpl.title);
                      setBody(tpl.body);
                      setCategory(tpl.category);
                      setActionUrl(tpl.actionUrl);
                      setDeepLink(tpl.deepLink);
                      if (tpl.nextThursday) {
                        const now = new Date();
                        const daysUntilThu = (4 - now.getDay() + 7) % 7 || 7;
                        const target = new Date(now);
                        target.setDate(now.getDate() + daysUntilThu);
                        target.setHours(21, 0, 0, 0);
                        const pad = (n: number) => String(n).padStart(2, '0');
                        setScheduledLocal(
                          `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`,
                        );
                      }
                      toast.success(`قالب «${tpl.label}» اعمال شد`);
                    }}
                    className="rounded-lg border border-teal-500/25 bg-teal-500/10 px-2.5 py-1 text-[11px] font-medium text-teal-200 hover:bg-teal-500/20 cursor-pointer"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">عنوان</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className={adminInputClass}
                placeholder="مثال: مجموعه جدید شب اول محرم منتشر شد"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">نوع / رنگ نمایش</label>
              <select value={type} onChange={(e) => setType(e.target.value)} className={`${adminSelectClass} w-full`}>
                <option value="info">اطلاعات</option>
                <option value="success">موفقیت</option>
                <option value="warning">هشدار</option>
                <option value="error">خطا</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">متن پیام</label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className={`${adminTextareaClass} h-24 resize-none`}
              placeholder="متن اصلی اعلان را بنویسید…"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">دسته‌بندی (تنظیمات کاربر)</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className={`${adminSelectClass} w-full`}>
                <option value="announcement">اطلاعیه عمومی</option>
                <option value="release">انتشار جدید</option>
                <option value="recommendation">پیشنهاد هوشمند</option>
                <option value="marketing">کمپین / معرفی</option>
                <option value="telpat">محفل</option>
                <option value="system">سیستمی ضروری</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">اولویت</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value)} className={`${adminSelectClass} w-full`}>
                <option value="low">کم</option>
                <option value="normal">عادی</option>
                <option value="high">بالا</option>
                <option value="urgent">فوری</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">زمان‌بندی ارسال (اختیاری)</label>
              <input
                type="datetime-local"
                value={scheduledLocal}
                onChange={(e) => setScheduledLocal(e.target.value)}
                className={`${adminInputClass} kh-ltr [color-scheme:dark]`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">تصویر (URL اختیاری)</label>
              <input
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                className={`${adminInputClass} kh-ltr`}
                placeholder="https://..."
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">لینک اقدام (اختیاری)</label>
              <input
                type="text"
                value={actionUrl}
                onChange={(e) => setActionUrl(e.target.value)}
                className={`${adminInputClass} kh-ltr`}
                placeholder="/playlist/..."
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--kh-text-secondary)] mb-1.5">Deep Link (اختیاری)</label>
              <input
                type="text"
                value={deepLink}
                onChange={(e) => setDeepLink(e.target.value)}
                className={`${adminInputClass} kh-ltr`}
                placeholder="khime://nawa/..."
              />
            </div>
          </div>

          {!editing && (
            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-white/[0.02] p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-[var(--kh-text-primary)] cursor-pointer">
                  <input type="checkbox" checked={channelInApp} onChange={(e) => setChannelInApp(e.target.checked)} />
                  اعلان درون‌برنامه (In-App)
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-[var(--kh-text-primary)] cursor-pointer">
                  <input type="checkbox" checked={channelPush} onChange={(e) => setChannelPush(e.target.checked)} />
                  اعلان پوش سیستمی (OS Push)
                </label>
              </div>

              {channelPush && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs text-[var(--kh-text-muted)]">پلتفرم هدف:</span>
                  {(['android', 'ios', 'web', 'pwa'] as PushPlatform[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => togglePlatform(p)}
                      className={`px-2.5 py-1 rounded text-xs border transition-colors cursor-pointer ${
                        selectedPlatforms.includes(p)
                          ? 'bg-[var(--kh-accent)]/15 border-[var(--kh-accent)]/50 text-[var(--kh-text-primary)]'
                          : 'border-[var(--kh-border-subtle)] text-[var(--kh-text-muted)]'
                      }`}
                    >
                      {p.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-xs text-[var(--kh-text-secondary)] mb-1">جامعه هدف</label>
                  <select
                    value={targetMode}
                    onChange={(e) => setTargetMode(e.target.value as typeof targetMode)}
                    className={`${adminSelectClass} w-full`}
                  >
                    <option value="all">همه کاربران واجد شرایط</option>
                    <option value="users">کاربران مشخص</option>
                    <option value="platforms">فقط پلتفرم‌های انتخابی</option>
                    <option value="segment">بخش‌بندی هوشمند بر اساس علاقه</option>
                  </select>
                </div>
                {targetMode === 'users' && (
                  <div>
                    <label className="block text-xs text-[var(--kh-text-secondary)] mb-1">نام‌های کاربری (با کاما جدا کنید)</label>
                    <input
                      type="text"
                      value={targetUsersText}
                      onChange={(e) => setTargetUsersText(e.target.value)}
                      className={`${adminInputClass} kh-ltr`}
                      placeholder="ali, reza, sara"
                    />
                  </div>
                )}
              </div>

              {targetMode === 'segment' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[var(--kh-border-subtle)]">
                  <div>
                    <label className="block text-[11px] text-[var(--kh-text-secondary)] mb-1">سبک‌های مورد علاقه</label>
                    <input type="text" value={segStyles} onChange={(e) => setSegStyles(e.target.value)} className={adminInputClass} placeholder="شور، واحد" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--kh-text-secondary)] mb-1">مداح / هنرمند</label>
                    <input type="text" value={segArtists} onChange={(e) => setSegArtists(e.target.value)} className={adminInputClass} placeholder="نام مداح" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--kh-text-secondary)] mb-1">حداقل اطمینان (٪)</label>
                    <input type="number" min={0} max={100} value={segMinConfidence} onChange={(e) => setSegMinConfidence(e.target.value)} className={adminInputClass} />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--kh-text-secondary)] mb-1">فعال در N روز اخیر</label>
                    <input type="number" min={0} value={segActiveDays} onChange={(e) => setSegActiveDays(e.target.value)} className={adminInputClass} placeholder="مثلاً 30" />
                  </div>
                  <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center gap-3">
                    <AdminButton variant="secondary" size="sm" onClick={handleEstimateAudience} disabled={estimating}>
                      <Users size={14} />
                      {estimating ? 'در حال برآورد…' : 'برآورد تعداد مخاطبان'}
                    </AdminButton>
                    {estimate && (
                      <span className="text-xs text-[var(--kh-text-secondary)] kh-num">
                        مخاطبان منطبق: <strong className="text-[var(--kh-text-primary)]">{faNum(estimate.estimatedCount)}</strong> از {faNum(estimate.totalUsersScanned)} کاربر
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {showPreview && (title || body) && (
            <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-accent)]/30 bg-[var(--kh-surface-1)] p-4 max-w-md">
              <p className="text-[10px] text-[var(--kh-text-muted)] mb-1.5 flex items-center gap-1">
                <Bell size={11} /> پیش‌نمایش اعلان
              </p>
              <div className="flex gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-[var(--kh-text-primary)]">{title || 'عنوان اعلان'}</p>
                  <p className="text-xs text-[var(--kh-text-secondary)] mt-0.5 leading-relaxed">{body || 'متن پیام'}</p>
                </div>
                {imageUrl && (
                  <img src={imageUrl} alt="" className="w-12 h-12 rounded object-cover shrink-0 border border-white/10" />
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <AdminButton variant="primary" onClick={handleSend} disabled={submitting}>
              {scheduledLocal ? <CalendarClock size={15} /> : <Send size={15} />}
              {editing ? 'به‌روزرسانی اعلان' : scheduledLocal ? 'زمان‌بندی اعلان' : 'ثبت و ارسال اعلان'}
            </AdminButton>
            <AdminButton variant="ghost" onClick={() => setShowPreview((v) => !v)}>
              <Eye size={15} />
              پیش‌نمایش
            </AdminButton>
            {editing && (
              <AdminButton variant="ghost" onClick={resetForm}>
                انصراف
              </AdminButton>
            )}
          </div>
          <p className="text-[11px] text-[var(--kh-text-muted)]">
            توجه: پذیرش درخواست پوش توسط سرویس‌دهنده به معنای نمایش قطعی روی صفحه دستگاه کاربر نیست؛ وضعیت‌های دریافت و بازشدن فقط پس از تأیید واقعی اپلیکیشن ثبت می‌شوند.
          </p>
        </div>
      </AdminSection>

      <AdminSection
        title="تاریخچه و گزارش ارسال"
        actions={
          <AdminButton variant="ghost" size="sm" onClick={loadAll} aria-label="به‌روزرسانی اعلان‌ها">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            به‌روزرسانی
          </AdminButton>
        }
        noPadding
      >
        <div className="divide-y divide-[var(--kh-border-subtle)]">
          {notifications.length > 0 ? (
            notifications.map((n) => (
              <div key={n.id} className="px-4 py-4 sm:px-5 hover:bg-white/[0.02] transition-colors">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex gap-3 min-w-0 flex-1">
                    <div
                      className={`mt-0.5 shrink-0 ${
                        n.type === 'success'
                          ? 'text-emerald-400'
                          : n.type === 'warning'
                            ? 'text-amber-300'
                            : n.type === 'error'
                              ? 'text-red-400'
                              : 'text-[var(--kh-accent)]'
                      }`}
                    >
                      {n.type === 'success' ? <CheckCircle2 size={17} /> : n.type === 'warning' ? <AlertTriangle size={17} /> : n.type === 'error' ? <AlertCircle size={17} /> : <Info size={17} />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-[13px] font-semibold text-[var(--kh-text-primary)]">{n.title}</h4>
                        {n.isTest && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--kh-accent)]/15 text-[var(--kh-accent)]">
                            تست
                          </span>
                        )}
                        {n.status && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.06] text-[var(--kh-text-secondary)]">
                            {STATUS_LABEL[n.status] || n.status}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--kh-text-secondary)] leading-relaxed mt-1 max-w-2xl">{n.body ?? n.message}</p>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[var(--kh-text-muted)] mt-1.5 kh-num">
                        <span>{new Date(n.timestamp).toLocaleString('fa-IR')}</span>
                        {n.scheduledAt && n.status === 'scheduled' && (
                          <span>زمان ارسال: {new Date(n.scheduledAt).toLocaleString('fa-IR')}</span>
                        )}
                        {n.pushSummary && n.channels?.push !== false && (
                          <span>
                            هدف: {faNum(n.pushSummary.targetedDevices)}
                            {(n.pushSummary.queued || 0) > 0 ? ` · در صف: ${faNum(n.pushSummary.queued || 0)}` : ''}
                            {(n.pushSummary.processing || 0) > 0 ? ` · در حال ارسال: ${faNum(n.pushSummary.processing || 0)}` : ''}
                            {` · پذیرش سرویس‌دهنده: ${faNum(n.pushSummary.accepted)}`}
                            {(n.pushSummary.delivered || 0) > 0 ? ` · دریافت تأییدشده: ${faNum(n.pushSummary.delivered || 0)}` : ''}
                            {(n.pushSummary.opened || 0) > 0 ? ` · بازشده: ${faNum(n.pushSummary.opened || 0)}` : ''}
                            {n.pushSummary.failed > 0 ? ` · ناموفق: ${faNum(n.pushSummary.failed)}` : ''}
                            {n.pushSummary.expired > 0 ? ` · منقضی‌شده: ${faNum(n.pushSummary.expired)}` : ''}
                            {n.pushSummary.invalidRegistration > 0 ? ` · نامعتبر: ${faNum(n.pushSummary.invalidRegistration)}` : ''}
                            {n.pushSummary.skippedUnconfigured > 0 ? ` · پیکربندی‌نشده: ${faNum(n.pushSummary.skippedUnconfigured)}` : ''}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openDeliveries(n.id)}
                      className="p-2 text-[var(--kh-text-muted)] hover:text-[var(--kh-text-primary)] hover:bg-white/[0.05] rounded cursor-pointer"
                      title="گزارش جزئی ارسال"
                    >
                      <Eye size={15} />
                    </button>
                    {n.status === 'scheduled' && (
                      <button
                        type="button"
                        onClick={() => handleCancel(n.id)}
                        className="p-2 text-[var(--kh-text-muted)] hover:text-amber-300 hover:bg-white/[0.05] rounded cursor-pointer"
                        title="لغو زمان‌بندی"
                      >
                        <Ban size={15} />
                      </button>
                    )}
                    {n.pushSummary && n.pushSummary.failed > 0 && (
                      <button
                        type="button"
                        onClick={() => handleRetry(n.id)}
                        className="p-2 text-amber-300 hover:bg-amber-500/10 rounded cursor-pointer"
                        title="تلاش مجدد ناموفق‌ها"
                      >
                        <RotateCcw size={15} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleResend(n.id)}
                      className="p-2 text-[var(--kh-text-muted)] hover:text-[var(--kh-accent-hover)] hover:bg-white/[0.05] rounded cursor-pointer"
                      title="ارسال مجدد موارد ارسال‌نشده"
                    >
                      <RefreshCw size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(n)}
                      className="p-2 text-[var(--kh-text-muted)] hover:text-amber-300 hover:bg-white/[0.05] rounded cursor-pointer"
                      title="ویرایش"
                    >
                      <Edit3 size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(n.id)}
                      className="p-2 text-[var(--kh-text-muted)] hover:text-red-300 hover:bg-red-500/10 rounded cursor-pointer"
                      title="حذف"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            ))
          ) : (
            <div className="py-12 text-center text-sm text-[var(--kh-text-muted)]">
              هنوز اعلانی ثبت نشده است.
            </div>
          )}
        </div>
      </AdminSection>

      {activeReportId && (
        <AdminSection
          title="گزارش جزئی تحویل پوش"
          actions={
            <AdminButton variant="ghost" size="sm" onClick={() => setActiveReportId(null)}>
              بستن
            </AdminButton>
          }
          noPadding
        >
          {deliveriesLoading ? (
            <div className="py-8 text-center text-xs text-[var(--kh-text-muted)]">در حال بارگذاری…</div>
          ) : deliveries.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--kh-text-muted)]">رکورد ارسال پوشی برای این اعلان ثبت نشده است.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-white/[0.03] text-[var(--kh-text-muted)]">
                  <tr>
                    <th className="px-4 py-2.5 text-right font-medium">کاربر</th>
                    <th className="px-4 py-2.5 text-right font-medium">پلتفرم</th>
                    <th className="px-4 py-2.5 text-right font-medium">سرویس</th>
                    <th className="px-4 py-2.5 text-right font-medium">وضعیت</th>
                    <th className="px-4 py-2.5 text-right font-medium">تلاش</th>
                    <th className="px-4 py-2.5 text-right font-medium">توضیح</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--kh-border-subtle)]">
                  {deliveries.map((d) => (
                    <tr key={d.deliveryId}>
                      <td className="px-4 py-2.5 kh-ltr text-right">{d.username}</td>
                      <td className="px-4 py-2.5 uppercase text-[var(--kh-text-secondary)]">{d.platform || '-'}</td>
                      <td className="px-4 py-2.5 uppercase text-[var(--kh-text-secondary)]">{d.provider || '-'}</td>
                      <td className="px-4 py-2.5 text-[var(--kh-text-primary)]">{DELIVERY_STATUS_LABEL[d.status] || d.status}</td>
                      <td className="px-4 py-2.5 kh-num">{faNum(d.attempts)}</td>
                      <td className="px-4 py-2.5 text-[var(--kh-text-muted)]">
                        {d.errorCode ? <span className="kh-ltr text-amber-300 ml-1">[{d.errorCode}]</span> : null}
                        {d.errorMessage || d.receiptNote}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminSection>
      )}
    </div>
  );
}
