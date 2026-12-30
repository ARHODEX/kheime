/**
 * Shared atomic state backend for OTP storage, rate limits, locks, challenges, and budget.
 *
 * Security invariant (Fail-Closed in Production):
 * - In NODE_ENV === 'production', ONLY shared atomic storage (Redis or MongoDB) is allowed.
 *   If BOTH Redis and MongoDB are unavailable, OtpStorageUnavailableError is thrown so OTP
 *   sends/verifies FAIL CLOSED (HTTP 503) instead of silently falling back to process-local RAM.
 * - In-memory mutex storage is strictly restricted to non-production (dev/test).
 */

import type { Db } from 'mongodb';
import { redisClient } from '../persistence/redisClient';

export class OtpStorageUnavailableError extends Error {
  readonly code = 'otp_storage_unavailable';
  constructor(message = 'Shared atomic OTP storage (Redis/MongoDB) is unavailable in production.') {
    super(message);
    this.name = 'OtpStorageUnavailableError';
  }
}

export interface BudgetReservationParams {
  maxPerMin: number;
  maxPerHour: number;
  maxPerDay: number;
  dailyCostCapIrr: number;
  costIrr: number;
  nowMs?: number;
}

export interface BudgetReservationResult {
  allowed: boolean;
  reason: 'ok' | 'global_min_cap' | 'global_hour_cap' | 'global_day_cap' | 'daily_cost_cap';
  retryAfterSec: number;
  counts: {
    global1m: number;
    global1h: number;
    global24h: number;
    dailyCostIrr: number;
  };
  reservedCostIrr: number;
}

export interface OtpBackend {
  mode: 'redis' | 'mongo' | 'memory';
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  del(key: string): Promise<void>;
  acquireLock(key: string, ownerToken: string, ttlMs: number): Promise<boolean>;
  releaseLock(key: string, ownerToken: string): Promise<boolean>;
  incrWindow(key: string, windowSec: number): Promise<{ count: number; ttlSec: number }>;
  getWindow(key: string): Promise<{ count: number; ttlSec: number }>;
  addDistinct(key: string, member: string, windowSec: number): Promise<{ count: number; ttlSec: number }>;
  consumeNonce(key: string, ttlSec: number): Promise<boolean>;
  atomicUpdateJson<T, R>(
    key: string,
    defaultTtlSec: number,
    updater: (current: T | null) => { next: T | null; ttlSec?: number; result: R },
  ): Promise<R>;
  /**
   * Atomically check AND reserve global SMS counts + accumulated daily cost (in IRR).
   * Prevents parallel requests from ever exceeding count or budget caps.
   * Previously reserved spend stays untouched when tariff changes mid-day.
   */
  reserveBudgetAtomic(params: BudgetReservationParams): Promise<BudgetReservationResult>;
  /** Refund a previously reserved budget slot on definitive non-billable failure. */
  refundBudgetAtomic(costIrr: number): Promise<void>;
  getBudgetSnapshot(): Promise<{ global1m: number; global1h: number; global24h: number; dailyCostIrr: number }>;
}

const BUDGET_KEYS = {
  m1: 'khime:otp_rl:g:1m',
  h1: 'khime:otp_rl:g:1h',
  d1: 'khime:otp_rl:g:24h',
  cost: 'khime:otp_rl:g:cost_24h_irr',
};

// ---------------------------------------------------------------------------
// Memory Backend (strictly for dev/test — blocked in production!)
// ---------------------------------------------------------------------------

interface MemEntry {
  value: string;
  expiresAt: number;
}

class MemoryOtpBackend implements OtpBackend {
  readonly mode = 'memory' as const;
  private kv = new Map<string, MemEntry>();
  private sets = new Map<string, { members: Set<string>; expiresAt: number }>();
  private locks = new Map<string, { token: string; expiresAt: number }>();
  private mutexChains = new Map<string, Promise<unknown>>();

  reset(): void {
    this.kv.clear();
    this.sets.clear();
    this.locks.clear();
    this.mutexChains.clear();
  }

