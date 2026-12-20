import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export function getProjectRoot(): string {
  return projectRoot;
}

export const DEFAULT_MONGO_BACKUP_DIR = '/root/mongodb/backups';
export const AUTO_BACKUP_INTERVAL_MS = 3 * 60 * 60 * 1000;
const BACKUP_NAME_RE = /^mongodump-[A-Za-z0-9._-]+\.archive\.gz$/;

export type BackupManifest = {
  lastRunAt: number | null;
  lastSuccessAt: number | null;
  lastError: string | null;
  lastFilename: string | null;
  lastReason: string | null;
  autoIntervalHours: number;
};

type BackupMetaFile = BackupManifest;

function envFilePath(): string {
  return path.join(projectRoot, '.env');
}

export function getMongoBackupDir(): string {
  const raw = String(process.env.MONGO_BACKUP_DIR || DEFAULT_MONGO_BACKUP_DIR).trim();
  return path.resolve(raw);
}

export function readMongoUriFromEnv(envPath?: string): string {
  const file = envPath || envFilePath();
  if (!fs.existsSync(file)) return String(process.env.MONGO_URI || '').trim();
  const line = fs
    .readFileSync(file, 'utf-8')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('MONGO_URI='));
  if (!line) return String(process.env.MONGO_URI || '').trim();
  let val = line.slice('MONGO_URI='.length).trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1);
  }
  return val || String(process.env.MONGO_URI || '').trim();
}

function manifestPath(): string {
  return path.join(getMongoBackupDir(), 'backup-manifest.json');
}

function defaultManifest(): BackupMetaFile {
  return {
    lastRunAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastFilename: null,
    lastReason: null,
    autoIntervalHours: AUTO_BACKUP_INTERVAL_MS / (60 * 60 * 1000),
  };
}

export function readBackupManifest(): BackupMetaFile {
  try {
    const raw = fs.readFileSync(manifestPath(), 'utf-8');
    return { ...defaultManifest(), ...(JSON.parse(raw) as BackupMetaFile) };
  } catch {
    return defaultManifest();
  }
}

async function writeBackupManifest(patch: Partial<BackupMetaFile>): Promise<BackupMetaFile> {
  const dir = getMongoBackupDir();
  fs.mkdirSync(dir, { recursive: true });
  const next = { ...readBackupManifest(), ...patch };
  fs.writeFileSync(manifestPath(), JSON.stringify(next, null, 2));
  return next;
}

export async function mongorestoreAvailable(): Promise<boolean> {
  try {
    await execFileAsync('mongorestore', ['--version'], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export async function mongodumpAvailable(): Promise<boolean> {
  try {
    await execFileAsync('mongodump', ['--version'], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export function safeBackupFilename(name: string): string | null {
  const base = path.basename(String(name || '').trim());
  if (!BACKUP_NAME_RE.test(base)) return null;
  return base;
}

export type ListedBackup = {
  filename: string;
  sizeBytes: number;
  createdAt: number;
};

export function listMongoBackups(): ListedBackup[] {
  const dir = getMongoBackupDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .map((filename) => {
      if (!safeBackupFilename(filename)) return null;
      const full = path.join(dir, filename);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) return null;
        return { filename, sizeBytes: stat.size, createdAt: stat.mtimeMs };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b!.createdAt - a!.createdAt) as ListedBackup[];
}

function retainLimit(): number {
  const n = parseInt(String(process.env.MONGO_BACKUP_RETAIN || '56'), 10);
  return Number.isFinite(n) && n >= 5 ? n : 56;
}

export async function pruneOldMongoBackups(): Promise<number> {
  const keep = retainLimit();
  const items = listMongoBackups();
  let removed = 0;
  for (const item of items.slice(keep)) {
    try {
      fs.unlinkSync(path.join(getMongoBackupDir(), item.filename));
      removed += 1;
    } catch {
      /* ignore */
    }
  }
  return removed;
}

export async function runMongoBackup(reason: string): Promise<{ filename: string; sizeBytes: number }> {
  const uri = readMongoUriFromEnv();
  if (!uri) throw new Error('MONGO_URI تنظیم نشده است');

  const hasDump = await mongodumpAvailable();
  if (!hasDump) {
    throw new Error('mongodump یافت نشد — MongoDB Database Tools را نصب کنید');
  }

  const dir = getMongoBackupDir();
  fs.mkdirSync(dir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '-').slice(0, 19);
  const filename = `mongodump-${stamp}Z.archive.gz`;
  const archivePath = path.join(dir, filename);

  await writeBackupManifest({ lastRunAt: Date.now(), lastReason: reason, lastError: null });

  try {
    await execFileAsync(
      'mongodump',
      [`--uri=${uri}`, `--archive=${archivePath}`, '--gzip'],
      { timeout: 45 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 },
    );
    const sizeBytes = fs.statSync(archivePath).size;
    await pruneOldMongoBackups();
    await writeBackupManifest({
      lastSuccessAt: Date.now(),
      lastFilename: filename,
      lastError: null,
      lastReason: reason,
    });
    return { filename, sizeBytes };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    try {
      if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath);
    } catch {
      /* ignore */
    }
    await writeBackupManifest({ lastError: message });
    throw err;
  }
}

export async function restoreMongoBackup(
  archivePath: string,
  opts?: { dropExisting?: boolean },
): Promise<void> {
  const uri = readMongoUriFromEnv();
  if (!uri) throw new Error('MONGO_URI تنظیم نشده است');

  const hasRestore = await mongorestoreAvailable();
  if (!hasRestore) throw new Error('mongorestore یافت نشد');

  const args = [`--uri=${uri}`, `--gzip`, `--archive=${archivePath}`];
  if (opts?.dropExisting) args.push('--drop');

  await execFileAsync('mongorestore', args, {
    timeout: 60 * 60 * 1000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

export function resolveBackupFilePath(filename: string): string | null {
  const safe = safeBackupFilename(filename);
  if (!safe) return null;
  const full = path.join(getMongoBackupDir(), safe);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return full;
}

export function deleteMongoBackup(filename: string): boolean {
  const full = resolveBackupFilePath(filename);
  if (!full) return false;
  fs.unlinkSync(full);
  return true;
}

let schedulerStarted = false;
let backupInFlight = false;

export function startMongoBackupScheduler(onError?: (err: unknown) => void): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const tick = async () => {
    if (backupInFlight) return;
    if (!readMongoUriFromEnv()) return;
    backupInFlight = true;
    try {
      await runMongoBackup('scheduled');
    } catch (err) {
      onError?.(err);
      console.error('[mongo-backup:scheduled]', err);
    } finally {
      backupInFlight = false;
    }
  };

  const manifest = readBackupManifest();
  const due =
    !manifest.lastSuccessAt || Date.now() - manifest.lastSuccessAt >= AUTO_BACKUP_INTERVAL_MS;
  if (due) {
    setTimeout(() => {
      void tick();
    }, 30_000);
  }

  setInterval(() => {
    void tick();
  }, AUTO_BACKUP_INTERVAL_MS);
}
