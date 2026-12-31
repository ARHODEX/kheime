import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { resolveClientIp } from '../security/clientIp';

const DOC_ID = 'traffic_analytics_v1';
const RETENTION_DAYS = 90;
const FLUSH_DEBOUNCE_MS = 5000;
const MAX_KEYS_PER_DAY = 120;
const VISIT_DEDUPE_WINDOW_MS = 10_000;

export type TrafficDeviceKey = 'mobile' | 'desktop' | 'tablet' | 'eitaa' | 'other';

interface DayTrafficBucket {
  date: string; // YYYY-MM-DD in UTC
  visits: number;
  errors: number;
  serverErrors: number;
  clientErrors: number;
  byCountry: Record<string, number>;
  byRegion?: Record<string, number>;
  byDevice: Record<string, number>;
  byStatus: Record<string, number>;
  byReferrer?: Record<string, number>;
  bySearchKeyword?: Record<string, number>;
  topPaths: Record<string, number>;
  topErrorPaths: Record<string, number>;
}

interface TrafficAnalyticsDoc {
  version: 1;
  salt: string;
  days: Record<string, DayTrafficBucket>;
  updatedAt: number;
}

export interface TrafficAnalyticsReport {
  range: {
    days: number;
    from: string;
    to: string;
    timezone: 'UTC';
  };
  generatedAt: number;
  hasData: boolean;
  retentionDays: number;
  totals: {
    visits: number;
    previousVisits: number;
    visitsDeltaPct: number | null;
    errors: number;
    previousErrors: number;
    errorsDeltaPct: number | null;
    errorRatePct: number;
    busiestDay: { date: string | null; visits: number };
    countriesCount: number;
    knownCountriesCount: number;
  };
  series: Array<{
    date: string;
    visits: number;
    errors: number;
    serverErrors: number;
    clientErrors: number;
  }>;
  countries: Array<{
    code: string;
    label: string;
    visits: number;
    sharePct: number;
  }>;
  regions: Array<{
    name: string;
    visits: number;
    sharePct: number;
  }>;
  referrers: Array<{
    source: string;
    visits: number;
    sharePct: number;
  }>;
  searchKeywords: Array<{
    keyword: string;
    visits: number;
  }>;
  devices: Array<{
    key: TrafficDeviceKey;
    label: string;
    visits: number;
    sharePct: number;
  }>;
  errorBreakdown: Array<{
    status: string;
    count: number;
    sharePct: number;
  }>;
  topPaths: Array<{ path: string; visits: number }>;
  topErrorPaths: Array<{ path: string; status: string; count: number }>;
  disclaimer: string;
}

const COUNTRY_NAMES_FA: Record<string, string> = {
  IR: 'ایران',
  DE: 'آلمان',
  NL: 'هلند',
  FR: 'فرانسه',
  GB: 'بریتانیا',
  US: 'ایالات متحده',
  CA: 'کانادا',
  TR: 'ترکیه',
  AE: 'امارات',
  IQ: 'عراق',
  AF: 'افغانستان',
  SE: 'سوئد',
  FI: 'فنلاند',
  CH: 'سوئیس',
  IT: 'ایتالیا',
  ES: 'اسپانیا',
  RU: 'روسیه',
  CN: 'چین',
  JP: 'ژاپن',
  KR: 'کره جنوبی',
  IN: 'هند',
  AU: 'استرالیا',
  BR: 'برزیل',
  PL: 'لهستان',
  AT: 'اتریش',
  NO: 'نروژ',
  DK: 'دانمارک',
  BE: 'بلژیک',
  SA: 'عربستان سعودی',
  OM: 'عمان',
  QA: 'قطر',
  KW: 'کویت',
  AM: 'ارمنستان',
  AZ: 'آذربایجان',
  GE: 'گرجستان',
  SG: 'سنگاپور',
  MY: 'مالزی',
  PK: 'پاکستان',
  UNKNOWN: 'نامشخص',
};

const DEVICE_LABELS_FA: Record<TrafficDeviceKey, string> = {
  mobile: 'موبایل',
  desktop: 'دسکتاپ',
  tablet: 'تبلت',
  eitaa: 'برنامک ایتا',
  other: 'سایر',
};