  private async withKeyMutex<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.mutexChains.get(key) || Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => { release = res; });
    const tail = prev.then(() => next);
    this.mutexChains.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.mutexChains.get(key) === tail) {
        this.mutexChains.delete(key);
      }
    }
  }

  private liveKv(key: string): MemEntry | null {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.kv.delete(key);
      return null;
    }
    return entry;
  }

  private readNum(key: string): { value: number; ttlSec: number } {
    const cur = this.liveKv(key);
    if (!cur) return { value: 0, ttlSec: 0 };
    return {
      value: Math.max(0, Number(cur.value) || 0),
      ttlSec: Math.max(0, Math.ceil((cur.expiresAt - Date.now()) / 1000)),
    };
  }

  private addNum(key: string, delta: number, windowSec: number): number {
    const now = Date.now();
    const cur = this.liveKv(key);
    if (!cur) {
      const next = Math.max(0, delta);
      this.kv.set(key, { value: String(next), expiresAt: now + windowSec * 1000 });
      return next;
    }
    const next = Math.max(0, (Number(cur.value) || 0) + delta);
    cur.value = String(next);
    return next;
  }

  async get(key: string): Promise<string | null> {
    return this.liveKv(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSec: number): Promise<void> {
    this.kv.set(key, { value, expiresAt: Date.now() + Math.max(1, ttlSec) * 1000 });
  }

  async del(key: string): Promise<void> {
    this.kv.delete(key);
  }

  async acquireLock(key: string, ownerToken: string, ttlMs: number): Promise<boolean> {
    return this.withKeyMutex(`lock:${key}`, () => {
      const now = Date.now();
      const cur = this.locks.get(key);
      if (cur && now < cur.expiresAt) return false;
      this.locks.set(key, { token: ownerToken, expiresAt: now + Math.max(100, ttlMs) });
      return true;
    });
  }

  async releaseLock(key: string, ownerToken: string): Promise<boolean> {
    return this.withKeyMutex(`lock:${key}`, () => {
      const cur = this.locks.get(key);
      if (!cur || cur.token !== ownerToken) return false;
      this.locks.delete(key);
      return true;
    });
  }

  async incrWindow(key: string, windowSec: number): Promise<{ count: number; ttlSec: number }> {
    return this.withKeyMutex(`win:${key}`, () => {
      const next = this.addNum(key, 1, windowSec);
      const { ttlSec } = this.readNum(key);
      return { count: next, ttlSec: ttlSec || windowSec };
    });
  }

  async getWindow(key: string): Promise<{ count: number; ttlSec: number }> {
    const r = this.readNum(key);
    return { count: r.value, ttlSec: r.ttlSec };
  }

  async addDistinct(key: string, member: string, windowSec: number): Promise<{ count: number; ttlSec: number }> {
    return this.withKeyMutex(`set:${key}`, () => {
      const now = Date.now();
      let entry = this.sets.get(key);
      if (!entry || now >= entry.expiresAt) {
        entry = { members: new Set(), expiresAt: now + windowSec * 1000 };
        this.sets.set(key, entry);
      }
      entry.members.add(member);
      return { count: entry.members.size, ttlSec: Math.max(1, Math.ceil((entry.expiresAt - now) / 1000)) };
    });
  }

  async consumeNonce(key: string, ttlSec: number): Promise<boolean> {
    return this.withKeyMutex(`nonce:${key}`, () => {
      if (this.liveKv(key)) return false;
      this.kv.set(key, { value: '1', expiresAt: Date.now() + Math.max(1, ttlSec) * 1000 });
      return true;
    });
  }

  async atomicUpdateJson<T, R>(
    key: string,
    defaultTtlSec: number,
    updater: (current: T | null) => { next: T | null; ttlSec?: number; result: R },
  ): Promise<R> {
    return this.withKeyMutex(`json:${key}`, () => {
      const cur = this.liveKv(key);
      let parsed: T | null = null;
      if (cur) {
        try { parsed = JSON.parse(cur.value) as T; } catch { parsed = null; }
      }
      const { next, ttlSec, result } = updater(parsed);
      if (next === null) {
        this.kv.delete(key);
      } else {
        const effTtl = ttlSec ?? (cur ? Math.max(1, Math.ceil((cur.expiresAt - Date.now()) / 1000)) : defaultTtlSec);
        this.kv.set(key, { value: JSON.stringify(next), expiresAt: Date.now() + effTtl * 1000 });
      }
      return result;
    });
  }

  async reserveBudgetAtomic(params: BudgetReservationParams): Promise<BudgetReservationResult> {
    return this.withKeyMutex('__global_budget__', () => {
      const m1 = this.readNum(BUDGET_KEYS.m1);
      const h1 = this.readNum(BUDGET_KEYS.h1);
      const d1 = this.readNum(BUDGET_KEYS.d1);
      const cost = this.readNum(BUDGET_KEYS.cost);
      const snapshot = {
        global1m: m1.value,
        global1h: h1.value,
        global24h: d1.value,
        dailyCostIrr: cost.value,
      };
      if (m1.value + 1 > params.maxPerMin) {
        return { allowed: false, reason: 'global_min_cap', retryAfterSec: Math.max(10, m1.ttlSec || 60), counts: snapshot, reservedCostIrr: 0 };
      }
      if (h1.value + 1 > params.maxPerHour) {
        return { allowed: false, reason: 'global_hour_cap', retryAfterSec: Math.max(60, h1.ttlSec || 3600), counts: snapshot, reservedCostIrr: 0 };
      }
      if (d1.value + 1 > params.maxPerDay) {
        return { allowed: false, reason: 'global_day_cap', retryAfterSec: Math.max(300, d1.ttlSec || 3600), counts: snapshot, reservedCostIrr: 0 };
      }
      if (cost.value + params.costIrr > params.dailyCostCapIrr) {
        return { allowed: false, reason: 'daily_cost_cap', retryAfterSec: Math.max(300, cost.ttlSec || 3600), counts: snapshot, reservedCostIrr: 0 };
      }
      const nextM1 = this.addNum(BUDGET_KEYS.m1, 1, 60);
      const nextH1 = this.addNum(BUDGET_KEYS.h1, 1, 3600);
      const nextD1 = this.addNum(BUDGET_KEYS.d1, 1, 86400);
      const nextCost = this.addNum(BUDGET_KEYS.cost, params.costIrr, 86400);
      return {
        allowed: true,
        reason: 'ok',
        retryAfterSec: 0,
        counts: { global1m: nextM1, global1h: nextH1, global24h: nextD1, dailyCostIrr: nextCost },
        reservedCostIrr: params.costIrr,
      };
    });
  }

  async refundBudgetAtomic(costIrr: number): Promise<void> {
    return this.withKeyMutex('__global_budget__', () => {
      this.addNum(BUDGET_KEYS.m1, -1, 60);
      this.addNum(BUDGET_KEYS.h1, -1, 3600);
      this.addNum(BUDGET_KEYS.d1, -1, 86400);
      this.addNum(BUDGET_KEYS.cost, -costIrr, 86400);
    });
  }

  async getBudgetSnapshot() {
    return {
      global1m: this.readNum(BUDGET_KEYS.m1).value,
      global1h: this.readNum(BUDGET_KEYS.h1).value,
      global24h: this.readNum(BUDGET_KEYS.d1).value,
      dailyCostIrr: this.readNum(BUDGET_KEYS.cost).value,
    };
  }
}

