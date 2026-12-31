import React, { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Download,
  FolderArchive,
  HardDrive,
  History,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  createPlatformBackup,
  deleteAllPlatformBackups,
  deletePlatformBackup,
  executePlatformRestore,
  fetchBackupAudit,
  fetchBackupJob,
  fetchBackupList,
  fetchBackupOverview,
  previewPlatformRestore,
  runBackupRetention,
  updateBackupPolicy,
  verifyPlatformBackup,
  type ActiveBackupJob,
  type BackupAuditEntry,
  type BackupKind,
  type BackupOverviewResponse,
  type BackupPolicy,
  type BackupRecordView,
  type RestoreMode,
  type RestorePreviewResponse,
  type ScheduleCadence,
} from '../../lib/adminBackupApi';
import {
  AdminButton,
  AdminEmptyState,
  AdminLoadingState,
  AdminModal,
  AdminPageHeader,
  AdminSection,
  AdminStatStrip,
  adminInputClass,
  adminSelectClass,
} from './ui/AdminPrimitives';

type SubTab = 'overview' | 'history' | 'restore' | 'policy' | 'destinations' | 'audit';

const KIND_LABELS: Record<BackupKind, string> = {
  full: 'کامل (Full)',
  database: 'پایگاه داده',
  media: 'رسانه‌ها (کامل)',
  media_incremental: 'رسانه‌ها (افزایشی)',
  config: 'پیکربندی غیرمحرمانه',
};

const STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  verified: { label: 'تأیید شده', cls: 'text-emerald-300 bg-emerald-500/12 border-emerald-500/30' },
  restored: { label: 'بازیابی شده', cls: 'text-teal-300 bg-teal-500/12 border-teal-500/30' },
  encrypted: { label: 'رمزنگاری شده', cls: 'text-sky-300 bg-sky-500/12 border-sky-500/30' },
  created: { label: 'ایجاد شده', cls: 'text-zinc-300 bg-white/[0.06] border-[var(--kh-border-default)]' },
  failed: { label: 'ناموفق', cls: 'text-red-300 bg-red-500/12 border-red-500/30' },
  interrupted: { label: 'متوقف‌شده', cls: 'text-amber-300 bg-amber-500/12 border-amber-500/30' },
  expired: { label: 'منقضی‌شده', cls: 'text-amber-200 bg-amber-500/10 border-amber-500/25' },
};

const MODE_LABELS: Record<RestoreMode, string> = {
  full: 'بازیابی کامل (دیتابیس + رسانه + تنظیمات)',
  database: 'فقط پایگاه داده',
  media: 'فقط رسانه‌ها',
  config: 'فقط تنظیمات غیرمحرمانه',
};

function formatBytes(bytes: number | null | undefined): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '۰ بایت';
  if (n < 1024) return `${n.toLocaleString('fa-IR')} بایت`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDate(ts: number | null | undefined): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleString('fa-IR');
  } catch {
    return '—';
  }
}

