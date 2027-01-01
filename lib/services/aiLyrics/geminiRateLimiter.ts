/**
 * Global Gemini request pacer & adaptive 429 cooldown tracker for AI Lyrics Studio.
 * Smooths chunk bursts so consecutive tracks do not trip RPM / RESOURCE_EXHAUSTED limits,
 * and honors server-provided Retry-After delays accurately.
 */

export interface GeminiRateLimiterSnapshot {
  minIntervalMs: number;
  cooldownUntilMs: number;
  cooldownRemainingMs: number;
  consecutive429s: number;
  total429Hits: number;
  totalSlotsIssued: number;
  last429AtMs: number | null;
}

const BASE_MIN_INTERVAL_MS = Math.max(
  0,
  Number(process.env.GEMINI_STUDIO_MIN_INTERVAL_MS ?? 2600) || 2600,
);
const MAX_MIN_INTERVAL_MS = 12_000;
const MAX_COOLDOWN_MS = 65_000;

let tailPromise: Promise<void> = Promise.resolve();
let lastDispatchAtMs = 0;
let dynamicMinIntervalMs = BASE_MIN_INTERVAL_MS;
let cooldownUntilMs = 0;
let consecutive429s = 0;
let total429Hits = 0;
let totalSlotsIssued = 0;
let last429AtMs: number | null = null;

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error(String(signal.reason || 'CANCELLED')));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error(String(signal?.reason || 'CANCELLED')));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function isRateLimitError(err: unknown): boolean {
  const status = (err as { status?: number; code?: number | string })?.status;
  if (status === 429) return true;
  const code = String((err as { code?: string | number })?.code || '');
  if (code === '429' || code === 'RESOURCE_EXHAUSTED') return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b429\b|RESOURCE_EXHAUSTED|rate[_\s-]?limit|too many requests|quota exceeded/i.test(msg);
}

/**
 * Extracts Retry-After delay (in ms) from HTTP headers, structured error payloads,
 * or Google RPC text like "Please retry in 34.2s" / `"retryDelay":"30s"`.
 */
export function parseRetryAfterMs(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;

  const maybeHeaders = (err as { headers?: Headers | Record<string, string | undefined> }).headers;
  if (maybeHeaders) {
    let rawVal: string | null | undefined;
    if (typeof (maybeHeaders as Headers).get === 'function') {
      rawVal = (maybeHeaders as Headers).get('retry-after');
    } else {
      rawVal =
        (maybeHeaders as Record<string, string | undefined>)['retry-after'] ||
        (maybeHeaders as Record<string, string | undefined>)['Retry-After'];
    }
    if (rawVal) {
      const asNum = Number(rawVal);
      if (Number.isFinite(asNum) && asNum > 0) {
        return Math.min(MAX_COOLDOWN_MS, Math.round(asNum * 1000));
      }
      const asDate = Date.parse(rawVal);
      if (Number.isFinite(asDate) && asDate > Date.now()) {
        return Math.min(MAX_COOLDOWN_MS, Math.round(asDate - Date.now()));
      }
    }
  }

  const msg = err instanceof Error ? err.message : String(err);
  const rpcDelayMatch = msg.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)\s*s/i);
  if (rpcDelayMatch) {
    const sec = Number(rpcDelayMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(MAX_COOLDOWN_MS, Math.round(sec * 1000));
    }
  }

  const textMatch = msg.match(/retry\s+(?:after|in)\s+(\d+(?:\.\d+)?)\s*(ms|s|sec|seconds|m|min)?/i);
  if (textMatch) {
    const val = Number(textMatch[1]);
    const unit = (textMatch[2] || 's').toLowerCase();
    if (Number.isFinite(val) && val > 0) {
      const mult = unit === 'ms' ? 1 : unit === 'm' || unit === 'min' ? 60_000 : 1000;
      return Math.min(MAX_COOLDOWN_MS, Math.round(val * mult));
    }
  }

  return null;
}

/**
 * Reserves a paced dispatch slot so concurrent or consecutive chunks never flood Gemini.
 */
export async function scheduleGeminiSlot(opts?: {
  signal?: AbortSignal;
  minIntervalMsOverride?: number;
}): Promise<{ waitedMs: number }> {
  let waitedMs = 0;
  let release!: () => void;
  const prev = tailPromise;
  tailPromise = new Promise<void>((res) => {
    release = res;
  });

  await prev;
  try {
    const effectiveInterval =
      opts?.minIntervalMsOverride !== undefined
        ? Math.max(0, opts.minIntervalMsOverride)
        : dynamicMinIntervalMs;
    const now = Date.now();
    const earliestByInterval = lastDispatchAtMs > 0 ? lastDispatchAtMs + effectiveInterval : now;
    const earliest = Math.max(now, earliestByInterval, cooldownUntilMs);
    const delayMs = earliest - now;
    if (delayMs > 0) {
      waitedMs = delayMs;
      await sleepWithAbort(delayMs, opts?.signal);
    }
    lastDispatchAtMs = Date.now();
    totalSlotsIssued += 1;
    return { waitedMs };
  } finally {
    release();
  }
}

/**
 * Records a 429 hit, widens the dynamic inter-request interval, and sets a global cooldown.
 * Returns the recommended wait time in ms before retrying.
 */
export function recordGeminiRateLimitHit(err: unknown, baseRetryDelayMs = 4500): number {
  consecutive429s += 1;
  total429Hits += 1;
  last429AtMs = Date.now();

  dynamicMinIntervalMs = Math.min(
    MAX_MIN_INTERVAL_MS,
    Math.round(Math.max(BASE_MIN_INTERVAL_MS, dynamicMinIntervalMs) * 1.45),
  );

  const serverSuggested = parseRetryAfterMs(err);
  const expBackoff = Math.min(
    MAX_COOLDOWN_MS,
    Math.round(baseRetryDelayMs * Math.pow(2, Math.min(4, consecutive429s - 1))),
  );
  const jitter = Math.floor(Math.random() * 1200);
  const delayMs = Math.min(MAX_COOLDOWN_MS, Math.max(serverSuggested || 0, expBackoff) + jitter);

  cooldownUntilMs = Math.max(cooldownUntilMs, Date.now() + delayMs);
  return delayMs;
}

/**
 * Slowly relaxes pacing back toward baseline once requests succeed cleanly.
 */
export function recordGeminiRateLimitSuccess(): void {
  if (consecutive429s > 0) {
    consecutive429s = 0;
  }
  if (dynamicMinIntervalMs > BASE_MIN_INTERVAL_MS) {
    dynamicMinIntervalMs = Math.max(BASE_MIN_INTERVAL_MS, Math.round(dynamicMinIntervalMs * 0.88));
  }
}

export function getGeminiRateLimiterSnapshot(): GeminiRateLimiterSnapshot {
  const now = Date.now();
  return {
    minIntervalMs: dynamicMinIntervalMs,
    cooldownUntilMs,
    cooldownRemainingMs: Math.max(0, cooldownUntilMs - now),
    consecutive429s,
    total429Hits,
    totalSlotsIssued,
    last429AtMs,
  };
}

export function resetGeminiRateLimiterForTests(): void {
  tailPromise = Promise.resolve();
  lastDispatchAtMs = 0;
  dynamicMinIntervalMs = BASE_MIN_INTERVAL_MS;
  cooldownUntilMs = 0;
  consecutive429s = 0;
  total429Hits = 0;
  totalSlotsIssued = 0;
  last429AtMs = null;
}
