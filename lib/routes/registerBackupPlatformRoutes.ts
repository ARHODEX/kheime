import type { Express, RequestHandler } from 'express';
import {
  type BackupKind,
  type BackupPlatformService,
  type RestoreMode,
} from '../services/backupPlatform';
import {
  createSignedBackupDownloadUrl,
  verifySignedBackupToken,
} from '../services/backupDownloadLinks';

export type BackupPlatformRouteDeps = {
  backupPlatform: BackupPlatformService;
  ownerAuthenticate: RequestHandler;
  verifyOwnerPassword?: (password: string) => Promise<boolean>;
  logActivity?: (req: any, action: string, details?: string) => void;
};

const ALLOWED_BACKUP_KINDS = new Set<BackupKind>([
  'full',
  'database',
  'media',
  'media_incremental',
  'config',
]);
const ALLOWED_RESTORE_MODES = new Set<RestoreMode>(['full', 'database', 'media', 'config']);
const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

function getActor(req: any): string {
  return String(req?.session?.adminUsername || req?.session?.user?.username || 'owner').slice(0, 64);
}

/**
 * Registers Owner-only Backup & Recovery Platform REST endpoints under /api/admin/backup-platform/*
 * plus a signed, expiring HMAC download endpoint under /api/backup-platform/signed/:id.
 */