export function AdminBackupPanel({
  adminFetch,
  isOwner = false,
}: {
  adminFetch: typeof fetch;
  isOwner?: boolean;
}) {
  const [subTab, setSubTab] = useState<SubTab>('overview');
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<BackupOverviewResponse | null>(null);
  const [backups, setBackups] = useState<BackupRecordView[]>([]);
  const [audit, setAudit] = useState<BackupAuditEntry[]>([]);
  const [activeJob, setActiveJob] = useState<ActiveBackupJob | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [createKind, setCreateKind] = useState<BackupKind>('full');
  const [createReason, setCreateReason] = useState('');
  const [parentId, setParentId] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [policyDraft, setPolicyDraft] = useState<BackupPolicy | null>(null);

  const [restoreTargetId, setRestoreTargetId] = useState<string | null>(null);
  const [restorePreview, setRestorePreview] = useState<RestorePreviewResponse | null>(null);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('full');
  const [restoreConfirm, setRestoreConfirm] = useState('');
  const [restoreRecoveryKey, setRestoreRecoveryKey] = useState('');
  const [createRecoveryPoint, setCreateRecoveryPoint] = useState(true);

  const [deleteTarget, setDeleteTarget] = useState<BackupRecordView | null>(null);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const [deleteAllPassword, setDeleteAllPassword] = useState('');
  const [deleteAllError, setDeleteAllError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    if (!isOwner) {
      setLoading(false);
      return;
    }
    setError(null);
    try {
      const [ov, list, au] = await Promise.all([
        fetchBackupOverview(adminFetch),
        fetchBackupList(adminFetch),
        fetchBackupAudit(adminFetch, 100),
      ]);
      setOverview(ov);
      setBackups(list.backups);
      setAudit(au.audit);
      setActiveJob(ov.activeJob);
      setPolicyDraft(ov.policy);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'دریافت اطلاعات بکاپ ناموفق بود.');
    } finally {
      setLoading(false);
    }
  }, [adminFetch, isOwner]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!isOwner || !activeJob) return;
    const timer = setInterval(async () => {
      try {
        const snap = await fetchBackupJob(adminFetch);
        setActiveJob(snap.activeJob);
        if (!snap.activeJob) {
          void loadAll();
        }
      } catch {
        /* ignore poll failure */
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [activeJob, adminFetch, isOwner, loadAll]);

  if (!isOwner) {
    return (
      <div className="max-w-3xl mx-auto">
        <AdminSection title="پلتفرم بکاپ و بازیابی" description="این بخش فقط در دسترس مالک کل سیستم است.">
          <AdminEmptyState
            icon={<Lock size={34} />}
            title="دسترسی محدود شده است"
            description="برای حفاظت از نسخه‌های پشتیبان، کلیدهای رمزنگاری و بازیابی داده‌ها، تنها حساب مالک کل اجازه مشاهده و مدیریت بکاپ‌ها را دارد."
          />
        </AdminSection>
      </div>
    );
  }

  if (loading) return <AdminLoadingState label="در حال بارگذاری پلتفرم بکاپ و بازیابی…" />;

  const verifiedParents = backups.filter(
    (b) => (b.kind === 'media' || b.kind === 'full') && b.status === 'verified' && !b.legacyUnencrypted,
  );

  const handleCreate = async () => {
    setBusyAction('create');
    try {
      const res = await createPlatformBackup(adminFetch, {
        kind: createKind,
        reason: createReason.trim() || 'manual',
        parentBackupId: createKind === 'media_incremental' ? parentId || null : null,
      });
      toast.success(`بکاپ ${res.backup.id} ایجاد و رمزنگاری شد.`);
      setCreateReason('');
      await loadAll();
      setSubTab('history');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ایجاد بکاپ ناموفق بود.');
      await loadAll();
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerify = async (id: string) => {
    setBusyAction(`verify:${id}`);
    try {
      const res = await verifyPlatformBackup(adminFetch, id);
      if (res.ok) toast.success(`یکپارچگی بکاپ تأیید شد (${res.note}).`);
      else toast.error(`بررسی ناموفق: ${res.note}`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بررسی یکپارچگی ناموفق بود.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenRestore = async (id: string) => {
    setRestoreTargetId(id);
    setRestoreConfirm('');
    setRestoreRecoveryKey('');
    setRestorePreview(null);
    try {
      const preview = await previewPlatformRestore(adminFetch, id);
      setRestorePreview(preview);
      setRestoreMode(preview.supportedModes[0] || 'full');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'پیش‌نمایش بازیابی ناموفق بود.');
      setRestoreTargetId(null);
    }
  };

  const handleExecuteRestore = async () => {
    if (!restoreTargetId) return;
    setBusyAction('restore');
    try {
      const trimmedKey = restoreRecoveryKey.trim();
      const res = await executePlatformRestore(adminFetch, restoreTargetId, {
        mode: restoreMode,
        confirmText: restoreConfirm,
        createRecoveryPoint,
        ...(trimmedKey ? { explicitEncryptionKey: trimmedKey } : {}),
      });
      toast.success(
        `بازیابی کامل شد (${res.restoredUsers} کاربر، ${res.restoredMediaFiles} فایل رسانه).`,
      );
      setRestoreTargetId(null);
      setRestorePreview(null);
      setRestoreConfirm('');
      setRestoreRecoveryKey('');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'بازیابی ناموفق بود.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusyAction(`del:${deleteTarget.id}`);
    try {
      await deletePlatformBackup(adminFetch, deleteTarget.id);
      toast.success('بکاپ حذف شد.');
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'حذف بکاپ ناموفق بود.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownload = async (row: BackupRecordView) => {
    setBusyAction(`download:${row.id}`);
    const triggerAnchor = (href: string, filename: string) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
    try {
      const res = await adminFetch(
        `/api/admin/backup-platform/backups/${encodeURIComponent(row.id)}/signed-link`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttlHours: 1 }),
        },
      );
      if (res.ok) {
        const data = (await res.json()) as {
          relativePath?: string;
          url?: string;
          filename?: string;
        };
        const dlHref = data.relativePath || data.url;
        if (dlHref) {
          // Probe only the first byte so upstream proxy/CDN errors (like 402) are caught cleanly
          // without pulling multi-GB archives into browser memory.
          const probe = await fetch(dlHref, {
            method: 'GET',
            headers: { Range: 'bytes=0-0' },
            credentials: 'include',
          }).catch(() => null);

          if (probe && (probe.ok || probe.status === 206)) {
            void probe.body?.cancel?.().catch(() => {});
            triggerAnchor(dlHref, data.filename || row.filename);
            toast.success('دانلود فایل بکاپ آغاز شد.');
            return;
          }
          if (probe && probe.status === 402) {
            throw new Error(
              'خطای 402 Payment Required از هاست/CDN/پروکسی جلوی دامنه دریافت شد (مربوط به سهمیه ترافیک یا محدودیت سرویس است، نه کد خیمه). می‌توانید فایل بکاپ را مستقیم از پوشه بکاپ سرور از طریق SSH/SCP دریافت کنید.',
            );
          }
        }
      }

      // Fallback: authenticated fetch -> blob download
      const fallbackRes = await adminFetch(
        `/api/admin/backup-platform/backups/${encodeURIComponent(row.id)}/download`,
      );
      if (!fallbackRes.ok) {
        if (fallbackRes.status === 402) {
          throw new Error(
            'خطای 402 Payment Required از هاست/CDN/پروکسی جلوی دامنه دریافت شد (مربوط به سهمیه ترافیک یا محدودیت سرویس است، نه کد خیمه). می‌توانید فایل بکاپ را مستقیم از سرور از طریق SSH/SCP دانلود کنید.',
          );
        }
        const errBody = await fallbackRes.json().catch(() => ({} as { message?: string }));
        throw new Error(errBody?.message || `خطای دانلود بکاپ (${fallbackRes.status})`);
      }
      const blob = await fallbackRes.blob();
      const objUrl = URL.createObjectURL(blob);
      triggerAnchor(objUrl, row.filename);
      setTimeout(() => URL.revokeObjectURL(objUrl), 60_000);
      toast.success('دانلود فایل بکاپ آغاز شد.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'دانلود فایل بکاپ ناموفق بود.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSavePolicy = async () => {
    if (!policyDraft) return;
    setBusyAction('policy');
    try {
      const res = await updateBackupPolicy(adminFetch, policyDraft);
      setPolicyDraft(res.policy);
      toast.success('سیاست زمان‌بندی و نگهداری ذخیره شد.');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'ذخیره سیاست ناموفق بود.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunRetention = async () => {
    setBusyAction('retention');
    try {
      const res = await runBackupRetention(adminFetch);
      toast.success(`سیاست نگهداری اجرا شد: ${res.expired.length} منقضی، ${res.deleted.length} حذف‌شده.`);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'اجرای سیاست نگهداری ناموفق بود.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteAll = async () => {
    const pw = deleteAllPassword;
    if (!pw.trim()) {
      setDeleteAllError('رمز عبور مدیر کل را وارد کنید.');
      return;
    }
    setDeleteAllError(null);
    setBusyAction('delete-all');
    try {
      const res = await deleteAllPlatformBackups(adminFetch, pw);
      toast.success(
        `${res.deletedCount.toLocaleString('fa-IR')} نسخه پشتیبان با موفقیت حذف شد.` +
          (res.failed?.length ? ` (${res.failed.length.toLocaleString('fa-IR')} مورد خطا داشت)` : ''),
      );
      setDeleteAllOpen(false);
      setDeleteAllPassword('');
      await loadAll();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حذف همه بکاپ‌ها ناموفق بود.';
      setDeleteAllError(msg);
      toast.error(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const navItems: Array<{ id: SubTab; label: string; count?: number }> = [
    { id: 'overview', label: 'نمای کلی و ایجاد' },
    { id: 'history', label: 'تاریخچه و تأیید', count: backups.length },
    { id: 'restore', label: 'مرکز بازیابی' },
    { id: 'policy', label: 'زمان‌بندی و نگهداری' },
    { id: 'destinations', label: 'مقصدها و وابستگی‌ها' },
    { id: 'audit', label: 'گزارش ممیزی' },
  ];

  return (
    <div className="max-w-[1440px] mx-auto space-y-5">
      <AdminPageHeader
        icon={<Archive size={18} />}
        title="پلتفرم بکاپ و بازیابی"
        description="نسخه‌برداری رمزنگاری‌شده AES-256-GCM، بکاپ افزایشی رسانه‌ها، تأیید یکپارچگی و بازیابی کنترل‌شده."
        actions={
          <AdminButton size="sm" onClick={() => void loadAll()} disabled={Boolean(busyAction)}>
            <RefreshCw size={14} className={busyAction ? 'animate-spin' : ''} />
            بروزرسانی
          </AdminButton>
        }
        subTabs={navItems}
        activeSubTab={subTab}
        onSubTabChange={(id) => setSubTab(id as SubTab)}
      />

      {error ? (
        <div className="rounded-[var(--kh-radius-md)] border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200 flex items-center gap-2">
          <ShieldAlert size={16} className="shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {overview && !overview.encryption.configured ? (
        <div className="rounded-[var(--kh-radius-md)] border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
          <KeyRound size={16} className="shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold">کلید رمزنگاری بکاپ تنظیم نشده است</p>
            <p className="text-amber-100/80">
              متغیر محیطی <code className="kh-ltr font-mono">BACKUP_ENCRYPTION_KEY</code> در سرور مقداردهی نشده است. ایجاد بکاپ رمزنگاری‌شده جدید تا زمان تنظیم کلید مسدود است.
            </p>
          </div>
        </div>
      ) : null}

      {activeJob ? (
        <div className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-accent)] bg-[var(--kh-accent-soft)] px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[var(--kh-text-primary)]">
            <RefreshCw size={15} className="animate-spin text-[var(--kh-accent)]" />
            <div>
              <p className="font-bold">{activeJob.message}</p>
              <p className="text-[11px] text-[var(--kh-text-muted)] kh-num">
                فاز: {activeJob.phase} · فایل‌ها: {activeJob.processedFiles.toLocaleString('fa-IR')} / {activeJob.totalFiles.toLocaleString('fa-IR')}
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono kh-ltr text-[var(--kh-accent)]">{activeJob.id}</span>
        </div>
      ) : null}

      {subTab === 'overview' && overview ? (
        <div className="space-y-5">
          <AdminStatStrip
            cols={4}
            items={[
              {
                label: 'کل نسخه‌ها',
                value: overview.stats.totalBackups.toLocaleString('fa-IR'),
                hint: `${overview.stats.encryptedCount.toLocaleString('fa-IR')} رمزنگاری‌شده`,
              },
              {
                label: 'نسخه‌های تأییدشده',
                value: overview.stats.verifiedCount.toLocaleString('fa-IR'),
                tone: overview.stats.verifiedCount > 0 ? 'accent' : 'warning',
                hint: overview.stats.lastVerifiedAt ? `آخرین: ${formatDate(overview.stats.lastVerifiedAt)}` : 'هنوز تأیید نشده',
              },
              {
                label: 'حجم کل آرشیوها',
                value: <span dir="ltr" className="inline-block">{formatBytes(overview.stats.totalSizeBytes)}</span>,
                hint: overview.stats.legacyUnencryptedCount > 0 ? `${overview.stats.legacyUnencryptedCount} نسخه قدیمی بدون رمز` : 'همه امن',
              },
              {
                label: 'وضعیت رمزنگاری',
                value: overview.encryption.configured ? 'AES-256-GCM' : 'تنظیم‌نشده',
                tone: overview.encryption.configured ? 'accent' : 'danger',
                hint: overview.encryption.fingerprint ? `FP: ${overview.encryption.fingerprint.slice(0, 12)}` : 'نیازمند BACKUP_ENCRYPTION_KEY',
              },
            ]}
          />

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <AdminSection
              title="ایجاد بکاپ جدید"
              description="خروجی نهایی پیش از ذخیره با AES-256-GCM رمزنگاری و به‌صورت خودکار اعتبارسنجی می‌شود."
              className="lg:col-span-2"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1.5 text-xs">
                  <span className="block text-[var(--kh-text-secondary)] font-medium">نوع بکاپ</span>
                  <select
                    value={createKind}
                    onChange={(e) => setCreateKind(e.target.value as BackupKind)}
                    className={`${adminSelectClass} w-full`}
                  >
                    <option value="full">کامل (دیتابیس + رسانه + تنظیمات)</option>
                    <option value="database">فقط پایگاه داده</option>
                    <option value="media">رسانه‌ها (کامل)</option>
                    <option value="media_incremental">رسانه‌ها (افزایشی نسبت به پایه)</option>
                    <option value="config">پیکربندی غیرمحرمانه</option>
                  </select>
                </label>

                <label className="block space-y-1.5 text-xs">
                  <span className="block text-[var(--kh-text-secondary)] font-medium">توضیح / دلیل (اختیاری)</span>
                  <input
                    type="text"
                    value={createReason}
                    onChange={(e) => setCreateReason(e.target.value)}
                    placeholder="مثال: قبل از به‌روزرسانی کاتالوگ"
                    className={adminInputClass}
                    maxLength={120}
                  />
                </label>

                {createKind === 'media_incremental' ? (
                  <label className="block space-y-1.5 text-xs sm:col-span-2">
                    <span className="block text-[var(--kh-text-secondary)] font-medium">بکاپ پایه (Full یا Media تأییدشده)</span>
                    <select
                      value={parentId}
                      onChange={(e) => setParentId(e.target.value)}
                      className={`${adminSelectClass} w-full`}
                    >
                      <option value="">جدیدترین بکاپ پایه تأییدشده</option>
                      {verifiedParents.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.id} — {formatDate(p.createdAt)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] text-[var(--kh-text-muted)]">
                  کلیدهای محرمانه محیطی، نشست‌ها و رمزها هرگز در فایل بکاپ ذخیره نمی‌شوند.
                </p>
                <AdminButton
                  variant="primary"
                  onClick={() => void handleCreate()}
                  disabled={!overview.encryption.configured || Boolean(activeJob) || Boolean(busyAction)}
                >
                  <Play size={14} />
                  {busyAction === 'create' ? 'در حال ایجاد…' : 'شروع بکاپ رمزنگاری‌شده'}
                </AdminButton>
              </div>
            </AdminSection>

            <AdminSection title="سلامت ابزارهای سرور" description="ابزارهای واقعی شناسایی‌شده در این محیط">
              <div className="space-y-2.5 text-xs">
                {[
                  { label: 'tar / gzip', ok: overview.tools.tar && overview.tools.gzip, note: 'آرشیو و فشرده‌سازی' },
                  { label: 'mongodump', ok: overview.tools.mongodump, note: overview.mongoUriConfigured ? 'برای MongoDB زنده' : 'MONGO_URI تنظیم نشده' },
                  { label: 'mongorestore', ok: overview.tools.mongorestore, note: 'برای بازیابی آرشیو MongoDB' },
                  { label: 'کلید رمزنگاری', ok: overview.encryption.configured, note: overview.encryption.keyId ? `keyId: ${overview.encryption.keyId}` : 'نیازمند تنظیم محیطی' },
                ].map((row) => (
                  <div
                    key={row.label}
                    className="flex items-center justify-between gap-2 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[var(--kh-text-primary)] kh-ltr text-left">{row.label}</p>
                      <p className="text-[11px] text-[var(--kh-text-muted)]">{row.note}</p>
                    </div>
                    <span
                      className={`text-[11px] font-bold shrink-0 ${row.ok ? 'text-emerald-300' : 'text-amber-300'}`}
                    >
                      {row.ok ? 'آماده' : 'ناموجود'}
                    </span>
                  </div>
                ))}
              </div>
            </AdminSection>
          </div>
        </div>
      ) : null}

      {subTab === 'history' ? (
        <AdminSection
          title="تاریخچه بکاپ‌ها و تأیید یکپارچگی"
          description="هر بکاپ پس از رمزنگاری با بررسی GCM Auth Tag، SHA-256 و خوانایی tar بررسی می‌شود."
          actions={
            backups.length > 0 && isOwner ? (
              <AdminButton
                variant="danger"
                size="sm"
                onClick={() => {
                  setDeleteAllPassword('');
                  setDeleteAllError(null);
                  setDeleteAllOpen(true);
                }}
                disabled={Boolean(busyAction) || Boolean(activeJob)}
              >
                <Trash2 size={14} />
                حذف همه بک‌آپ‌ها
              </AdminButton>
            ) : undefined
          }
          noPadding
        >
          {backups.length === 0 ? (
            <AdminEmptyState
              icon={<Archive size={34} />}
              title="هنوز بکاپی ثبت نشده است"
              description="از تب «نمای کلی و ایجاد» نخستین نسخه پشتیبان رمزنگاری‌شده خود را تهیه کنید."
            />
          ) : (
            <div className="divide-y divide-[var(--kh-border-subtle)]">
              {backups.map((row) => {
                const st = STATUS_LABELS[row.status] || STATUS_LABELS.created;
                const expanded = expandedId === row.id;
                return (
                  <div key={row.id} className="px-4 py-3.5 sm:px-5 space-y-2.5">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs text-[var(--kh-text-primary)] kh-ltr break-all">
                            {row.id}
                          </span>
                          <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-[var(--kh-radius-sm)] border ${st.cls}`}>
                            {st.label}
                          </span>
                          <span className="text-[11px] text-[var(--kh-text-secondary)]">
                            {KIND_LABELS[row.kind]}
                          </span>
                          {row.encrypted ? (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                              <ShieldCheck size={12} /> رمزنگاری‌شده
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                              <Unlock size={12} /> بدون رمز (legacy)
                            </span>
                          )}
                          {row.archiveState === 'key_unavailable' ? (
                            <span className="text-[11px] font-semibold text-red-300">کلید در دسترس نیست</span>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-[var(--kh-text-muted)] kh-num">
                          {formatDate(row.createdAt)} · {formatBytes(row.sizeBytes)} · فایل رسانه: {row.mediaFileCount.toLocaleString('fa-IR')} · توسط: {row.actor}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {!row.legacyUnencrypted ? (
                          <>
                            <AdminButton
                              size="sm"
                              onClick={() => void handleVerify(row.id)}
                              disabled={Boolean(busyAction) || Boolean(activeJob)}
                            >
                              <CheckCircle2 size={13} />
                              {busyAction === `verify:${row.id}` ? 'در حال بررسی…' : 'تأیید'}
                            </AdminButton>
                            <AdminButton
                              size="sm"
                              onClick={() => void handleOpenRestore(row.id)}
                              disabled={Boolean(busyAction) || Boolean(activeJob)}
                            >
                              <RotateCcw size={13} />
                              بازیابی
                            </AdminButton>
                            <AdminButton
                              size="sm"
                              onClick={() => void handleDownload(row)}
                              disabled={Boolean(busyAction)}
                            >
                              <Download size={13} />
                              {busyAction === `download:${row.id}` ? 'در حال آماده‌سازی…' : 'دانلود'}
                            </AdminButton>
                            <AdminButton
                              size="sm"
                              variant="danger"
                              onClick={() => setDeleteTarget(row)}
                              disabled={Boolean(busyAction)}
                            >
                              <Trash2 size={13} />
                            </AdminButton>
                          </>
                        ) : null}
                        <AdminButton
                          size="sm"
                          variant="ghost"
                          onClick={() => setExpandedId(expanded ? null : row.id)}
                          aria-label="جزئیات فنی"
                        >
                          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </AdminButton>
                      </div>
                    </div>

                    {expanded ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3 text-[11px] kh-num">
                        <div>
                          <span className="text-[var(--kh-text-muted)] block">قالب پایگاه داده</span>
                          <span className="font-mono kh-ltr">{row.dbDumpFormat} ({row.dbMode})</span>
                        </div>
                        <div>
                          <span className="text-[var(--kh-text-muted)] block">نسخه برنامه</span>
                          <span className="font-mono kh-ltr">{row.appVersion}</span>
                        </div>
                        <div>
                          <span className="text-[var(--kh-text-muted)] block">اثرانگشت کلید</span>
                          <span className="font-mono kh-ltr">{row.encryptionKeyFingerprint || '—'}</span>
                        </div>
                        <div className="sm:col-span-2">
                          <span className="text-[var(--kh-text-muted)] block">SHA-256 آرشیو رمزنگاری‌شده</span>
                          <span className="font-mono kh-ltr break-all">{row.encryptedSha256 || '—'}</span>
                        </div>
                        <div>
                          <span className="text-[var(--kh-text-muted)] block">والد افزایشی</span>
                          <span className="font-mono kh-ltr">{row.parentBackupId || '—'}</span>
                        </div>
                        {row.verificationNote ? (
                          <div className="sm:col-span-3">
                            <span className="text-[var(--kh-text-muted)] block">یادداشت تأیید</span>
                            <span>{row.verificationNote}</span>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </AdminSection>
      ) : null}

      {subTab === 'restore' ? (
        <AdminSection
          title="مرکز بازیابی کنترل‌شده"
          description="پیش از هر بازیابی، یک پیش‌نمایش سازگاری و زنجیره افزایشی نمایش داده شده و وارد کردن دقیق عبارت RESTORE الزامی است."
        >
          {backups.filter((b) => !b.legacyUnencrypted).length === 0 ? (
            <AdminEmptyState
              icon={<RotateCcw size={32} />}
              title="بکاپ قابل بازیابی وجود ندارد"
              description="فقط بکاپ‌های رمزنگاری‌شده و ثبت‌شده در پلتفرم در مرکز بازیابی قابل انتخاب هستند."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {backups
                .filter((b) => !b.legacyUnencrypted)
                .map((b) => (
                  <div
                    key={b.id}
                    className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <p className="font-mono text-xs text-[var(--kh-text-primary)] kh-ltr break-all">{b.id}</p>
                      <p className="text-xs text-[var(--kh-text-secondary)]">
                        {KIND_LABELS[b.kind]} · {formatBytes(b.sizeBytes)}
                      </p>
                      <p className="text-[11px] text-[var(--kh-text-muted)] kh-num">{formatDate(b.createdAt)}</p>
                    </div>
                    <AdminButton
                      size="sm"
                      variant="primary"
                      onClick={() => void handleOpenRestore(b.id)}
                      disabled={Boolean(activeJob)}
                    >
                      <RotateCcw size={13} />
                      پیش‌نمایش و بازیابی
                    </AdminButton>
                  </div>
                ))}
            </div>
          )}
        </AdminSection>
      ) : null}

      {subTab === 'policy' && policyDraft ? (
        <AdminSection
          title="زمان‌بندی و سیاست نگهداری"
          description="حذف خودکار بکاپ‌های منقضی‌شده به‌صورت پیش‌فرض غیرفعال است و فقط پس از فعال‌سازی صریح اعمال می‌شود."
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <label className="flex items-center gap-2.5 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] px-3 py-3 cursor-pointer">
              <input
                type="checkbox"
                checked={policyDraft.scheduleEnabled}
                onChange={(e) => setPolicyDraft({ ...policyDraft, scheduleEnabled: e.target.checked })}
                className="accent-[var(--kh-accent)]"
              />
              <span className="font-semibold text-[var(--kh-text-primary)]">فعال‌سازی بکاپ زمان‌بندی‌شده</span>
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">دوره تکرار</span>
              <select
                value={policyDraft.cadence}
                onChange={(e) => setPolicyDraft({ ...policyDraft, cadence: e.target.value as ScheduleCadence })}
                className={`${adminSelectClass} w-full`}
              >
                <option value="off">غیرفعال</option>
                <option value="daily">روزانه</option>
                <option value="weekly">هفتگی</option>
                <option value="monthly">ماهانه</option>
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">نوع پیش‌فرض</span>
              <select
                value={policyDraft.defaultKind}
                onChange={(e) =>
                  setPolicyDraft({
                    ...policyDraft,
                    defaultKind: e.target.value as BackupPolicy['defaultKind'],
                  })
                }
                className={`${adminSelectClass} w-full`}
              >
                <option value="full">کامل (Full)</option>
                <option value="database">پایگاه داده</option>
                <option value="media">رسانه‌ها</option>
                <option value="config">تنظیمات</option>
              </select>
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">تعداد نسخه‌های نگهداری‌شده</span>
              <input
                type="number"
                min={1}
                max={365}
                value={policyDraft.retainCount}
                onChange={(e) => setPolicyDraft({ ...policyDraft, retainCount: Number(e.target.value) })}
                className={adminInputClass}
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">مدت نگهداری (روز)</span>
              <input
                type="number"
                min={1}
                max={3650}
                value={policyDraft.retainDays}
                onChange={(e) => setPolicyDraft({ ...policyDraft, retainDays: Number(e.target.value) })}
                className={adminInputClass}
              />
            </label>

            <label className="space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">ساعت اجرا (UTC)</span>
              <input
                type="number"
                min={0}
                max={23}
                value={policyDraft.hourUtc}
                onChange={(e) => setPolicyDraft({ ...policyDraft, hourUtc: Number(e.target.value) })}
                className={adminInputClass}
              />
            </label>

            <label className="flex items-center gap-2.5 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] px-3 py-3 cursor-pointer sm:col-span-2 lg:col-span-3">
              <input
                type="checkbox"
                checked={policyDraft.autoDeleteExpired}
                onChange={(e) => setPolicyDraft({ ...policyDraft, autoDeleteExpired: e.target.checked })}
                className="accent-[var(--kh-accent)]"
              />
              <span className="text-[var(--kh-text-primary)]">
                حذف خودکار آرشیوهای منقضی‌شده (پایه‌های دارای بکاپ افزایشی هرگز حذف نمی‌شوند)
              </span>
            </label>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-[11px] text-[var(--kh-text-muted)] flex items-center gap-1.5 kh-num">
              <Clock size={13} />
              اجرای بعدی: {formatDate(policyDraft.nextScheduledAt)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <AdminButton size="sm" onClick={() => void handleRunRetention()} disabled={Boolean(busyAction)}>
                اجرای دستی نگهداری
              </AdminButton>
              <AdminButton variant="primary" size="sm" onClick={() => void handleSavePolicy()} disabled={Boolean(busyAction)}>
                ذخیره سیاست
              </AdminButton>
            </div>
          </div>
        </AdminSection>
      ) : null}

      {subTab === 'destinations' && overview ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <AdminSection title="مقصدهای ذخیره‌سازی" description="بررسی سلامت، فضای آزاد و امنیت مسیر خارج از وب‌روت">
            <div className="space-y-2.5 text-xs">
              {overview.destinations.map((dest) => (
                <div
                  key={dest.id}
                  className="rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[var(--kh-text-primary)] flex items-center gap-1.5">
                      <HardDrive size={14} className="text-[var(--kh-accent)]" />
                      {dest.label}
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        dest.writable && dest.safeOutsideWebRoot ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {dest.configured ? (dest.writable ? 'متصل' : 'غیرقابل نوشتن') : 'پیکربندی‌نشده'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--kh-text-muted)]">{dest.note}</p>
                  {dest.freeBytes != null ? (
                    <p className="text-[11px] text-[var(--kh-text-secondary)] kh-num">
                      فضای آزاد: {formatBytes(dest.freeBytes)}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          </AdminSection>

          <AdminSection title="نقشه وابستگی داده‌ها" description="منابع داده‌ای خیمه و نحوه پوشش در بکاپ">
            <div className="space-y-2 text-xs">
              {overview.dependencyMap.map((dep) => (
                <div
                  key={dep.component}
                  className="flex items-start justify-between gap-3 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--kh-text-primary)] flex items-center gap-1.5">
                      {dep.component === 'Database' ? <Database size={13} /> : <FolderArchive size={13} />}
                      {dep.component}
                    </p>
                    <p className="text-[11px] text-[var(--kh-text-muted)] mt-0.5">{dep.note}</p>
                  </div>
                  <span className="text-[11px] font-mono kh-ltr text-[var(--kh-text-secondary)] shrink-0">
                    {dep.backupType}
                  </span>
                </div>
              ))}
            </div>
          </AdminSection>
        </div>
      ) : null}

      {subTab === 'audit' ? (
        <AdminSection title="گزارش ممیزی عملیات بکاپ" description="تمام عملیات ایجاد، تأیید، دانلود، حذف، تغییر سیاست و بازیابی" noPadding>
          {audit.length === 0 ? (
            <AdminEmptyState icon={<History size={30} />} title="رویدادی ثبت نشده است" />
          ) : (
            <div className="divide-y divide-[var(--kh-border-subtle)] text-xs">
              {audit.map((entry) => (
                <div key={entry.id} className="px-4 py-3 sm:px-5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono kh-ltr font-semibold text-[var(--kh-text-primary)]">
                        {entry.action}
                      </span>
                      <span className={entry.result === 'success' ? 'text-emerald-300 font-semibold' : 'text-red-300 font-semibold'}>
                        {entry.result === 'success' ? 'موفق' : 'ناموفق'}
                      </span>
                      <span className="text-[var(--kh-text-muted)]">توسط {entry.actor}</span>
                    </div>
                    <p className="text-[11px] text-[var(--kh-text-muted)] kh-ltr text-right break-all">
                      {entry.target}{entry.detail ? ` — ${entry.detail}` : ''}
                    </p>
                  </div>
                  <span className="text-[11px] text-[var(--kh-text-muted)] kh-num shrink-0">
                    {formatDate(entry.at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </AdminSection>
      ) : null}

      {/* Restore Preview & Confirmation Modal */}
      <AdminModal
        open={Boolean(restoreTargetId)}
        onClose={() => {
          if (busyAction === 'restore') return;
          setRestoreTargetId(null);
          setRestorePreview(null);
          setRestoreRecoveryKey('');
        }}
        title="پیش‌نمایش و تأیید بازیابی"
        subtitle={restoreTargetId || ''}
        maxWidth="max-w-lg"
        footer={
          <>
            <AdminButton
              variant="ghost"
              onClick={() => {
                setRestoreTargetId(null);
                setRestoreRecoveryKey('');
              }}
              disabled={busyAction === 'restore'}
            >
              انصراف
            </AdminButton>
            <AdminButton
              variant="danger"
              onClick={() => void handleExecuteRestore()}
              disabled={
                !(
                  restorePreview?.canRestore ||
                  (restorePreview?.chain.ok && restoreRecoveryKey.trim().length > 0)
                ) ||
                restoreConfirm.trim().toUpperCase() !== 'RESTORE' ||
                busyAction === 'restore'
              }
            >
              <RotateCcw size={14} />
              {busyAction === 'restore' ? 'در حال بازیابی…' : 'اجرای بازیابی'}
            </AdminButton>
          </>
        }
      >
        {!restorePreview ? (
          <AdminLoadingState label="در حال بررسی سازگاری و زنجیره بکاپ…" />
        ) : (
          <div className="space-y-4 text-xs">
            {restorePreview.warnings.length > 0 ? (
              <div className="rounded-[var(--kh-radius-md)] border border-amber-500/35 bg-amber-500/10 p-3 space-y-1 text-amber-200">
                <p className="font-bold">هشدارهای پیش از بازیابی:</p>
                <ul className="list-disc pr-4 space-y-0.5">
                  {restorePreview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="space-y-1 rounded-[var(--kh-radius-md)] border border-[var(--kh-border-subtle)] bg-[var(--adm-bg-surface-2)] p-3">
              <p className="font-semibold text-[var(--kh-text-primary)]">دامنه اثر بازیابی</p>
              {restorePreview.affectedData.database ? <p>• دیتابیس: {restorePreview.affectedData.database}</p> : null}
              {restorePreview.affectedData.media ? <p>• رسانه: {restorePreview.affectedData.media}</p> : null}
              {restorePreview.affectedData.config ? <p>• تنظیمات: {restorePreview.affectedData.config}</p> : null}
              <p className="text-[11px] text-[var(--kh-text-muted)] kh-num pt-1">
                زنجیره اجرا: {restorePreview.chain.chain.length} آرشیو
              </p>
            </div>

            <label className="block space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">حالت بازیابی</span>
              <select
                value={restoreMode}
                onChange={(e) => setRestoreMode(e.target.value as RestoreMode)}
                className={`${adminSelectClass} w-full`}
              >
                {restorePreview.supportedModes.map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABELS[m]}
                  </option>
                ))}
              </select>
            </label>

            {restorePreview.backup.encrypted && !restorePreview.backup.keyAvailable ? (
              <label className="block space-y-1.5 rounded-[var(--kh-radius-md)] border border-sky-500/35 bg-sky-500/10 p-3">
                <span className="text-sky-200 font-semibold flex items-center gap-1.5">
                  <KeyRound size={14} />
                  کلید بازیابی سرور مبدأ (موقت، بدون ذخیره)
                </span>
                <p className="text-[11px] text-sky-100/80 leading-relaxed">
                  این فایل با کلید دیگری رمزنگاری شده است. اگر مقدار اصلی <code className="font-mono kh-ltr">BACKUP_ENCRYPTION_KEY</code> سرور قبلی را دارید، آن را این‌جا وارد کنید؛ این کلید فقط در حافظه برای همین درخواست استفاده می‌شود و ذخیره یا لاگ نمی‌شود.
                </p>
                <input
                  type="password"
                  value={restoreRecoveryKey}
                  onChange={(e) => setRestoreRecoveryKey(e.target.value)}
                  placeholder="BACKUP_ENCRYPTION_KEY (hex / passphrase)"
                  className={`${adminInputClass} kh-ltr font-mono`}
                  autoComplete="off"
                />
              </label>
            ) : null}

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={createRecoveryPoint}
                onChange={(e) => setCreateRecoveryPoint(e.target.checked)}
                className="accent-[var(--kh-accent)]"
              />
              <span>ایجاد خودکار نقطه بازیابی (Pre-Restore Snapshot) پیش از اعمال تغییرات</span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-[var(--kh-text-secondary)] font-medium">
                برای تأیید نهایی عبارت <code className="font-mono kh-ltr text-red-300 font-bold">RESTORE</code> را وارد کنید
              </span>
              <input
                type="text"
                value={restoreConfirm}
                onChange={(e) => setRestoreConfirm(e.target.value)}
                placeholder="RESTORE"
                className={`${adminInputClass} kh-ltr font-mono`}
                autoComplete="off"
              />
            </label>
          </div>
        )}
      </AdminModal>

      {/* Delete Confirmation Modal */}
      <AdminModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="حذف نسخه پشتیبان"
        subtitle={deleteTarget?.id || ''}
        footer={
          <>
            <AdminButton variant="ghost" onClick={() => setDeleteTarget(null)}>
              انصراف
            </AdminButton>
            <AdminButton
              variant="danger"
              onClick={() => void handleDelete()}
              disabled={Boolean(busyAction)}
            >
              <Trash2 size={14} />
              حذف قطعی
            </AdminButton>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-[var(--kh-text-secondary)]">
          آیا از حذف دائمی آرشیو <span className="font-mono kh-ltr text-[var(--kh-text-primary)]">{deleteTarget?.filename}</span> مطمئن هستید؟ در صورتی که بکاپ افزایشی به این نسخه وابسته باشد، سیستم از حذف آن جلوگیری خواهد کرد.
        </p>
      </AdminModal>

      {/* Delete All Backups Modal */}
      <AdminModal
        open={deleteAllOpen}
        onClose={() => {
          if (busyAction === 'delete-all') return;
          setDeleteAllOpen(false);
          setDeleteAllPassword('');
          setDeleteAllError(null);
        }}
        title="حذف همه نسخه‌های پشتیبان"
        subtitle={`${backups.length.toLocaleString('fa-IR')} آرشیو برای حذف دائمی`}
        footer={
          <>
            <AdminButton
              variant="ghost"
              disabled={busyAction === 'delete-all'}
              onClick={() => {
                setDeleteAllOpen(false);
                setDeleteAllPassword('');
                setDeleteAllError(null);
              }}
            >
              انصراف
            </AdminButton>
            <AdminButton
              variant="danger"
              onClick={() => void handleDeleteAll()}
              disabled={busyAction === 'delete-all' || !deleteAllPassword.trim()}
            >
              <Trash2 size={14} />
              {busyAction === 'delete-all' ? 'در حال حذف…' : 'تأیید و حذف همه'}
            </AdminButton>
          </>
        }
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void handleDeleteAll();
          }}
        >
          <div className="rounded-[var(--kh-radius-md)] border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200 leading-relaxed">
            این عملیات <strong>تمامی نسخه‌های پشتیبان</strong> ثبت‌شده در سرور را به‌صورت دائمی حذف می‌کند و قابل بازگشت نیست.
          </div>
          <label className="block space-y-1.5 text-xs">
            <span className="block text-[var(--kh-text-secondary)] font-medium">
              برای تأیید هویت، رمز عبور مدیر کل (Admin Panel) را وارد کنید
            </span>
            <input
              type="password"
              value={deleteAllPassword}
              onChange={(e) => {
                setDeleteAllPassword(e.target.value);
                if (deleteAllError) setDeleteAllError(null);
              }}
              placeholder="رمز عبور پنل ادمین"
              className={`${adminInputClass} kh-ltr`}
              autoComplete="current-password"
              autoFocus
            />
          </label>
          {deleteAllError ? (
            <p className="text-xs text-red-300">{deleteAllError}</p>
          ) : null}
        </form>
      </AdminModal>
    </div>
  );
}