// ---------------------------------------------------------------------------
// Redis Backend (atomic Lua scripts — single-RTT multi-instance safety)
// ---------------------------------------------------------------------------

const LUA_INCR_WINDOW = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

const LUA_ADD_DISTINCT = `
redis.call('SADD', KEYS[1], ARGV[1])
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]))
  ttl = tonumber(ARGV[2])
end
return {redis.call('SCARD', KEYS[1]), ttl}
`;

const LUA_RELEASE_LOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

const LUA_RESERVE_BUDGET = `
local m1 = tonumber(redis.call('GET', KEYS[1]) or '0')
local h1 = tonumber(redis.call('GET', KEYS[2]) or '0')
local d1 = tonumber(redis.call('GET', KEYS[3]) or '0')
local cost = tonumber(redis.call('GET', KEYS[4]) or '0')

local maxM1 = tonumber(ARGV[1])
local maxH1 = tonumber(ARGV[2])
local maxD1 = tonumber(ARGV[3])
local maxCost = tonumber(ARGV[4])
local addCost = tonumber(ARGV[5])

if (m1 + 1) > maxM1 then
  return {0, 'global_min_cap', math.max(10, redis.call('TTL', KEYS[1])), m1, h1, d1, cost}
end
if (h1 + 1) > maxH1 then
  return {0, 'global_hour_cap', math.max(60, redis.call('TTL', KEYS[2])), m1, h1, d1, cost}
end
if (d1 + 1) > maxD1 then
  return {0, 'global_day_cap', math.max(300, redis.call('TTL', KEYS[3])), m1, h1, d1, cost}
end
if (cost + addCost) > maxCost then
  return {0, 'daily_cost_cap', math.max(300, redis.call('TTL', KEYS[4])), m1, h1, d1, cost}
end

local nm1 = redis.call('INCR', KEYS[1])
if nm1 == 1 then redis.call('EXPIRE', KEYS[1], 60) end
local nh1 = redis.call('INCR', KEYS[2])
if nh1 == 1 then redis.call('EXPIRE', KEYS[2], 3600) end
local nd1 = redis.call('INCR', KEYS[3])
if nd1 == 1 then redis.call('EXPIRE', KEYS[3], 86400) end
local ncost = redis.call('INCRBY', KEYS[4], addCost)
if ncost == addCost then redis.call('EXPIRE', KEYS[4], 86400) end

return {1, 'ok', 0, nm1, nh1, nd1, ncost}
`;

