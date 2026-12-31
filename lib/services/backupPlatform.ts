import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';
import {
  decryptFileAesGcm,
  encryptFileAesGcm,
  getBackupEncryptionStatus,
  inspectEncryptedEnvelope,
  isKeyAvailableForEnvelope,
  sha256File,
  type BackupEncryptionStatus,
} from './backupCrypto';
import {
  getMongoBackupDir,
  listMongoBackups,
  mongodumpAvailable,
  mongorestoreAvailable,
  readMongoUriFromEnv,
  getProjectRoot,
} from './mongoBackup';
import {
  hashFmPassword,
  isBcryptHash,
  sanitizeAppConfigForExport,
  sanitizeUserProfileForExport,
} from '../utils/fmPassword';

const execFileAsync = promisify(execFile);

export type BackupKind = 'full' | 'database' | 'media' | 'media_incremental' | 'config';
export type BackupStatus =
  | 'created'
  | 'encrypted'
  | 'verified'
  | 'failed'
  | 'interrupted'
  | 'restored'
  | 'expired';
export type RestoreMode = 'full' | 'database' | 'media' | 'config';
export type ScheduleCadence = 'off' | 'daily' | 'weekly' | 'monthly';

export type MediaFileRecord = {
  relPath: string;
  sizeBytes: number;
  mtimeMs: number;
  sha256: string;
};

export type BackupManifest = {
  manifestVersion: 1;
  backupId: string;
  kind: BackupKind;
  createdAt: number;
  appVersion: string;
  dbMode: 'mongo' | 'filesystem';
  dbDumpFormat: 'mongodump_archive_gz' | 'store_json_snapshot' | 'none';
  dbVersion: string | null;
  mongoToolsVersion: string | null;
  nodeVersion: string;
  components: {
    database: boolean;
    media: boolean;
    config: boolean;
    incrementalMedia: boolean;
  };
  parentBackupId: string | null;
  mediaFileCount: number;
  mediaTotalBytes: number;
  deletedMediaPaths: string[];
  filesInventory?: MediaFileRecord[];
  payloadSha256: string;
  payloadSizeBytes: number;
  configSummary: {
    keysExported: string[];
    secretKeysExcluded: string[];
    envKeysPresent: string[];
  };
  reason: string;
};

export type BackupRecord = {
  id: string;
  kind: BackupKind;
  filename: string;
  destinationId: string;
  status: BackupStatus;
  reason: string;
  createdAt: number;
  completedAt: number | null;
  durationMs: number | null;
  sizeBytes: number;
  payloadSizeBytes: number;
  payloadSha256: string | null;
  encryptedSha256: string | null;
  encrypted: boolean;
  encryptionKeyId: string | null;
  encryptionKeyFingerprint: string | null;
  parentBackupId: string | null;
  components: BackupManifest['components'];
  dbMode: 'mongo' | 'filesystem';
  dbDumpFormat: BackupManifest['dbDumpFormat'];
  appVersion: string;
  mediaFileCount: number;
  mediaTotalBytes: number;
  deletedMediaCount: number;
  verifiedAt: number | null;
  verificationNote: string | null;
  error: string | null;
  lastRestoredAt: number | null;
  expiredAt: number | null;
  actor: string;
  legacyUnencrypted?: boolean;
};

export type BackupPolicy = {
  scheduleEnabled: boolean;
  cadence: ScheduleCadence;
  defaultKind: Exclude<BackupKind, 'media_incremental'>;
  retainCount: number;
  retainDays: number;
  autoDeleteExpired: boolean;
  autoVerify: boolean;
  hourUtc: number;
  nextScheduledAt: number | null;
  lastScheduledRunAt: number | null;
};

export type ActiveBackupJob = {
  id: string;
  operation: 'backup' | 'restore' | 'verify';
  kind: string;
  phase: string;
  currentComponent: string | null;
  startedAt: number;
  updatedAt: number;
  processedFiles: number;
  totalFiles: number;
  processedBytes: number;
  totalBytes: number;
  message: string;
};

export type BackupAuditEntry = {
  id: string;
  at: number;
  actor: string;
  action: string;
  target: string;
  result: 'success' | 'failed';
  detail?: string;
};

type BackupRegistryFile = {
  version: 1;
  backups: BackupRecord[];
  policy: BackupPolicy;
  audit: BackupAuditEntry[];
  maintenanceState: {
    active: boolean;
    reason: string | null;
    startedAt: number | null;
  };
};

export type BackupDestinationInfo = {
  id: string;
  label: string;
  kind: 'local' | 'external_mount' | 's3';
  path: string | null;
  configured: boolean;
  writable: boolean;
  safeOutsideWebRoot: boolean;
  freeBytes: number | null;
  note: string;
};

const EXCLUDED_MEDIA_DIRS = new Set(['thumbnails', '.thumbnails', 'temp', '.tmp']);
const SECRET_ENV_NAMES = [
  'MONGO_URI',
  'SESSION_SECRET',
  'BACKUP_ENCRYPTION_KEY',
  'ADMIN_PASSWORD',
  'DELETE_PASSWORD',
  'SMS_IR_API_KEY',
  'REDIS_URL',
  'GOOGLE_SERVICE_ACCOUNT_JSON',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REFRESH_TOKEN',
];
const MAX_AUDIT_ROWS = 250;
const REGISTRY_FILENAME = 'platform-registry.json';
const SAFE_BACKUP_ID_RE = /^khime-bk-[A-Za-z0-9_-]+$/;

function defaultPolicy(): BackupPolicy {
  return {
    scheduleEnabled: false,
    cadence: 'daily',
    defaultKind: 'full',
    retainCount: 14,
    retainDays: 30,
    autoDeleteExpired: false,
    autoVerify: true,
    hourUtc: 2,
    nextScheduledAt: null,
    lastScheduledRunAt: null,
  };
}