export function registerBackupPlatformRoutes(app: Express, deps: BackupPlatformRouteDeps): void {
  const { backupPlatform, ownerAuthenticate, verifyOwnerPassword, logActivity } = deps;

  // Signed expiring download link (used by Telegram delivery when archive exceeds 50MB).
  app.get('/api/backup-platform/signed/:id', (req, res) => {
    const id = String(req.params.id || '').trim();
    const check = verifySignedBackupToken(id, req.query.exp, req.query.sig);
    if (!check.ok) {
      const status = check.reason === 'expired' ? 410 : 403;
      const msg =
        check.reason === 'expired'
          ? 'مهلت اعتبار لینک دانلود بکاپ به پایان رسیده است.'
          : 'لینک دانلود بکاپ نامعتبر یا دست‌کاری شده است.';
      res.status(status).json({ message: msg });
      return;
    }
    const resolved = backupPlatform.resolveDownloadPath(id);
    if (!resolved) {
      res.status(404).json({ message: 'فایل بکاپ روی سرور یافت نشد.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.download(resolved.path, resolved.filename, (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ message: 'خطا در ارسال فایل بکاپ.' });
      }
    });
  });

  app.post('/api/admin/backup-platform/backups/:id/signed-link', ownerAuthenticate, (req, res) => {
    const id = String(req.params.id || '').trim();
    if (!SAFE_ID_RE.test(id)) {
      res.status(400).json({ message: 'شناسه بکاپ نامعتبر است.' });
      return;
    }
    const resolved = backupPlatform.resolveDownloadPath(id);
    if (!resolved) {
      res.status(404).json({ message: 'فایل بکاپ یافت نشد.' });
      return;
    }
    const ttlHours = Math.max(1, Math.min(168, Number(req.body?.ttlHours || 24)));
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const safeProto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : req.protocol;
    const reqOrigin = `${safeProto}://${req.get('host')}`;
    const link = createSignedBackupDownloadUrl(id, reqOrigin, ttlHours);
    logActivity?.(req, 'Backup Signed Link Created', `${id} (ttl=${ttlHours}h)`);
    res.json({ success: true, ...link, filename: resolved.filename });
  });

  app.get('/api/admin/backup-platform/overview', ownerAuthenticate, async (_req, res) => {
    try {
      const overview = await backupPlatform.getOverview();
      res.json(overview);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'دریافت وضعیت بکاپ با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });

  app.get('/api/admin/backup-platform/backups', ownerAuthenticate, (_req, res) => {
    try {
      res.json({ backups: backupPlatform.listBackups() });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'دریافت فهرست بکاپ‌ها با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });

  app.get('/api/admin/backup-platform/job', ownerAuthenticate, (_req, res) => {
    res.json({
      activeJob: backupPlatform.getActiveJob(),
      maintenanceState: backupPlatform.getMaintenanceState(),
    });
  });

  app.post('/api/admin/backup-platform/backups', ownerAuthenticate, async (req, res) => {
    try {
      const kind = String(req.body?.kind || 'full') as BackupKind;
      if (!ALLOWED_BACKUP_KINDS.has(kind)) {
        res.status(400).json({ message: 'نوع بکاپ نامعتبر است.' });
        return;
      }
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 120) : 'manual';
      const parentBackupId =
        typeof req.body?.parentBackupId === 'string' && req.body.parentBackupId.trim()
          ? req.body.parentBackupId.trim()
          : null;
      if (parentBackupId && !SAFE_ID_RE.test(parentBackupId)) {
        res.status(400).json({ message: 'شناسه بکاپ پایه نامعتبر است.' });
        return;
      }
      const actor = getActor(req);
      const backup = await backupPlatform.createBackup({
        kind,
        reason: reason || 'manual',
        actor,
        parentBackupId,
      });
      logActivity?.(req, 'Backup Created', `${backup.id} (${kind})`);
      res.status(201).json({ success: true, backup });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ایجاد بکاپ با خطا مواجه شد.';
      const status = msg.includes('در حال اجرا') ? 409 : 400;
      res.status(status).json({ message: msg });
    }
  });

  app.post('/api/admin/backup-platform/backups/:id/verify', ownerAuthenticate, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!SAFE_ID_RE.test(id)) {
        res.status(400).json({ message: 'شناسه بکاپ نامعتبر است.' });
        return;
      }
      const explicitEncryptionKey =
        typeof req.body?.explicitEncryptionKey === 'string' && req.body.explicitEncryptionKey.trim()
          ? req.body.explicitEncryptionKey.trim().slice(0, 512)
          : undefined;
      const result = await backupPlatform.verifyBackup(id, getActor(req), explicitEncryptionKey);
      logActivity?.(req, 'Backup Verified', `${id}: ${result.ok ? 'ok' : 'failed'}`);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تأیید یکپارچگی بکاپ با خطا مواجه شد.';
      const status = msg.includes('یافت نشد') ? 404 : msg.includes('در حال اجرا') ? 409 : 400;
      res.status(status).json({ message: msg });
    }
  });

  app.get('/api/admin/backup-platform/backups/:id/preview-restore', ownerAuthenticate, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!SAFE_ID_RE.test(id)) {
        res.status(400).json({ message: 'شناسه بکاپ نامعتبر است.' });
        return;
      }
      const preview = await backupPlatform.previewRestore(id);
      res.json(preview);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'پیش‌نمایش بازیابی با خطا مواجه شد.';
      res.status(msg.includes('یافت نشد') ? 404 : 400).json({ message: msg });
    }
  });

  app.post('/api/admin/backup-platform/backups/:id/restore', ownerAuthenticate, async (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!SAFE_ID_RE.test(id)) {
        res.status(400).json({ message: 'شناسه بکاپ نامعتبر است.' });
        return;
      }
      const mode = String(req.body?.mode || 'full') as RestoreMode;
      if (!ALLOWED_RESTORE_MODES.has(mode)) {
        res.status(400).json({ message: 'حالت بازیابی نامعتبر است.' });
        return;
      }
      const confirmText = String(req.body?.confirmText || '').trim();
      const createRecoveryPoint = req.body?.createRecoveryPoint !== false;
      const explicitEncryptionKey =
        typeof req.body?.explicitEncryptionKey === 'string' && req.body.explicitEncryptionKey.trim()
          ? req.body.explicitEncryptionKey.trim().slice(0, 512)
          : undefined;
      // Intentionally ignore any client-supplied isolatedTargetDir to prevent arbitrary filesystem writes.
      const result = await backupPlatform.executeRestore({
        backupId: id,
        mode,
        confirmText,
        actor: getActor(req),
        createRecoveryPoint,
        explicitEncryptionKey,
      });
      logActivity?.(req, 'Backup Restored', `${id} (mode=${mode}, rp=${result.recoveryPointId || 'none'})`);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'بازیابی بکاپ با خطا مواجه شد.';
      const status = msg.includes('در حال اجرا') ? 409 : msg.includes('یافت نشد') ? 404 : 400;
      res.status(status).json({ message: msg });
    }
  });

  app.get('/api/admin/backup-platform/backups/:id/download', ownerAuthenticate, (req, res) => {
    const id = String(req.params.id || '').trim();
    const resolved = backupPlatform.resolveDownloadPath(id);
    if (!resolved) {
      res.status(404).json({ message: 'فایل بکاپ یافت نشد.' });
      return;
    }
    logActivity?.(req, 'Backup Downloaded', id);
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.download(resolved.path, resolved.filename, (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ message: 'خطا در ارسال فایل بکاپ.' });
      }
    });
  });

  app.delete('/api/admin/backup-platform/backups/:id', ownerAuthenticate, (req, res) => {
    try {
      const id = String(req.params.id || '').trim();
      if (!SAFE_ID_RE.test(id)) {
        res.status(400).json({ message: 'شناسه بکاپ نامعتبر است.' });
        return;
      }
      const ok = backupPlatform.deleteBackup(id, getActor(req));
      if (!ok) {
        res.status(404).json({ message: 'بکاپ یافت نشد.' });
        return;
      }
      logActivity?.(req, 'Backup Deleted', id);
      res.json({ success: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حذف بکاپ با خطا مواجه شد.';
      res.status(409).json({ message: msg });
    }
  });

  app.delete('/api/admin/backup-platform/backups', ownerAuthenticate, async (req, res) => {
    try {
      const password = String(req.body?.password || '');
      if (!password) {
        res.status(400).json({ message: 'وارد کردن رمز پنل ادمین الزامی است.' });
        return;
      }
      if (!verifyOwnerPassword || !(await verifyOwnerPassword(password))) {
        logActivity?.(req, 'Backup Delete All Denied', 'invalid_owner_password');
        res.status(403).json({ message: 'رمز پنل ادمین نادرست است.' });
        return;
      }
      const result = backupPlatform.deleteAllBackups(getActor(req));
      logActivity?.(req, 'Backup Delete All', `count=${result.deletedCount}, freed=${result.freedBytes}`);
      res.json({ success: true, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'حذف همه بک‌آپ‌ها با خطا مواجه شد.';
      res.status(409).json({ message: msg });
    }
  });

  app.get('/api/admin/backup-platform/policy', ownerAuthenticate, (_req, res) => {
    res.json({ policy: backupPlatform.getPolicy() });
  });

  app.put('/api/admin/backup-platform/policy', ownerAuthenticate, (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const policy = backupPlatform.updatePolicy(body, getActor(req));
      logActivity?.(req, 'Backup Policy Updated', `cadence=${policy.cadence}, retain=${policy.retainCount}`);
      res.json({ success: true, policy });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ذخیره سیاست بکاپ با خطا مواجه شد.';
      res.status(400).json({ message: msg });
    }
  });

  app.post('/api/admin/backup-platform/retention/run', ownerAuthenticate, (req, res) => {
    try {
      const outcome = backupPlatform.applyRetentionPolicy(getActor(req));
      logActivity?.(req, 'Backup Retention Executed', `expired=${outcome.expired.length}, deleted=${outcome.deleted.length}`);
      res.json({ success: true, ...outcome });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'اجرای سیاست نگهداری با خطا مواجه شد.';
      res.status(500).json({ message: msg });
    }
  });

  app.get('/api/admin/backup-platform/audit', ownerAuthenticate, (req, res) => {
    const limit = Math.max(1, Math.min(250, Number(req.query.limit || 100)));
    res.json({ audit: backupPlatform.getAuditLogs(limit) });
  });
}
