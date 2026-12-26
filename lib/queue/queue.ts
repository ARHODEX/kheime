/**
 * BullMQ job-queue infrastructure — additive and fail-safe.
 *
 * Design goals (live users, must not break anything):
 *  - Fully gated behind QUEUE_ENABLED=1 AND a reachable REDIS_URL.
 *  - `bullmq`/`ioredis` are imported LAZILY, only when enabled — so this file is safe to
 *    deploy BEFORE `npm i bullmq` and before Redis exists (the imports never run).
 *  - Uses its OWN dedicated Redis connection — it never touches the existing
 *    lib/persistence/redisClient (OTP/Jam), so nothing else changes behaviour.
 *  - `enqueue()` returns false when the queue is unavailable; every caller MUST fall back to
 *    running the work inline, so behaviour is identical to today when the queue is off/down.
 *
 * Usage in a route:
 *   const queued = await enqueue('media', 'thumbnail', { id });
 *   if (!queued) await doWorkInline();   // ← identical to current behaviour
 */

// Type-only imports are erased at build time (tsx/esbuild) — safe even if bullmq isn't installed.
// @ts-ignore bullmq is an optional lazy dependency
import type { Queue, Worker, Job, JobsOptions, Processor } from 'bullmq';

// Evaluated inside initQueueInfra() — NOT at module load. ES imports run before server.ts
// calls dotenv.config(), so reading process.env at the top level here would always see the
// flag unset and disable the queue. We read it at init time, after env is loaded.
let enabled = false;

// @ts-ignore bullmq is an optional lazy dependency
let bull: any = null;
let connection: import('ioredis').Redis | null = null;
let ready = false;
let initStarted = false;
const queues = new Map<string, Queue>();
const workers: Worker[] = [];

/** True only when the queue is enabled AND Redis connected. Callers use this to decide. */
export function queueReady(): boolean {
  return enabled && ready;
}

/**
 * Connect to Redis and load BullMQ. Safe to call once at startup. On ANY failure it logs and
 * leaves the queue disabled (callers fall back to inline) — it never throws or exits.
 */
export async function initQueueInfra(): Promise<void> {
  if (initStarted) return;
  initStarted = true;
  // Read the flag now (after dotenv has loaded), not at module-import time.
  enabled = process.env.QUEUE_ENABLED === '1' && !!(process.env.REDIS_URL || '').trim();
  if (!enabled) {
    console.log('[Queue] disabled (QUEUE_ENABLED!=1 or REDIS_URL empty) — jobs run inline');
    return;
  }
  try {
    const { default: IORedis } = await import('ioredis');
    // @ts-ignore optional bullmq import
    bull = await import('bullmq');
    // BullMQ requires maxRetriesPerRequest=null on its connection.
    connection = new IORedis(process.env.REDIS_URL as string, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: true,
    });
    connection.on('error', (e: Error) => console.warn('[Queue] redis error:', e?.message));
    await connection.connect();
    await connection.ping();
    ready = true;
    console.log('[Queue] connected — background processing enabled');
  } catch (err) {
    ready = false;
    console.error('[Queue] init failed — falling back to inline execution:', (err as Error)?.message);
  }
}

function getQueue(name: string): Queue | null {
  if (!queueReady() || !bull || !connection) return null;
  let q = queues.get(name);
  if (!q) {
    q = new bull.Queue(name, { connection });
    q.on('error', (e: Error) => console.warn(`[Queue:${name}] error:`, e?.message));
    queues.set(name, q);
  }
  return q;
}

const DEFAULT_JOB_OPTS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: 1000,
  removeOnFail: 5000,
};

/**
 * Enqueue a job. Returns true if it was accepted by the queue, false if the queue is
 * unavailable — in which case the CALLER must perform the work inline.
 */
export async function enqueue(
  queueName: string,
  jobName: string,
  data: Record<string, unknown>,
  opts?: JobsOptions,
): Promise<boolean> {
  const q = getQueue(queueName);
  if (!q) return false;
  try {
    await q.add(jobName, data, { ...DEFAULT_JOB_OPTS, ...opts });
    return true;
  } catch (err) {
    console.warn(`[Queue:${queueName}] enqueue failed (will run inline):`, (err as Error)?.message);
    return false;
  }
}

/** Register a worker for a queue. No-op when the queue is disabled. */
export function registerWorker(
  queueName: string,
  processor: Processor,
  opts?: { concurrency?: number },
): void {
  if (!queueReady() || !bull || !connection) return;
  const worker = new bull.Worker(queueName, processor, {
    connection,
    concurrency: opts?.concurrency ?? 2,
  });
  worker.on('failed', (job: Job | undefined, err: Error) =>
    console.warn(`[Queue:${queueName}] job ${job?.id} failed:`, err?.message),
  );
  worker.on('error', (err: Error) => console.warn(`[Queue:${queueName}] worker error:`, err?.message));
  workers.push(worker);
}

/** Graceful shutdown (optional — call on SIGTERM if desired). */
export async function closeQueueInfra(): Promise<void> {
  try {
    await Promise.all(workers.map((w) => w.close()));
    await Promise.all([...queues.values()].map((q) => q.close()));
    if (connection) await connection.quit();
  } catch { /* ignore */ }
}
