import type express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import os from 'os';
import path from 'path';
import {
  AUTO_BACKUP_INTERVAL_MS,
  deleteMongoBackup,
  getMongoBackupDir,
  listMongoBackups,
  mongodumpAvailable,
  readBackupManifest,
  readMongoUriFromEnv,
  resolveBackupFilePath,
  restoreMongoBackup,
  runMongoBackup,
  safeBackupFilename,
  startMongoBackupScheduler,
} from '../services/mongoBackup';

export type AdminBackupRouteDeps = {
  adminAuthenticate: (req: Request, res: Response, next: () => void) => void;
  ownerAuthenticate: (req: Request, res: Response, next: () => void) => void;
  logActivity: (req: Request, action: string, details?: unknown) => Promise<void> | void;
};

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      const dir = path.join(os.tmpdir(), 'khime-mongo-restore');
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const base = path.basename(file.originalname || 'upload.archive.gz');
      cb(null, `restore-${Date.now()}-${base.replace(/[^A-Za-z0-9._-]/g, '_')}`);
    },
  }),
  limits: { fileSize: 4 * 1024 * 1024 * 1024 },
});

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function registerAdminBackupRoutes(app: express.Express, deps: AdminBackupRouteDeps) {
  const { adminAuthenticate, ownerAuthenticate, logActivity } = deps;

  app.get('/api/admin/backups', adminAuthenticate, async (_req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const manifest = readBackupManifest();
      const backups = listMongoBackups();
      const mongoUriConfigured = Boolean(readMongoUriFromEnv());
      const toolsAvailable = await mongodumpAvailable();
      const nextAutoAt =
        manifest.lastSuccessAt != null
          ? manifest.lastSuccessAt + AUTO_BACKUP_INTERVAL_MS
          : Date.now() + AUTO_BACKUP_INTERVAL_MS;

      res.json({
        dir: getMongoBackupDir(),
        mongoUriConfigured,
        toolsAvailable,
        autoIntervalHours: AUTO_BACKUP_INTERVAL_MS / (60 * 60 * 1000),
        manifest,
        nextAutoAt,
        backups: backups.map((b) => ({
          ...b,
          sizeLabel: formatBytes(b.sizeBytes),
        })),
      });
    } catch (err) {
      console.error('[admin/backups/list]', err);
      res.status(500).json({ error: 'backup_list_failed' });
    }
  });

  app.post('/api/admin/backups/run', ownerAuthenticate, async (req, res) => {
    try {
      const result = await runMongoBackup('manual');
      await logActivity(req, 'mongo_backup_manual', { filename: result.filename, sizeBytes: result.sizeBytes });
      res.json({ success: true, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[admin/backups/run]', err);
      res.status(500).json({ error: 'backup_failed', message });
    }
  });

  app.get('/api/admin/backups/:filename/download', ownerAuthenticate, (req, res) => {
    const full = resolveBackupFilePath(String(req.params.filename || ''));
    if (!full) return res.status(404).json({ error: 'not_found' });
    const filename = safeBackupFilename(req.params.filename)!;
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    fs.createReadStream(full).pipe(res);
  });

  app.delete('/api/admin/backups/:filename', ownerAuthenticate, async (req, res) => {
    const filename = safeBackupFilename(String(req.params.filename || ''));
    if (!filename) return res.status(400).json({ error: 'invalid_filename' });
    try {
      const ok = deleteMongoBackup(filename);
      if (!ok) return res.status(404).json({ error: 'not_found' });
      await logActivity(req, 'mongo_backup_delete', { filename });
      res.json({ success: true });
    } catch (err) {
      console.error('[admin/backups/delete]', err);
      res.status(500).json({ error: 'delete_failed' });
    }
  });

  app.post('/api/admin/backups/import', ownerAuthenticate, upload.single('file'), async (req, res) => {
    const uploaded = req.file;
    if (!uploaded?.path) return res.status(400).json({ error: 'file_required' });

    const dropExisting = String(req.body?.dropExisting || '') === '1' || req.body?.dropExisting === true;
    const keepCopy = String(req.body?.keepCopy || '') === '1' || req.body?.keepCopy === true;

    try {
      await restoreMongoBackup(uploaded.path, { dropExisting });
      let savedAs: string | null = null;
      if (keepCopy) {
        const result = await runMongoBackup('post-import');
        savedAs = result.filename;
      }
      await logActivity(req, 'mongo_backup_restore', {
        source: uploaded.originalname,
        dropExisting,
        savedAs,
      });
      res.json({ success: true, dropExisting, savedAs });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[admin/backups/import]', err);
      res.status(500).json({ error: 'restore_failed', message });
    } finally {
      try {
        fs.unlinkSync(uploaded.path);
      } catch {
        /* ignore */
      }
    }
  });
}

export { startMongoBackupScheduler };