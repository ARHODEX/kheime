import fs from 'fs';
import crypto from 'crypto';
import os from 'os';
import path from 'path';
import type { Db, MongoClient } from 'mongodb';
import { Binary, MongoClient as MongoClientCtor } from 'mongodb';
import {
  emptyLyricsFetchStats,
  type LyricsFetchLogDoc,
  type LyricsFetchStatsDoc,
} from '../services/lyricsFetcher';
import { mergeUserPreferences } from '../services/userPreferences';
import type { TelpatPolicyConfig } from '../services/telpatPolicy';
import { hashFmPassword, isBcryptHash } from '../utils/fmPassword';

export type AppConfigState = {
  fmPassword: string;
  referralCodes: string[];
  expiredReferralCodes: string[];
  /** When false, clients cannot browse public Telpat rooms (server sends empty public lists). */
  publicTelpatDiscoveryEnabled: boolean;
  /** Max concurrent open Telpat rooms (active + idle, not closed). */
  telpatMaxOpenRooms: number;
  /** Server-enforced Telpat feature switches, access modes, and operational policies. */
  telpatPolicy?: TelpatPolicyConfig;
};

export type UserRow = {
  id?: string;
  username: string;
  profile: Record<string, unknown>;
  playlists: unknown[];
  favorites: unknown[];
  favoritePlaylists: unknown[];
  listeningHistory: unknown[];
  listeningStats: { daily?: Record<string, number> };
  preferences?: { genres?: string[]; [key: string]: unknown };
  /** Cached "Picked for You" playlist for the current day (built from genre prefs). */
  pickedForYou?: { date: string; preferredGenres: string[]; playlist: unknown } | null;
  /** Weights from listening history. Updated as the user plays different tracks. */
  tasteProfile?: {
    updatedAt: number;
    historyCount: number;
    genres: Record<string, number>;
    artists: Record<string, number>;
    calculationVersion?: number;
    lastCalculatedAt?: number;
    confidence?: number;
    evidenceCount?: number;
    [key: string]: unknown;
  } | null;
  profileFiles?: Record<string, Buffer>;
  recentlyPlayed?: unknown[];
  /** Download manifest only. Audio files are not stored on the user row. */
  offlineLibrary?: unknown[];
  /** Optional per-user notification preferences & marketing opt-outs. */
  notificationPreferences?: Record<string, unknown>;
  /** Optional per-user in-app notification read/dismissed state. */
  notificationState?: { readIds?: string[]; dismissedIds?: string[]; readAllBefore?: number };
  /** Bounded ring of processed listening event IDs for deduplication. */
  recentListeningEventIds?: string[];
  lastListeningEventAt?: number;
};

const defaultAppConfig = (): AppConfigState => ({
  fmPassword: process.env.DELETE_PASSWORD || '8888',
  referralCodes: ['Monty'],
  expiredReferralCodes: [],
  publicTelpatDiscoveryEnabled: true,
  telpatMaxOpenRooms: 10,
});

export type DistributedLeaseRecord = {
  ownerId: string;
  acquiredAt: number;
  heartbeatAt: number;
  expiresAt: number;
  meta?: Record<string, unknown>;
};

function isProcessAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code;
    return code === 'EPERM';
  }
}

/**
 * Single persistence layer for Khime user data and shared app blobs.
 * When MONGO_URI is set, all reads/writes go to MongoDB (no per-user JSON under users/).
 * Without MONGO_URI, the same methods use the legacy users/ directory layout.
 */
export class MontiboxDataStore {
  mongo: boolean;
  readonly usersDir: string;
  readonly activityLogPath: string;
  readonly configPath: string;
  readonly notificationsPath: string;
  readonly musicIndexCachePath: string;

  appConfig: AppConfigState = defaultAppConfig();
  notifications: any[] = [];

  private client: MongoClient | null = null;
  private db: Db | null = null;
  private readonly hostId = os.hostname();
  private inProcessDocQueues = new Map<string, Promise<unknown>>();

  constructor(private readonly root: string) {
    this.usersDir = path.join(root, 'users');
    this.activityLogPath = path.join(this.usersDir, 'activity.json');
    this.configPath = path.join(this.usersDir, 'config.json');
    this.notificationsPath = path.join(this.usersDir, 'notifications.json');
    this.musicIndexCachePath = path.join(this.usersDir, 'music_index_cache.json');
    this.mongo = Boolean(process.env.MONGO_URI?.trim());
  }

  /** Returns the live MongoClient; throws if not yet initialized. */
  getClient(): MongoClient {
    if (!this.client) throw new Error('MongoClient not initialized');
    return this.client;
  }

  /** Connects to MongoDB (or loads flat-file bootstrap) and seeds default config/notifications. */
  async init(): Promise<void> {
    if (!this.mongo) {
      this.loadFilesBootstrap();
      return;
    }
    const uri = process.env.MONGO_URI!.trim();
    const isPlaceholderUri = /^mongodb(\+srv)?:\/\/USER:PASS@/i.test(uri);
    if (isPlaceholderUri) {
      console.warn('[Data] Placeholder MONGO_URI detected — falling back to filesystem store');
      this.mongo = false;
      this.loadFilesBootstrap();
      return;
    }

    try {
      if (/^mongodb\+srv:\/\//i.test(uri) || /authMechanism=MONGODB-OIDC/i.test(uri)) {
        console.warn(
          '[security][MongoDB] mongodb+srv or MONGODB-OIDC detected while using mongodb 6.x; verify driver >= 7.9.0 in staging (GHSA-qmhq-mh7j-xr7c / GHSA-c5cf-gf4q-92vj).',
        );
      }
      const dbName = process.env.MONGO_DB_NAME || 'montibox';
      this.client = new MongoClientCtor(uri, {
        maxPoolSize: 20,
        serverSelectionTimeoutMS: 3000,
        connectTimeoutMS: 3000,
      });
      await this.client.connect();
      this.db = this.client.db(dbName);
      await this.db.collection('users').createIndex({ username: 1 }, { unique: true }).catch(() => {});
      await this.db.collection('users').createIndex({ id: 1 }).catch(() => {});
      await this.db.collection('users').createIndex({ 'profile.phone': 1 }).catch(() => {});
      await this.db.collection('users').createIndex({ email: 1 }).catch(() => {});
      await this.db.collection('app_documents').createIndex({ type: 1, ownerId: 1 }).catch(() => {});
      await this.db.collection('activity_events').createIndex({ userId: 1, timestamp: 1 }).catch(() => {});

      const cfg = await this.db.collection('app_documents').findOne({ _id: 'config' as any });
      if (cfg && typeof cfg.payload === 'object' && cfg.payload) {
        this.appConfig = { ...defaultAppConfig(), ...(cfg.payload as AppConfigState) };
      } else {
        this.appConfig = defaultAppConfig();
        await this.persistAppDocument('config', this.appConfig);
      }

      const notif = await this.db.collection('app_documents').findOne({ _id: 'notifications' as any });
      if (notif && Array.isArray(notif.payload)) {
        this.notifications = notif.payload;
      } else {
        this.notifications = [];
        await this.persistAppDocument('notifications', this.notifications);
      }
    } catch (err) {
      if (process.env.NODE_ENV === 'production') throw err;
      console.warn('[Data] MongoDB unreachable in dev — falling back to filesystem store:', (err as Error)?.message || err);
      try {
        await this.client?.close();
      } catch {
        /* ignore */
      }
      this.client = null;
      this.db = null;
      this.mongo = false;
      this.loadFilesBootstrap();
    }
  }