const STATIC_EXT_RE = /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|mp3|wav|ogg|m4a|flac|aac|mp4|webm|pdf|zip|json|xml|txt|webmanifest)$/i;
const HEALTH_PROBE_UA_RE = /(?:kube-probe|elb-healthchecker|uptimerobot|pingdom|healthcheck|statuscake|prometheus)/i;

let cachedDoc: TrafficAnalyticsDoc | null = null;
let loadPromise: Promise<TrafficAnalyticsDoc> | null = null;
let flushTimer: NodeJS.Timeout | null = null;
let dirty = false;
const visitDedupe = new Map<string, number>();

function dateKeyUtc(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

function addDaysUtc(dateKey: string, delta: number): string {
  const d = new Date(`${dateKey}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function listDatesInclusive(from: string, to: string): string[] {
  const out: string[] = [];
  let cur = from;
  for (let i = 0; i < 400; i++) {
    out.push(cur);
    if (cur >= to) break;
    cur = addDaysUtc(cur, 1);
  }
  return out;
}

function emptyDay(date: string): DayTrafficBucket {
  return {
    date,
    visits: 0,
    errors: 0,
    serverErrors: 0,
    clientErrors: 0,
    byCountry: {},
    byRegion: {},
    byDevice: {},
    byStatus: {},
    byReferrer: {},
    bySearchKeyword: {},
    topPaths: {},
    topErrorPaths: {},
  };
}

function bumpCapped(map: Record<string, number>, key: string, by = 1, cap = MAX_KEYS_PER_DAY): void {
  if (!key) return;
  if (Object.prototype.hasOwnProperty.call(map, key)) {
    map[key] = (map[key] || 0) + by;
    return;
  }
  if (Object.keys(map).length < cap) {
    map[key] = by;
  }
}

function sanitizePath(raw: string): string {
  const clean = String(raw || '/')
    .split('?')[0]
    .split('#')[0]
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .trim();
  if (!clean) return '/';
  return (clean.startsWith('/') ? clean : `/${clean}`).slice(0, 120);
}

function readCountryCode(req: Request): string {
  const candidates = [
    req.headers['ar-real-country'],
    req.headers['cf-ipcountry'],
    req.headers['x-vercel-ip-country'],
    req.headers['x-parspack-country'],
    req.headers['x-geoip-country'],
    req.headers['x-country-code'],
    req.headers['x-forwarded-country'],
    req.headers['cloudfront-viewer-country'],
  ];
  for (const raw of candidates) {
    const val = (Array.isArray(raw) ? raw[0] : raw || '').toString().trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(val) && val !== 'XX' && val !== 'T1' && val !== 'ZZ') {
      return val;
    }
  }
  const acceptLang = String(req.headers['accept-language'] || '').toLowerCase();
  if (acceptLang.includes('fa-ir') || acceptLang.startsWith('fa')) {
    return 'IR';
  }
  return 'UNKNOWN';
}

function readRegionCity(req: Request): string {
  const candidates = [
    req.headers['cf-ipcity'],
    req.headers['x-vercel-ip-city'],
    req.headers['x-parspack-city'],
    req.headers['x-geoip-city'],
    req.headers['ar-real-city'],
    req.headers['cf-region'],
    req.headers['x-geoip-region'],
    req.headers['x-region-name'],
  ];
  for (const raw of candidates) {
    const val = (Array.isArray(raw) ? raw[0] : raw || '').toString().trim();
    if (!val || val.toLowerCase() === 'unknown') continue;
    try {
      return decodeURIComponent(val).replace(/[\u0000-\u001f\u007f<>]/g, '').slice(0, 48);
    } catch {
      return val.slice(0, 48);
    }
  }
  return '';
}

function parseReferrerAndKeyword(req: Request): { referrer: string; keyword: string } {
  const rawRef = String(req.headers.referer || req.headers.referrer || '').trim();
  if (!rawRef) return { referrer: '', keyword: '' };
  try {
    const parsed = new URL(rawRef);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const selfHost = String(req.headers.host || '').toLowerCase().split(':')[0].replace(/^www\./, '');
    if (!host || (selfHost && host === selfHost)) return { referrer: '', keyword: '' };
    let keyword = '';
    const isSearch =
      host.includes('google.') ||
      host.includes('bing.') ||
      host.includes('yandex.') ||
      host.includes('duckduckgo.') ||
      host.includes('yahoo.') ||
      host.includes('torob.') ||
      host.includes('search.');
    if (isSearch) {
      for (const p of ['q', 'query', 'p', 'text', 'wd']) {
        const val = parsed.searchParams.get(p);
        if (val && val.trim()) {
          keyword = val.trim().replace(/[\u0000-\u001f\u007f<>]/g, '').slice(0, 80);
          break;
        }
      }
    }
    return { referrer: host.slice(0, 80), keyword };
  } catch {
    return { referrer: '', keyword: '' };
  }
}

export function classifyTrafficDevice(req: Request): TrafficDeviceKey {
  const clientHeader = String(req.headers['x-khime-client'] || '').trim().toLowerCase();
  const reqPath = sanitizePath(req.path || req.originalUrl || '/');
  const ua = String(req.headers['user-agent'] || '').toLowerCase();

  if (clientHeader === 'eitaa' || reqPath === '/eitaa' || reqPath.startsWith('/eitaa/') || ua.includes('eitaa')) {
    return 'eitaa';
  }
  if (!ua) return 'other';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (/mobile|iphone|ipod|android|blackberry|opera mini|iemobile|wpdesktop/i.test(ua)) return 'mobile';
  if (/windows|macintosh|mac os x|linux|x11|cros/i.test(ua)) return 'desktop';
  return 'other';
}

function calcDeltaPct(current: number, previous: number): number | null {
  if (!Number.isFinite(previous) || previous <= 0) {
    return current > 0 ? null : 0;
  }
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function pct(num: number, den: number): number {
  if (!den || den <= 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

function isDuplicateVisit(hashKey: string, now: number): boolean {
  if (visitDedupe.size > 10_000) {
    for (const [k, exp] of visitDedupe.entries()) {
      if (exp <= now) visitDedupe.delete(k);
    }
    if (visitDedupe.size > 10_000) visitDedupe.clear();
  }
  const exp = visitDedupe.get(hashKey);
  if (exp && exp > now) return true;
  visitDedupe.set(hashKey, now + VISIT_DEDUPE_WINDOW_MS);
  return false;
}

function pruneDoc(doc: TrafficAnalyticsDoc, now: number): void {
  const cutoff = addDaysUtc(dateKeyUtc(now), -RETENTION_DAYS);
  for (const key of Object.keys(doc.days)) {
    if (key < cutoff) delete doc.days[key];
  }
}

async function getDoc(store: MontiboxDataStore): Promise<TrafficAnalyticsDoc> {
  if (cachedDoc) return cachedDoc;
  if (!loadPromise) {
    loadPromise = (async () => {
      const loaded = await store.loadAppDocument<TrafficAnalyticsDoc>(DOC_ID).catch(() => null);
      if (loaded && loaded.version === 1 && loaded.days && typeof loaded.days === 'object') {
        cachedDoc = {
          version: 1,
          salt: typeof loaded.salt === 'string' && loaded.salt ? loaded.salt : crypto.randomBytes(16).toString('hex'),
          days: loaded.days,
          updatedAt: Number(loaded.updatedAt || Date.now()),
        };
      } else {
        cachedDoc = {
          version: 1,
          salt: crypto.randomBytes(16).toString('hex'),
          days: {},
          updatedAt: Date.now(),
        };
      }
      return cachedDoc;
    })().finally(() => {
      loadPromise = null;
    });
  }
  return loadPromise;
}

function scheduleFlush(store: MontiboxDataStore): void {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (!dirty || !cachedDoc) return;
    dirty = false;
    const snap = cachedDoc;
    snap.updatedAt = Date.now();
    pruneDoc(snap, snap.updatedAt);
    void store.saveAppDocument(DOC_ID, snap).catch((err) => {
      dirty = true;
      console.error('[trafficAnalytics] flush failed:', err instanceof Error ? err.message : 'unknown');
    });
  }, FLUSH_DEBOUNCE_MS);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

function isVisitRequest(req: Request, pathStr: string): boolean {
  if (req.method !== 'GET') return false;
  if (pathStr.startsWith('/api/') || pathStr === '/api') return false;
  if (pathStr.startsWith('/assets/') || pathStr.startsWith('/socket.io')) return false;
  if (pathStr === '/favicon.ico' || pathStr === '/robots.txt' || pathStr === '/sitemap.xml' || pathStr === '/sw.js') {
    return false;
  }
  if (STATIC_EXT_RE.test(pathStr)) return false;
  const ua = String(req.headers['user-agent'] || '');
  if (HEALTH_PROBE_UA_RE.test(ua)) return false;
  const accept = String(req.headers.accept || '').toLowerCase();
  if (accept && !accept.includes('text/html') && !accept.includes('*/*')) return false;
  return true;
}

export async function recordTrafficEvent(
  store: MontiboxDataStore,
  req: Request,
  statusCode: number,
  now = Date.now(),
): Promise<void> {
  const pathStr = sanitizePath(req.path || req.originalUrl || '/');
  if (pathStr.startsWith('/socket.io') || pathStr === '/api/health' || pathStr === '/healthz') return;
  if (pathStr.startsWith('/api/admin/analytics/')) return;
  if (STATIC_EXT_RE.test(pathStr) && statusCode < 500) return;

  const doc = await getDoc(store);
  const dateKey = dateKeyUtc(now);
  if (!doc.days[dateKey]) doc.days[dateKey] = emptyDay(dateKey);
  const day = doc.days[dateKey];

  const isServerErr = statusCode >= 500 && statusCode <= 599;
  const isTrackableClientErr =
    statusCode >= 400 &&
    statusCode < 500 &&
    statusCode !== 401 &&
    (pathStr.startsWith('/api/') || isVisitRequest(req, pathStr));

  let changed = false;

  if (statusCode >= 200 && statusCode < 400 && isVisitRequest(req, pathStr)) {
    const ip = resolveClientIp(req).ip || 'unknown';
    const ua = String(req.headers['user-agent'] || '').slice(0, 80);
    const visitorHash = crypto.createHash('sha256').update(`${doc.salt}:${dateKey}:${ip}|${ua}`).digest('hex').slice(0, 16);
    if (!isDuplicateVisit(`${visitorHash}:${pathStr}`, now)) {
      const country = readCountryCode(req);
      const region = readRegionCity(req);
      const device = classifyTrafficDevice(req);
      const { referrer, keyword } = parseReferrerAndKeyword(req);
      day.visits += 1;
      bumpCapped(day.byCountry, country, 1, 80);
      if (region) {
        if (!day.byRegion) day.byRegion = {};
        bumpCapped(day.byRegion, region, 1, 60);
      }
      if (referrer) {
        if (!day.byReferrer) day.byReferrer = {};
        bumpCapped(day.byReferrer, referrer, 1, 60);
      }
      if (keyword) {
        if (!day.bySearchKeyword) day.bySearchKeyword = {};
        bumpCapped(day.bySearchKeyword, keyword, 1, 80);
      }
      bumpCapped(day.byDevice, device, 1, 10);
      bumpCapped(day.topPaths, pathStr, 1, MAX_KEYS_PER_DAY);
      changed = true;
    }
  }

  if (isServerErr || isTrackableClientErr) {
    day.errors += 1;
    if (isServerErr) day.serverErrors += 1;
    else day.clientErrors += 1;
    const statusKey = String(statusCode);
    bumpCapped(day.byStatus, statusKey, 1, 20);
    bumpCapped(day.topErrorPaths, `${statusKey} ${pathStr}`, 1, 80);
    changed = true;
  }

  if (changed) {
    scheduleFlush(store);
  }
}

export async function recordClientRuntimeError(
  store: MontiboxDataStore,
  req: Request,
  opts: { kind: string; path?: string; code?: string },
  now = Date.now(),
): Promise<{ recorded: boolean; deduped: boolean }> {
  const cleanKind = String(opts.kind || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 32);
  if (!cleanKind) return { recorded: false, deduped: false };

  const cleanPath = sanitizePath(opts.path || '/');
  const cleanCode = String(opts.code || '')
    .trim()
    .replace(/[^a-zA-Z0-9._:-]/g, '')
    .slice(0, 32);

  const doc = await getDoc(store);
  const dateKey = dateKeyUtc(now);
  if (!doc.days[dateKey]) doc.days[dateKey] = emptyDay(dateKey);
  const day = doc.days[dateKey];

  const ip = resolveClientIp(req).ip || 'unknown';
  const ua = String(req.headers['user-agent'] || '').slice(0, 80);
  const visitorHash = crypto
    .createHash('sha256')
    .update(`${doc.salt}:${dateKey}:${ip}|${ua}`)
    .digest('hex')
    .slice(0, 16);

  if (isDuplicateVisit(`cerr:${visitorHash}:${cleanKind}:${cleanPath}`, now)) {
    return { recorded: false, deduped: true };
  }

  day.errors += 1;
  day.clientErrors += 1;
  const statusKey = `CLIENT:${cleanKind}`;
  bumpCapped(day.byStatus, statusKey, 1, 20);
  const errorLabel = cleanCode ? `${cleanPath} (${cleanCode})` : cleanPath;
  bumpCapped(day.topErrorPaths, `${statusKey} ${errorLabel}`.slice(0, 140), 1, 80);
  scheduleFlush(store);
  return { recorded: true, deduped: false };
}

export function createTrafficAnalyticsMiddleware(store: MontiboxDataStore) {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.on('finish', () => {
      void recordTrafficEvent(store, req, res.statusCode).catch(() => undefined);
    });
    next();
  };
}

export async function buildTrafficAnalyticsReport(
  store: MontiboxDataStore,
  rawDays?: number | string,
): Promise<TrafficAnalyticsReport> {
  const doc = await getDoc(store);
  const parsed = Number(rawDays);
  const days = parsed === 14 ? 14 : parsed === 30 ? 30 : parsed === 90 ? 90 : 7;

  const today = dateKeyUtc(Date.now());
  const from = addDaysUtc(today, -(days - 1));
  const prevTo = addDaysUtc(from, -1);
  const prevFrom = addDaysUtc(prevTo, -(days - 1));

  const curDates = listDatesInclusive(from, today);
  const prevDates = listDatesInclusive(prevFrom, prevTo);

  let visits = 0;
  let errors = 0;
  let previousVisits = 0;
  let previousErrors = 0;
  const byCountry: Record<string, number> = {};
  const byRegion: Record<string, number> = {};
  const byDevice: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  const byReferrer: Record<string, number> = {};
  const bySearchKeyword: Record<string, number> = {};
  const topPathsMap: Record<string, number> = {};
  const topErrorPathsMap: Record<string, number> = {};

  let busiestDay: { date: string | null; visits: number } = { date: null, visits: 0 };

  const series = curDates.map((d) => {
    const bucket = doc.days[d];
    const v = Number(bucket?.visits || 0);
    const e = Number(bucket?.errors || 0);
    const se = Number(bucket?.serverErrors || 0);
    const ce = Number(bucket?.clientErrors || 0);
    visits += v;
    errors += e;
    if (v > busiestDay.visits) {
      busiestDay = { date: d, visits: v };
    }
    if (bucket) {
      for (const [k, n] of Object.entries(bucket.byCountry || {})) {
        byCountry[k] = (byCountry[k] || 0) + Number(n || 0);
      }
      for (const [k, n] of Object.entries(bucket.byRegion || {})) {
        byRegion[k] = (byRegion[k] || 0) + Number(n || 0);
      }
      for (const [k, n] of Object.entries(bucket.byDevice || {})) {
        byDevice[k] = (byDevice[k] || 0) + Number(n || 0);
      }
      for (const [k, n] of Object.entries(bucket.byStatus || {})) {
        byStatus[k] = (byStatus[k] || 0) + Number(n || 0);
      }
      for (const [k, n] of Object.entries(bucket.byReferrer || {})) {
        byReferrer[k] = (byReferrer[k] || 0) + Number(n || 0);
      }
      for (const [k, n] of Object.entries(bucket.bySearchKeyword || {})) {
        bySearchKeyword[k] = (bySearchKeyword[k] || 0) + Number(n || 0);
      }
      for (const [k, n] of Object.entries(bucket.topPaths || {})) {
        topPathsMap[k] = (topPathsMap[k] || 0) + Number(n || 0);
      }
      for (const [k, n] of Object.entries(bucket.topErrorPaths || {})) {
        topErrorPathsMap[k] = (topErrorPathsMap[k] || 0) + Number(n || 0);
      }
    }
    return { date: d, visits: v, errors: e, serverErrors: se, clientErrors: ce };
  });

  for (const d of prevDates) {
    const bucket = doc.days[d];
    if (!bucket) continue;
    previousVisits += Number(bucket.visits || 0);
    previousErrors += Number(bucket.errors || 0);
  }

  const countries = Object.entries(byCountry)
    .map(([code, count]) => ({
      code,
      label: COUNTRY_NAMES_FA[code] || code,
      visits: count,
      sharePct: pct(count, visits),
    }))
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 12);

  const knownCountriesCount = Object.keys(byCountry).filter((k) => k !== 'UNKNOWN').length;

  const deviceKeys: TrafficDeviceKey[] = ['mobile', 'desktop', 'eitaa', 'tablet', 'other'];
  const devices = deviceKeys
    .map((key) => ({
      key,
      label: DEVICE_LABELS_FA[key],
      visits: byDevice[key] || 0,
      sharePct: pct(byDevice[key] || 0, visits),
    }))
    .filter((d) => d.visits > 0 || d.key === 'mobile' || d.key === 'desktop' || d.key === 'eitaa')
    .sort((a, b) => b.visits - a.visits);

  const errorBreakdown = Object.entries(byStatus)
    .map(([status, count]) => ({
      status,
      count,
      sharePct: pct(count, errors),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const topPaths = Object.entries(topPathsMap)
    .map(([path, count]) => ({ path, visits: count }))
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 10);

  const topErrorPaths = Object.entries(topErrorPathsMap)
    .map(([key, count]) => {
      const idx = key.indexOf(' ');
      return {
        status: idx > 0 ? key.slice(0, idx) : 'ERR',
        path: idx > 0 ? key.slice(idx + 1) : key,
        count,
      };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const regions = Object.entries(byRegion)
    .map(([name, count]) => ({ name, visits: count, sharePct: pct(count, visits) }))
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 12);

  const referrers = Object.entries(byReferrer)
    .map(([source, count]) => ({ source, visits: count, sharePct: pct(count, visits) }))
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 12);

  const searchKeywords = Object.entries(bySearchKeyword)
    .map(([keyword, count]) => ({ keyword, visits: count }))
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 15);

  return {
    range: { days, from, to: today, timezone: 'UTC' },
    generatedAt: Date.now(),
    hasData: visits > 0 || errors > 0,
    retentionDays: RETENTION_DAYS,
    totals: {
      visits,
      previousVisits,
      visitsDeltaPct: calcDeltaPct(visits, previousVisits),
      errors,
      previousErrors,
      errorsDeltaPct: calcDeltaPct(errors, previousErrors),
      errorRatePct: pct(errors, visits + errors),
      busiestDay,
      countriesCount: Object.keys(byCountry).length,
      knownCountriesCount,
    },
    series,
    countries,
    regions,
    referrers,
    searchKeywords,
    devices,
    errorBreakdown,
    topPaths,
    topErrorPaths,
    disclaimer:
      'این اعداد برآورد هستند. بازدیدها از روی ترافیک واقعی اپلیکیشن محاسبه می‌شوند و ممکن است کمی بیشتر یا کمتر از تعداد واقعی باشند. زمان‌ها بر اساس UTC نمایش داده می‌شوند.',
  };
}
