import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { utcDayKey } from './platformAnalytics';

const DOC_ID = 'api_request_metrics_v1';
const MAX_PATH_SAMPLES = 40;

export type RequestCategory =
  | 'music'
  | 'cover'
  | 'playlist'
  | 'auth'
  | 'user'
  | 'namayeh'
  | 'lyrics'
  | 'admin'
  | 'static'
  | 'other';

export type DailyRequestRow = {
  total: number;
  byCategory: Record<RequestCategory, number>;
  byStatus: Record<string, number>;
  topPaths: Record<string, number>;
};

export type RequestMetricsDoc = {
  version: 1;
  days: Record<string, DailyRequestRow>;
};

function emptyRow(): DailyRequestRow {
  return {
    total: 0,
    byCategory: {
      music: 0,
      cover: 0,
      playlist: 0,
      auth: 0,
      user: 0,
      namayeh: 0,
      lyrics: 0,
      admin: 0,
      static: 0,
      other: 0,
    },
    byStatus: {},
    topPaths: {},
  };
}

async function loadDoc(store: MontiboxDataStore): Promise<RequestMetricsDoc> {
  const raw = await store.loadAppDocument<RequestMetricsDoc>(DOC_ID);
  if (raw && raw.version === 1 && raw.days && typeof raw.days === 'object') {
    return raw;
  }
  return { version: 1, days: {} };
}

async function saveDoc(store: MontiboxDataStore, doc: RequestMetricsDoc): Promise<void> {
  await store.saveAppDocument(DOC_ID, doc);
}

export function normalizeRequestPath(pathname: string): string {
  let p = String(pathname || '/').split('?')[0] || '/';
  if (!p.startsWith('/')) p = `/${p}`;
  p = p
    .replace(/\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '/:id')
    .replace(/\/api\/stream\/[^/]+/i, '/api/stream/:file')
    .replace(/\/api\/user\/photo\/[^/]+\/[^/]+/i, '/api/user/photo/:user/:file')
    .replace(/\/api\/user\/banner\/[^/]+/i, '/api/user/banner/:user')
    .replace(/\/api\/playlist\/cover\/[^/]+\/[^/]+/i, '/api/playlist/cover/:owner/:id')
    .replace(/\/api\/namayeh\/media\/[^/]+/i, '/api/namayeh/media/:id')
    .replace(/\/api\/users\/[^/]+/i, '/api/users/:user')
    .replace(/\/api\/user\/playlists\/[^/]+/i, '/api/user/playlists/:id');
  if (p.length > 120) p = `${p.slice(0, 117)}…`;
  return p;
}

export function categorizeRequestPath(pathname: string): RequestCategory {
  const p = String(pathname || '').split('?')[0] || '/';
  if (p.startsWith('/api/admin')) return 'admin';
  if (p.startsWith('/api/auth') || p.startsWith('/api/otp')) return 'auth';
  if (p.startsWith('/api/cover') || p.includes('/cover')) return 'cover';
  if (p.startsWith('/api/stream') || p.startsWith('/api/music') || p.startsWith('/api/tracks')) return 'music';
  if (p.startsWith('/api/playlists') || p.startsWith('/api/playlist') || p.startsWith('/api/albums')) return 'playlist';
  if (p.startsWith('/api/namayeh')) return 'namayeh';
  if (p.startsWith('/api/lyrics')) return 'lyrics';
  if (p.startsWith('/api/user') || p.startsWith('/api/users') || p.startsWith('/api/profile')) return 'user';
  if (p.startsWith('/assets') || p.startsWith('/dist') || p.endsWith('.js') || p.endsWith('.css')) return 'static';
  return 'other';
}

const flushQueue: Array<{ store: MontiboxDataStore; day: string; path: string; status: number; category: RequestCategory }> = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function flushMetrics(store: MontiboxDataStore): Promise<void> {
  if (flushQueue.length === 0) return;
  const batch = flushQueue.splice(0, flushQueue.length);
  const doc = await loadDoc(store);
  for (const item of batch) {
    if (!doc.days[item.day]) doc.days[item.day] = emptyRow();
    const row = doc.days[item.day];
    row.total += 1;
    row.byCategory[item.category] = (row.byCategory[item.category] || 0) + 1;
    const sk = String(item.status);
    row.byStatus[sk] = (row.byStatus[sk] || 0) + 1;
    row.topPaths[item.path] = (row.topPaths[item.path] || 0) + 1;
  }
  for (const day of Object.keys(doc.days)) {
    const paths = doc.days[day].topPaths;
    const entries = Object.entries(paths).sort((a, b) => b[1] - a[1]);
    if (entries.length > MAX_PATH_SAMPLES) {
      doc.days[day].topPaths = Object.fromEntries(entries.slice(0, MAX_PATH_SAMPLES));
    }
  }
  const keys = Object.keys(doc.days).sort();
  while (keys.length > 90) {
    const oldest = keys.shift();
    if (oldest) delete doc.days[oldest];
  }
  await saveDoc(store, doc);
}

function scheduleFlush(store: MontiboxDataStore): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushMetrics(store).catch((e) => console.error('[RequestMetrics] flush failed', e));
  }, 2500);
}

export function createRequestMetricsMiddleware(store: MontiboxDataStore) {
  return (req: { path?: string; originalUrl?: string }, res: { statusCode: number; on: (ev: string, fn: () => void) => void }, next: () => void) => {
    const pathRaw = String(req.originalUrl || req.path || '/').split('?')[0];
    if (!pathRaw.startsWith('/api')) {
      next();
      return;
    }
    res.on('finish', () => {
      flushQueue.push({
        store,
        day: utcDayKey(),
        path: normalizeRequestPath(pathRaw),
        status: res.statusCode || 0,
        category: categorizeRequestPath(pathRaw),
      });
      scheduleFlush(store);
    });
    next();
  };
}

export async function summarizeRequestMetrics(store: MontiboxDataStore, lastDays: number) {
  const doc = await loadDoc(store);
  const n = Math.max(1, Math.min(90, Math.floor(lastDays)));
  const dates: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    dates.push(utcDayKey(d));
  }
  const days = dates.map((date) => ({
    date,
    row: doc.days[date] ? JSON.parse(JSON.stringify(doc.days[date])) as DailyRequestRow : emptyRow(),
  }));
  const totals = emptyRow();
  const pathAgg = new Map<string, { count: number; category: RequestCategory }>();
  for (const { row } of days) {
    totals.total += row.total;
    for (const k of Object.keys(totals.byCategory) as RequestCategory[]) {
      totals.byCategory[k] += row.byCategory[k] || 0;
    }
    for (const [sk, c] of Object.entries(row.byStatus)) {
      totals.byStatus[sk] = (totals.byStatus[sk] || 0) + c;
    }
    for (const [p, c] of Object.entries(row.topPaths)) {
      const prev = pathAgg.get(p);
      if (prev) prev.count += c;
      else pathAgg.set(p, { count: c, category: categorizeRequestPath(p) });
    }
  }
  const topPathsAll = [...pathAgg.entries()]
    .map(([path, v]) => ({ path, count: v.count, category: v.category }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 50);
  return { days, totals, topPathsAll };
}