const LUA_REFUND_BUDGET = `
local decCost = tonumber(ARGV[1])
local m1 = tonumber(redis.call('GET', KEYS[1]) or '0')
if m1 > 0 then redis.call('DECR', KEYS[1]) end
local h1 = tonumber(redis.call('GET', KEYS[2]) or '0')
if h1 > 0 then redis.call('DECR', KEYS[2]) end
local d1 = tonumber(redis.call('GET', KEYS[3]) or '0')
if d1 > 0 then redis.call('DECR', KEYS[3]) end
local cost = tonumber(redis.call('GET', KEYS[4]) or '0')
if cost >= decCost then
  redis.call('DECRBY', KEYS[4], decCost)
elseif cost > 0 then
  redis.call('SET', KEYS[4], '0', 'KEEPTTL')
end
return 1
`;

class RedisOtpBackend implements OtpBackend {
  readonly mode = 'redis' as const;

  async get(key: string): Promise<string | null> {
    return redisClient.get(key);
  }

  async set(key: string, value: string, ttlSec: number): Promise<void> {
    await redisClient.setex(key, Math.max(1, Math.ceil(ttlSec)), value);
  }

  async del(key: string): Promise<void> {
    await redisClient.del(key);
  }

  async acquireLock(key: string, ownerToken: string, ttlMs: number): Promise<boolean> {
    const res = await redisClient.set(key, ownerToken, 'PX', Math.max(100, Math.ceil(ttlMs)), 'NX');
    return res === 'OK';
  }

  async releaseLock(key: string, ownerToken: string): Promise<boolean> {
    const res = await redisClient.eval(LUA_RELEASE_LOCK, 1, key, ownerToken);
    return Number(res) === 1;
  }

  async incrWindow(key: string, windowSec: number): Promise<{ count: number; ttlSec: number }> {
    const res = (await redisClient.eval(LUA_INCR_WINDOW, 1, key, String(Math.max(1, Math.ceil(windowSec))))) as [number, number];
    return { count: Number(res[0]) || 1, ttlSec: Number(res[1]) || windowSec };
  }

  async getWindow(key: string): Promise<{ count: number; ttlSec: number }> {
    const [raw, ttl] = await Promise.all([redisClient.get(key), redisClient.ttl(key)]);
    return { count: Number(raw) || 0, ttlSec: ttl > 0 ? ttl : 0 };
  }

  async addDistinct(key: string, member: string, windowSec: number): Promise<{ count: number; ttlSec: number }> {
    const res = (await redisClient.eval(LUA_ADD_DISTINCT, 1, key, member, String(Math.max(1, Math.ceil(windowSec))))) as [number, number];
    return { count: Number(res[0]) || 1, ttlSec: Number(res[1]) || windowSec };
  }

  async consumeNonce(key: string, ttlSec: number): Promise<boolean> {
    const res = await redisClient.set(key, '1', 'EX', Math.max(1, Math.ceil(ttlSec)), 'NX');
    return res === 'OK';
  }

