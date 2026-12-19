import Redis from 'ioredis';

const TTL_24H_SEC = 86_400;
const TTL_24H_MS = TTL_24H_SEC * 1000;
const MAX_AUDIT_ENTRIES = 300;
const MAX_MEM_SESSIONS = 1_000;

export type TelpatStorageMode = 'redis' | 'memory';

export type TelpatStoreHealth = {
  configuredMode: TelpatStorageMode;
  activeMode: TelpatStorageMode;
  redisConnected: boolean;
  degraded: boolean;
  strictRedis: boolean;
  fallbackWrites: number;
  prefix: string;
  lastError: string | null;
  lastDisconnectAt: number | null;
  lastReconnectAt: number | null;
};

export type TelpatPlaybackReport = {
  progress: number;
  at: number;
};

type ExpiringEntry<T> = {
  value: T;
  expiresAt: number;
};

let configuredMode: TelpatStorageMode = 'memory';
let storageMode: TelpatStorageMode = 'memory';
let redis: Redis | null = null;
let initPromise: Promise<TelpatStorageMode> | null = null;
let degraded = false;
let fallbackWrites = 0;
let lastError: string | null = null;
let lastDisconnectAt: number | null = null;
let lastReconnectAt: number | null = null;
let warnedDegraded = false;

// Bounded TTL-aware in-memory fallback maps (used when Redis is unavailable).
const memSessions = new Map<string, ExpiringEntry<any>>();
const memPublicIds = new Set<string>();
const memSocketToJam = new Map<string, ExpiringEntry<string>>();
const memChat = new Map<string, ExpiringEntry<any[]>>();
const memReports = new Map<string, ExpiringEntry<Record<string, TelpatPlaybackReport>>>();
const memOnlineUsers = new Map<string, ExpiringEntry<any>>();
const memAudit: Record<string, any>[] = [];

function nowMs(): number {
  return Date.now();
}

export function redisKeyPrefix(): string {
  const raw = String(process.env.TELPAT_REDIS_PREFIX || 'khime:').trim();
  if (!raw) return 'khime:';
  return raw.endsWith(':') ? raw : `${raw}:`;
}

function k(suffix: string): string {
  return `${redisKeyPrefix()}${suffix}`;
}

function isStrictRedis(): boolean {
  const v = String(process.env.TELPAT_STRICT_REDIS || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

function isExpired(entry: ExpiringEntry<any> | undefined): boolean {
  return !entry || entry.expiresAt <= nowMs();
}

function pruneExpiredSessions(): void {
  const now = nowMs();
  for (const [id, v] of memSessions) {
    if (v.expiresAt <= now) {
      memSessions.delete(id);
      memPublicIds.delete(id);
    }
  }
  for (const id of memPublicIds) {
    if (!memSessions.has(id)) {
      memPublicIds.delete(id);
    }
  }
}

function pruneExpiredMap<K, V>(map: Map<K, ExpiringEntry<V>>): void {
  const now = nowMs();
  for (const [key, v] of map) {
    if (v.expiresAt <= now) {
      map.delete(key);
    }
  }
}

function enforceMapCap<K, V>(map: Map<K, ExpiringEntry<V>>, cap: number): void {
  if (map.size <= cap) return;
  pruneExpiredMap(map);
  while (map.size > cap) {
    const firstKey = map.keys().next().value;
    if (firstKey === undefined) break;
    map.delete(firstKey);
  }
}

function noteFallbackWrite(): void {
  if (configuredMode !== 'redis') return;
  fallbackWrites++;
  degraded = true;
  if (!warnedDegraded) {
    warnedDegraded = true;
    console.warn(
      '[TelpatStore] Redis unavailable — serving degraded in-memory fallback. Writes during outage will NOT replicate across instances.',
    );
  }
}

function useRedis(opKind: 'read' | 'write' = 'read'): Redis | null {
  if (configuredMode === 'redis' && redis && redis.status === 'ready') {
    return redis;
  }
  if (configuredMode === 'redis' && isStrictRedis()) {
    throw new Error(`Telpat Redis store is unavailable (TELPAT_STRICT_REDIS=1, status=${redis?.status || 'disconnected'}).`);
  }
  if (configuredMode === 'redis' && opKind === 'write') {
    noteFallbackWrite();
  }
  return null;
}

/**
 * Attempt to connect to Redis with a short timeout and bounded auto-reconnect.
 * Falls back transparently to bounded in-memory mode when Redis is unconfigured or unreachable
 * (unless `TELPAT_STRICT_REDIS=1`), while exposing degraded status via `getTelpatStoreHealth()`.
 */
export async function initTelpatStore(): Promise<TelpatStorageMode> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const forcedMode = String(process.env.TELPAT_STORE || '').trim().toLowerCase();
    const redisUrl = process.env.REDIS_URL || '';
    if (forcedMode === 'memory' || (!redisUrl && forcedMode !== 'redis')) {
      configuredMode = 'memory';
      storageMode = 'memory';
      degraded = false;
      console.log('[TelpatStore] Using bounded in-memory store (set REDIS_URL or TELPAT_STORE=redis for Redis).');
      return storageMode;
    }

    configuredMode = 'redis';
    const url = redisUrl || 'redis://127.0.0.1:6379';
    const candidate = new Redis(url, {
      lazyConnect: true,
      connectTimeout: 2_000,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 200, 3_000),
    });

    candidate.on('error', (err) => {
      lastError = err?.message || 'Redis error';
    });
    candidate.on('close', () => {
      if (storageMode === 'redis') {
        lastDisconnectAt = nowMs();
        degraded = true;
      }
      storageMode = 'memory';
    });
    candidate.on('reconnecting', () => {
      degraded = true;
    });
    candidate.on('ready', () => {
      const wasDegraded = degraded || lastDisconnectAt !== null;
      storageMode = 'redis';
      degraded = false;
      warnedDegraded = false;
      lastError = null;
      if (wasDegraded) {
        lastReconnectAt = nowMs();
        console.log('[TelpatStore] Reconnected to Redis.');
      }
    });

    redis = candidate;
    try {
      await candidate.connect();
      await candidate.ping();
      storageMode = 'redis';
      degraded = false;
      console.log(`[TelpatStore] Connected to Redis successfully (prefix="${redisKeyPrefix()}").`);
      return storageMode;
    } catch (err: any) {
      lastError = err?.message || 'unknown error';
      lastDisconnectAt = nowMs();
      storageMode = 'memory';
      degraded = true;
      console.warn(`[TelpatStore] Redis unreachable (${lastError}); running in degraded in-memory fallback with auto-reconnect.`);
      return storageMode;
    }
  })();
  return initPromise;
}

