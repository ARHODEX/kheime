import type { DistributedLeaseRecord, MontiboxDataStore } from './montiboxDataStore';

const fallbackQueues = new WeakMap<object, Map<string, Promise<unknown>>>();

function enqueueFallback<T>(store: object, key: string, fn: () => Promise<T>): Promise<T> {
  let map = fallbackQueues.get(store);
  if (!map) {
    map = new Map();
    fallbackQueues.set(store, map);
  }
  const prev = map.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  const sentinel = run.then(
    () => undefined,
    () => undefined,
  );
  map.set(key, sentinel);
  return run.finally(() => {
    if (map?.get(key) === sentinel) {
      map.delete(key);
    }
  });
}

type StoreLike = Pick<MontiboxDataStore, 'loadAppDocument' | 'saveAppDocument'> &
  Partial<
    Pick<
      MontiboxDataStore,
      | 'mutateAppDocument'
      | 'acquireDistributedLease'
      | 'renewDistributedLease'
      | 'releaseDistributedLease'
      | 'readDistributedLease'
    >
  >;

export async function atomicMutateAppDocument<T = unknown, R = void>(
  store: MontiboxDataStore | StoreLike,
  docId: string,
  mutator: (current: T | null) => Promise<{ next: T; result: R; write?: boolean }> | { next: T; result: R; write?: boolean },
  opts?: { maxRetries?: number },
): Promise<R> {
  const s = store as StoreLike;
  if (typeof s.mutateAppDocument === 'function') {
    return s.mutateAppDocument<T, R>(docId, mutator, opts);
  }
  return enqueueFallback(store as object, `doc:${docId}`, async () => {
    const current = await s.loadAppDocument<T>(docId);
    const out = await mutator(current);
    if (out.write === false) return out.result;
    await s.saveAppDocument(docId, out.next);
    return out.result;
  });
}

export async function atomicAcquireLease(
  store: MontiboxDataStore | StoreLike,
  leaseKey: string,
  ownerId: string,
  ttlMs: number,
  meta?: Record<string, unknown>,
): Promise<{ acquired: boolean; holder: DistributedLeaseRecord | null }> {
  const s = store as StoreLike;
  if (typeof s.acquireDistributedLease === 'function') {
    return s.acquireDistributedLease(leaseKey, ownerId, ttlMs, meta);
  }
  const safeTtl = Math.max(500, Math.round(ttlMs));
  return atomicMutateAppDocument<DistributedLeaseRecord, { acquired: boolean; holder: DistributedLeaseRecord | null }>(
    store,
    `lease_${leaseKey}`,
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

export async function atomicRenewLease(
  store: MontiboxDataStore | StoreLike,
  leaseKey: string,
  ownerId: string,
  ttlMs: number,
): Promise<boolean> {
  const s = store as StoreLike;
  if (typeof s.renewDistributedLease === 'function') {
    return s.renewDistributedLease(leaseKey, ownerId, ttlMs);
  }
  const safeTtl = Math.max(500, Math.round(ttlMs));
  return atomicMutateAppDocument<DistributedLeaseRecord, boolean>(store, `lease_${leaseKey}`, (existing) => {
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

export async function atomicReleaseLease(
  store: MontiboxDataStore | StoreLike,
  leaseKey: string,
  ownerId: string,
): Promise<boolean> {
  const s = store as StoreLike;
  if (typeof s.releaseDistributedLease === 'function') {
    return s.releaseDistributedLease(leaseKey, ownerId);
  }
  return atomicMutateAppDocument<DistributedLeaseRecord | null, boolean>(store, `lease_${leaseKey}`, (existing) => {
    if (!existing || existing.ownerId !== ownerId) {
      return { next: existing, result: false, write: false };
    }
    return { next: null, result: true, write: true };
  });
}

export async function atomicReadLease(
  store: MontiboxDataStore | StoreLike,
  leaseKey: string,
): Promise<DistributedLeaseRecord | null> {
  const s = store as StoreLike;
  if (typeof s.readDistributedLease === 'function') {
    return s.readDistributedLease(leaseKey);
  }
  const doc = await s.loadAppDocument<DistributedLeaseRecord | null>(`lease_${leaseKey}`);
  if (!doc || typeof doc.expiresAt !== 'number' || doc.expiresAt <= Date.now()) {
    return null;
  }
  return doc;
}