  async atomicUpdateJson<T, R>(
    key: string,
    defaultTtlSec: number,
    updater: (current: T | null) => { next: T | null; ttlSec?: number; result: R },
  ): Promise<R> {
    const lockKey = `${key}:__mtx`;
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    let locked = false;
    for (let i = 0; i < 60; i++) {
      locked = await this.acquireLock(lockKey, token, 3000);
      if (locked) break;
      await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 20)));
    }
    if (!locked) throw new Error('otp_atomic_lock_timeout');
    try {
      const raw = await redisClient.get(key);
      const ttlLeft = raw ? await redisClient.ttl(key) : -1;
      let parsed: T | null = null;
      if (raw) {
        try { parsed = JSON.parse(raw) as T; } catch { parsed = null; }
      }
      const { next, ttlSec, result } = updater(parsed);
      if (next === null) {
        await redisClient.del(key);
      } else {
        const effTtl = Math.max(1, Math.ceil(ttlSec ?? (ttlLeft > 0 ? ttlLeft : defaultTtlSec)));
        await redisClient.setex(key, effTtl, JSON.stringify(next));
      }
      return result;
    } finally {
      await this.releaseLock(lockKey, token).catch(() => undefined);
    }
  }

  async reserveBudgetAtomic(params: BudgetReservationParams): Promise<BudgetReservationResult> {
    const res = (await redisClient.eval(
      LUA_RESERVE_BUDGET,
      4,
      BUDGET_KEYS.m1,
      BUDGET_KEYS.h1,
      BUDGET_KEYS.d1,
      BUDGET_KEYS.cost,
      String(params.maxPerMin),
      String(params.maxPerHour),
      String(params.maxPerDay),
      String(params.dailyCostCapIrr),
      String(Math.max(0, Math.round(params.costIrr))),
    )) as [number, BudgetReservationResult['reason'], number, number, number, number, number];
    const allowed = Number(res[0]) === 1;
    return {
      allowed,
      reason: res[1],
      retryAfterSec: Number(res[2]) || 0,
      counts: {
        global1m: Number(res[3]) || 0,
        global1h: Number(res[4]) || 0,
        global24h: Number(res[5]) || 0,
        dailyCostIrr: Number(res[6]) || 0,
      },
      reservedCostIrr: allowed ? Math.max(0, Math.round(params.costIrr)) : 0,
    };
  }

  async refundBudgetAtomic(costIrr: number): Promise<void> {
    await redisClient.eval(
      LUA_REFUND_BUDGET,
      4,
      BUDGET_KEYS.m1,
      BUDGET_KEYS.h1,
      BUDGET_KEYS.d1,
      BUDGET_KEYS.cost,
      String(Math.max(0, Math.round(costIrr))),
    );
  }

  async getBudgetSnapshot() {
    const [m1, h1, d1, cost] = await Promise.all([
      redisClient.get(BUDGET_KEYS.m1),
      redisClient.get(BUDGET_KEYS.h1),
      redisClient.get(BUDGET_KEYS.d1),
      redisClient.get(BUDGET_KEYS.cost),
    ]);
    return {
      global1m: Number(m1) || 0,
      global1h: Number(h1) || 0,
      global24h: Number(d1) || 0,
      dailyCostIrr: Number(cost) || 0,
    };
  }
}

// ---------------------------------------------------------------------------
// MongoDB Atomic Backend (shared fallback when Redis is unavailable)
// ---------------------------------------------------------------------------

const MONGO_KV_COL = 'otp_security_records';
const MONGO_LOCKS_COL = 'otp_security_locks';
const MONGO_COUNTERS_COL = 'otp_security_counters';

class MongoOtpBackend implements OtpBackend {
  readonly mode = 'mongo' as const;
  private indexesReady = false;

  constructor(private db: Db) {}