/** Test helper to force clean in-memory state and reset health counters. */
export function resetTelpatMemoryStore(): void {
  memSessions.clear();
  memPublicIds.clear();
  memSocketToJam.clear();
  memChat.clear();
  memReports.clear();
  memOnlineUsers.clear();
  memAudit.length = 0;
  fallbackWrites = 0;
  degraded = false;
  warnedDegraded = false;
  lastError = null;
  lastDisconnectAt = null;
  lastReconnectAt = null;
}

export function getTelpatStorageMode(): TelpatStorageMode {
  return configuredMode === 'redis' && redis && redis.status === 'ready' ? 'redis' : 'memory';
}

export function getTelpatStoreHealth(): TelpatStoreHealth {
  const redisConnected = Boolean(configuredMode === 'redis' && redis && redis.status === 'ready');
  return {
    configuredMode,
    activeMode: redisConnected ? 'redis' : 'memory',
    redisConnected,
    degraded: configuredMode === 'redis' && !redisConnected ? true : degraded,
    strictRedis: isStrictRedis(),
    fallbackWrites,
    prefix: redisKeyPrefix(),
    lastError,
    lastDisconnectAt,
    lastReconnectAt,
  };
}

export async function closeTelpatStore(): Promise<void> {
  const current = redis;
  redis = null;
  if (current) {
    try {
      if (current.status === 'ready') {
        await current.quit();
      } else {
        current.disconnect();
      }
    } catch {
      current.disconnect();
    }
  }
  configuredMode = 'memory';
  storageMode = 'memory';
  degraded = false;
  warnedDegraded = false;
  initPromise = null;
}

// --- Active Jam/Telpat Sessions ---

export async function saveJamSession(session: any): Promise<void> {
  const id = String(session?.id || '').toUpperCase().trim();
  if (!id) return;
  const r = useRedis('write');
  if (r) {
    await r.setex(k(`jam:${id}`), TTL_24H_SEC, JSON.stringify(session));
    await r.sadd(k('active_jams'), id);
    await r.expire(k('active_jams'), TTL_24H_SEC);
    return;
  }
  enforceMapCap(memSessions, MAX_MEM_SESSIONS);
  memSessions.set(id, { value: JSON.parse(JSON.stringify(session)), expiresAt: nowMs() + TTL_24H_MS });
}

