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
  Info,
  RefreshCw,
  RotateCcw,
  Send,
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
    webpush: { configured: boolean; source: string; receiptCapability: string };
    fcm: { configured: boolean; missingEnv: string[]; note: string };
    apns: { configured: boolean; mode: string; note: string };
  };
  devices: {
    total: number;
    active: number;
    inactive: number;
    byPlatform: Record<string, number>;
  };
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
  channels?: { inApp: boolean; push: boolean };
  target?: { mode: string; platforms?: string[]; usernames?: string[]; segment?: Record<string, unknown> };
  pushSummary?: {
    targetedDevices: number;
    submitted: number;
    accepted: number;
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
  queued: 'در صف',
  sending: 'در حال ارسال',
  sent: 'ارسال‌شده',
  partially_failed: 'خطای جزئی',
  failed: 'ناموفق',
  cancelled: 'لغوشده',
};

const DELIVERY_STATUS_LABEL: Record<string, string> = {
  queued: 'در صف',
  submitted: 'ارسال به سرویس‌دهنده',
  accepted: 'پذیرفته‌شده توسط سرویس‌دهنده',
  failed: 'ناموفق',
  expired: 'منقضی',
  invalid_registration: 'توکن نامعتبر',
  skipped_unconfigured: 'سرویس پیکربندی‌نشده',
  skipped_opt_out: 'لغو عضویت کاربر',
  skipped_frequency_cap: 'سقف روزانه / ساعت سکوت',
};

export function AdminNotificationsPanel({ adminFetch }: Props) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [providerStatus, setProviderStatus] = useState<ProviderStatusPayload | null>(null);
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

  // Delivery report viewer
  const [activeReportId, setActiveReportId] = useState<string | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryLog[]>([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [listRes, statusRes] = await Promise.all([
        adminFetch('/api/admin/notifications', { cache: 'no-store' }),
        adminFetch('/api/admin/notifications/providers/status', { cache: 'no-store' }),
      ]);
      if (listRes.ok) {
        const data = await listRes.json();
        setNotifications(data.notifications || []);
      }
      if (statusRes.ok) {
        const data = await statusRes.json();
        setProviderStatus(data);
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

  return (
    <div className="khime-notification-ui max-w-[1280px] mx-auto space-y-6">
      <AdminPageHeader
        title="اعلان‌ها و پوش چندپلتفرمه"
        description="مدیریت یکپارچه اعلان‌های درون‌برنامه و پوش Android، iOS و Web/PWA با گزارش وضعیت مستقل."
      />

      {providerStatus && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)]">
              <span>Web Push (VAPID)</span>
              <span className={providerStatus.providers.webpush.configured ? 'text-emerald-400' : 'text-amber-300'}>
                {providerStatus.providers.webpush.configured ? 'آماده' : 'تنظیم‌نشده'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--kh-text-secondary)] mt-1.5">
              منبع: {providerStatus.providers.webpush.source === 'env' ? 'متغیر محیطی' : 'کلید ذخیره‌شده'}
            </p>
          </div>
          <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)]">
              <span>Android (FCM v1)</span>
              <span className={providerStatus.providers.fcm.configured ? 'text-emerald-400' : 'text-amber-300'}>
                {providerStatus.providers.fcm.configured ? 'آماده' : 'نیازمند تنظیم'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--kh-text-secondary)] mt-1.5">
              دستگاه فعال: {faNum(providerStatus.devices.byPlatform.android || 0)}
            </p>
          </div>
          <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)]">
              <span>iOS (APNs via FCM)</span>
              <span className={providerStatus.providers.apns.configured ? 'text-emerald-400' : 'text-amber-300'}>
                {providerStatus.providers.apns.configured ? 'آماده' : 'نیازمند تنظیم'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--kh-text-secondary)] mt-1.5">
              دستگاه فعال: {faNum(providerStatus.devices.byPlatform.ios || 0)}
            </p>
          </div>
          <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--kh-surface-1)] p-3.5">
            <div className="flex items-center justify-between text-xs text-[var(--kh-text-muted)]">
              <span>کل دستگاه‌های ثبت‌شده</span>
              <Smartphone size={14} className="text-[var(--kh-accent)]" />
            </div>
            <p className="text-sm font-semibold text-[var(--kh-text-primary)] mt-1 kh-num">
              {faNum(providerStatus.devices.active)} فعال / {faNum(providerStatus.devices.inactive)} غیرفعال
            </p>
          </div>
        </div>
      )}

      <AdminSection title={editing ? 'ویرایش اعلان' : 'ارسال یا زمان‌بندی اعلان جدید'}>
        <div className="space-y-4">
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
                <option value="telpat">تلپات</option>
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
                className={`${adminInputClass} kh-ltr`}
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
            توجه: پذیرش درخواست پوش توسط FCM / APNs / Web Push به معنای نمایش قطعی روی صفحه دستگاه کاربر نیست.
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
                            دستگاه هدف: {faNum(n.pushSummary.targetedDevices)} · پذیرفته‌شده: {faNum(n.pushSummary.accepted)}
                            {n.pushSummary.failed > 0 ? ` · ناموفق: ${faNum(n.pushSummary.failed)}` : ''}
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
                      title="ارسال مجدد"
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
                      <td className="px-4 py-2.5 text-[var(--kh-text-primary)]">{DELIVERY_STATUS_LABEL[d.status] || d.status}</td>
                      <td className="px-4 py-2.5 kh-num">{faNum(d.attempts)}</td>
                      <td className="px-4 py-2.5 text-[var(--kh-text-muted)]">{d.errorMessage || d.receiptNote}</td>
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