  private async ensureIndexes(): Promise<void> {
    if (this.indexesReady) return;
    this.indexesReady = true;
    await Promise.all([
      this.db.collection(MONGO_KV_COL).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => undefined),
      this.db.collection(MONGO_LOCKS_COL).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => undefined),
      this.db.collection(MONGO_COUNTERS_COL).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => undefined),
    ]);
  }

  async get(key: string): Promise<string | null> {
    await this.ensureIndexes();
    const doc = await this.db.collection(MONGO_KV_COL).findOne({ _id: key as never, expiresAt: { $gt: new Date() } });
    return typeof doc?.value === 'string' ? doc.value : null;
  }

  async set(key: string, value: string, ttlSec: number): Promise<void> {
    await this.ensureIndexes();
    const expiresAt = new Date(Date.now() + Math.max(1, ttlSec) * 1000);
    await this.db.collection(MONGO_KV_COL).updateOne(
      { _id: key as never },
      { $set: { value, expiresAt } },
      { upsert: true },
    );
  }

  async del(key: string): Promise<void> {
    await this.ensureIndexes();
    await this.db.collection(MONGO_KV_COL).deleteOne({ _id: key as never });
  }

  async acquireLock(key: string, ownerToken: string, ttlMs: number): Promise<boolean> {
    await this.ensureIndexes();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Math.max(100, ttlMs));
    try {
      const col = this.db.collection(MONGO_LOCKS_COL);
      const res = await col.updateOne(
        { _id: key as never, expiresAt: { $lte: now } },
        { $set: { token: ownerToken, expiresAt } },
      );
      if (res.modifiedCount > 0) return true;
      await col.insertOne({ _id: key as never, token: ownerToken, expiresAt });
      return true;
    } catch {
      return false;
    }
  }

  async releaseLock(key: string, ownerToken: string): Promise<boolean> {
    await this.ensureIndexes();
    const res = await this.db.collection(MONGO_LOCKS_COL).deleteOne({ _id: key as never, token: ownerToken });
    return res.deletedCount > 0;
  }

  async incrWindow(key: string, windowSec: number): Promise<{ count: number; ttlSec: number }> {
    await this.ensureIndexes();
    const now = new Date();
    const col = this.db.collection(MONGO_COUNTERS_COL);
    await col.deleteOne({ _id: key as never, expiresAt: { $lte: now } });
    const nextExp = new Date(now.getTime() + Math.max(1, windowSec) * 1000);
    const doc = await col.findOneAndUpdate(
      { _id: key as never },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: nextExp } },
      { upsert: true, returnDocument: 'after' },
    );
    const count = Number(doc?.count || 1);
    const exp = doc?.expiresAt instanceof Date ? doc.expiresAt.getTime() : nextExp.getTime();
    return { count, ttlSec: Math.max(1, Math.ceil((exp - Date.now()) / 1000)) };
  }

  async getWindow(key: string): Promise<{ count: number; ttlSec: number }> {
    await this.ensureIndexes();
    const doc = await this.db.collection(MONGO_COUNTERS_COL).findOne({ _id: key as never, expiresAt: { $gt: new Date() } });
    if (!doc) return { count: 0, ttlSec: 0 };
    const exp = doc.expiresAt instanceof Date ? doc.expiresAt.getTime() : Date.now();
    return { count: Number(doc.count || 0), ttlSec: Math.max(0, Math.ceil((exp - Date.now()) / 1000)) };
  }

  async addDistinct(key: string, member: string, windowSec: number): Promise<{ count: number; ttlSec: number }> {
    await this.ensureIndexes();
    const now = new Date();
    const col = this.db.collection(MONGO_COUNTERS_COL);
    await col.deleteOne({ _id: key as never, expiresAt: { $lte: now } });
    const nextExp = new Date(now.getTime() + Math.max(1, windowSec) * 1000);
    const doc = await col.findOneAndUpdate(
      { _id: key as never },
      { $addToSet: { members: member }, $setOnInsert: { expiresAt: nextExp } },
      { upsert: true, returnDocument: 'after' },
    );
    const members = Array.isArray(doc?.members) ? doc.members : [member];
    const exp = doc?.expiresAt instanceof Date ? doc.expiresAt.getTime() : nextExp.getTime();
    return { count: members.length, ttlSec: Math.max(1, Math.ceil((exp - Date.now()) / 1000)) };
  }

  async consumeNonce(key: string, ttlSec: number): Promise<boolean> {
    await this.ensureIndexes();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Math.max(1, ttlSec) * 1000);
    const col = this.db.collection(MONGO_KV_COL);
    await col.deleteOne({ _id: key as never, expiresAt: { $lte: now } });
    try {
      await col.insertOne({ _id: key as never, value: '1', expiresAt });
      return true;
    } catch {
      return false;
    }
  }

  async atomicUpdateJson<T, R>(
    key: string,
    defaultTtlSec: number,
    updater: (current: T | null) => { next: T | null; ttlSec?: number; result: R },
  ): Promise<R> {
    const lockKey = `${key}:__mtx`;
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    let locked = false;
    for (let i = 0; i < 60; i++) {
      locked = await this.acquireLock(lockKey, token, 3000);
      if (locked) break;
      await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 20)));
    }
    if (!locked) throw new Error('otp_atomic_lock_timeout');
    try {
      await this.ensureIndexes();
      const doc = await this.db.collection(MONGO_KV_COL).findOne({ _id: key as never, expiresAt: { $gt: new Date() } });
      let parsed: T | null = null;
      let ttlLeft = -1;
      if (doc && typeof doc.value === 'string') {
        try { parsed = JSON.parse(doc.value) as T; } catch { parsed = null; }
        if (doc.expiresAt instanceof Date) {
          ttlLeft = Math.max(1, Math.ceil((doc.expiresAt.getTime() - Date.now()) / 1000));
        }
      }
      const { next, ttlSec, result } = updater(parsed);
      if (next === null) {
        await this.del(key);
      } else {
        await this.set(key, JSON.stringify(next), ttlSec ?? (ttlLeft > 0 ? ttlLeft : defaultTtlSec));
      }
      return result;
    } finally {
      await this.releaseLock(lockKey, token).catch(() => undefined);
    }
  }

  private async addCounterAtomic(key: string, delta: number, windowSec: number): Promise<number> {
    const col = this.db.collection(MONGO_COUNTERS_COL);
    const now = new Date();
    if (delta > 0) {
      await col.deleteOne({ _id: key as never, expiresAt: { $lte: now } });
    }
    const nextExp = new Date(now.getTime() + Math.max(1, windowSec) * 1000);
    const doc = await col.findOneAndUpdate(
      { _id: key as never },
      { $inc: { count: delta }, $setOnInsert: { expiresAt: nextExp } },
      { upsert: delta > 0, returnDocument: 'after' },
    );
    const val = Number(doc?.count || 0);
    if (val < 0) {
      await col.updateOne({ _id: key as never }, { $set: { count: 0 } });
      return 0;
    }
    return val;
  }

  async reserveBudgetAtomic(params: BudgetReservationParams): Promise<BudgetReservationResult> {
    const lockKey = 'khime:otp_budget:__mtx';
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    let locked = false;
    for (let i = 0; i < 60; i++) {
      locked = await this.acquireLock(lockKey, token, 3000);
      if (locked) break;
      await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 20)));
    }
    if (!locked) throw new Error('otp_atomic_lock_timeout');
    try {
      const [m1, h1, d1, cost] = await Promise.all([
        this.getWindow(BUDGET_KEYS.m1),
        this.getWindow(BUDGET_KEYS.h1),
        this.getWindow(BUDGET_KEYS.d1),
        this.getWindow(BUDGET_KEYS.cost),
      ]);
      const snap = { global1m: m1.count, global1h: h1.count, global24h: d1.count, dailyCostIrr: cost.count };
      if (m1.count + 1 > params.maxPerMin) {
        return { allowed: false, reason: 'global_min_cap', retryAfterSec: Math.max(10, m1.ttlSec || 60), counts: snap, reservedCostIrr: 0 };
      }
      if (h1.count + 1 > params.maxPerHour) {
        return { allowed: false, reason: 'global_hour_cap', retryAfterSec: Math.max(60, h1.ttlSec || 3600), counts: snap, reservedCostIrr: 0 };
      }
      if (d1.count + 1 > params.maxPerDay) {
        return { allowed: false, reason: 'global_day_cap', retryAfterSec: Math.max(300, d1.ttlSec || 3600), counts: snap, reservedCostIrr: 0 };
      }
      if (cost.count + params.costIrr > params.dailyCostCapIrr) {
        return { allowed: false, reason: 'daily_cost_cap', retryAfterSec: Math.max(300, cost.ttlSec || 3600), counts: snap, reservedCostIrr: 0 };
      }
      const addCost = Math.max(0, Math.round(params.costIrr));
      const [nm1, nh1, nd1, ncost] = await Promise.all([
        this.addCounterAtomic(BUDGET_KEYS.m1, 1, 60),
        this.addCounterAtomic(BUDGET_KEYS.h1, 1, 3600),
        this.addCounterAtomic(BUDGET_KEYS.d1, 1, 86400),
        this.addCounterAtomic(BUDGET_KEYS.cost, addCost, 86400),
      ]);
      return {
        allowed: true,
        reason: 'ok',
        retryAfterSec: 0,
        counts: { global1m: nm1, global1h: nh1, global24h: nd1, dailyCostIrr: ncost },
        reservedCostIrr: addCost,
      };
    } finally {
      await this.releaseLock(lockKey, token).catch(() => undefined);
    }
  }

  async refundBudgetAtomic(costIrr: number): Promise<void> {
    const lockKey = 'khime:otp_budget:__mtx';
    const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    let locked = false;
    for (let i = 0; i < 40; i++) {
      locked = await this.acquireLock(lockKey, token, 3000);
      if (locked) break;
      await new Promise((r) => setTimeout(r, 15));
    }
    if (!locked) return;
    try {
      const decCost = Math.max(0, Math.round(costIrr));
      await Promise.all([
        this.addCounterAtomic(BUDGET_KEYS.m1, -1, 60),
        this.addCounterAtomic(BUDGET_KEYS.h1, -1, 3600),
        this.addCounterAtomic(BUDGET_KEYS.d1, -1, 86400),
        this.addCounterAtomic(BUDGET_KEYS.cost, -decCost, 86400),
      ]);
    } finally {
      await this.releaseLock(lockKey, token).catch(() => undefined);
    }
  }

  async getBudgetSnapshot() {
    const [m1, h1, d1, cost] = await Promise.all([
      this.getWindow(BUDGET_KEYS.m1),
      this.getWindow(BUDGET_KEYS.h1),
      this.getWindow(BUDGET_KEYS.d1),
      this.getWindow(BUDGET_KEYS.cost),
    ]);
    return {
      global1m: m1.count,
      global1h: h1.count,
      global24h: d1.count,
      dailyCostIrr: cost.count,
    };
  }
}

