/** Client cache + batch fetch for global track play counts (refreshed every ~4h). */

const CACHE_KEY = 'khime:trackPlayCounts:v1';
const TTL_MS = 4 * 60 * 60 * 1000;
const BATCH_SIZE = 60;

type CacheDoc = {
  counts: Record<string, number>;
  fetchedAt: number;
};

function readCache(): CacheDoc {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return { counts: {}, fetchedAt: 0 };
    const parsed = JSON.parse(raw) as CacheDoc;
    if (!parsed || typeof parsed !== 'object' || !parsed.counts) {
      return { counts: {}, fetchedAt: 0 };
    }
    return parsed;
  } catch {
    return { counts: {}, fetchedAt: 0 };
  }
}

function writeCache(doc: CacheDoc) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(doc));
  } catch {
    /* quota / private mode */
  }
}

export function formatTrackPlayCount(n: number | undefined | null): string {
  if (n == null || !Number.isFinite(n) || n < 1) return '';
  if (n < 1000) return n.toLocaleString('fa-IR');
  if (n < 1_000_000) {
    const k = n / 1000;
    if (k >= 100) return `${Math.round(k).toLocaleString('fa-IR')}K`;
    const label = k >= 10 ? String(Math.round(k)) : k.toFixed(1).replace(/\.0$/, '');
    return `${label}K`;
  }
  const m = n / 1_000_000;
  if (m >= 100) return `${Math.round(m).toLocaleString('fa-IR')}M`;
  const label = m >= 10 ? String(Math.round(m)) : m.toFixed(1).replace(/\.0$/, '');
  return `${label}M`;
}

export async function resolveTrackPlayCounts(paths: string[]): Promise<Record<string, number>> {
  const unique = [...new Set(paths.map((p) => String(p || '').trim()).filter(Boolean))];
  if (!unique.length) return {};

  const cache = readCache();
  const now = Date.now();
  const cacheFresh = now - cache.fetchedAt < TTL_MS;
  const out: Record<string, number> = {};
  const needFetch: string[] = [];

  for (const p of unique) {
    if (cacheFresh && cache.counts[p] !== undefined) {
      out[p] = cache.counts[p];
    } else {
      needFetch.push(p);
    }
  }

  if (!needFetch.length) return out;

  try {
    const merged = { ...cache.counts };
    for (let i = 0; i < needFetch.length; i += BATCH_SIZE) {
      const chunk = needFetch.slice(i, i + BATCH_SIZE);
      const qs = encodeURIComponent(chunk.join(','));
      const res = await fetch(`/api/tracks/play-counts?paths=${qs}`, { credentials: 'include' });
      if (!res.ok) break;
      const data = (await res.json()) as { counts?: Record<string, number> };
      Object.assign(merged, data.counts ?? {});
    }
    writeCache({ counts: merged, fetchedAt: now });
    for (const p of unique) {
      out[p] = merged[p] ?? cache.counts[p] ?? 0;
    }
  } catch {
    for (const p of unique) {
      if (out[p] === undefined) out[p] = cache.counts[p] ?? 0;
    }
  }

  return out;
}