  private loadFilesBootstrap(): void {
    if (fs.existsSync(this.configPath)) {
      try {
        const saved = JSON.parse(fs.readFileSync(this.configPath, 'utf-8'));
        this.appConfig = { ...defaultAppConfig(), ...saved };
      } catch {
        this.appConfig = defaultAppConfig();
      }
    } else {
      fs.mkdirSync(this.usersDir, { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.appConfig, null, 2));
    }

    if (fs.existsSync(this.notificationsPath)) {
      try {
        this.notifications = JSON.parse(fs.readFileSync(this.notificationsPath, 'utf-8'));
      } catch {
        this.notifications = [];
      }
    }

    this.cleanupOrphanedTempFiles();
  }

  private resolveSafeAppDocPath(id: string): string {
    const clean = String(id || '').trim();
    if (!clean || clean === '.' || clean === '..' || /[/\\]/.test(clean)) {
      throw new Error(`Invalid app document id: ${id}`);
    }
    const base = path.resolve(this.usersDir);
    const full = path.resolve(base, `${clean}.json`);
    if (!full.startsWith(base + path.sep)) {
      throw new Error(`Path traversal rejected for app document: ${id}`);
    }
    return full;
  }

  /** Removes abandoned atomic-write .tmp files under users/ without touching live JSON documents. */
  cleanupOrphanedTempFiles(maxAgeMs = 5 * 60 * 1000): number {
    let removed = 0;
    try {
      if (!fs.existsSync(this.usersDir)) return 0;
      const now = Date.now();
      for (const ent of fs.readdirSync(this.usersDir, { withFileTypes: true })) {
        if (!ent.isFile() || !ent.name.endsWith('.tmp')) continue;
        const full = path.join(this.usersDir, ent.name);
        try {
          const st = fs.statSync(full);
          if (maxAgeMs <= 0 || now - st.mtimeMs >= maxAgeMs) {
            fs.unlinkSync(full);
            removed += 1;
          }
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
    return removed;
  }

  /**
   * Crash-safe atomic file write:
   * - Preserves existing file permissions
   * - Writes to a same-directory temp file, flushes with fsyncSync, and atomically renames
   * - Never leaves partial target content or lingering .tmp files if any step fails
   */
  private writeFileAtomicSync(targetPath: string, content: string): void {
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true });

    let targetMode = 0o644;
    try {
      if (fs.existsSync(targetPath)) {
        targetMode = fs.statSync(targetPath).mode & 0o777;
      }
    } catch {
      targetMode = 0o644;
    }

    const tmpPath = `${targetPath}.pid-${process.pid}.${crypto.randomUUID()}.tmp`;
    const buf = Buffer.from(content, 'utf8');
    let fd: number | null = null;
    try {
      fd = fs.openSync(
        tmpPath,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL,
        targetMode,
      );
      let written = 0;
      while (written < buf.length) {
        written += fs.writeSync(fd, buf, written, buf.length - written, written);
      }
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = null;
      try {
        fs.chmodSync(tmpPath, targetMode);
      } catch {
        /* best effort on non-POSIX filesystems */
      }
      fs.renameSync(tmpPath, targetPath);
      try {
        const dirFd = fs.openSync(dir, fs.constants.O_RDONLY);
        try {
          fs.fsyncSync(dirFd);
        } finally {
          fs.closeSync(dirFd);
        }
      } catch {
        /* directory fsync may not be supported on all filesystems */
      }
    } catch (err) {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          /* ignore */
        }
      }
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        /* ignore */
      }
      throw err;
    }
  }

  private async enqueueInProcess<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.inProcessDocQueues.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const sentinel = run.then(
      () => undefined,
      () => undefined,
    );
    this.inProcessDocQueues.set(key, sentinel);
    try {
      return await run;
    } finally {
      if (this.inProcessDocQueues.get(key) === sentinel) {
        this.inProcessDocQueues.delete(key);
      }
    }
  }

  /**
   * OS-level exclusive lock file (`O_CREAT | O_EXCL`) protecting cross-process read-modify-write
   * in filesystem persistence mode, with PID liveness & TTL stale-lock reclamation.
   */
  async withFileLock<T>(
    lockName: string,
    opts: { ttlMs?: number; waitTimeoutMs?: number },
    fn: () => Promise<T>,
  ): Promise<T> {
    const safeName = String(lockName || 'lock').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96);
    const locksDir = path.join(this.usersDir, '.locks');
    fs.mkdirSync(locksDir, { recursive: true });
    const lockPath = path.join(locksDir, `${safeName}.lock`);
    const ttlMs = Math.max(1000, opts.ttlMs ?? 15_000);
    const waitTimeoutMs = Math.max(500, opts.waitTimeoutMs ?? 20_000);
    const ownerId = `${process.pid}:${crypto.randomUUID()}`;
    const deadline = Date.now() + waitTimeoutMs;

    let acquired = false;
    while (!acquired) {
      const now = Date.now();
      try {
        const fd = fs.openSync(
          lockPath,
          fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY,
          0o644,
        );
        try {
          const payload = JSON.stringify({
            ownerId,
            pid: process.pid,
            host: this.hostId,
            acquiredAt: now,
            expiresAt: now + ttlMs,
          });
          fs.writeSync(fd, payload, 0, 'utf8');
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
        acquired = true;
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code !== 'EEXIST') throw err;

        // Check whether existing lock is expired or belongs to a dead local process
        try {
          const st = fs.statSync(lockPath);
          const raw = fs.readFileSync(lockPath, 'utf8').trim();
          let reclaim = false;
          if (!raw) {
            if (now - st.mtimeMs > 1500) reclaim = true;
          } else {
            try {
              const info = JSON.parse(raw) as { pid?: number; host?: string; expiresAt?: number };
              const expired = typeof info.expiresAt === 'number' && info.expiresAt <= now;
              const deadLocalPid =
                info.host === this.hostId &&
                typeof info.pid === 'number' &&
                info.pid !== process.pid &&
                !isProcessAlive(info.pid);
              if (expired || deadLocalPid) reclaim = true;
            } catch {
              if (now - st.mtimeMs > 1500) reclaim = true;
            }
          }
          if (reclaim) {
            try {
              fs.unlinkSync(lockPath);
            } catch {
              /* another waiter may have unlinked */
            }
            continue;
          }
        } catch {
          /* lock disappeared before statSync -> retry immediately */
          continue;
        }

        if (Date.now() >= deadline) {
          throw new Error(`Timed out waiting for file lock "${safeName}"`);
        }
        await new Promise((r) => setTimeout(r, 12 + Math.floor(Math.random() * 20)));
      }
    }

    try {
      return await fn();
    } finally {
      try {
        const raw = fs.readFileSync(lockPath, 'utf8').trim();
        const info = JSON.parse(raw) as { ownerId?: string };
        if (info.ownerId === ownerId) {
          fs.unlinkSync(lockPath);
        }
      } catch {
        /* ignore if already reclaimed after expiry */
      }
    }
  }

  /** Closes the MongoDB connection if open. */
  async shutdown(): Promise<void> {
    if (this.client) await this.client.close();
    this.client = null;
    this.db = null;
  }

  /** Persists appConfig to MongoDB or the flat-file config.json. */
  saveAppConfig(): void {
    if (this.mongo) {
      void this.persistAppDocument('config', this.appConfig);
      return;
    }
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(this.appConfig, null, 2));
  }

  /** Async variant that awaits MongoDB persistence when active. */
  async saveAppConfigAsync(): Promise<void> {
    if (this.mongo) {
      await this.persistAppDocument('config', this.appConfig);
      return;
    }
    fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(this.appConfig, null, 2));
  }

  /** Migrates a legacy plaintext appConfig.fmPassword to a bcrypt hash safely. */
  async ensureFmPasswordHashed(): Promise<boolean> {
    const raw = typeof this.appConfig.fmPassword === 'string' ? this.appConfig.fmPassword : '';
    if (!raw || isBcryptHash(raw)) return false;
    this.appConfig.fmPassword = await hashFmPassword(raw);
    await this.saveAppConfigAsync();
    return true;
  }

  /** Persists the in-memory notifications array to MongoDB or flat-file. */
  async saveNotifications(): Promise<void> {
    if (this.mongo) {
      await this.persistAppDocument('notifications', this.notifications);
      return;
    }
    fs.writeFileSync(this.notificationsPath, JSON.stringify(this.notifications, null, 2));
  }

  private async persistAppDocument(_id: string, payload: unknown): Promise<void> {
    if (!this.db) return;
    await this.db.collection('app_documents').updateOne(
      { _id: _id as any },
      { $set: { _id, payload, updatedAt: new Date() }, $inc: { _rev: 1 } },
      { upsert: true },
    );
  }

  /** Appends one activity-log entry to MongoDB activity_events or the flat-file activity.json. */
  async appendActivity(log: Record<string, unknown>): Promise<void> {
    if (this.mongo) {
      if (!this.db) return;
      await this.db.collection('activity_events').insertOne({ ...log, _at: new Date() });
      return;
    }
    fs.mkdirSync(this.usersDir, { recursive: true });
    fs.appendFileSync(this.activityLogPath, JSON.stringify(log) + '\n');
  }

  /** Returns the most recent activity-log entries (newest first) up to the given limit. */
  async readActivityLogs(limit: number): Promise<any[]> {
    if (this.mongo) {
      const rows = await this.db!
        .collection('activity_events')
        .find({})
        .sort({ _at: -1, timestamp: -1 })
        .limit(limit)
        .toArray();
      return rows.map((r) => {
        const { _id, _at, ...rest } = r;
        return rest;
      });
    }
    if (!fs.existsSync(this.activityLogPath)) return [];
    const content = fs.readFileSync(this.activityLogPath, 'utf-8');
    const lines = content.trim().split('\n').filter((l) => l.trim());
    const logs = lines
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean) as any[];
    return logs.reverse().slice(0, limit);
  }

  /**
   * Generic app-document getter/setter used by the upload tracker and other
   * lightweight global blobs. In Mongo mode the document is stored in the
   * `app_documents` collection; otherwise it falls back to a JSON file under
   * `users/<id>.json`. Returns `null` when the document does not exist yet.
   */
  async loadAppDocument<T = unknown>(id: string): Promise<T | null> {
    if (this.mongo) {
      const doc = await this.db!.collection('app_documents').findOne({ _id: id as any });
      return (doc?.payload as T) || null;
    }
    const p = this.resolveSafeAppDocPath(id);
    if (!fs.existsSync(p)) return null;
    try {
      return JSON.parse(fs.readFileSync(p, 'utf-8')) as T;
    } catch {
      return null;
    }
  }

  /**
   * Writes (upserts) an app-document blob identified by id.
   * - MongoDB: increments monotonic `_rev` atomically so concurrent CAS writers detect changes.
   * - Filesystem: writes via temp file + fsync + permission-preserving atomic rename (under file lock).
   */
  async saveAppDocument(id: string, payload: unknown): Promise<void> {
    const serialized = JSON.stringify(payload, null, 2);
    if (serialized === undefined) {
      throw new Error(`Cannot serialize app document "${id}"`);
    }
    if (this.mongo) {
      await this.db!.collection('app_documents').updateOne(
        { _id: id as any },
        { $set: { _id: id, payload, updatedAt: new Date() }, $inc: { _rev: 1 } },
        { upsert: true },
      );
      return;
    }
    const p = this.resolveSafeAppDocPath(id);
    await this.enqueueInProcess(`doc:${id}`, () =>
      this.withFileLock(`appdoc_${id}`, { ttlMs: 15_000, waitTimeoutMs: 20_000 }, async () => {
        this.writeFileAtomicSync(p, serialized);
      }),
    );
  }

  /**
   * Atomic read-modify-write for an app document:
   * - MongoDB: optimistic Compare-And-Swap (`_rev` conditional `findOneAndUpdate`) with bounded retries.
   * - Filesystem: cross-process OS exclusive lock (`O_CREAT | O_EXCL`) + atomic temp/fsync/rename.
   * Re-runs `mutator` cleanly against fresh state on contention; never silently drops concurrent writes.
   */
  async mutateAppDocument<T = unknown, R = void>(
    id: string,
    mutator: (current: T | null) => Promise<{ next: T; result: R; write?: boolean }> | { next: T; result: R; write?: boolean },
    opts?: { maxRetries?: number },
  ): Promise<R> {
    return this.enqueueInProcess(`doc:${id}`, async () => {
      if (this.mongo) {
        const coll = this.db!.collection('app_documents');
        const maxRetries = Math.max(4, Math.min(80, opts?.maxRetries ?? 32));
        for (let attempt = 0; attempt < maxRetries; attempt++) {
          const raw = await coll.findOne({ _id: id as any });
          const rawRev = raw && typeof raw === 'object' ? (raw as Record<string, unknown>)._rev : undefined;
          const expectedRev = typeof rawRev === 'number' && Number.isFinite(rawRev) ? rawRev : 0;
          const currentPayload = raw ? ((raw.payload as T) ?? null) : null;
          const out = await mutator(currentPayload);
          if (out.write === false) return out.result;

          const serializedCheck = JSON.stringify(out.next);
          if (serializedCheck === undefined) {
            throw new Error(`Cannot serialize mutated app document "${id}"`);
          }

          const filter =
            expectedRev === 0
              ? { _id: id as any, $or: [{ _rev: 0 }, { _rev: { $exists: false } }] }
              : { _id: id as any, _rev: expectedRev };
          try {
            const res = await coll.findOneAndUpdate(
              filter,
              {
                $set: {
                  payload: out.next,
                  _rev: expectedRev + 1,
                  updatedAt: new Date(),
                },
                $setOnInsert: { _id: id as any },
              },
              {
                upsert: expectedRev === 0,
                returnDocument: 'after',
              },
            );
            if (res) {
              return out.result;
            }
          } catch (err: unknown) {
            const code = (err as { code?: number })?.code;
            if (code !== 11000) throw err;
          }
          const delayMs = 5 + Math.min(90, attempt * 6) + Math.floor(Math.random() * 15);
          await new Promise((r) => setTimeout(r, delayMs));
        }
        throw new Error(`APP_DOC_CAS_CONFLICT: Exhausted retries mutating "${id}"`);
      }

      const p = this.resolveSafeAppDocPath(id);
      return this.withFileLock(`appdoc_${id}`, { ttlMs: 15_000, waitTimeoutMs: 25_000 }, async () => {
        let current: T | null = null;
        if (fs.existsSync(p)) {
          try {
            current = JSON.parse(fs.readFileSync(p, 'utf-8')) as T;
          } catch {
            current = null;
          }
        }
        const out = await mutator(current);
        if (out.write === false) return out.result;
        const serialized = JSON.stringify(out.next, null, 2);
        if (serialized === undefined) {
          throw new Error(`Cannot serialize mutated app document "${id}"`);
        }
        this.writeFileAtomicSync(p, serialized);
        return out.result;
      });
    });
  }

  /**
   * Acquires a cross-process distributed lease with TTL & unique ownerId.
   * Only succeeds if no unexpired lease is held by another owner.
   */
  async acquireDistributedLease(
    leaseKey: string,
    ownerId: string,
    ttlMs: number,
    meta?: Record<string, unknown>,
  ): Promise<{ acquired: boolean; holder: DistributedLeaseRecord | null }> {
    const safeTtl = Math.max(500, Math.round(ttlMs));
    const docId = `lease_${leaseKey}`;
    if (this.mongo) {
      const coll = this.db!.collection('app_documents');
      const now = Date.now();
      const lease: DistributedLeaseRecord = {
        ownerId,
        acquiredAt: now,
        heartbeatAt: now,
        expiresAt: now + safeTtl,
        ...(meta ? { meta } : {}),
      };
      try {
        const res = await coll.findOneAndUpdate(
          {
            _id: docId as any,
            $or: [
              { 'payload.expiresAt': { $lte: now } },
              { 'payload.expiresAt': { $exists: false } },
              { 'payload.ownerId': ownerId },
            ],
          },
          {
            $set: { _id: docId, payload: lease, updatedAt: new Date() },
            $inc: { _rev: 1 },
          },
          { upsert: true, returnDocument: 'after' },
        );
        if (res && (res.payload as DistributedLeaseRecord | undefined)?.ownerId === ownerId) {
          return { acquired: true, holder: lease };
        }
      } catch (err: unknown) {
        const code = (err as { code?: number })?.code;
        if (code !== 11000) throw err;
      }
      const existing = await coll.findOne({ _id: docId as any });
      const holder = (existing?.payload as DistributedLeaseRecord | undefined) || null;
      return { acquired: false, holder };
    }

    return this.mutateAppDocument<DistributedLeaseRecord, { acquired: boolean; holder: DistributedLeaseRecord | null }>(
      docId,
      (existing) => {
        const now = Date.now();
        if (existing && existing.ownerId !== ownerId && existing.expiresAt > now) {
          return {
            next: existing,
            result: { acquired: false, holder: existing },
            write: false,
          };
        }
        const lease: DistributedLeaseRecord = {
          ownerId,
          acquiredAt: existing && existing.ownerId === ownerId ? existing.acquiredAt : now,
          heartbeatAt: now,
          expiresAt: now + safeTtl,
          ...(meta ? { meta } : {}),
        };
        return {
          next: lease,
          result: { acquired: true, holder: lease },
          write: true,
        };
      },
    );
  }

  /** Renews an active lease ONLY if still owned by `ownerId` and unexpired. */
  async renewDistributedLease(leaseKey: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const safeTtl = Math.max(500, Math.round(ttlMs));
    const docId = `lease_${leaseKey}`;
    if (this.mongo) {
      const coll = this.db!.collection('app_documents');
      const now = Date.now();
      const res = await coll.findOneAndUpdate(
        {
          _id: docId as any,
          'payload.ownerId': ownerId,
          'payload.expiresAt': { $gt: now },
        },
        {
          $set: {
            'payload.heartbeatAt': now,
            'payload.expiresAt': now + safeTtl,
            updatedAt: new Date(),
          },
          $inc: { _rev: 1 },
        },
        { returnDocument: 'after' },
      );
      return Boolean(res);
    }

    return this.mutateAppDocument<DistributedLeaseRecord, boolean>(docId, (existing) => {
      const now = Date.now();
      if (!existing || existing.ownerId !== ownerId || existing.expiresAt <= now) {
        return { next: existing as DistributedLeaseRecord, result: false, write: false };
      }
      return {
        next: { ...existing, heartbeatAt: now, expiresAt: now + safeTtl },
        result: true,
        write: true,
      };
    });
  }

  /** Releases a lease ONLY if still owned by `ownerId` (never revokes another process's newer lease). */
  async releaseDistributedLease(leaseKey: string, ownerId: string): Promise<boolean> {
    const docId = `lease_${leaseKey}`;
    if (this.mongo) {
      const coll = this.db!.collection('app_documents');
      const res = await coll.deleteOne({ _id: docId as any, 'payload.ownerId': ownerId });
      return res.deletedCount > 0;
    }

    return this.enqueueInProcess(`doc:${docId}`, async () => {
      const p = this.resolveSafeAppDocPath(docId);
      return this.withFileLock(`appdoc_${docId}`, { ttlMs: 15_000, waitTimeoutMs: 10_000 }, async () => {
        if (!fs.existsSync(p)) return false;
        try {
          const existing = JSON.parse(fs.readFileSync(p, 'utf8')) as DistributedLeaseRecord;
          if (!existing || existing.ownerId !== ownerId) return false;
          fs.unlinkSync(p);
          return true;
        } catch {
          return false;
        }
      });
    });
  }

  /** Returns the current active lease or null if missing/expired. */
  async readDistributedLease(leaseKey: string): Promise<DistributedLeaseRecord | null> {
    const doc = await this.loadAppDocument<DistributedLeaseRecord>(`lease_${leaseKey}`);
    if (!doc || typeof doc.expiresAt !== 'number' || doc.expiresAt <= Date.now()) {
      return null;
    }
    return doc;
  }

  /** Loads the music index cache document; returns fallback if missing or unreadable. */
  async loadMusicIndexCache<T>(fallback: T): Promise<T> {
    if (this.mongo) {
      const doc = await this.db!.collection('app_documents').findOne({ _id: 'music_index_cache' as any });
      if (doc?.payload) return doc.payload as T;
      return fallback;
    }
    try {
      if (!fs.existsSync(this.musicIndexCachePath)) return fallback;
      const raw = fs.readFileSync(this.musicIndexCachePath, 'utf-8').trim();
      if (!raw) return fallback;
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  /** Atomically writes the music index cache (temp-file rename to avoid partial reads). */
  saveMusicIndexCache(payload: unknown): void {
    if (this.mongo) {
      void this.persistAppDocument('music_index_cache', payload);
      return;
    }
    fs.mkdirSync(path.dirname(this.musicIndexCachePath), { recursive: true });
    const tmp = `${this.musicIndexCachePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload));
    fs.renameSync(tmp, this.musicIndexCachePath);
  }

  /** Lists user directory names from the flat-file store (throws if MongoDB mode). */
  listUserFolderNames(): string[] {
    if (this.mongo) throw new Error('Use listUsernames() with Mongo');
    const internal = new Set(['temp', 'sessions']);
    return fs
      .readdirSync(this.usersDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !internal.has(d.name) && fs.existsSync(path.join(this.usersDir, d.name, 'profile.json')))
      .map((d) => d.name);
  }

  /** Returns all registered usernames (MongoDB or flat-file), deduped and sorted. */
  async listUsernames(): Promise<string[]> {
    if (this.mongo) {
      const rows = await this.db!
        .collection('users')
        .find({}, { projection: { username: 1, profile: 1, _id: 0 } })
        .toArray();
      const out = new Set<string>();
      for (const n of rows as { username?: string; profile?: { username?: string } }[]) {
        const u = (typeof n.username === 'string' && n.username.trim()) ? n.username.trim()
          : (typeof n.profile?.username === 'string' && n.profile.username.trim()) ? n.profile.username.trim()
          : '';
        if (u) out.add(u);
      }
      return [...out].sort();
    }
    return this.listUserFolderNames();
  }

  /** Loads a user's full row (profile, playlists, history, etc.) or null if not found. */
  async getUserRow(username: string): Promise<UserRow | null> {
    if (this.mongo) {
      let doc = await this.db!.collection('users').findOne({ username });
      if (!doc) {
        doc = await this.db!.collection('users').findOne({ 'profile.username': username } as Record<string, unknown>);
      }
      if (!doc) return null;
      const { _id, migratedAt, ...row } = doc as any;
      const out = row as UserRow;
      if (!out.username && typeof (out.profile as { username?: string })?.username === 'string') {
        out.username = (out.profile as { username: string }).username;
      }
      if (out.profileFiles && typeof out.profileFiles === 'object') {
        for (const k of Object.keys(out.profileFiles)) {
          const v = (out.profileFiles as any)[k];
          if (Buffer.isBuffer(v)) continue;
          if (v instanceof Binary) {
            (out.profileFiles as any)[k] = Buffer.from(v.buffer);
          }
        }
      }
      out.preferences = mergeUserPreferences(out);
      return out;
    }
    const userPath = path.join(this.usersDir, username);
    if (!fs.existsSync(path.join(userPath, 'profile.json'))) return null;
    const readJson = <T,>(fp: string, fb: T): T => {
      try {
        if (!fs.existsSync(fp)) return fb;
        const raw = fs.readFileSync(fp, 'utf-8').trim();
        if (!raw) return fb;
        return JSON.parse(raw);
      } catch {
        return fb;
      }
    };
    const profile = readJson<Record<string, unknown>>(path.join(userPath, 'profile.json'), {});
    const id = readJson<string | undefined>(path.join(userPath, 'id.json'), undefined);
    const pickedForYou = readJson(path.join(userPath, 'picked_for_you.json'), null) as UserRow['pickedForYou'];
    const row: UserRow = {
      id,
      username,
      profile,
      playlists: readJson(path.join(userPath, 'playlists.json'), []),
      favorites: readJson(path.join(userPath, 'favorites.json'), []),
      favoritePlaylists: readJson(path.join(userPath, 'favorite_playlists.json'), []),
      listeningHistory: readJson(path.join(userPath, 'listening_history.json'), []),
      listeningStats: readJson(path.join(userPath, 'listening_stats.json'), { daily: {} }),
      preferences: readJson(path.join(userPath, 'preferences.json'), {}),
      pickedForYou,
      tasteProfile: readJson(path.join(userPath, 'taste_profile.json'), null),
      profileFiles: {},
      recentlyPlayed: readJson(path.join(userPath, 'recently_played.json'), []),
      offlineLibrary: readJson(path.join(userPath, 'offline_library.json'), []),
      notificationPreferences: readJson<Record<string, unknown> | undefined>(path.join(userPath, 'notification_preferences.json'), undefined),
      notificationState: readJson<UserRow['notificationState']>(path.join(userPath, 'notification_state.json'), undefined),
      recentListeningEventIds: readJson<string[]>(path.join(userPath, 'recent_listening_event_ids.json'), []),
      lastListeningEventAt: readJson<number | undefined>(path.join(userPath, 'last_listening_event_at.json'), undefined),
    };
    row.preferences = mergeUserPreferences(row);
    // Backward compatibility: generate id if missing when loaded from file
    if (!row.id) row.id = crypto.randomUUID();
    return row;
  }

  /** Looks up a user by their UUID id field; slower than getUserRow in file mode. */
  async getUserRowById(id: string): Promise<UserRow | null> {
    if (this.mongo) {
      const doc = await this.db!.collection('users').findOne({ id });
      if (!doc) return null;
      return this.getUserRow(doc.username as string);
    }
    // File mode fallback
    const usernames = await this.listUsernames();
    for (const un of usernames) {
      const row = await this.getUserRow(un);
      if (row && row.id === id) return row;
    }
    return null;
  }

  /** Persists all fields of a user row (upsert by username in both MongoDB and flat-file mode). */
  async saveUserRow(row: UserRow): Promise<void> {
    const effectiveUsername =
      (typeof row.username === 'string' && row.username.trim()) ? row.username.trim()
        : (typeof (row.profile as { username?: string })?.username === 'string' && (row.profile as { username: string }).username.trim())
          ? (row.profile as { username: string }).username.trim()
          : '';
    if (!effectiveUsername) {
      console.error('[KhimeDataStore] saveUserRow: missing username on row');
      return;
    }
    row.username = effectiveUsername;
    if (!row.id) row.id = crypto.randomUUID();

    if (this.mongo) {
      const updatePayload: Record<string, any> = {};
      if (row.id !== undefined) updatePayload.id = row.id;
      if (row.profile !== undefined) updatePayload.profile = row.profile;
      if (row.playlists !== undefined) updatePayload.playlists = row.playlists;
      if (row.favorites !== undefined) updatePayload.favorites = row.favorites;
      if (row.favoritePlaylists !== undefined) updatePayload.favoritePlaylists = row.favoritePlaylists;
      if (row.listeningHistory !== undefined) updatePayload.listeningHistory = row.listeningHistory;
      if (row.listeningStats !== undefined) updatePayload.listeningStats = row.listeningStats;
      if (row.preferences !== undefined) updatePayload.preferences = row.preferences;
      if (row.pickedForYou !== undefined) updatePayload.pickedForYou = row.pickedForYou;
      if (row.tasteProfile !== undefined) updatePayload.tasteProfile = row.tasteProfile;
      if (row.profileFiles !== undefined) updatePayload.profileFiles = row.profileFiles;
      if (row.recentlyPlayed !== undefined) updatePayload.recentlyPlayed = row.recentlyPlayed;
      if (row.offlineLibrary !== undefined) updatePayload.offlineLibrary = row.offlineLibrary;
      if (row.notificationPreferences !== undefined) updatePayload.notificationPreferences = row.notificationPreferences;
      if (row.notificationState !== undefined) updatePayload.notificationState = row.notificationState;
      if (row.recentListeningEventIds !== undefined) updatePayload.recentListeningEventIds = row.recentListeningEventIds;
      if (row.lastListeningEventAt !== undefined) updatePayload.lastListeningEventAt = row.lastListeningEventAt;

      await this.db!.collection('users').updateOne(
        { username: row.username },
        { $set: updatePayload },
        { upsert: true }
      );
      return;
    }
    const userPath = path.join(this.usersDir, row.username);
    fs.mkdirSync(userPath, { recursive: true });
    if (row.id) fs.writeFileSync(path.join(userPath, 'id.json'), JSON.stringify(row.id));
    fs.writeFileSync(path.join(userPath, 'profile.json'), JSON.stringify(row.profile, null, 2));
    fs.writeFileSync(path.join(userPath, 'playlists.json'), JSON.stringify(row.playlists, null, 2));
    fs.writeFileSync(path.join(userPath, 'favorites.json'), JSON.stringify(row.favorites, null, 2));
    fs.writeFileSync(path.join(userPath, 'favorite_playlists.json'), JSON.stringify(row.favoritePlaylists || [], null, 2));
    fs.writeFileSync(path.join(userPath, 'listening_history.json'), JSON.stringify(row.listeningHistory, null, 2));
    fs.writeFileSync(path.join(userPath, 'listening_stats.json'), JSON.stringify(row.listeningStats, null, 2));
    fs.writeFileSync(
      path.join(userPath, 'preferences.json'),
      JSON.stringify(mergeUserPreferences(row), null, 2),
    );
    fs.writeFileSync(
      path.join(userPath, 'picked_for_you.json'),
      JSON.stringify(row.pickedForYou ?? null, null, 2),
    );
    fs.writeFileSync(
      path.join(userPath, 'taste_profile.json'),
      JSON.stringify(row.tasteProfile ?? null, null, 2),
    );
    if (row.profileFiles) {
      for (const [name, buf] of Object.entries(row.profileFiles)) {
        fs.writeFileSync(path.join(userPath, name), buf);
      }
    }
    fs.writeFileSync(path.join(userPath, 'recently_played.json'), JSON.stringify(row.recentlyPlayed || [], null, 2));
    fs.writeFileSync(
      path.join(userPath, 'offline_library.json'),
      JSON.stringify(row.offlineLibrary || [], null, 2),
    );
    if (row.notificationPreferences !== undefined) {
      fs.writeFileSync(path.join(userPath, 'notification_preferences.json'), JSON.stringify(row.notificationPreferences, null, 2));
    }
    if (row.notificationState !== undefined) {
      fs.writeFileSync(path.join(userPath, 'notification_state.json'), JSON.stringify(row.notificationState, null, 2));
    }
    if (row.recentListeningEventIds !== undefined) {
      fs.writeFileSync(path.join(userPath, 'recent_listening_event_ids.json'), JSON.stringify(row.recentListeningEventIds, null, 2));
    }
    if (row.lastListeningEventAt !== undefined) {
      fs.writeFileSync(path.join(userPath, 'last_listening_event_at.json'), JSON.stringify(row.lastListeningEventAt));
    }
  }

  /**
   * Fast phone lookup when running against MongoDB. Returns null in flat-file mode
   * so the caller can fall back to the phone_index document / directory scan.
   */
  async findUsernameByPhoneFast(candidates: string[]): Promise<string | null> {
    if (!this.mongo || !this.db || !candidates.length) return null;
    const doc = await this.db.collection('users').findOne(
      {
        $or: [
          { 'profile.phone': { $in: candidates } },
          { 'profile.artistVerification.contactPhone': { $in: candidates } },
          { username: { $in: candidates } },
          { 'profile.username': { $in: candidates } },
        ],
      },
      { projection: { username: 1, _id: 0 } },
    );
    return doc && typeof doc.username === 'string' ? doc.username : null;
  }

  /**
   * Atomically moves/renames a user record from `oldUsername` to `newUsername`
   * preserving binary files (profile photos) and all user collections.
   */
  async renameUserRecord(oldUsername: string, newUsername: string, updatedRow: UserRow): Promise<void> {
    const cleanOld = String(oldUsername || '').trim();
    const cleanNew = String(newUsername || '').trim();
    if (!cleanOld || !cleanNew) throw new Error('invalid_username');
    if (/[/\\]/.test(cleanOld) || cleanOld.includes('..') || /[/\\]/.test(cleanNew) || cleanNew.includes('..')) {
      throw new Error('invalid_username_path');
    }

    updatedRow.username = cleanNew;
    if (!updatedRow.id) updatedRow.id = crypto.randomUUID();

    if (this.mongo) {
      if (!this.db) throw new Error('MongoDB not initialized');
      if (cleanOld !== cleanNew) {
        const collision = await this.db.collection('users').countDocuments({ username: cleanNew });
        if (collision > 0) throw new Error('username_taken');
      }
      const updatePayload: Record<string, unknown> = {
        username: cleanNew,
        id: updatedRow.id,
        profile: updatedRow.profile,
        playlists: updatedRow.playlists,
        favorites: updatedRow.favorites,
        favoritePlaylists: updatedRow.favoritePlaylists,
        listeningHistory: updatedRow.listeningHistory,
        listeningStats: updatedRow.listeningStats,
        preferences: mergeUserPreferences(updatedRow),
        pickedForYou: updatedRow.pickedForYou ?? null,
        tasteProfile: updatedRow.tasteProfile ?? null,
        recentlyPlayed: updatedRow.recentlyPlayed || [],
        offlineLibrary: updatedRow.offlineLibrary || [],
      };
      await this.db.collection('users').updateOne(
        { username: cleanOld },
        { $set: updatePayload },
      );
      return;
    }

    const baseRoot = path.resolve(this.usersDir);
    const oldDir = path.resolve(baseRoot, cleanOld);
    const newDir = path.resolve(baseRoot, cleanNew);
    if (!oldDir.startsWith(baseRoot + path.sep) || !newDir.startsWith(baseRoot + path.sep)) {
      throw new Error('invalid_username_path');
    }
    if (!fs.existsSync(oldDir)) {
      throw new Error('user_not_found');
    }
    if (oldDir !== newDir) {
      if (fs.existsSync(newDir)) {
        throw new Error('username_taken');
      }
      try {
        fs.renameSync(oldDir, newDir);
      } catch (err: unknown) {
        const code = (err as { code?: string })?.code;
        if (code !== 'EXDEV') throw err;
        fs.cpSync(oldDir, newDir, { recursive: true });
        fs.rmSync(oldDir, { recursive: true, force: true });
      }
    }

    // Persist updated JSON fields inside the renamed directory without wiping profileFiles on disk
    const { profileFiles: _pf, ...rowWithoutBin } = updatedRow;
    await this.saveUserRow(rowWithoutBin);
  }

  /** Permanently deletes a user account and all their flat-file data. */
  async deleteUser(username: string): Promise<void> {
    if (this.mongo) {
      await this.db!.collection('users').deleteOne({
        $or: [{ username }, { 'profile.username': username }],
      });
      return;
    }
    const userPath = path.join(this.usersDir, username);
    if (!fs.existsSync(userPath)) return;
    fs.rmSync(userPath, { recursive: true, force: true });
  }

  /** Returns true if a user with the given username exists in the store. */
  async userExists(username: string): Promise<boolean> {
    if (this.mongo) {
      const c = await this.db!.collection('users').countDocuments({
        $or: [{ username }, { 'profile.username': username }],
      });
      return c > 0;
    }
    return fs.existsSync(path.join(this.usersDir, username, 'profile.json'));
  }

  /** Returns the absolute path to a user's profile photo file, or null if not found (flat-file mode only). */
  readProfilePhotoFile(username: string, file: string): string | null {
    const userPath = path.join(this.usersDir, username);
    const filePath = path.join(userPath, file);
    if (fs.existsSync(filePath)) return filePath;
    return null;
  }

  /** Reads a profile photo as a file path (flat-file) or Buffer (MongoDB). */
  async readProfilePhoto(username: string, file: string): Promise<{ path?: string; buffer?: Buffer } | null> {
    if (this.mongo) {
      const row = await this.getUserRow(username);
      const bin = row?.profileFiles?.[file];
      if (bin && Buffer.isBuffer(bin)) return { buffer: bin };
      return null;
    }
    const p = this.readProfilePhotoFile(username, file);
    return p ? { path: p } : null;
  }

  /** Moves a temporary upload file into the user's profile photo slot (MongoDB or flat-file). */
  async writeProfilePhotoFromTemp(username: string, fileName: string, tempPath: string): Promise<void> {
    const buf = fs.readFileSync(tempPath);
    if (this.mongo) {
      const row = (await this.getUserRow(username)) || this.emptyUser(username);
      if (!row.profileFiles) row.profileFiles = {};
      row.profileFiles[fileName] = buf;
      await this.saveUserRow(row);
      fs.rmSync(tempPath, { force: true });
      return;
    }
    const userPath = path.join(this.usersDir, username);
    fs.mkdirSync(userPath, { recursive: true });
    const dest = path.join(userPath, fileName);
    try {
      fs.renameSync(tempPath, dest);
    } catch (err: any) {
      if (err.code === 'EXDEV') {
        fs.copyFileSync(tempPath, dest);
        fs.unlinkSync(tempPath);
      } else {
        throw err;
      }
    }
  }

  /** Writes full + thumb profile photo buffers directly (no temp file needed). */
  async writeProfilePhotoVariants(username: string, full: Buffer, thumb: Buffer): Promise<void> {
    if (this.mongo) {
      const row = (await this.getUserRow(username)) || this.emptyUser(username);
      if (!row.profileFiles) row.profileFiles = {};
      row.profileFiles['profile.webp'] = full;
      row.profileFiles['profile_thumb.webp'] = thumb;
      await this.saveUserRow(row);
      return;
    }
    const userPath = path.join(this.usersDir, username);
    fs.mkdirSync(userPath, { recursive: true });
    fs.writeFileSync(path.join(userPath, 'profile.webp'), full);
    fs.writeFileSync(path.join(userPath, 'profile_thumb.webp'), thumb);
  }

  /** Creates an empty UserRow with a fresh UUID for the given username. */
  emptyUser(username: string): UserRow {
    return {
      id: crypto.randomUUID(),
      username,
      profile: {},
      playlists: [],
      favorites: [],
      favoritePlaylists: [],
      listeningHistory: [],
      listeningStats: { daily: {} },
      profileFiles: {},
      recentlyPlayed: [],
    };
  }

  private static readonly LYRICS_LOGS_FILE_CAP = 500;

  /** Inserts one lyrics-fetch audit log entry and updates aggregate stats. */
  async insertLyricsFetchLog(log: LyricsFetchLogDoc): Promise<void> {
    if (this.mongo && this.db) {
      await this.db.collection('lyrics_fetch_logs').insertOne({ ...log, _at: new Date(log.createdAt) });
      await this.db.collection('lyrics_fetch_logs').createIndex({ createdAt: -1 }).catch(() => undefined);
    } else {
      const existing =
        (await this.loadAppDocument<LyricsFetchLogDoc[]>('lyrics_fetch_logs')) || [];
      const next = [log, ...existing].slice(0, MontiboxDataStore.LYRICS_LOGS_FILE_CAP);
      await this.saveAppDocument('lyrics_fetch_logs', next);
    }
    await this.applyLyricsFetchStatsFromLog(log);
  }

  /** Returns the most recent lyrics-fetch log entries (capped at 100). */
  async listLyricsFetchLogs(limit: number): Promise<LyricsFetchLogDoc[]> {
    const cap = Math.max(1, Math.min(100, limit));
    if (this.mongo && this.db) {
      const rows = await this.db
        .collection('lyrics_fetch_logs')
        .find({})
        .sort({ createdAt: -1 })
        .limit(cap)
        .toArray();
      return rows.map((r) => {
        const { _id, _at, ...rest } = r as LyricsFetchLogDoc & { _id?: unknown; _at?: unknown };
        return rest as LyricsFetchLogDoc;
      });
    }
    const all = (await this.loadAppDocument<LyricsFetchLogDoc[]>('lyrics_fetch_logs')) || [];
    return all.slice(0, cap);
  }

  /** Loads cumulative lyrics-fetch statistics (attempts, success, not-found, errors). */
  async loadLyricsFetchStats(): Promise<LyricsFetchStatsDoc> {
    if (this.mongo && this.db) {
      const doc = await this.db.collection('app_documents').findOne({ _id: 'lyrics_fetch_stats' as any });
      if (doc?.payload && typeof doc.payload === 'object') {
        return { ...emptyLyricsFetchStats(), ...(doc.payload as LyricsFetchStatsDoc) };
      }
      return emptyLyricsFetchStats();
    }
    const saved = await this.loadAppDocument<LyricsFetchStatsDoc>('lyrics_fetch_stats');
    return saved ? { ...emptyLyricsFetchStats(), ...saved } : emptyLyricsFetchStats();
  }

  private async saveLyricsFetchStats(stats: LyricsFetchStatsDoc): Promise<void> {
    if (this.mongo && this.db) {
      await this.db.collection('app_documents').updateOne(
        { _id: 'lyrics_fetch_stats' as any },
        { $set: { _id: 'lyrics_fetch_stats', payload: stats, updatedAt: new Date() } },
        { upsert: true },
      );
      return;
    }
    await this.saveAppDocument('lyrics_fetch_stats', stats);
  }

  private async applyLyricsFetchStatsFromLog(log: LyricsFetchLogDoc): Promise<void> {
    const stats = await this.loadLyricsFetchStats();
    stats.totals.attempts += 1;
    const isSuccess = log.status === 'success';
    const isNotFound = log.status === 'not_found';
    if (isSuccess) {
      stats.totals.success += 1;
      stats.lastSuccessAt = log.createdAt;
    } else {
      stats.totals.failed += 1;
      stats.lastErrorAt = log.createdAt;
      if (log.status === 'not_found') stats.totals.not_found += 1;
      else if (log.status === 'timeout') stats.totals.timeout += 1;
      else if (log.status === 'parse_error') stats.totals.parse_error += 1;
      else stats.totals.error += 1;
    }

    const uid = log.username || log.userId || 'anonymous';
    if (!stats.byUser[uid]) {
      stats.byUser[uid] = {
        lyricsFetchAttempts: 0,
        lyricsFetchedSuccess: 0,
        lyricsNotFound: 0,
        lyricsFetchErrors: 0,
        lastLyricsFetchAt: null,
      };
    }
    const u = stats.byUser[uid];
    u.lyricsFetchAttempts += 1;
    u.lastLyricsFetchAt = log.createdAt;
    if (isSuccess) u.lyricsFetchedSuccess += 1;
    else if (isNotFound) u.lyricsNotFound += 1;
    else u.lyricsFetchErrors += 1;

    if (!isSuccess && !isNotFound) {
      const key = `${log.trackName}\0${log.artistName}`;
      const existing = stats.topErrors.find((e) => `${e.trackName}\0${e.artistName}` === key);
      if (existing) {
        existing.count += 1;
        existing.lastAt = log.createdAt;
      } else {
        stats.topErrors.push({
          trackName: log.trackName,
          artistName: log.artistName,
          count: 1,
          lastAt: log.createdAt,
        });
      }
      stats.topErrors.sort((a, b) => b.count - a.count);
      stats.topErrors = stats.topErrors.slice(0, 30);
    }

    await this.saveLyricsFetchStats(stats);
  }

  /** Increments a user's play count for a song, creating the history entry if it doesn't exist. */
  async incrementPlayCount(username: string, songId: string, songName?: string, artist?: string, coverUrl?: string): Promise<void> {
    if (this.mongo) {
      const result = await this.db!.collection('users').updateOne(
        { username, 'listeningHistory.songId': songId },
        {
          $inc: { 'listeningHistory.$.playCount': 1 },
          $set: {
            ...(songName ? { 'listeningHistory.$.songName': songName } : {}),
            ...(artist ? { 'listeningHistory.$.artist': artist } : {}),
            ...(coverUrl ? { 'listeningHistory.$.coverUrl': coverUrl } : {}),
          }
        }
      );
      if (result.matchedCount === 0) {
        await this.db!.collection('users').updateOne(
          { username },
          {
            $push: {
              listeningHistory: {
                songId,
                songName: songName || null,
                artist: artist || null,
                coverUrl: coverUrl || null,
                playCount: 1,
                totalDuration: 0
              }
            } as any
          }
        );
      }
      return;
    }

    const row = await this.getUserRow(username);
    if (!row) return;
    let history = Array.isArray(row.listeningHistory) ? [...row.listeningHistory] : [];
    const existingSong = history.find((s: any) => s.songId === songId) as any;
    if (existingSong) {
      existingSong.playCount = (Number(existingSong.playCount) || 0) + 1;
      if (songName) existingSong.songName = songName;
      if (artist) existingSong.artist = artist;
      if (coverUrl) existingSong.coverUrl = coverUrl;
    } else {
      history.push({ songId, songName, artist, coverUrl, playCount: 1, totalDuration: 0 });
    }
    row.listeningHistory = history;
    await this.saveUserRow(row);
  }

  /** Adds seconds to a song's totalDuration and the user's daily listening stats. */
  async incrementListeningDuration(username: string, songId: string, duration: number): Promise<void> {
    const d = Number(duration);
    if (isNaN(d) || d <= 0) return;

    if (this.mongo) {
      const today = new Date().toISOString().split('T')[0];
      const result = await this.db!.collection('users').updateOne(
        { username, 'listeningHistory.songId': songId },
        {
          $inc: {
            'listeningHistory.$.totalDuration': d,
            [`listeningStats.daily.${today}`]: d
          }
        }
      );
      if (result.matchedCount === 0) {
        await this.db!.collection('users').updateOne(
          { username },
          {
            $push: {
              listeningHistory: {
                songId,
                playCount: 0,
                totalDuration: d
              }
            } as any,
            $inc: {
              [`listeningStats.daily.${today}`]: d
            }
          }
        );
      }
      return;
    }

    const row = await this.getUserRow(username);
    if (!row) return;
    let history = Array.isArray(row.listeningHistory) ? [...row.listeningHistory] : [];
    let song = history.find((s: any) => s.songId === songId) as any;
    if (!song) {
      song = { songId, playCount: 0, totalDuration: 0 };
      history.push(song);
    }
    song.totalDuration = Number(song.totalDuration || 0) + d;
    row.listeningHistory = history;

    const today = new Date().toISOString().split('T')[0];
    const stats = row.listeningStats && typeof row.listeningStats === 'object' ? row.listeningStats : { daily: {} as Record<string, number> };
    if (!stats.daily) stats.daily = {};
    stats.daily[today] = Number(stats.daily[today] || 0) + d;
    row.listeningStats = stats;

    await this.saveUserRow(row);
  }
}