// ---------------------------------------------------------------------------
// Active Backend Resolver (STRICT Fail-Closed in Production)
// ---------------------------------------------------------------------------

const memoryBackend = new MemoryOtpBackend();
const redisBackend = new RedisOtpBackend();
let mongoBackend: MongoOtpBackend | null = null;
let overrideBackend: OtpBackend | null = null;

export function setOtpMongoDb(db: Db | null): void {
  mongoBackend = db ? new MongoOtpBackend(db) : null;
}

export function setOtpBackendForTest(backend: OtpBackend | null): void {
  overrideBackend = backend;
}

export function createIsolatedMemoryOtpBackend(): MemoryOtpBackend {
  return new MemoryOtpBackend();
}

export function getOtpBackendHealth(): { mode: 'redis' | 'mongo' | 'memory' | 'unavailable'; productionFailClosed: boolean } {
  if (overrideBackend) return { mode: overrideBackend.mode, productionFailClosed: process.env.NODE_ENV === 'production' };
  try {
    if (redisClient && redisClient.status === 'ready') {
      return { mode: 'redis', productionFailClosed: process.env.NODE_ENV === 'production' };
    }
  } catch { /* ignore */ }
  if (mongoBackend) return { mode: 'mongo', productionFailClosed: process.env.NODE_ENV === 'production' };
  if (process.env.NODE_ENV === 'production') {
    return { mode: 'unavailable', productionFailClosed: true };
  }
  return { mode: 'memory', productionFailClosed: false };
}

export function getOtpBackend(): OtpBackend {
  if (overrideBackend) return overrideBackend;
  try {
    if (redisClient && redisClient.status === 'ready') {
      return redisBackend;
    }
  } catch {
    // ignore
  }
  if (mongoBackend) return mongoBackend;

  // CRITICAL: Never silently fall back to process-local RAM in production!
  if (process.env.NODE_ENV === 'production') {
    throw new OtpStorageUnavailableError();
  }
  return memoryBackend;
}

export function resetMemoryOtpBackendForTest(): void {
  memoryBackend.reset();
}