export async function getJamSession(jamId: string): Promise<any | null> {
  const id = String(jamId || '').toUpperCase().trim();
  if (!id) return null;
  const r = useRedis('read');
  if (r) {
    const raw = await r.get(k(`jam:${id}`));
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const entry = memSessions.get(id);
  if (isExpired(entry)) {
    memSessions.delete(id);
    memPublicIds.delete(id);
    return null;
  }
  return JSON.parse(JSON.stringify(entry!.value));
}

export async function deleteJamSession(jamId: string): Promise<void> {
  const id = String(jamId || '').toUpperCase().trim();
  if (!id) return;
  const r = useRedis('write');
  if (r) {
    await r.del(k(`jam:${id}`));
    await r.srem(k('active_jams'), id);
    await r.srem(k('public_jams'), id);
    return;
  }
  memSessions.delete(id);
  memPublicIds.delete(id);
}

export async function getAllJamSessions(): Promise<any[]> {
  const r = useRedis('read');
  if (r) {
    const ids = await r.smembers(k('active_jams'));
    if (ids.length === 0) return [];
    const raws = await r.mget(...ids.map((id) => k(`jam:${id}`)));
    const sessions: any[] = [];
    for (let i = 0; i < ids.length; i++) {
      const raw = raws[i];
      if (raw) {
        try {
          sessions.push(JSON.parse(raw));
        } catch {
          // skip corrupt entry
        }
      } else {
        await r.srem(k('active_jams'), ids[i]!);
      }
    }
    return sessions;
  }
  pruneExpiredSessions();
  return Array.from(memSessions.values()).map((entry) => JSON.parse(JSON.stringify(entry.value)));
}

// --- Public Jams Set ---

export async function getPublicJamIds(): Promise<string[]> {
  const r = useRedis('read');
  if (r) {
    return r.smembers(k('public_jams'));
  }
  pruneExpiredSessions();
  return Array.from(memPublicIds);
}

export async function addPublicJam(jamId: string): Promise<void> {
  const id = String(jamId || '').toUpperCase().trim();
  if (!id) return;
  const r = useRedis('write');
  if (r) {
    await r.sadd(k('public_jams'), id);
    await r.expire(k('public_jams'), TTL_24H_SEC);
    return;
  }
  memPublicIds.add(id);
}

export async function removePublicJam(jamId: string): Promise<void> {
  const id = String(jamId || '').toUpperCase().trim();
  if (!id) return;
  const r = useRedis('write');
  if (r) {
    await r.srem(k('public_jams'), id);
    return;
  }
  memPublicIds.delete(id);
}

// --- Socket ID to Jam ID Mapping ---

export async function setSocketJamRoom(socketId: string, jamId: string): Promise<void> {
  const r = useRedis('write');
  if (r) {
    await r.setex(k(`socket_to_jam:${socketId}`), TTL_24H_SEC, jamId);
    return;
  }
  enforceMapCap(memSocketToJam, 50_000);
  memSocketToJam.set(socketId, { value: jamId, expiresAt: nowMs() + TTL_24H_MS });
}

export async function getSocketJamRoom(socketId: string): Promise<string | null> {
  const r = useRedis('read');
  if (r) {
    return r.get(k(`socket_to_jam:${socketId}`));
  }
  const entry = memSocketToJam.get(socketId);
  if (isExpired(entry)) {
    memSocketToJam.delete(socketId);
    return null;
  }
  return entry!.value;
}

export async function deleteSocketJamRoom(socketId: string): Promise<void> {
  const r = useRedis('write');
  if (r) {
    await r.del(k(`socket_to_jam:${socketId}`));
    return;
  }
  memSocketToJam.delete(socketId);
}

// --- Jam Room Chat ---

export async function saveJamChatMessage(jamId: string, message: any, limit: number): Promise<number> {
  const id = String(jamId || '').toUpperCase().trim();
  const r = useRedis('write');
  if (r) {
    const key = k(`jam_chat:${id}`);
    const len = await r.rpush(key, JSON.stringify(message));
    await r.ltrim(key, -limit, -1);
    await r.expire(key, TTL_24H_SEC);
    return Math.min(len, limit);
  }
  const existing = memChat.get(id);
  const list = existing && !isExpired(existing) ? existing.value : [];
  list.push(message);
  const trimmed = list.length > limit ? list.slice(-limit) : list;
  memChat.set(id, { value: trimmed, expiresAt: nowMs() + TTL_24H_MS });
  return trimmed.length;
}

export async function getJamChatHistory(jamId: string, limit: number): Promise<any[]> {
  const id = String(jamId || '').toUpperCase().trim();
  const r = useRedis('read');
  if (r) {
    const raws = await r.lrange(k(`jam_chat:${id}`), 0, -1);
    const messages: any[] = [];
    for (const raw of raws) {
      try {
        messages.push(JSON.parse(raw));
      } catch {
        // skip
      }
    }
    return messages.slice(-limit);
  }
  const entry = memChat.get(id);
  if (isExpired(entry)) {
    memChat.delete(id);
    return [];
  }
  return entry!.value.slice(-limit);
}

export async function deleteJamChatHistory(jamId: string): Promise<void> {
  const id = String(jamId || '').toUpperCase().trim();
  const r = useRedis('write');
  if (r) {
    await r.del(k(`jam_chat:${id}`));
    return;
  }
  memChat.delete(id);
}

// --- Playback Reports ---

export async function saveJamPlaybackReport(
  jamId: string,
  username: string,
  progress: number,
  at: number,
): Promise<void> {
  const id = String(jamId || '').toUpperCase().trim();
  const r = useRedis('write');
  if (r) {
    const key = k(`jam_reports:${id}`);
    await r.hset(key, username, JSON.stringify({ progress, at }));
    await r.expire(key, TTL_24H_SEC);
    return;
  }
  const existing = memReports.get(id);
  const map = existing && !isExpired(existing) ? existing.value : {};
  map[username] = { progress, at };
  memReports.set(id, { value: map, expiresAt: nowMs() + TTL_24H_MS });
}

export async function getJamPlaybackReports(jamId: string): Promise<Record<string, TelpatPlaybackReport>> {
  const id = String(jamId || '').toUpperCase().trim();
  const r = useRedis('read');
  if (r) {
    const raw = await r.hgetall(k(`jam_reports:${id}`));
    const reports: Record<string, TelpatPlaybackReport> = {};
    for (const [username, val] of Object.entries(raw)) {
      try {
        reports[username] = JSON.parse(val);
      } catch {
        // skip
      }
    }
    return reports;
  }
  const entry = memReports.get(id);
  if (isExpired(entry)) {
    memReports.delete(id);
    return {};
  }
  return { ...entry!.value };
}

export async function deleteJamPlaybackReports(jamId: string): Promise<void> {
  const id = String(jamId || '').toUpperCase().trim();
  const r = useRedis('write');
  if (r) {
    await r.del(k(`jam_reports:${id}`));
    return;
  }
  memReports.delete(id);
}

// --- Online Users ---

export async function setOnlineUser(socketId: string, user: any): Promise<void> {
  const r = useRedis('write');
  if (r) {
    const key = k('online_users');
    await r.hset(key, socketId, JSON.stringify(user));
    await r.expire(key, TTL_24H_SEC);
    return;
  }
  enforceMapCap(memOnlineUsers, 50_000);
  memOnlineUsers.set(socketId, { value: { ...user }, expiresAt: nowMs() + TTL_24H_MS });
}

export async function getOnlineUser(socketId: string): Promise<any | null> {
  const r = useRedis('read');
  if (r) {
    const raw = await r.hget(k('online_users'), socketId);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const entry = memOnlineUsers.get(socketId);
  if (isExpired(entry)) {
    memOnlineUsers.delete(socketId);
    return null;
  }
  return { ...entry!.value };
}

export async function removeOnlineUser(socketId: string): Promise<void> {
  const r = useRedis('write');
  if (r) {
    await r.hdel(k('online_users'), socketId);
    return;
  }
  memOnlineUsers.delete(socketId);
}

export async function getOnlineUsers(): Promise<any[]> {
  const r = useRedis('read');
  if (r) {
    const raws = await r.hvals(k('online_users'));
    const users: any[] = [];
    for (const raw of raws) {
      try {
        users.push(JSON.parse(raw));
      } catch {
        // skip
      }
    }
    return users;
  }
  pruneExpiredMap(memOnlineUsers);
  return Array.from(memOnlineUsers.values()).map((e) => ({ ...e.value }));
}

export async function getOnlineUsersCount(): Promise<number> {
  const r = useRedis('read');
  if (r) {
    return r.hlen(k('online_users'));
  }
  pruneExpiredMap(memOnlineUsers);
  return memOnlineUsers.size;
}

// --- Audit Log ---

export async function pushJamAudit(entry: Record<string, any>): Promise<void> {
  const r = useRedis('write');
  if (r) {
    await r.lpush(k('spotify_jam_audit'), JSON.stringify(entry));
    await r.ltrim(k('spotify_jam_audit'), 0, MAX_AUDIT_ENTRIES - 1);
    return;
  }
  memAudit.unshift(entry);
  if (memAudit.length > MAX_AUDIT_ENTRIES) {
    memAudit.length = MAX_AUDIT_ENTRIES;
  }
}

export async function getJamAudit(limit = 100): Promise<Record<string, any>[]> {
  const capped = Math.max(1, Math.min(MAX_AUDIT_ENTRIES, limit));
  const r = useRedis('read');
  if (r) {
    const raws = await r.lrange(k('spotify_jam_audit'), 0, capped - 1);
    const rows: Record<string, any>[] = [];
    for (const raw of raws) {
      try {
        rows.push(JSON.parse(raw));
      } catch {
        // skip
      }
    }
    return rows;
  }
  return memAudit.slice(0, capped);
}