function readAppVersion(): string {
  try {
    const pkgPath = path.join(getProjectRoot(), 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return String(pkg?.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}

export function isSafeBackupDestination(candidatePath: string, appRoot = getProjectRoot()): boolean {
  const resolved = path.resolve(candidatePath);
  const blockedPrefixes = [
    path.resolve(appRoot, 'dist'),
    path.resolve(appRoot, 'public'),
    path.resolve(appRoot, 'src'),
    path.resolve(appRoot, 'node_modules'),
  ];
  for (const blocked of blockedPrefixes) {
    if (resolved === blocked || resolved.startsWith(blocked + path.sep)) {
      return false;
    }
  }
  return true;
}

export function getPlatformBackupDir(overrideDir?: string): string {
  const raw = String(
    overrideDir ||
      process.env.BACKUP_STORAGE_DIR ||
      process.env.MONGO_BACKUP_DIR ||
      getMongoBackupDir(),
  ).trim();
  const resolved = path.resolve(raw);
  if (!isSafeBackupDestination(resolved)) {
    throw new Error('مسیر ذخیره‌سازی بکاپ نباید داخل پوشه‌های عمومی یا سورس برنامه باشد.');
  }
  return resolved;
}

function computeNextScheduledAt(policy: BackupPolicy, fromMs = Date.now()): number | null {
  if (!policy.scheduleEnabled || policy.cadence === 'off') return null;
  const intervalMs =
    policy.cadence === 'monthly'
      ? 30 * 24 * 60 * 60 * 1000
      : policy.cadence === 'weekly'
        ? 7 * 24 * 60 * 60 * 1000
        : 24 * 60 * 60 * 1000;
  const base = policy.lastScheduledRunAt && policy.lastScheduledRunAt > 0
    ? policy.lastScheduledRunAt + intervalMs
    : fromMs + intervalMs;
  return base > fromMs ? base : fromMs + 60_000;
}

export function getBackupDependencyMap(storageDir: string, backupDir: string) {
  return {
    primaryPersistent: [
      { id: 'database', label: 'پایگاه داده MongoDB / داده‌های کاربران', location: 'MONGO_URI / users/', strategy: 'mongodump (BSON gzip) یا snapshot امن store' },
      { id: 'media', label: 'رسانه‌های صوتی، کاورها و آلبوم‌ها', location: path.basename(storageDir), strategy: 'آرشیو tar.gz کامل و افزایشی بر اساس inventory SHA-256' },
      { id: 'config', label: 'تنظیمات غیرمحرمانه اپلیکیشن', location: 'appConfig (redacted)', strategy: 'JSON بدون پسورد، کلید یا توکن' },
    ],
    secretsExcluded: [
      { id: 'env_secrets', label: 'کلیدهای محیطی و رمزهای سیستم', reason: 'هرگز داخل بکاپ به‌صورت متن خام ذخیره نمی‌شوند' },
      { id: 'backup_key', label: 'کلید رمزنگاری بکاپ (BACKUP_ENCRYPTION_KEY)', reason: 'جدا از آرشیوها در مدیریت اسرار سرور نگهداری می‌شود' },
      { id: 'fm_password', label: 'رمز فایل‌منیجر (bcrypt hash)', reason: 'در بکاپ کانفیگ/JSON حذف می‌شود و هنگام بازیابی حفظ می‌گردد' },
    ],
    derivedRebuildable: [
      { id: 'thumbnails', label: 'تصاویر بندانگشتی (Thumbnails)', location: 'storage/thumbnails', reason: 'به‌صورت خودکار دوباره تولید می‌شوند' },
      { id: 'music_index', label: 'ایندکس موسیقی', location: 'users/music_index_cache.json', reason: 'از روی فایل‌های رسانه قابل بازسازی است' },
      { id: 'meili', label: 'ایندکس جستجوی Meilisearch', location: 'MEILI_HOST', reason: 'مشتق‌شده از کاتالوگ و قابل ایندکس مجدد' },
    ],
    ephemeralExcluded: [
      { id: 'sessions', label: 'نشست‌های فعال', reason: 'پس از بازیابی کاربران دوباره وارد می‌شوند' },
      { id: 'deps', label: 'node_modules / dist / .git / temp', reason: 'از ریپازیتوری و بیلد بازسازی می‌شوند' },
    ],
    backupStorageDir: backupDir,
  };
}

export class BackupPlatformService {
  private readonly store: MontiboxDataStore;
  private readonly storageDir: string;
  private readonly baseDir: string;
  private readonly registryPath: string;
  private readonly manifestsDir: string;
  private activeJob: ActiveBackupJob | null = null;
  private schedulerTimer: NodeJS.Timeout | null = null;
  private registry: BackupRegistryFile;

  constructor(opts: {
    store: MontiboxDataStore;
    storageDir: string;
    backupDir?: string;
  }) {
    this.store = opts.store;
    this.storageDir = path.resolve(opts.storageDir);
    this.baseDir = getPlatformBackupDir(opts.backupDir);
    this.registryPath = path.join(this.baseDir, REGISTRY_FILENAME);
    this.manifestsDir = path.join(this.baseDir, 'manifests');
    this.registry = this.loadRegistry();
    this.recoverInterruptedJobs();
    this.reconcileDiskBackups();
  }

  getBackupDir(): string {
    return this.baseDir;
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(this.manifestsDir, { recursive: true, mode: 0o700 });
  }

  private loadRegistry(): BackupRegistryFile {
    try {
      if (fs.existsSync(this.registryPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.registryPath, 'utf8'));
        return {
          version: 1,
          backups: Array.isArray(parsed?.backups) ? parsed.backups : [],
          policy: { ...defaultPolicy(), ...(parsed?.policy || {}) },
          audit: Array.isArray(parsed?.audit) ? parsed.audit : [],
          maintenanceState: parsed?.maintenanceState?.active
            ? parsed.maintenanceState
            : { active: false, reason: null, startedAt: null },
        };
      }
    } catch {
      /* fallback cleanly */
    }
    return {
      version: 1,
      backups: [],
      policy: defaultPolicy(),
      audit: [],
      maintenanceState: { active: false, reason: null, startedAt: null },
    };
  }

  private saveRegistry(): void {
    this.ensureDirs();
    const tmp = `${this.registryPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.registry, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.registryPath);
  }

  private recoverInterruptedJobs(): void {
    let changed = false;
    if (this.registry.maintenanceState.active) {
      this.registry.maintenanceState = { active: false, reason: null, startedAt: null };
      changed = true;
    }
    for (const row of this.registry.backups) {
      if (row.status === 'created' && !row.completedAt) {
        row.status = 'interrupted';
        row.error = 'فرایند بکاپ به دلیل راه‌اندازی مجدد سرور متوقف شد.';
        changed = true;
      }
    }
    if (changed) {
      this.saveRegistry();
    }
  }

  private pushAudit(actor: string, action: string, target: string, result: 'success' | 'failed', detail?: string): void {
    this.registry.audit.unshift({
      id: crypto.randomUUID(),
      at: Date.now(),
      actor: String(actor || 'owner').slice(0, 64),
      action: String(action).slice(0, 64),
      target: String(target).slice(0, 120),
      result,
      detail: detail ? String(detail).slice(0, 300) : undefined,
    });
    if (this.registry.audit.length > MAX_AUDIT_ROWS) {
      this.registry.audit.length = MAX_AUDIT_ROWS;
    }
    this.saveRegistry();
  }

  private setJobProgress(patch: Partial<ActiveBackupJob>): void {
    if (!this.activeJob) return;
    this.activeJob = { ...this.activeJob, ...patch, updatedAt: Date.now() };
  }

  getActiveJob(): ActiveBackupJob | null {
    return this.activeJob ? { ...this.activeJob } : null;
  }

  getMaintenanceState() {
    return { ...this.registry.maintenanceState };
  }

  getPolicy(): BackupPolicy {
    return { ...this.registry.policy };
  }

  updatePolicy(patch: Partial<BackupPolicy>, actor: string): BackupPolicy {
    const next = { ...this.registry.policy };
    if (typeof patch.scheduleEnabled === 'boolean') next.scheduleEnabled = patch.scheduleEnabled;
    if (patch.cadence && ['off', 'daily', 'weekly', 'monthly'].includes(patch.cadence)) {
      next.cadence = patch.cadence;
    }
    if (patch.defaultKind && ['full', 'database', 'media', 'config'].includes(patch.defaultKind)) {
      next.defaultKind = patch.defaultKind;
    }
    if (patch.retainCount !== undefined) {
      const n = Math.floor(Number(patch.retainCount));
      if (!Number.isFinite(n) || n < 1 || n > 365) {
        throw new Error('تعداد نگهداری بکاپ باید بین ۱ تا ۳۶۵ باشد.');
      }
      next.retainCount = n;
    }
    if (patch.retainDays !== undefined) {
      const d = Math.floor(Number(patch.retainDays));
      if (!Number.isFinite(d) || d < 1 || d > 3650) {
        throw new Error('مدت نگهداری (روز) باید بین ۱ تا ۳۶۵۰ باشد.');
      }
      next.retainDays = d;
    }
    if (typeof patch.autoDeleteExpired === 'boolean') next.autoDeleteExpired = patch.autoDeleteExpired;
    if (typeof patch.autoVerify === 'boolean') next.autoVerify = patch.autoVerify;
    if (patch.hourUtc !== undefined) {
      const h = Math.floor(Number(patch.hourUtc));
      if (!Number.isFinite(h) || h < 0 || h > 23) throw new Error('ساعت زمان‌بندی باید بین ۰ تا ۲۳ باشد.');
      next.hourUtc = h;
    }
    next.nextScheduledAt = computeNextScheduledAt(next);
    this.registry.policy = next;
    this.saveRegistry();
    this.pushAudit(actor, 'backup.policy.update', 'policy', 'success', `cadence=${next.cadence}, retain=${next.retainCount}`);
    return this.getPolicy();
  }

  getAuditLogs(limit = 100): BackupAuditEntry[] {
    return this.registry.audit.slice(0, Math.max(1, Math.min(250, limit)));
  }

  getDestinations(): BackupDestinationInfo[] {
    const checkWritable = (dir: string | null): { writable: boolean; freeBytes: number | null } => {
      if (!dir) return { writable: false, freeBytes: null };
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.accessSync(dir, fs.constants.W_OK);
        let freeBytes: number | null = null;
        if (typeof (fs as any).statfsSync === 'function') {
          const st = (fs as any).statfsSync(dir);
          freeBytes = Number(st.bavail) * Number(st.bsize);
        }
        return { writable: true, freeBytes };
      } catch {
        return { writable: false, freeBytes: null };
      }
    };

    const localCheck = checkWritable(this.baseDir);
    const extPathRaw = String(process.env.BACKUP_EXTERNAL_DIR || '').trim();
    const extPath = extPathRaw ? path.resolve(extPathRaw) : null;
    const extSafe = extPath ? isSafeBackupDestination(extPath) : true;
    const extCheck = extPath && extSafe ? checkWritable(extPath) : { writable: false, freeBytes: null };
    const s3Configured = Boolean(
      process.env.BACKUP_S3_BUCKET?.trim() &&
        process.env.BACKUP_S3_ENDPOINT?.trim() &&
        process.env.BACKUP_S3_ACCESS_KEY_ID?.trim(),
    );

    return [
      {
        id: 'local',
        label: 'ذخیره‌سازی محلی محافظت‌شده',
        kind: 'local',
        path: this.baseDir,
        configured: true,
        writable: localCheck.writable,
        safeOutsideWebRoot: isSafeBackupDestination(this.baseDir),
        freeBytes: localCheck.freeBytes,
        note: localCheck.writable ? 'آماده و خارج از مسیرهای عمومی وب' : 'مسیر قابل نوشتن نیست',
      },
      {
        id: 'external_mount',
        label: 'حافظه جانبی / Mount خارجی',
        kind: 'external_mount',
        path: extPath,
        configured: Boolean(extPath),
        writable: extCheck.writable,
        safeOutsideWebRoot: extSafe,
        freeBytes: extCheck.freeBytes,
        note: extPath
          ? extSafe
            ? extCheck.writable
              ? 'متصل و آماده کپی ثانویه'
              : 'متغیر تعریف شده اما مسیر قابل نوشتن نیست'
            : 'مسیر ناامن است (داخل پوشه عمومی)'
          : 'پیکربندی نشده (BACKUP_EXTERNAL_DIR)',
      },
      {
        id: 's3',
        label: 'فضای ابری سازگار با S3',
        kind: 's3',
        path: s3Configured ? String(process.env.BACKUP_S3_BUCKET) : null,
        configured: s3Configured,
        writable: false,
        safeOutsideWebRoot: true,
        freeBytes: null,
        note: s3Configured
          ? 'تنظیمات محیطی شناسایی شد (آداپتور آپلود ابری در این نسخه غیرفعال است)'
          : 'پیکربندی نشده (BACKUP_S3_BUCKET / BACKUP_S3_ENDPOINT)',
      },
    ];
  }

  private getBackupFilePath(row: BackupRecord): string {
    return path.resolve(this.baseDir, path.basename(row.filename));
  }

  /**
   * Auto-discovers encrypted backup archives (*.tar.gz.enc / *.enc) placed directly
   * in the server backup directory so migrated or manually uploaded archives appear
   * immediately in the Admin Panel for verification and restore.
   */
  reconcileDiskBackups(): number {
    if (!fs.existsSync(this.baseDir)) return 0;
    const knownFiles = new Set(
      this.registry.backups.map((row) => path.basename(String(row.filename || ''))),
    );
    const knownIds = new Set(this.registry.backups.map((row) => row.id));
    const basePrefix = this.baseDir.endsWith(path.sep) ? this.baseDir : `${this.baseDir}${path.sep}`;
    const activeFilename =
      this.activeJob && this.activeJob.operation === 'backup'
        ? `${this.activeJob.id}.tar.gz.enc`
        : null;

    let added = 0;
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(this.baseDir);
    } catch {
      return 0;
    }

    const SAFE_FILENAME_RE = /^[A-Za-z0-9._-]+$/;
    for (const rawName of entries) {
      if (!rawName || rawName.startsWith('.') || rawName.endsWith('.tmp')) continue;
      if (!/\.(tar\.gz\.enc|enc)$/i.test(rawName)) continue;
      if (!SAFE_FILENAME_RE.test(rawName)) continue;
      if (knownFiles.has(rawName)) continue;
      if (activeFilename && rawName === activeFilename) continue;

      const resolved = path.resolve(this.baseDir, rawName);
      if (!resolved.startsWith(basePrefix)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(resolved);
      } catch {
        continue;
      }
      // Strictly skip symlinks, directories, and empty/partial uploads
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0) continue;

      const envInfo = inspectEncryptedEnvelope(resolved);
      const keyInfo = envInfo.isEncryptedEnvelope
        ? isKeyAvailableForEnvelope(resolved)
        : { available: false, keyId: null, fingerprint: null };

      const baseIdRaw = rawName
        .replace(/\.(tar\.gz\.enc|enc)$/i, '')
        .replace(/[^A-Za-z0-9_-]/g, '_');
      const normalizedBase = baseIdRaw.startsWith('khime-bk-')
        ? baseIdRaw.slice(0, 120)
        : `khime-bk-imported-${baseIdRaw || Date.now()}`.slice(0, 120);
      let candidateId = SAFE_BACKUP_ID_RE.test(normalizedBase)
        ? normalizedBase
        : `khime-bk-imported-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      while (knownIds.has(candidateId)) {
        candidateId = `${normalizedBase.slice(0, 108)}-${crypto.randomBytes(2).toString('hex')}`;
      }

      const kindMatch = rawName.match(/^khime-bk-(media_incremental|full|database|media|config)-/i);
      const kind: BackupKind = kindMatch
        ? (kindMatch[1].toLowerCase() as BackupKind)
        : 'full';

      // Extract ISO timestamp from standard filename when present (e.g. 2026-12-22T01-02-03)
      let createdAt = Math.floor(stat.mtimeMs) || Date.now();
      const tsMatch = rawName.match(/(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/);
      if (tsMatch) {
        const parsedMs = Date.parse(`${tsMatch[1]}T${tsMatch[2]}:${tsMatch[3]}:${tsMatch[4]}Z`);
        if (Number.isFinite(parsedMs) && parsedMs > 0) createdAt = parsedMs;
      }

      const record: BackupRecord = {
        id: candidateId,
        kind,
        filename: rawName,
        destinationId: 'local',
        status: 'created',
        reason: 'discovered_on_disk',
        createdAt,
        completedAt: createdAt,
        durationMs: null,
        sizeBytes: stat.size,
        payloadSizeBytes: stat.size,
        payloadSha256: null,
        encryptedSha256: null,
        encrypted: envInfo.isEncryptedEnvelope,
        encryptionKeyId: envInfo.isEncryptedEnvelope ? (keyInfo.keyId || null) : null,
        encryptionKeyFingerprint: envInfo.isEncryptedEnvelope
          ? (envInfo.fingerprint || keyInfo.fingerprint || null)
          : null,
        parentBackupId: null,
        components: {
          database: kind === 'full' || kind === 'database',
          media: kind === 'full' || kind === 'media',
          config: kind === 'full' || kind === 'config',
          incrementalMedia: kind === 'media_incremental',
        },
        dbMode: this.store.mongo ? 'mongo' : 'filesystem',
        dbDumpFormat: 'none',
        appVersion: readAppVersion(),
        mediaFileCount: 0,
        mediaTotalBytes: 0,
        deletedMediaCount: 0,
        verifiedAt: null,
        verificationNote: envInfo.isEncryptedEnvelope
          ? 'شناسایی‌شده از پوشه بکاپ سرور — آماده تأیید یکپارچگی و بازیابی'
          : 'فایل بدون هدر رمزنگاری معتبر خیمه',
        error: null,
        lastRestoredAt: null,
        expiredAt: null,
        actor: 'disk_discovery',
      };

      this.registry.backups.unshift(record);
      knownFiles.add(rawName);
      knownIds.add(candidateId);
      added += 1;
      this.pushAudit('disk_discovery', 'backup.discovered', candidateId, 'success', rawName);
    }

    if (added > 0) {
      this.saveRegistry();
    }
    return added;
  }

  listBackups(): Array<BackupRecord & { keyAvailable: boolean; archiveState: 'encrypted' | 'unencrypted_legacy' | 'key_unavailable' | 'integrity_failed' | 'missing' }> {
    this.reconcileDiskBackups();
    const out = this.registry.backups.map((row) => {
      const full = this.getBackupFilePath(row);
      const exists = fs.existsSync(full);
      let archiveState: 'encrypted' | 'unencrypted_legacy' | 'key_unavailable' | 'integrity_failed' | 'missing' = 'missing';
      let keyAvailable = false;
      if (exists) {
        if (!row.encrypted || row.legacyUnencrypted) {
          archiveState = 'unencrypted_legacy';
        } else {
          const check = isKeyAvailableForEnvelope(full);
          keyAvailable = check.available;
          if (!check.available) {
            archiveState = 'key_unavailable';
          } else if (row.status === 'failed' || (row.verificationNote || '').includes('integrity_failed')) {
            archiveState = 'integrity_failed';
          } else {
            archiveState = 'encrypted';
          }
        }
      }
      return { ...row, keyAvailable, archiveState };
    });

    // Include legacy unencrypted mongodump archives as explicitly flagged read-only rows
    try {
      const knownFiles = new Set(out.map((r) => r.filename));
      for (const leg of listMongoBackups()) {
        if (knownFiles.has(leg.filename)) continue;
        out.push({
          id: `legacy-${leg.filename}`,
          kind: 'database',
          filename: leg.filename,
          destinationId: 'local',
          status: 'created',
          reason: 'legacy_mongodump',
          createdAt: leg.createdAt,
          completedAt: leg.createdAt,
          durationMs: null,
          sizeBytes: leg.sizeBytes,
          payloadSizeBytes: leg.sizeBytes,
          payloadSha256: null,
          encryptedSha256: null,
          encrypted: false,
          encryptionKeyId: null,
          encryptionKeyFingerprint: null,
          parentBackupId: null,
          components: { database: true, media: false, config: false, incrementalMedia: false },
          dbMode: 'mongo',
          dbDumpFormat: 'mongodump_archive_gz',
          appVersion: 'legacy',
          mediaFileCount: 0,
          mediaTotalBytes: 0,
          deletedMediaCount: 0,
          verifiedAt: null,
          verificationNote: 'آرشیو قدیمی بدون رمزنگاری',
          error: null,
          lastRestoredAt: null,
          expiredAt: null,
          actor: 'system',
          legacyUnencrypted: true,
          keyAvailable: false,
          archiveState: 'unencrypted_legacy',
        });
      }
    } catch {
      /* ignore legacy list error */
    }

    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  async getOverview() {
    const encryption: BackupEncryptionStatus = getBackupEncryptionStatus();
    const backups = this.listBackups();
    const verified = backups.filter((b) => b.status === 'verified');
    const latestVerified = verified[0] || null;
    const mongoUriConfigured = Boolean(readMongoUriFromEnv());
    const [dumpOk, restoreOk] = await Promise.all([mongodumpAvailable(), mongorestoreAvailable()]);
    return {
      encryption,
      mongoUriConfigured,
      tools: {
        mongodump: dumpOk,
        mongorestore: restoreOk,
        tar: fs.existsSync('/usr/bin/tar') || fs.existsSync('/bin/tar'),
        gzip: fs.existsSync('/usr/bin/gzip') || fs.existsSync('/bin/gzip'),
      },
      policy: this.getPolicy(),
      activeJob: this.getActiveJob(),
      maintenanceState: this.getMaintenanceState(),
      stats: {
        totalBackups: backups.length,
        verifiedCount: verified.length,
        encryptedCount: backups.filter((b) => b.encrypted).length,
        failedCount: backups.filter((b) => b.status === 'failed' || b.status === 'interrupted').length,
        legacyUnencryptedCount: backups.filter((b) => b.legacyUnencrypted).length,
        totalSizeBytes: backups.reduce((acc, b) => acc + (b.sizeBytes || 0), 0),
        lastSuccessAt: latestVerified?.completedAt || null,
        lastVerifiedAt: latestVerified?.verifiedAt || null,
      },
      destinations: this.getDestinations(),
      dependencyMap: getBackupDependencyMap(this.storageDir, this.baseDir),
    };
  }

  private findBackupRecord(backupId: string): BackupRecord | null {
    const row = this.registry.backups.find((b) => b.id === backupId);
    if (row) return row;
    return this.listBackups().find((b) => b.id === backupId) || null;
  }

  private async collectMediaInventory(rootDir: string): Promise<MediaFileRecord[]> {
    if (!fs.existsSync(rootDir)) return [];
    const results: MediaFileRecord[] = [];
    const walk = async (dir: string, relBase: string) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') && entry.name !== '.well-known') continue;
        if (EXCLUDED_MEDIA_DIRS.has(entry.name.toLowerCase())) continue;
        const full = path.join(dir, entry.name);
        const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(full, rel);
        } else if (entry.isFile()) {
          const stat = fs.statSync(full);
          const { sha256 } = await sha256File(full);
          results.push({
            relPath: rel.replace(/\\/g, '/'),
            sizeBytes: stat.size,
            mtimeMs: Math.floor(stat.mtimeMs),
            sha256,
          });
        }
      }
    };
    await walk(rootDir, '');
    results.sort((a, b) => a.relPath.localeCompare(b.relPath));
    return results;
  }

  private saveManifestSidecar(backupId: string, manifest: BackupManifest): void {
    this.ensureDirs();
    const out = path.join(this.manifestsDir, `${backupId}.manifest.json`);
    fs.writeFileSync(out, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  }

  private loadManifestSidecar(backupId: string): BackupManifest | null {
    const p = path.join(this.manifestsDir, `${backupId}.manifest.json`);
    if (!fs.existsSync(p)) return null;
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8')) as BackupManifest;
    } catch {
      return null;
    }
  }

  private async buildSanitizedDbSnapshot(outPath: string): Promise<{
    userCount: number;
    appDocumentCount: number;
    sessionCount: number;
  }> {
    const usernames = await this.store.listUsernames();
    const users: Array<Record<string, unknown>> = [];
    for (const u of usernames) {
      const row = await this.store.getUserRow(u);
      if (!row) continue;
      // Encode profileFiles (avatars/banners/thumbs) safely as base64 inside the AES-256-GCM encrypted bundle.
      const encodedProfileFiles: Record<string, string> = {};
      if (row.profileFiles && typeof row.profileFiles === 'object') {
        for (const [k, v] of Object.entries(row.profileFiles)) {
          if (Buffer.isBuffer(v)) {
            encodedProfileFiles[k] = v.toString('base64');
          }
        }
      }
      if (!this.store.mongo) {
        const userDir = path.join(this.store.usersDir, u);
        if (fs.existsSync(userDir) && fs.statSync(userDir).isDirectory()) {
          for (const entry of fs.readdirSync(userDir, { withFileTypes: true })) {
            if (!entry.isFile()) continue;
            if (/\.(webp|jpg|jpeg|png)$/i.test(entry.name) && !(entry.name in encodedProfileFiles)) {
              encodedProfileFiles[entry.name] = fs.readFileSync(path.join(userDir, entry.name)).toString('base64');
            }
          }
        }
      }
      // Preserve password hashes, 2FA secrets, playlists, history, and profileFiles inside the ENCRYPTED snapshot.
      // (config-snapshot.json remains strictly sanitized without secrets.)
      const { profileFiles: _pf, ...rest } = row;
      users.push({
        ...rest,
        profile: row.profile && typeof row.profile === 'object' ? { ...row.profile } : {},
        ...(Object.keys(encodedProfileFiles).length > 0 ? { profileFilesBase64: encodedProfileFiles } : {}),
      });
    }

    // Collect ALL app_documents (namayeh_catalog, platform_integrations, telegram_bot_config, lyrics,
    // catalog_genre_registry, music_metadata_overrides, track_play_stats, home_explore_curation,
    // gemini_ai_config, bilingual_i18n_config, bilingual_ai_audit, suggestions_config, etc.)
    const appDocuments: Record<string, unknown> = {};
    const skipFlatDocs = new Set([
      'config.json',
      'notifications.json',
      'activity.json',
      'music_index_cache.json',
      'platform-registry.json',
    ]);
    if (this.store.mongo) {
      const dbName = process.env.MONGO_DB_NAME || 'montibox';
      const db = this.store.getClient().db(dbName);
      const docs = await db.collection('app_documents').find({}).toArray();
      for (const doc of docs as Array<{ _id?: unknown; payload?: unknown }>) {
        const id = String(doc?._id || '').trim();
        if (!id || id === 'config' || id === 'notifications') continue;
        appDocuments[id] = doc.payload ?? null;
      }
    } else if (fs.existsSync(this.store.usersDir)) {
      for (const entry of fs.readdirSync(this.store.usersDir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        if (skipFlatDocs.has(entry.name) || entry.name.startsWith('.')) continue;
        const id = entry.name.slice(0, -5);
        try {
          appDocuments[id] = JSON.parse(fs.readFileSync(path.join(this.store.usersDir, entry.name), 'utf8'));
        } catch {
          /* skip unreadable file */
        }
      }
    }

    // Collect active user sessions so users stay signed in after disaster recovery on a new server
    // (assuming the same SESSION_SECRET is configured on the target server).
    const sessions: Array<{ id: string; data: unknown }> = [];
    if (this.store.mongo) {
      try {
        const dbName = process.env.MONGO_DB_NAME || 'montibox';
        const db = this.store.getClient().db(dbName);
        const sessDocs = await db.collection('sessions').find({}).toArray();
        for (const s of sessDocs as Array<{ _id?: unknown; [key: string]: unknown }>) {
          const id = String(s?._id || '').trim();
          if (!id) continue;
          const { _id: _ignore, ...rest } = s;
          sessions.push({ id, data: rest });
        }
      } catch {
        /* sessions collection may not exist yet */
      }
    } else {
      const sessDir = path.join(this.store.usersDir, 'sessions');
      if (fs.existsSync(sessDir) && fs.statSync(sessDir).isDirectory()) {
        for (const entry of fs.readdirSync(sessDir, { withFileTypes: true })) {
          if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
          const id = entry.name.slice(0, -5);
          try {
            sessions.push({
              id,
              data: JSON.parse(fs.readFileSync(path.join(sessDir, entry.name), 'utf8')),
            });
          } catch {
            /* skip corrupt session file */
          }
        }
      }
    }

    const payload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      mongo: this.store.mongo,
      includesSecretsEncrypted: true,
      users,
      appDocuments,
      sessions,
      appConfig: this.store.appConfig,
      notifications: this.store.notifications,
    };
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    return {
      userCount: users.length,
      appDocumentCount: Object.keys(appDocuments).length,
      sessionCount: sessions.length,
    };
  }

  private buildConfigSnapshot(outPath: string): {
    keysExported: string[];
    secretKeysExcluded: string[];
    envKeysPresent: string[];
  } {
    const safeCfg = sanitizeAppConfigForExport(this.store.appConfig as unknown as Record<string, unknown>);
    const secretKeysExcluded = Object.keys(this.store.appConfig || {}).filter(
      (k) => !(k in safeCfg),
    );
    const envKeysPresent = SECRET_ENV_NAMES.filter((k) => Boolean(process.env[k]?.trim()));
    const snapshot = {
      version: 1,
      exportedAt: new Date().toISOString(),
      appConfig: safeCfg,
      envKeysPresent,
      note: 'مقادیر محرمانه و کلیدهای محیطی هرگز در این فایل ذخیره نمی‌شوند.',
    };
    fs.writeFileSync(outPath, JSON.stringify(snapshot, null, 2), { mode: 0o600 });
    return {
      keysExported: Object.keys(safeCfg),
      secretKeysExcluded,
      envKeysPresent,
    };
  }

  private async getMongoVersionInfo(): Promise<{ dbVersion: string | null; mongoToolsVersion: string | null }> {
    let dbVersion: string | null = null;
    let mongoToolsVersion: string | null = null;
    try {
      const { stdout } = await execFileAsync('mongodump', ['--version'], { timeout: 4000 });
      mongoToolsVersion = stdout.split('\n')[0]?.trim() || null;
    } catch {
      mongoToolsVersion = null;
    }
    if (this.store.mongo) {
      try {
        const admin = this.store.getClient().db().admin();
        const info = await admin.serverInfo();
        dbVersion = String(info?.version || '') || null;
      } catch {
        dbVersion = null;
      }
    }
    return { dbVersion, mongoToolsVersion };
  }

  async createBackup(opts: {
    kind: BackupKind;
    reason?: string;
    actor: string;
    parentBackupId?: string | null;
    explicitEncryptionKey?: string;
  }): Promise<BackupRecord> {
    if (this.activeJob) {
      throw new Error('یک عملیات بکاپ یا بازیابی هم‌اکنون در حال اجرا است.');
    }
    const encryptionStatus = getBackupEncryptionStatus();
    if (!opts.explicitEncryptionKey && !encryptionStatus.configured) {
      throw new Error('کلید رمزنگاری بکاپ (BACKUP_ENCRYPTION_KEY) تنظیم نشده است. بدون کلید رمزنگاری امکان تکمیل بکاپ امن وجود ندارد.');
    }

    const kind = opts.kind;
    if (!['full', 'database', 'media', 'media_incremental', 'config'].includes(kind)) {
      throw new Error('نوع بکاپ نامعتبر است.');
    }

    let parentManifest: BackupManifest | null = null;
    let parentBackupId: string | null = null;
    if (kind === 'media_incremental') {
      const requestedParent = opts.parentBackupId || null;
      const candidates = this.registry.backups
        .filter((b) => (b.kind === 'media' || b.kind === 'full') && b.status === 'verified' && !b.legacyUnencrypted)
        .sort((a, b) => b.createdAt - a.createdAt);
      const parentRec = requestedParent
        ? this.registry.backups.find((b) => b.id === requestedParent && b.status === 'verified')
        : candidates[0];
      if (!parentRec) {
        throw new Error('برای بکاپ افزایشی، ابتدا یک بکاپ پایهٔ تأییدشده (Media یا Full) لازم است.');
      }
      parentManifest = this.loadManifestSidecar(parentRec.id);
      if (!parentManifest || !Array.isArray(parentManifest.filesInventory)) {
        throw new Error('مانیفست پایهٔ بکاپ افزایشی یافت نشد یا ناقص است.');
      }
      parentBackupId = parentRec.id;
    }

    this.ensureDirs();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const shortId = crypto.randomBytes(3).toString('hex');
    const backupId = `khime-bk-${kind}-${stamp}-${shortId}`;
    const filename = `${backupId}.tar.gz.enc`;
    const finalPath = path.join(this.baseDir, filename);
    const startedAt = Date.now();

    const record: BackupRecord = {
      id: backupId,
      kind,
      filename,
      destinationId: 'local',
      status: 'created',
      reason: opts.reason || 'manual',
      createdAt: startedAt,
      completedAt: null,
      durationMs: null,
      sizeBytes: 0,
      payloadSizeBytes: 0,
      payloadSha256: null,
      encryptedSha256: null,
      encrypted: false,
      encryptionKeyId: null,
      encryptionKeyFingerprint: null,
      parentBackupId,
      components: {
        database: kind === 'full' || kind === 'database',
        media: kind === 'full' || kind === 'media',
        config: kind === 'full' || kind === 'config',
        incrementalMedia: kind === 'media_incremental',
      },
      dbMode: this.store.mongo ? 'mongo' : 'filesystem',
      dbDumpFormat: 'none',
      appVersion: readAppVersion(),
      mediaFileCount: 0,
      mediaTotalBytes: 0,
      deletedMediaCount: 0,
      verifiedAt: null,
      verificationNote: null,
      error: null,
      lastRestoredAt: null,
      expiredAt: null,
      actor: opts.actor,
    };

    this.registry.backups.unshift(record);
    this.saveRegistry();

    this.activeJob = {
      id: backupId,
      operation: 'backup',
      kind,
      phase: 'preparing',
      currentComponent: null,
      startedAt,
      updatedAt: startedAt,
      processedFiles: 0,
      totalFiles: 0,
      processedBytes: 0,
      totalBytes: 0,
      message: 'در حال آماده‌سازی بکاپ…',
    };

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-bk-work-'));
    const bundleDir = path.join(workDir, 'bundle');
    fs.mkdirSync(bundleDir, { recursive: true, mode: 0o700 });
    const rawArchivePath = path.join(workDir, `${backupId}.tar.gz`);

    try {
      const { dbVersion, mongoToolsVersion } = await this.getMongoVersionInfo();
      let dbDumpFormat: BackupManifest['dbDumpFormat'] = 'none';
      let filesInventory: MediaFileRecord[] | undefined;
      let deletedMediaPaths: string[] = [];
      let mediaFileCount = 0;
      let mediaTotalBytes = 0;

      // 1. Database component
      if (record.components.database) {
        this.setJobProgress({ phase: 'database', currentComponent: 'database', message: 'در حال پشتیبان‌گیری از پایگاه داده…' });
        const dbDir = path.join(bundleDir, 'database');
        fs.mkdirSync(dbDir, { recursive: true });
        const mongoUri = readMongoUriFromEnv();
        const hasDumpTool = await mongodumpAvailable();
        if (this.store.mongo && mongoUri && hasDumpTool) {
          const dumpPath = path.join(dbDir, 'mongodump.archive.gz');
          await execFileAsync(
            'mongodump',
            [`--uri=${mongoUri}`, `--archive=${dumpPath}`, '--gzip'],
            { timeout: 45 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 },
          );
          dbDumpFormat = 'mongodump_archive_gz';
        } else {
          await this.buildSanitizedDbSnapshot(path.join(dbDir, 'store-snapshot.json'));
          dbDumpFormat = 'store_json_snapshot';
        }
      }

      // 2. Config component
      this.setJobProgress({ phase: 'config', currentComponent: 'config', message: 'در حال تهیه پیکربندی غیرمحرمانه…' });
      const cfgDir = path.join(bundleDir, 'config');
      fs.mkdirSync(cfgDir, { recursive: true });
      const configSummary = this.buildConfigSnapshot(path.join(cfgDir, 'config-snapshot.json'));

      // 3. Media component (full or incremental)
      if (record.components.media || record.components.incrementalMedia) {
        this.setJobProgress({ phase: 'media', currentComponent: 'media', message: 'در حال بررسی فایل‌های رسانه…' });
        const currentInv = await this.collectMediaInventory(this.storageDir);
        const mediaOutDir = path.join(bundleDir, 'media');
        fs.mkdirSync(mediaOutDir, { recursive: true });

        let filesToCopy = currentInv;
        if (kind === 'media_incremental' && parentManifest?.filesInventory) {
          const prevMap = new Map(parentManifest.filesInventory.map((f) => [f.relPath, f]));
          filesToCopy = currentInv.filter((cur) => {
            const prev = prevMap.get(cur.relPath);
            return !prev || prev.sha256 !== cur.sha256 || prev.sizeBytes !== cur.sizeBytes;
          });
          const curSet = new Set(currentInv.map((f) => f.relPath));
          deletedMediaPaths = parentManifest.filesInventory
            .map((f) => f.relPath)
            .filter((rel) => !curSet.has(rel));
        }

        const totalBytes = filesToCopy.reduce((sum, f) => sum + f.sizeBytes, 0);
        this.setJobProgress({ totalFiles: filesToCopy.length, totalBytes });

        let doneFiles = 0;
        let doneBytes = 0;
        for (const item of filesToCopy) {
          const src = path.join(this.storageDir, item.relPath);
          const dest = path.join(mediaOutDir, item.relPath);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(src, dest);
          doneFiles += 1;
          doneBytes += item.sizeBytes;
          this.setJobProgress({ processedFiles: doneFiles, processedBytes: doneBytes });
        }

        filesInventory = currentInv;
        mediaFileCount = filesToCopy.length;
        mediaTotalBytes = totalBytes;
      }

      // 4. Write manifest inside bundle
      const manifest: BackupManifest = {
        manifestVersion: 1,
        backupId,
        kind,
        createdAt: startedAt,
        appVersion: record.appVersion,
        dbMode: record.dbMode,
        dbDumpFormat,
        dbVersion,
        mongoToolsVersion,
        nodeVersion: process.version,
        components: record.components,
        parentBackupId,
        mediaFileCount,
        mediaTotalBytes,
        deletedMediaPaths,
        filesInventory,
        payloadSha256: '',
        payloadSizeBytes: 0,
        configSummary,
        reason: record.reason,
      };
      fs.writeFileSync(path.join(bundleDir, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });

      // 5. Pack bundle to tar.gz
      this.setJobProgress({ phase: 'packing', currentComponent: 'archive', message: 'در حال فشرده‌سازی آرشیو…' });
      await execFileAsync('tar', ['-czf', rawArchivePath, '-C', bundleDir, '.'], {
        timeout: 45 * 60 * 1000,
        maxBuffer: 8 * 1024 * 1024,
      });

      const payloadHash = await sha256File(rawArchivePath);
      manifest.payloadSha256 = payloadHash.sha256;
      manifest.payloadSizeBytes = payloadHash.sizeBytes;

      // 6. Encrypt with AES-256-GCM
      this.setJobProgress({ phase: 'encrypting', currentComponent: 'encryption', message: 'در حال رمزنگاری AES-256-GCM…' });
      const enc = await encryptFileAesGcm(rawArchivePath, finalPath, opts.explicitEncryptionKey);

      this.saveManifestSidecar(backupId, manifest);

      record.status = 'encrypted';
      record.encrypted = true;
      record.encryptionKeyId = enc.keyId;
      record.encryptionKeyFingerprint = enc.keyFingerprint;
      record.payloadSizeBytes = payloadHash.sizeBytes;
      record.payloadSha256 = payloadHash.sha256;
      record.sizeBytes = enc.encryptedSizeBytes;
      record.encryptedSha256 = enc.encryptedSha256;
      record.dbDumpFormat = dbDumpFormat;
      record.mediaFileCount = mediaFileCount;
      record.mediaTotalBytes = mediaTotalBytes;
      record.deletedMediaCount = deletedMediaPaths.length;
      record.completedAt = Date.now();
      record.durationMs = record.completedAt - startedAt;
      this.saveRegistry();

      // 7. Auto-verify when enabled
      if (this.registry.policy.autoVerify) {
        this.setJobProgress({ phase: 'verifying', currentComponent: 'verification', message: 'در حال راستی‌آزمایی و تست رمزگشایی…' });
        await this.verifyBackupInternal(record, opts.explicitEncryptionKey);
      }

      // 8. Best-effort secondary copy to configured external mount
      const extDirRaw = String(process.env.BACKUP_EXTERNAL_DIR || '').trim();
      if (extDirRaw && isSafeBackupDestination(extDirRaw)) {
        try {
          fs.mkdirSync(path.resolve(extDirRaw), { recursive: true, mode: 0o700 });
          fs.copyFileSync(finalPath, path.join(path.resolve(extDirRaw), filename));
        } catch {
          /* secondary copy error logged without failing verified primary */
        }
      }

      // 9. Retention cleanup ONLY after verified completion and explicit opt-in
      if ((record.status as BackupStatus) === 'verified' && this.registry.policy.autoDeleteExpired) {
        this.applyRetentionPolicy(opts.actor);
      }

      this.pushAudit(opts.actor, 'backup.create', backupId, 'success', `kind=${kind}, size=${record.sizeBytes}`);
      return { ...record };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      record.status = 'failed';
      record.error = msg;
      record.completedAt = Date.now();
      record.durationMs = record.completedAt - startedAt;
      this.saveRegistry();
      try {
        if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
      } catch {
        /* ignore */
      }
      this.pushAudit(opts.actor, 'backup.create', backupId, 'failed', msg);
      throw err;
    } finally {
      this.activeJob = null;
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }

  private validateChain(record: BackupRecord): { ok: boolean; chain: string[]; error?: string } {
    const chain: string[] = [record.id];
    const seen = new Set<string>([record.id]);
    let cur: BackupRecord | null = record;
    while (cur && cur.parentBackupId) {
      if (seen.has(cur.parentBackupId)) {
        return { ok: false, chain, error: 'حلقه معیوب در زنجیره بکاپ افزایشی شناسایی شد.' };
      }
      seen.add(cur.parentBackupId);
      const parent = this.registry.backups.find((b) => b.id === cur!.parentBackupId);
      if (!parent) {
        return { ok: false, chain, error: `بکاپ پایه (${cur.parentBackupId}) در سیستم موجود نیست.` };
      }
      const parentPath = this.getBackupFilePath(parent);
      if (!fs.existsSync(parentPath)) {
        return { ok: false, chain, error: `فایل بکاپ پایه (${parent.filename}) پیدا نشد.` };
      }
      chain.unshift(parent.id);
      cur = parent;
    }
    return { ok: true, chain };
  }

  private async verifyBackupInternal(
    record: BackupRecord,
    explicitKey?: string,
  ): Promise<{ ok: boolean; note: string; manifest?: BackupManifest; chain?: string[] }> {
    const full = this.getBackupFilePath(record);
    if (!fs.existsSync(full)) {
      record.status = 'failed';
      record.verificationNote = 'فایل بکاپ روی دیسک یافت نشد.';
      this.saveRegistry();
      return { ok: false, note: record.verificationNote };
    }
    if (!record.encrypted || record.legacyUnencrypted) {
      return { ok: false, note: 'آرشیو قدیمی رمزنگاری‌نشده است و تأیید رمزنگاری ندارد.' };
    }
    const envCheck = inspectEncryptedEnvelope(full);
    if (!envCheck.isEncryptedEnvelope) {
      record.status = 'failed';
      record.verificationNote = 'integrity_failed: هدر فایل رمزنگاری نامعتبر است.';
      this.saveRegistry();
      return { ok: false, note: record.verificationNote };
    }
    if (record.encryptedSha256) {
      const diskHash = await sha256File(full);
      if (diskHash.sha256 !== record.encryptedSha256) {
        record.status = 'failed';
        record.verificationNote = 'integrity_failed: مغایرت SHA-256 فایل رمزنگاری‌شده (فایل مخدوش است).';
        this.saveRegistry();
        return { ok: false, note: record.verificationNote };
      }
    }
    const chainCheck = this.validateChain(record);
    if (!chainCheck.ok) {
      record.status = 'failed';
      record.verificationNote = `integrity_failed: ${chainCheck.error}`;
      this.saveRegistry();
      return { ok: false, note: record.verificationNote };
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-bk-verify-'));
    const decPath = path.join(workDir, 'payload.tar.gz');
    try {
      await decryptFileAesGcm(full, decPath, explicitKey);
      const decHash = await sha256File(decPath);
      if (record.payloadSha256 && decHash.sha256 !== record.payloadSha256) {
        throw new Error('integrity_failed: مغایرت چک‌سام محتوای رمزگشایی‌شده.');
      }
      // Verify tar.gz archive readability
      const { stdout } = await execFileAsync('tar', ['-tzf', decPath], {
        timeout: 120_000,
        maxBuffer: 16 * 1024 * 1024,
      });
      const entries = stdout.split('\n').map((l) => l.trim()).filter(Boolean);
      const hasManifest = entries.some((e) => e === './manifest.json' || e === 'manifest.json');
      if (!hasManifest) {
        throw new Error('integrity_failed: فایل manifest.json داخل آرشیو موجود نیست.');
      }
      const extractDir = path.join(workDir, 'manifest');
      fs.mkdirSync(extractDir);
      await execFileAsync('tar', ['-xzf', decPath, '-C', extractDir, './manifest.json'], { timeout: 30_000 }).catch(
        async () => {
          await execFileAsync('tar', ['-xzf', decPath, '-C', extractDir, 'manifest.json'], { timeout: 30_000 });
        },
      );
      const manifest = JSON.parse(fs.readFileSync(path.join(extractDir, 'manifest.json'), 'utf8')) as BackupManifest;
      if (!record.encryptedSha256) {
        const diskHash = await sha256File(full);
        record.encryptedSha256 = diskHash.sha256;
        record.sizeBytes = diskHash.sizeBytes;
      }
      if (!record.payloadSha256) {
        record.payloadSha256 = decHash.sha256;
        record.payloadSizeBytes = decHash.sizeBytes;
      }
      if (record.reason === 'discovered_on_disk' && manifest) {
        if (manifest.kind) record.kind = manifest.kind;
        if (manifest.components) record.components = manifest.components;
        if (manifest.dbMode) record.dbMode = manifest.dbMode;
        if (manifest.dbDumpFormat) record.dbDumpFormat = manifest.dbDumpFormat;
        if (manifest.appVersion) record.appVersion = manifest.appVersion;
        if (typeof manifest.mediaFileCount === 'number') record.mediaFileCount = manifest.mediaFileCount;
        if (typeof manifest.mediaTotalBytes === 'number') record.mediaTotalBytes = manifest.mediaTotalBytes;
        if (manifest.parentBackupId !== undefined) record.parentBackupId = manifest.parentBackupId;
        if (manifest.createdAt) record.createdAt = manifest.createdAt;
        const keyInfo = isKeyAvailableForEnvelope(full, explicitKey);
        if (keyInfo.keyId) record.encryptionKeyId = keyInfo.keyId;
        if (envCheck.fingerprint || keyInfo.fingerprint) {
          record.encryptionKeyFingerprint = envCheck.fingerprint || keyInfo.fingerprint || null;
        }
      }
      record.status = 'verified';
      record.verifiedAt = Date.now();
      record.verificationNote = `تأیید کامل شد (AES-256-GCM + SHA-256 + خوانایی ${entries.length} ورودی).`;
      record.error = null;
      this.saveRegistry();
      return { ok: true, note: record.verificationNote, manifest, chain: chainCheck.chain };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      record.status = 'failed';
      record.verificationNote = msg;
      this.saveRegistry();
      return { ok: false, note: msg };
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }

  async verifyBackup(backupId: string, actor: string, explicitKey?: string) {
    this.reconcileDiskBackups();
    const record = this.registry.backups.find((b) => b.id === backupId);
    if (!record) throw new Error('بکاپ یافت نشد.');
    if (this.activeJob) throw new Error('یک عملیات دیگر هم‌اکنون در حال اجرا است.');
    this.activeJob = {
      id: backupId,
      operation: 'verify',
      kind: record.kind,
      phase: 'verifying',
      currentComponent: 'verification',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      processedFiles: 0,
      totalFiles: 0,
      processedBytes: 0,
      totalBytes: record.sizeBytes,
      message: 'در حال بررسی یکپارچگی بکاپ…',
    };
    try {
      const result = await this.verifyBackupInternal(record, explicitKey);
      this.pushAudit(actor, 'backup.verify', backupId, result.ok ? 'success' : 'failed', result.note);
      return { ...result, record: { ...record } };
    } finally {
      this.activeJob = null;
    }
  }

  async previewRestore(backupId: string) {
    const record = this.findBackupRecord(backupId);
    if (!record) throw new Error('بکاپ یافت نشد.');
    const full = this.getBackupFilePath(record);
    const exists = fs.existsSync(full);
    const keyInfo = record.encrypted && exists ? isKeyAvailableForEnvelope(full) : { available: false, keyId: null, fingerprint: null };
    const chainCheck = this.validateChain(record);
    const warnings: string[] = [];
    if (!exists) warnings.push('فایل آرشیو روی دیسک موجود نیست.');
    if (!record.encrypted || record.legacyUnencrypted) warnings.push('این بکاپ رمزنگاری نشده است (legacy). بازیابی آن نیاز به تأیید صریح دارد.');
    if (record.encrypted && !keyInfo.available) warnings.push('کلید رمزگشایی این بکاپ در سرور یافت نشد.');
    if (record.status !== 'verified') warnings.push('این بکاپ هنوز تأیید یکپارچگی کامل نشده است.');
    if (!chainCheck.ok && chainCheck.error) warnings.push(chainCheck.error);
    if (record.appVersion !== readAppVersion()) {
      warnings.push(`نسخه برنامه در بکاپ (${record.appVersion}) با نسخه فعلی (${readAppVersion()}) متفاوت است.`);
    }

    const supportedModes: RestoreMode[] = [];
    if (record.components.database && (record.components.media || record.components.incrementalMedia)) {
      supportedModes.push('full');
    }
    if (record.components.database) supportedModes.push('database');
    if (record.components.media || record.components.incrementalMedia) supportedModes.push('media');
    if (record.components.config) supportedModes.push('config');

    return {
      backup: {
        id: record.id,
        kind: record.kind,
        filename: record.filename,
        createdAt: record.createdAt,
        appVersion: record.appVersion,
        dbMode: record.dbMode,
        dbDumpFormat: record.dbDumpFormat,
        components: record.components,
        sizeBytes: record.sizeBytes,
        status: record.status,
        encrypted: record.encrypted,
        keyAvailable: keyInfo.available,
        verificationNote: record.verificationNote,
        mediaFileCount: record.mediaFileCount,
        deletedMediaCount: record.deletedMediaCount,
        parentBackupId: record.parentBackupId,
      },
      chain: chainCheck,
      supportedModes,
      warnings,
      affectedData: {
        database: record.components.database ? 'رکوردهای کاربران، تنظیمات و اسناد برنامه' : null,
        media: record.components.media || record.components.incrementalMedia ? `${record.mediaFileCount} فایل رسانه` : null,
        config: record.components.config ? 'تنظیمات غیرمحرمانه (کلیدهای محیطی و رمزهای محرمانه حفظ می‌شوند)' : null,
      },
      canRestore: exists && (!record.encrypted || keyInfo.available) && chainCheck.ok,
    };
  }

  async executeRestore(opts: {
    backupId: string;
    mode: RestoreMode;
    confirmText: string;
    actor: string;
    isolatedTargetDir?: string;
    createRecoveryPoint?: boolean;
    explicitEncryptionKey?: string;
  }) {
    if (String(opts.confirmText || '').trim().toUpperCase() !== 'RESTORE') {
      throw new Error('برای اجرای بازیابی، عبارت RESTORE را دقیقاً وارد کنید.');
    }
    if (this.activeJob) {
      throw new Error('یک عملیات بکاپ یا بازیابی دیگر هم‌اکنون در حال اجرا است.');
    }
    this.reconcileDiskBackups();
    const record = this.registry.backups.find((b) => b.id === opts.backupId);
    if (!record) throw new Error('بکاپ یافت نشد یا آرشیو legacy پشتیبانی‌نشده است.');
    if (!record.encrypted || record.legacyUnencrypted) {
      throw new Error('بازیابی خودکار آرشیو رمزنگاری‌نشده مجاز نیست.');
    }
    const chainCheck = this.validateChain(record);
    if (!chainCheck.ok) {
      throw new Error(chainCheck.error || 'زنجیره بکاپ افزایشی ناقص است.');
    }

    const isIsolated = Boolean(opts.isolatedTargetDir);
    const restoreBaseDir = isIsolated ? path.resolve(opts.isolatedTargetDir!) : null;

    // Step 1: Create pre-restore recovery point BEFORE entering restore mutex when live
    // Use the server's active key for the recovery point (never the old imported recovery key).
    let recoveryPointId: string | null = null;
    if (!isIsolated && opts.createRecoveryPoint !== false) {
      const rp = await this.createBackup({
        kind: opts.mode === 'media' ? 'media' : opts.mode === 'config' ? 'config' : 'full',
        reason: `pre-restore:${record.id}`,
        actor: opts.actor,
      });
      recoveryPointId = rp.id;
    }

    this.activeJob = {
      id: record.id,
      operation: 'restore',
      kind: opts.mode,
      phase: 'verifying',
      currentComponent: 'verification',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      processedFiles: 0,
      totalFiles: 0,
      processedBytes: 0,
      totalBytes: record.sizeBytes,
      message: 'در حال بررسی یکپارچگی زنجیره بکاپ…',
    };
    if (!isIsolated) {
      this.registry.maintenanceState = {
        active: true,
        reason: `بازیابی بکاپ ${record.id}`,
        startedAt: Date.now(),
      };
      this.saveRegistry();
    }

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khime-bk-restore-'));
    try {
      // Verify every archive in chain before touching target
      const orderedIds = chainCheck.chain;
      const extractedDirs: Array<{ id: string; dir: string; manifest: BackupManifest }> = [];
      for (const id of orderedIds) {
        const rec = this.registry.backups.find((b) => b.id === id);
        if (!rec) throw new Error(`رکورد بکاپ ${id} یافت نشد.`);
        const v = await this.verifyBackupInternal(rec, opts.explicitEncryptionKey);
        if (!v.ok || !v.manifest) {
          throw new Error(`تأیید یکپارچگی بکاپ ${id} ناموفق بود: ${v.note}`);
        }
        this.setJobProgress({ phase: 'decrypting', currentComponent: id, message: `در حال رمزگشایی ${id}…` });
        const stepDir = path.join(workDir, `step-${extractedDirs.length}`);
        const tarPath = path.join(workDir, `step-${extractedDirs.length}.tar.gz`);
        fs.mkdirSync(stepDir, { recursive: true, mode: 0o700 });
        await decryptFileAesGcm(this.getBackupFilePath(rec), tarPath, opts.explicitEncryptionKey);
        // Validate archive entries strictly before extraction to prevent path traversal / symlink escapes.
        const { stdout: tarList } = await execFileAsync('tar', ['-tzf', tarPath], {
          timeout: 60_000,
          maxBuffer: 16 * 1024 * 1024,
        });
        for (const rawLine of tarList.split('\n')) {
          const entry = rawLine.trim();
          if (!entry) continue;
          const normalized = path.posix.normalize(entry.replace(/^\.\//, ''));
          if (entry.startsWith('/') || normalized === '..' || normalized.startsWith('../')) {
            throw new Error(`مسیر ناامن درون آرشیو بکاپ شناسایی شد: ${entry.slice(0, 80)}`);
          }
        }
        await execFileAsync('tar', ['-xzf', tarPath, '-C', stepDir, '--no-same-owner'], {
          timeout: 45 * 60 * 1000,
          maxBuffer: 16 * 1024 * 1024,
        });
        extractedDirs.push({ id, dir: stepDir, manifest: v.manifest });
      }

      const targetRootMedia = restoreBaseDir ? path.join(restoreBaseDir, 'storage') : this.storageDir;
      const targetRootUsers = restoreBaseDir ? path.join(restoreBaseDir, 'users') : this.store.usersDir;

      // Apply DB restore
      let restoredUsers = 0;
      if (opts.mode === 'full' || opts.mode === 'database') {
        this.setJobProgress({ phase: 'restoring_db', currentComponent: 'database', message: 'در حال بازیابی پایگاه داده…' });
        const dbStep = [...extractedDirs]
          .reverse()
          .find(
            (s) =>
              fs.existsSync(path.join(s.dir, 'database', 'mongodump.archive.gz')) ||
              fs.existsSync(path.join(s.dir, 'database', 'store-snapshot.json')),
          );
        const dumpPath = dbStep ? path.join(dbStep.dir, 'database', 'mongodump.archive.gz') : '';
        const snapPath = dbStep ? path.join(dbStep.dir, 'database', 'store-snapshot.json') : '';
        if (dumpPath && fs.existsSync(dumpPath)) {
          if (isIsolated) {
            fs.mkdirSync(path.join(restoreBaseDir!, 'database'), { recursive: true });
            fs.copyFileSync(dumpPath, path.join(restoreBaseDir!, 'database', 'mongodump.archive.gz'));
          } else {
            const mongoUri = readMongoUriFromEnv();
            if (!mongoUri || !(await mongorestoreAvailable())) {
              throw new Error('mongorestore یا MONGO_URI برای بازیابی آرشیو MongoDB در دسترس نیست.');
            }
            await execFileAsync('mongorestore', [`--uri=${mongoUri}`, '--gzip', `--archive=${dumpPath}`, '--drop'], {
              timeout: 60 * 60 * 1000,
              maxBuffer: 16 * 1024 * 1024,
            });
          }
        } else if (fs.existsSync(snapPath)) {
          const parsed = JSON.parse(fs.readFileSync(snapPath, 'utf8')) as {
            version?: number;
            users?: Array<UserRow & { profileFilesBase64?: Record<string, string> }>;
            appDocuments?: Record<string, unknown>;
            sessions?: Array<{ id: string; data: Record<string, unknown> }>;
            appConfig?: Record<string, unknown>;
            notifications?: unknown[];
          };
          if (isIsolated) {
            fs.mkdirSync(targetRootUsers, { recursive: true });
            fs.writeFileSync(path.join(targetRootUsers, 'store-snapshot.restored.json'), JSON.stringify(parsed, null, 2), { mode: 0o600 });
            restoredUsers = Array.isArray(parsed.users) ? parsed.users.length : 0;
          } else {
            for (const rawRow of parsed.users || []) {
              if (!rawRow?.username) continue;
              const { profileFilesBase64, ...row } = rawRow;
              const existing = await this.store.getUserRow(row.username).catch(() => null);
              const incomingProfile = { ...(row.profile || {}) } as Record<string, unknown>;
              const existingProfile = { ...(existing?.profile || {}) } as Record<string, unknown>;
              if (incomingProfile.password === undefined && existingProfile.password !== undefined) {
                incomingProfile.password = existingProfile.password;
              }
              if (incomingProfile.twoFactorSecret === undefined && existingProfile.twoFactorSecret !== undefined) {
                incomingProfile.twoFactorSecret = existingProfile.twoFactorSecret;
              }
              const restoredProfileFiles: Record<string, Buffer> = {};
              if (profileFilesBase64 && typeof profileFilesBase64 === 'object') {
                for (const [fk, fv] of Object.entries(profileFilesBase64)) {
                  const safeKey = path.basename(String(fk || '').trim());
                  if (!safeKey || safeKey !== fk || typeof fv !== 'string') continue;
                  restoredProfileFiles[safeKey] = Buffer.from(fv, 'base64');
                }
              }
              await this.store.saveUserRow({
                ...row,
                profile: incomingProfile,
                ...(Object.keys(restoredProfileFiles).length > 0 && this.store.mongo
                  ? { profileFiles: restoredProfileFiles }
                  : {}),
              });
              if (!this.store.mongo && Object.keys(restoredProfileFiles).length > 0) {
                const userDir = path.join(this.store.usersDir, path.basename(row.username));
                fs.mkdirSync(userDir, { recursive: true });
                for (const [fk, buf] of Object.entries(restoredProfileFiles)) {
                  fs.writeFileSync(path.join(userDir, fk), buf);
                }
              }
              restoredUsers += 1;
            }

            // Restore ALL appDocuments (encrypted secrets, catalog metadata, namayeh, lyrics, stats, integrations, bot config)
            if (parsed.appDocuments && typeof parsed.appDocuments === 'object') {
              for (const [docId, docPayload] of Object.entries(parsed.appDocuments)) {
                const cleanId = String(docId || '').trim();
                if (!cleanId || !/^[A-Za-z0-9._-]+$/.test(cleanId)) continue;
                await this.store.saveAppDocument(cleanId, docPayload);
              }
            }

            // Restore full appConfig (preserving fmPassword bcrypt hash from encrypted snapshot)
            if (parsed.appConfig && typeof parsed.appConfig === 'object' && parsed.version && parsed.version >= 2) {
              const incomingCfg = { ...parsed.appConfig };
              let nextFmPassword = this.store.appConfig.fmPassword;
              if (typeof incomingCfg.fmPassword === 'string' && incomingCfg.fmPassword.trim()) {
                nextFmPassword = isBcryptHash(incomingCfg.fmPassword)
                  ? incomingCfg.fmPassword
                  : await hashFmPassword(incomingCfg.fmPassword);
              }
              delete incomingCfg.fmPassword;
              this.store.appConfig = {
                ...this.store.appConfig,
                ...incomingCfg,
                fmPassword: nextFmPassword,
              };
              await this.store.saveAppConfigAsync();
            }

            // Restore active sessions so users stay logged in after full server migration
            if (Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
              if (this.store.mongo) {
                try {
                  const dbName = process.env.MONGO_DB_NAME || 'montibox';
                  const db = this.store.getClient().db(dbName);
                  const coll = db.collection('sessions');
                  for (const s of parsed.sessions) {
                    const cleanId = String(s?.id || '').trim();
                    if (!cleanId || !s.data || typeof s.data !== 'object') continue;
                    await coll.replaceOne(
                      { _id: cleanId as any },
                      { _id: cleanId as any, ...s.data },
                      { upsert: true },
                    );
                  }
                } catch {
                  /* ignore if sessions collection unavailable */
                }
              } else {
                const sessDir = path.join(this.store.usersDir, 'sessions');
                fs.mkdirSync(sessDir, { recursive: true, mode: 0o700 });
                for (const s of parsed.sessions) {
                  const cleanId = String(s?.id || '').trim();
                  if (!cleanId || !/^[A-Za-z0-9._-]+$/.test(cleanId)) continue;
                  fs.writeFileSync(path.join(sessDir, `${cleanId}.json`), JSON.stringify(s.data, null, 2), { mode: 0o600 });
                }
              }
            }

            if (Array.isArray(parsed.notifications)) {
              this.store.notifications = parsed.notifications;
              await this.store.saveNotifications();
            }
          }
        }
      }

      // Apply Media restore (base first, then incremental deltas + deletions)
      let restoredMediaFiles = 0;
      if (opts.mode === 'full' || opts.mode === 'media') {
        this.setJobProgress({ phase: 'restoring_media', currentComponent: 'media', message: 'در حال بازیابی فایل‌های رسانه…' });
        fs.mkdirSync(targetRootMedia, { recursive: true });
        for (const step of extractedDirs) {
          const mediaDir = path.join(step.dir, 'media');
          if (fs.existsSync(mediaDir)) {
            const copyWalk = (srcDir: string, relBase: string) => {
              for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
                const srcFull = path.join(srcDir, entry.name);
                const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
                const destFull = path.resolve(targetRootMedia, rel);
                if (!destFull.startsWith(path.resolve(targetRootMedia) + path.sep)) continue;
                if (entry.isDirectory()) {
                  fs.mkdirSync(destFull, { recursive: true });
                  copyWalk(srcFull, rel);
                } else if (entry.isFile()) {
                  fs.mkdirSync(path.dirname(destFull), { recursive: true });
                  fs.copyFileSync(srcFull, destFull);
                  restoredMediaFiles += 1;
                  this.setJobProgress({ processedFiles: restoredMediaFiles });
                }
              }
            };
            copyWalk(mediaDir, '');
          }
          // Apply tracked deletions from incremental steps safely within targetRootMedia
          for (const delRel of step.manifest.deletedMediaPaths || []) {
            const target = path.resolve(targetRootMedia, delRel);
            if (target.startsWith(path.resolve(targetRootMedia) + path.sep) && fs.existsSync(target)) {
              fs.unlinkSync(target);
            }
          }
        }
      }

      // Apply Config restore (never overwrites environment secrets or fmPassword hash)
      if (opts.mode === 'full' || opts.mode === 'config') {
        this.setJobProgress({ phase: 'restoring_config', currentComponent: 'config', message: 'در حال بازیابی پیکربندی غیرمحرمانه…' });
        const cfgStep = [...extractedDirs]
          .reverse()
          .find((s) => fs.existsSync(path.join(s.dir, 'config', 'config-snapshot.json')));
        const cfgPath = cfgStep ? path.join(cfgStep.dir, 'config', 'config-snapshot.json') : '';
        if (cfgPath && fs.existsSync(cfgPath)) {
          const snap = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { appConfig?: Record<string, unknown> };
          if (snap?.appConfig && typeof snap.appConfig === 'object') {
            if (isIsolated) {
              fs.mkdirSync(targetRootUsers, { recursive: true });
              fs.writeFileSync(path.join(targetRootUsers, 'config-snapshot.restored.json'), JSON.stringify(snap, null, 2), { mode: 0o600 });
            } else {
              const incoming = { ...snap.appConfig };
              delete incoming.fmPasswordConfigured;
              delete incoming.fmPasswordHash;
              let nextFmPassword = this.store.appConfig.fmPassword;
              if (typeof incoming.fmPassword === 'string' && incoming.fmPassword.trim()) {
                nextFmPassword = isBcryptHash(incoming.fmPassword)
                  ? incoming.fmPassword
                  : await hashFmPassword(incoming.fmPassword);
              }
              delete incoming.fmPassword;
              this.store.appConfig = {
                ...this.store.appConfig,
                ...incoming,
                fmPassword: nextFmPassword,
              };
              await this.store.saveAppConfigAsync();
            }
          }
        }
      }

      record.lastRestoredAt = Date.now();
      if (!isIsolated) record.status = 'restored';
      this.saveRegistry();
      this.pushAudit(
        opts.actor,
        isIsolated ? 'backup.restore.isolated' : 'backup.restore',
        record.id,
        'success',
        `mode=${opts.mode}, chain=${orderedIds.length}, users=${restoredUsers}, media=${restoredMediaFiles}`,
      );
      return {
        success: true,
        backupId: record.id,
        mode: opts.mode,
        isolated: isIsolated,
        recoveryPointId,
        chainUsed: orderedIds,
        restoredUsers,
        restoredMediaFiles,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.pushAudit(opts.actor, 'backup.restore', record.id, 'failed', msg);
      throw err;
    } finally {
      this.activeJob = null;
      if (!isIsolated) {
        this.registry.maintenanceState = { active: false, reason: null, startedAt: null };
        this.saveRegistry();
      }
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }

  deleteBackup(backupId: string, actor: string): boolean {
    const idx = this.registry.backups.findIndex((b) => b.id === backupId);
    if (idx === -1) return false;
    // Prevent deleting a parent backup that active incremental backups depend on
    const dependents = this.registry.backups.filter((b) => b.parentBackupId === backupId);
    if (dependents.length > 0) {
      throw new Error(`این بکاپ پایهٔ ${dependents.length} بکاپ افزایشی است و تا زمان حذف آن‌ها قابل حذف نیست.`);
    }
    const [removed] = this.registry.backups.splice(idx, 1);
    const full = this.getBackupFilePath(removed);
    if (fs.existsSync(full)) fs.unlinkSync(full);
    const sidecar = path.join(this.manifestsDir, `${removed.id}.manifest.json`);
    if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
    this.saveRegistry();
    this.pushAudit(actor, 'backup.delete', backupId, 'success', removed.filename);
    return true;
  }

  deleteAllBackups(actor: string): { deletedCount: number; freedBytes: number } {
    if (this.activeJob) {
      throw new Error('یک عملیات بکاپ یا بازیابی در حال اجرا است؛ لطفاً پس از اتمام آن تلاش کنید.');
    }
    let deletedCount = 0;
    let freedBytes = 0;
    for (const row of this.registry.backups) {
      const full = this.getBackupFilePath(row);
      try {
        if (fs.existsSync(full)) {
          const st = fs.statSync(full);
          freedBytes += st.size || row.sizeBytes || 0;
          fs.unlinkSync(full);
        }
      } catch {
        /* continue removing remaining archives */
      }
      const sidecar = path.join(this.manifestsDir, `${row.id}.manifest.json`);
      try {
        if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
      } catch {
        /* non-critical */
      }
      deletedCount += 1;
    }
    this.registry.backups = [];
    this.saveRegistry();
    this.pushAudit(actor, 'backup.delete_all', 'all', 'success', `deleted=${deletedCount}, freedBytes=${freedBytes}`);
    return { deletedCount, freedBytes };
  }

  applyRetentionPolicy(actor = 'scheduler'): { expired: string[]; deleted: string[] } {
    const { retainCount, retainDays, autoDeleteExpired } = this.registry.policy;
    const now = Date.now();
    const cutoffMs = now - retainDays * 24 * 60 * 60 * 1000;
    const referencedParents = new Set(
      this.registry.backups.map((b) => b.parentBackupId).filter(Boolean) as string[],
    );
    const verifiedSorted = this.registry.backups
      .filter((b) => b.status === 'verified' || b.status === 'restored' || b.status === 'expired')
      .sort((a, b) => b.createdAt - a.createdAt);

    const expired: string[] = [];
    const deleted: string[] = [];

    verifiedSorted.forEach((row, index) => {
      const overCount = index >= retainCount;
      const overAge = row.createdAt < cutoffMs;
      if ((overCount || overAge) && !referencedParents.has(row.id)) {
        if (row.status !== 'expired') {
          row.status = 'expired';
          row.expiredAt = now;
          expired.push(row.id);
        }
        if (autoDeleteExpired) {
          const full = this.getBackupFilePath(row);
          if (fs.existsSync(full)) fs.unlinkSync(full);
          const sidecar = path.join(this.manifestsDir, `${row.id}.manifest.json`);
          if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
          deleted.push(row.id);
        }
      }
    });

    if (deleted.length > 0) {
      const delSet = new Set(deleted);
      this.registry.backups = this.registry.backups.filter((b) => !delSet.has(b.id));
    }
    if (expired.length > 0 || deleted.length > 0) {
      this.saveRegistry();
      this.pushAudit(actor, 'backup.retention', 'policy', 'success', `expired=${expired.length}, deleted=${deleted.length}`);
    }
    return { expired, deleted };
  }

  resolveDownloadPath(backupId: string): { path: string; filename: string } | null {
    if (!SAFE_BACKUP_ID_RE.test(backupId)) return null;
    const rec = this.registry.backups.find((b) => b.id === backupId);
    if (!rec) return null;
    const full = this.getBackupFilePath(rec);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
    return { path: full, filename: rec.filename };
  }

  startScheduler(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      const policy = this.registry.policy;
      if (!policy.scheduleEnabled || policy.cadence === 'off') return;
      if (this.activeJob) return;
      if (!getBackupEncryptionStatus().configured) return;
      const now = Date.now();
      if (policy.nextScheduledAt && now < policy.nextScheduledAt) return;
      this.registry.policy.lastScheduledRunAt = now;
      this.registry.policy.nextScheduledAt = computeNextScheduledAt(this.registry.policy, now);
      this.saveRegistry();
      void this.createBackup({
        kind: policy.defaultKind,
        reason: `scheduled:${policy.cadence}`,
        actor: 'scheduler',
      }).catch((err) => {
        console.error('[BackupPlatform] scheduled backup failed:', err);
      });
    }, 60_000);
    this.schedulerTimer.unref?.();
  }

  stopScheduler(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }
}
