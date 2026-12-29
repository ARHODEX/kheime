import crypto from 'crypto';
import type { Request } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  type BrowserCategory,
  type ProductAnalyticsEventName,
  type ProductAnalyticsMetricDelta,
  type ProductAnalyticsOverviewReport,
  type TrafficSourceCategory,
} from '../../src/shared/analyticsEvents';
import { detectClientDevice } from './analyticsDevice';

const DOC_ID = 'product_analytics_v1';
const RETENTION_DAYS = 180;
const MAX_MAP_KEYS_PER_DAY = 300;
const MAX_KNOWN_VISITORS = 50_000;
const FLUSH_DEBOUNCE_MS = 4000;

interface ContentBucket {
  title: string;
  artist?: string;
  views: number;
  starts: number;
  completions: number;
  listenSeconds: number;
  errors: number;
}

interface QueryBucket {
  q: string;
  count: number;
  zeroResults: number;
  resultPlays: number;
}

interface DayAnalytics {
  date: string;
  pageViews: number;
  landingViews: number;
  playRequests: number;
  playbackStarts: number;
  playbackProgressSeconds: number;
  completions: number;
  errors: number;
  searches: number;
  zeroResultSearches: number;
  searchToPlays: number;
  registrations: number;
  lyricsViews: number;
  artistViews: number;
  albumViews: number;
  occasionViews: number;
  guestPlays: number;
  authPlays: number;
  guestListenSeconds: number;
  authListenSeconds: number;
  organicVisitors: number;
  organicListeners: number;
  landingPlayConversions: number;
  visitors: string[];
  guestVisitors: string[];
  authVisitors: string[];
  newVisitors: string[];
  returningVisitors: string[];
  listeners: string[];
  byDeviceVisitors: Record<string, number>;
  byDevicePlays: Record<string, number>;
  byBrowser: Record<string, number>;
  bySource: Record<string, number>;
  byCountry: Record<string, number>;
  byLanguage?: Record<string, number>;
  referrers: Record<string, number>;
  entryPages: Record<string, { views: number; plays: number }>;
  errorCodes: Record<string, number>;
  pagePaths: Record<string, number>;
  queries: Record<string, QueryBucket>;
  tracks: Record<string, ContentBucket>;
  artists: Record<string, { name: string; views: number; plays: number }>;
  albums: Record<string, { name: string; views: number; plays: number }>;
  occasions: Record<string, { name: string; views: number }>;
}

interface ProductAnalyticsDoc {
  version: 1;
  salt: string;
  days: Record<string, DayAnalytics>;
  /** Salted visitor hashes first seen date (YYYY-MM-DD) for new vs returning classification */
  knownVisitors: Record<string, string>;
  updatedAt: number;
}

export interface AnalyticsTrackLite {
  path: string;
  title?: string;
  name?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  genre?: string;
  genres?: string[];
  category?: string;
  createdDate?: number;
  playCount?: number;
}

export interface RecordEventInput {
  event: ProductAnalyticsEventName;
  req?: Request;
  username?: string | null;
  visitorKey?: string | null;
  device?: string;
  path?: string;
  entityId?: string;
  entityTitle?: string;
  artist?: string;
  query?: string;
  resultCount?: number;
  durationSeconds?: number;
  fromSearch?: boolean;
  fromLanding?: boolean;
  errorCode?: string;
  referrer?: string;
  language?: string;
  now?: number;
}

let cachedDoc: ProductAnalyticsDoc | null = null;
let loadPromise: Promise<ProductAnalyticsDoc> | null = null;
let flushTimer: NodeJS.Timeout | null = null;
let dirty = false;

const dedupeMap = new Map<string, number>();

function cleanText(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001F\u007F<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizePath(raw: unknown): string {
  const s = cleanText(raw, 220);
  if (!s) return '/';
  try {
    const u = s.startsWith('http://') || s.startsWith('https://') ? new URL(s) : null;
    const p = u ? u.pathname : s.split('?')[0].split('#')[0];
    const clean = p.startsWith('/') ? p : `/${p}`;
    return clean.slice(0, 180) || '/';
  } catch {
    return '/';
  }
}

function normalizeQuery(raw: unknown): string {
  return cleanText(raw, 96).toLowerCase();
}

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

function emptyDay(date: string): DayAnalytics {
  return {
    date,
    pageViews: 0,
    landingViews: 0,
    playRequests: 0,
    playbackStarts: 0,
    playbackProgressSeconds: 0,
    completions: 0,
    errors: 0,
    searches: 0,
    zeroResultSearches: 0,
    searchToPlays: 0,
    registrations: 0,
    lyricsViews: 0,
    artistViews: 0,
    albumViews: 0,
    occasionViews: 0,
    guestPlays: 0,
    authPlays: 0,
    guestListenSeconds: 0,
    authListenSeconds: 0,
    organicVisitors: 0,
    organicListeners: 0,
    landingPlayConversions: 0,
    visitors: [],
    guestVisitors: [],
    authVisitors: [],
    newVisitors: [],
    returningVisitors: [],
    listeners: [],
    byDeviceVisitors: {},
    byDevicePlays: {},
    byBrowser: {},
    bySource: {},
    byCountry: {},
    byLanguage: {},
    referrers: {},
    entryPages: {},
    errorCodes: {},
    pagePaths: {},
    queries: {},
    tracks: {},
    artists: {},
    albums: {},
    occasions: {},
  };
}

function makeDelta(current: number, previous: number): ProductAnalyticsMetricDelta {
  if (!Number.isFinite(previous) || previous <= 0) {
    return { current, previous: 0, deltaPct: current > 0 ? null : 0 };
  }
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  return { current, previous, deltaPct: pct };
}

function addUniqueCapped(arr: string[], value: string, cap = 10_000): boolean {
  if (!value) return false;
  if (arr.includes(value)) return false;
  if (arr.length < cap) arr.push(value);
  return true;
}

function bumpMapCapped(map: Record<string, number>, key: string, by = 1, cap = MAX_MAP_KEYS_PER_DAY): void {
  if (!key) return;
  if (Object.prototype.hasOwnProperty.call(map, key)) {
    map[key] = (map[key] || 0) + by;
    return;
  }
  if (Object.keys(map).length < cap) {
    map[key] = by;
  }
}

export function detectBrowserCategory(uaRaw: unknown): BrowserCategory {
  const ua = String(uaRaw || '').toLowerCase();
  if (!ua) return 'other';
  if (/; wv\)|instagram|telegram|whatsapp|fbav|fban/i.test(ua)) return 'webview';
  if (/samsungbrowser/i.test(ua)) return 'samsung';
  if (/edg\/|edga\/|edgios/i.test(ua)) return 'edge';
  if (/opr\/|opera/i.test(ua)) return 'opera';
  if (/firefox|fxios/i.test(ua)) return 'firefox';
  if (/chrome|crios|chromium/i.test(ua)) return 'chrome';
  if (/safari/i.test(ua)) return 'safari';
  return 'other';
}

export function classifyReferrer(rawReferrer: unknown, selfHost?: string): { source: TrafficSourceCategory; host: string | null } {
  const s = cleanText(rawReferrer, 240);
  if (!s) return { source: 'direct', host: null };
  try {
    const u = new URL(s.startsWith('http') ? s : `https://${s}`);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!host) return { source: 'direct', host: null };
    if (selfHost) {
      const cleanSelf = selfHost.toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '');
      if (host === cleanSelf || host.endsWith(`.${cleanSelf}`)) {
        return { source: 'direct', host: null };
      }
    }
    if (/(^|\.)google\./i.test(host)) return { source: 'google', host };
    if (/(bing\.com|duckduckgo\.com|yandex\.|search\.yahoo\.com|ecosia\.org|baidu\.com)/i.test(host)) {
      return { source: 'search_other', host };
    }
    if (/(t\.me|telegram|instagram\.com|x\.com|twitter\.com|facebook\.com|linkedin\.com|youtube\.com|aparat\.com|rubika\.ir|eitaa\.com|bale\.ai|soroush)/i.test(host)) {
      return { source: 'social', host };
    }
    return { source: 'referral', host };
  } catch {
    return { source: 'direct', host: null };
  }
}

function readCountryHeader(req?: Request): string {
  if (!req) return 'نامشخص';
  const cf = String(req.headers['cf-ipcountry'] || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(cf) && cf !== 'XX') return cf;
  const vercel = String(req.headers['x-vercel-ip-country'] || '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(vercel)) return vercel;
  return 'نامشخص';
}

function normalizeLanguageCode(raw?: unknown, req?: Request): string {
  const fromInput = String(raw || '').trim();
  const headerRaw = req?.headers['accept-language'];
  const headerFirst = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;
  const fromHeader = String(headerFirst || '').split(',')[0]?.split(';')[0]?.trim() || '';
  const cleaned = (fromInput || fromHeader)
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 16);
  if (!cleaned) return 'unknown';
  return cleaned.split(/[-_]/)[0] || cleaned;
}

function getClientIpRaw(req?: Request): string {
  if (!req) return 'server';
  const fwd = req.headers['x-forwarded-for'];
  const first = typeof fwd === 'string' ? fwd.split(',')[0].trim() : '';
  return first || req.socket?.remoteAddress || req.ip || 'unknown';
}

function hashVisitor(salt: string, rawKey: string): string {
  return crypto.createHash('sha256').update(`${salt}:${rawKey}`).digest('hex').slice(0, 16);
}

function isDuplicate(key: string, windowMs: number, now: number): boolean {
  if (dedupeMap.size > 15_000) {
    for (const [k, exp] of dedupeMap.entries()) {
      if (exp <= now) dedupeMap.delete(k);
    }
    if (dedupeMap.size > 15_000) dedupeMap.clear();
  }
  const exp = dedupeMap.get(key);
  if (exp && exp > now) return true;
  dedupeMap.set(key, now + windowMs);
  return false;
}

function pruneDoc(doc: ProductAnalyticsDoc, now: number): void {
  const cutoff = addDaysUtc(dateKeyUtc(now), -RETENTION_DAYS);
  for (const k of Object.keys(doc.days)) {
    if (k < cutoff) delete doc.days[k];
  }
  const knownKeys = Object.keys(doc.knownVisitors);
  if (knownKeys.length > MAX_KNOWN_VISITORS) {
    const entries = Object.entries(doc.knownVisitors).sort((a, b) => a[1].localeCompare(b[1]));
    const drop = entries.length - MAX_KNOWN_VISITORS;
    for (let i = 0; i < drop; i++) delete doc.knownVisitors[entries[i][0]];
  }
  for (const [k, d] of Object.entries(doc.knownVisitors)) {
    if (d < cutoff) delete doc.knownVisitors[k];
  }
}

async function getDoc(store: MontiboxDataStore): Promise<ProductAnalyticsDoc> {
  if (cachedDoc) return cachedDoc;
  if (!loadPromise) {
    loadPromise = (async () => {
      const loaded = await store.loadAppDocument<ProductAnalyticsDoc>(DOC_ID).catch(() => null);
      if (loaded && loaded.version === 1 && loaded.days && typeof loaded.days === 'object') {
        cachedDoc = {
          version: 1,
          salt: typeof loaded.salt === 'string' && loaded.salt ? loaded.salt : crypto.randomBytes(16).toString('hex'),
          days: loaded.days,
          knownVisitors: loaded.knownVisitors && typeof loaded.knownVisitors === 'object' ? loaded.knownVisitors : {},
          updatedAt: Number(loaded.updatedAt || Date.now()),
        };
      } else {
        cachedDoc = {
          version: 1,
          salt: crypto.randomBytes(16).toString('hex'),
          days: {},
          knownVisitors: {},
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
      console.error('[productAnalytics] flush failed:', err);
    });
  }, FLUSH_DEBOUNCE_MS);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

export function buildSafeCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const esc = (v: unknown): string => {
    let s = String(v ?? '');
    // Formula injection neutralization for Excel/Sheets
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  return `\uFEFF${lines.join('\r\n')}`;
}

export async function recordProductEvent(store: MontiboxDataStore, input: RecordEventInput): Promise<{ recorded: boolean; deduped?: boolean }> {
  const now = input.now || Date.now();
  const doc = await getDoc(store);
  const dateKey = dateKeyUtc(now);
  if (!doc.days[dateKey]) doc.days[dateKey] = emptyDay(dateKey);
  const day = doc.days[dateKey];

  const username = cleanText(input.username || input.req?.session?.user?.username || '', 64);
  const isAuth = Boolean(username);
  const rawVisitor = input.visitorKey
    ? `vk:${cleanText(input.visitorKey, 64)}`
    : isAuth
      ? `u:${username.toLowerCase()}`
      : `ip:${getClientIpRaw(input.req)}|ua:${String(input.req?.headers['user-agent'] || '').slice(0, 80)}`;
  const visitorHash = hashVisitor(doc.salt, rawVisitor);

  const device = input.req ? detectClientDevice(input.req, input.device) : (input.device || 'unknown');
  const browser = input.req ? detectBrowserCategory(input.req.headers['user-agent']) : 'other';
  const country = readCountryHeader(input.req);
  const language = normalizeLanguageCode(input.language || input.req?.headers['x-app-language'], input.req);
  const pathStr = normalizePath(input.path);
  const entityId = cleanText(input.entityId, 260);
  const entityTitle = cleanText(input.entityTitle, 140);
  const artist = cleanText(input.artist, 120);
  const queryNorm = normalizeQuery(input.query);
  const selfHost = input.req ? String(input.req.headers.host || '') : '';
  const refInfo = classifyReferrer(input.referrer || input.req?.headers.referer, selfHost);

  // Deduplication windows tuned per event type to prevent inflation from seeks/double-clicks/retries.
  let dedupeKey = '';
  let dedupeWindowMs = 0;
  switch (input.event) {
    case 'page_view':
      dedupeKey = `${visitorHash}:pv:${pathStr}`;
      dedupeWindowMs = 30_000;
      break;
    case 'landing_page_view':
      dedupeKey = `${visitorHash}:lp:${dateKey}`;
      dedupeWindowMs = 30 * 60_000;
      break;
    case 'search_performed':
    case 'search_no_results':
      if (queryNorm.length < 2) return { recorded: false };
      dedupeKey = `${visitorHash}:sq:${input.event}:${queryNorm}`;
      dedupeWindowMs = 15_000;
      break;
    case 'track_play_requested':
      dedupeKey = `${visitorHash}:pr:${entityId}`;
      dedupeWindowMs = 5_000;
      break;
    case 'playback_started':
      dedupeKey = `${visitorHash}:ps:${entityId}`;
      dedupeWindowMs = 20_000;
      break;
    case 'playback_completed':
      dedupeKey = `${visitorHash}:pc:${entityId}`;
      dedupeWindowMs = 60_000;
      break;
    case 'playback_error':
      dedupeKey = `${visitorHash}:pe:${entityId}:${cleanText(input.errorCode, 24)}`;
      dedupeWindowMs = 15_000;
      break;
    case 'lyrics_viewed':
    case 'artist_viewed':
    case 'album_viewed':
    case 'occasion_viewed':
      dedupeKey = `${visitorHash}:${input.event}:${entityId || pathStr}`;
      dedupeWindowMs = 30_000;
      break;
    default:
      break;
  }

  if (dedupeKey && isDuplicate(dedupeKey, dedupeWindowMs, now)) {
    return { recorded: false, deduped: true };
  }

  // Track unique visitor & loyalty (never storing raw IP or personal data).
  const isNewVisitorToday = addUniqueCapped(day.visitors, visitorHash);
  if (isNewVisitorToday) {
    bumpMapCapped(day.byDeviceVisitors, device, 1, 10);
    bumpMapCapped(day.byBrowser, browser, 1, 20);
    bumpMapCapped(day.byCountry, country, 1, 80);
    if (!day.byLanguage) day.byLanguage = {};
    bumpMapCapped(day.byLanguage, language, 1, 40);
    const seenBefore = doc.knownVisitors[visitorHash];
    if (seenBefore && seenBefore < dateKey) {
      addUniqueCapped(day.returningVisitors, visitorHash);
    } else {
      if (!seenBefore) doc.knownVisitors[visitorHash] = dateKey;
      addUniqueCapped(day.newVisitors, visitorHash);
    }
  }
  if (isAuth) addUniqueCapped(day.authVisitors, visitorHash);
  else addUniqueCapped(day.guestVisitors, visitorHash);

  switch (input.event) {
    case 'page_view': {
      day.pageViews += 1;
      bumpMapCapped(day.pagePaths, pathStr, 1);
      if (refInfo.source !== 'direct' || isNewVisitorToday) {
        bumpMapCapped(day.bySource, refInfo.source, 1, 10);
      }
      if (refInfo.host) bumpMapCapped(day.referrers, refInfo.host, 1, 80);
      break;
    }
    case 'landing_page_view': {
      day.landingViews += 1;
      bumpMapCapped(day.bySource, refInfo.source, 1, 10);
      if (refInfo.host) bumpMapCapped(day.referrers, refInfo.host, 1, 80);
      if (refInfo.source === 'google' || refInfo.source === 'search_other') {
        day.organicVisitors += 1;
      }
      if (Object.keys(day.entryPages).length < MAX_MAP_KEYS_PER_DAY || day.entryPages[pathStr]) {
        const ep = day.entryPages[pathStr] || { views: 0, plays: 0 };
        ep.views += 1;
        day.entryPages[pathStr] = ep;
      }
      break;
    }
    case 'search_performed': {
      day.searches += 1;
      const rc = Number(input.resultCount);
      const isZero = Number.isFinite(rc) && rc <= 0;
      if (isZero) day.zeroResultSearches += 1;
      if (Object.keys(day.queries).length < MAX_MAP_KEYS_PER_DAY || day.queries[queryNorm]) {
        const qb = day.queries[queryNorm] || { q: queryNorm, count: 0, zeroResults: 0, resultPlays: 0 };
        qb.count += 1;
        if (isZero) qb.zeroResults += 1;
        day.queries[queryNorm] = qb;
      }
      break;
    }
    case 'search_no_results': {
      if (Object.keys(day.queries).length < MAX_MAP_KEYS_PER_DAY || day.queries[queryNorm]) {
        const qb = day.queries[queryNorm] || { q: queryNorm, count: 0, zeroResults: 0, resultPlays: 0 };
        if (qb.count === 0) day.searches += 1;
        qb.zeroResults += 1;
        day.zeroResultSearches += 1;
        day.queries[queryNorm] = qb;
      }
      break;
    }
    case 'track_play_requested': {
      day.playRequests += 1;
      if (input.fromSearch) {
        day.searchToPlays += 1;
        if (queryNorm && day.queries[queryNorm]) {
          day.queries[queryNorm].resultPlays += 1;
        }
      }
      if (input.fromLanding) {
        day.landingPlayConversions += 1;
        if (day.entryPages[pathStr]) day.entryPages[pathStr].plays += 1;
      }
      break;
    }
    case 'playback_started': {
      day.playbackStarts += 1;
      addUniqueCapped(day.listeners, visitorHash);
      if (isAuth) day.authPlays += 1;
      else day.guestPlays += 1;
      bumpMapCapped(day.byDevicePlays, device, 1, 10);
      if (refInfo.source === 'google' || refInfo.source === 'search_other' || input.fromLanding) {
        if (refInfo.source === 'google' || refInfo.source === 'search_other') {
          day.organicListeners += 1;
        }
      }
      if (entityId && (Object.keys(day.tracks).length < MAX_MAP_KEYS_PER_DAY || day.tracks[entityId])) {
        const tb = day.tracks[entityId] || {
          title: entityTitle || entityId.split('/').pop() || entityId,
          artist: artist || '',
          views: 0,
          starts: 0,
          completions: 0,
          listenSeconds: 0,
          errors: 0,
        };
        tb.starts += 1;
        if (entityTitle) tb.title = entityTitle;
        if (artist) tb.artist = artist;
        day.tracks[entityId] = tb;
      }
      if (artist) {
        const aKey = artist.toLowerCase();
        if (Object.keys(day.artists).length < MAX_MAP_KEYS_PER_DAY || day.artists[aKey]) {
          const ab = day.artists[aKey] || { name: artist, views: 0, plays: 0 };
          ab.plays += 1;
          day.artists[aKey] = ab;
        }
      }
      break;
    }
    case 'playback_progress': {
      const sec = Math.max(0, Math.min(120, Math.round(Number(input.durationSeconds) || 0)));
      if (sec <= 0) return { recorded: false };
      day.playbackProgressSeconds += sec;
      if (isAuth) day.authListenSeconds += sec;
      else day.guestListenSeconds += sec;
      if (entityId && day.tracks[entityId]) {
        day.tracks[entityId].listenSeconds += sec;
      }
      break;
    }
    case 'playback_completed': {
      day.completions += 1;
      if (entityId && (Object.keys(day.tracks).length < MAX_MAP_KEYS_PER_DAY || day.tracks[entityId])) {
        const tb = day.tracks[entityId] || {
          title: entityTitle || entityId.split('/').pop() || entityId,
          artist: artist || '',
          views: 0,
          starts: 0,
          completions: 0,
          listenSeconds: 0,
          errors: 0,
        };
        tb.completions += 1;
        day.tracks[entityId] = tb;
      }
      break;
    }
    case 'playback_error': {
      day.errors += 1;
      const code = cleanText(input.errorCode || 'unknown', 32) || 'unknown';
      bumpMapCapped(day.errorCodes, code, 1, 20);
      if (entityId && (Object.keys(day.tracks).length < MAX_MAP_KEYS_PER_DAY || day.tracks[entityId])) {
        const tb = day.tracks[entityId] || {
          title: entityTitle || entityId.split('/').pop() || entityId,
          artist: artist || '',
          views: 0,
          starts: 0,
          completions: 0,
          listenSeconds: 0,
          errors: 0,
        };
        tb.errors += 1;
        day.tracks[entityId] = tb;
      }
      break;
    }
    case 'lyrics_viewed': {
      day.lyricsViews += 1;
      if (entityId && (Object.keys(day.tracks).length < MAX_MAP_KEYS_PER_DAY || day.tracks[entityId])) {
        const tb = day.tracks[entityId] || {
          title: entityTitle || entityId.split('/').pop() || entityId,
          artist: artist || '',
          views: 0,
          starts: 0,
          completions: 0,
          listenSeconds: 0,
          errors: 0,
        };
        tb.views += 1;
        day.tracks[entityId] = tb;
      }
      break;
    }
    case 'artist_viewed': {
      day.artistViews += 1;
      const aKey = (entityId || entityTitle || '').toLowerCase();
      if (aKey && (Object.keys(day.artists).length < MAX_MAP_KEYS_PER_DAY || day.artists[aKey])) {
        const ab = day.artists[aKey] || { name: entityTitle || entityId, views: 0, plays: 0 };
        ab.views += 1;
        day.artists[aKey] = ab;
      }
      break;
    }
    case 'album_viewed': {
      day.albumViews += 1;
      const albKey = (entityId || entityTitle || '').toLowerCase();
      if (albKey && (Object.keys(day.albums).length < MAX_MAP_KEYS_PER_DAY || day.albums[albKey])) {
        const ab = day.albums[albKey] || { name: entityTitle || entityId, views: 0, plays: 0 };
        ab.views += 1;
        day.albums[albKey] = ab;
      }
      break;
    }
    case 'occasion_viewed': {
      day.occasionViews += 1;
      const occKey = (entityId || entityTitle || '').toLowerCase();
      if (occKey && (Object.keys(day.occasions).length < MAX_MAP_KEYS_PER_DAY || day.occasions[occKey])) {
        const ob = day.occasions[occKey] || { name: entityTitle || entityId, views: 0 };
        ob.views += 1;
        day.occasions[occKey] = ob;
      }
      break;
    }
    case 'registration_completed': {
      day.registrations += 1;
      break;
    }
    default:
      return { recorded: false };
  }

  scheduleFlush(store);
  return { recorded: true };
}

function resolveRange(raw: { from?: string; to?: string; preset?: string }): { from: string; to: string; days: number; prevFrom: string; prevTo: string } {
  const today = dateKeyUtc(Date.now());
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (raw.from && raw.to && dateRe.test(raw.from) && dateRe.test(raw.to) && raw.from <= raw.to) {
    const dates = listDatesInclusive(raw.from, raw.to);
    const days = dates.length;
    const prevTo = addDaysUtc(raw.from, -1);
    const prevFrom = addDaysUtc(prevTo, -(days - 1));
    return { from: raw.from, to: raw.to, days, prevFrom, prevTo };
  }
  const p = String(raw.preset || '30').toLowerCase();
  const days = p === 'today' || p === '1' ? 1 : p === '7' ? 7 : p === '14' ? 14 : p === '90' ? 90 : 30;
  const from = addDaysUtc(today, -(days - 1));
  const prevTo = addDaysUtc(from, -1);
  const prevFrom = addDaysUtc(prevTo, -(days - 1));
  return { from, to: today, days, prevFrom, prevTo };
}

function pct(num: number, den: number): number {
  if (!den || den <= 0) return 0;
  return Math.round((num / den) * 1000) / 10;
}

export async function buildProductAnalyticsReport(
  store: MontiboxDataStore,
  query: { from?: string; to?: string; preset?: string },
): Promise<ProductAnalyticsOverviewReport> {
  const doc = await getDoc(store);
  const range = resolveRange(query);
  const curDates = listDatesInclusive(range.from, range.to);
  const prevDates = listDatesInclusive(range.prevFrom, range.prevTo);

  const sumDays = (dates: string[]) => {
    let pageViews = 0;
    let landingViews = 0;
    let playRequests = 0;
    let playbackStarts = 0;
    let listenSeconds = 0;
    let completions = 0;
    let errors = 0;
    let searches = 0;
    let zeroResultSearches = 0;
    let searchToPlays = 0;
    let registrations = 0;
    let lyricsViews = 0;
    let artistViews = 0;
    let albumViews = 0;
    let occasionViews = 0;
    let guestPlays = 0;
    let authPlays = 0;
    let guestListenSeconds = 0;
    let authListenSeconds = 0;
    let organicVisitors = 0;
    let organicListeners = 0;
    let landingPlayConversions = 0;
    const visitors = new Set<string>();
    const guestVisitors = new Set<string>();
    const authVisitors = new Set<string>();
    const newVisitors = new Set<string>();
    const returningVisitors = new Set<string>();
    const listeners = new Set<string>();
    const byDeviceVisitors: Record<string, number> = {};
    const byDevicePlays: Record<string, number> = {};
    const byBrowser: Record<string, number> = {};
    const bySource: Record<string, number> = {};
    const byCountry: Record<string, number> = {};
    const byLanguage: Record<string, number> = {};
    const referrers: Record<string, number> = {};
    const entryPages: Record<string, { views: number; plays: number }> = {};
    const errorCodes: Record<string, number> = {};
    const tracks: Record<string, ContentBucket> = {};
    const artists: Record<string, { name: string; views: number; plays: number }> = {};
    const albums: Record<string, { name: string; views: number; plays: number }> = {};

    for (const d of dates) {
      const day = doc.days[d];
      if (!day) continue;
      pageViews += day.pageViews || 0;
      landingViews += day.landingViews || 0;
      playRequests += day.playRequests || 0;
      playbackStarts += day.playbackStarts || 0;
      listenSeconds += day.playbackProgressSeconds || 0;
      completions += day.completions || 0;
      errors += day.errors || 0;
      searches += day.searches || 0;
      zeroResultSearches += day.zeroResultSearches || 0;
      searchToPlays += day.searchToPlays || 0;
      registrations += day.registrations || 0;
      lyricsViews += day.lyricsViews || 0;
      artistViews += day.artistViews || 0;
      albumViews += day.albumViews || 0;
      occasionViews += day.occasionViews || 0;
      guestPlays += day.guestPlays || 0;
      authPlays += day.authPlays || 0;
      guestListenSeconds += day.guestListenSeconds || 0;
      authListenSeconds += day.authListenSeconds || 0;
      organicVisitors += day.organicVisitors || 0;
      organicListeners += day.organicListeners || 0;
      landingPlayConversions += day.landingPlayConversions || 0;

      for (const v of day.visitors || []) visitors.add(v);
      for (const v of day.guestVisitors || []) guestVisitors.add(v);
      for (const v of day.authVisitors || []) authVisitors.add(v);
      for (const v of day.newVisitors || []) newVisitors.add(v);
      for (const v of day.returningVisitors || []) returningVisitors.add(v);
      for (const v of day.listeners || []) listeners.add(v);

      for (const [k, n] of Object.entries(day.byDeviceVisitors || {})) byDeviceVisitors[k] = (byDeviceVisitors[k] || 0) + n;
      for (const [k, n] of Object.entries(day.byDevicePlays || {})) byDevicePlays[k] = (byDevicePlays[k] || 0) + n;
      for (const [k, n] of Object.entries(day.byBrowser || {})) byBrowser[k] = (byBrowser[k] || 0) + n;
      for (const [k, n] of Object.entries(day.bySource || {})) bySource[k] = (bySource[k] || 0) + n;
      for (const [k, n] of Object.entries(day.byCountry || {})) byCountry[k] = (byCountry[k] || 0) + n;
      for (const [k, n] of Object.entries(day.byLanguage || {})) byLanguage[k] = (byLanguage[k] || 0) + n;
      for (const [k, n] of Object.entries(day.referrers || {})) referrers[k] = (referrers[k] || 0) + n;
      for (const [k, n] of Object.entries(day.errorCodes || {})) errorCodes[k] = (errorCodes[k] || 0) + n;
      for (const [p, ep] of Object.entries(day.entryPages || {})) {
        const cur = entryPages[p] || { views: 0, plays: 0 };
        cur.views += ep.views || 0;
        cur.plays += ep.plays || 0;
        entryPages[p] = cur;
      }
      for (const [p, tb] of Object.entries(day.tracks || {})) {
        const cur = tracks[p] || { title: tb.title, artist: tb.artist, views: 0, starts: 0, completions: 0, listenSeconds: 0, errors: 0 };
        cur.views += tb.views || 0;
        cur.starts += tb.starts || 0;
        cur.completions += tb.completions || 0;
        cur.listenSeconds += tb.listenSeconds || 0;
        cur.errors += tb.errors || 0;
        tracks[p] = cur;
      }
      for (const [k, ab] of Object.entries(day.artists || {})) {
        const cur = artists[k] || { name: ab.name, views: 0, plays: 0 };
        cur.views += ab.views || 0;
        cur.plays += ab.plays || 0;
        artists[k] = cur;
      }
      for (const [k, ab] of Object.entries(day.albums || {})) {
        const cur = albums[k] || { name: ab.name, views: 0, plays: 0 };
        cur.views += ab.views || 0;
        cur.plays += ab.plays || 0;
        albums[k] = cur;
      }
    }

    return {
      pageViews,
      landingViews,
      playRequests,
      playbackStarts,
      listenSeconds,
      completions,
      errors,
      searches,
      zeroResultSearches,
      searchToPlays,
      registrations,
      lyricsViews,
      artistViews,
      albumViews,
      occasionViews,
      guestPlays,
      authPlays,
      guestListenSeconds,
      authListenSeconds,
      organicVisitors,
      organicListeners,
      landingPlayConversions,
      visitors,
      guestVisitors,
      authVisitors,
      newVisitors,
      returningVisitors,
      listeners,
      byDeviceVisitors,
      byDevicePlays,
      byBrowser,
      bySource,
      byCountry,
      byLanguage,
      referrers,
      entryPages,
      errorCodes,
      tracks,
      artists,
      albums,
    };
  };

  const cur = sumDays(curDates);
  const prev = sumDays(prevDates);

  const series = curDates.map((d) => {
    const day = doc.days[d];
    return {
      date: d,
      pageViews: day?.pageViews || 0,
      uniqueVisitors: day?.visitors?.length || 0,
      playbackStarts: day?.playbackStarts || 0,
      uniqueListeners: day?.listeners?.length || 0,
      listenSeconds: day?.playbackProgressSeconds || 0,
      completions: day?.completions || 0,
      searches: day?.searches || 0,
      zeroResultSearches: day?.zeroResultSearches || 0,
      registrations: day?.registrations || 0,
      errors: day?.errors || 0,
      guestPlays: day?.guestPlays || 0,
      authPlays: day?.authPlays || 0,
    };
  });

  const allDayKeys = Object.keys(doc.days).sort();
  const hasAnyEvents = allDayKeys.length > 0;
  const deviceKeys = Array.from(new Set([...Object.keys(cur.byDeviceVisitors), ...Object.keys(cur.byDevicePlays)]));
  const sourceOrder: TrafficSourceCategory[] = ['google', 'direct', 'social', 'search_other', 'referral'];

  return {
    range: { from: range.from, to: range.to, days: range.days, previousFrom: range.prevFrom, previousTo: range.prevTo },
    generatedAt: Date.now(),
    overview: {
      pageViews: makeDelta(cur.pageViews, prev.pageViews),
      uniqueVisitors: makeDelta(cur.visitors.size, prev.visitors.size),
      landingViews: makeDelta(cur.landingViews, prev.landingViews),
      playbackStarts: makeDelta(cur.playbackStarts, prev.playbackStarts),
      uniqueListeners: makeDelta(cur.listeners.size, prev.listeners.size),
      returningVisitors: cur.returningVisitors.size,
      newVisitors: cur.newVisitors.size,
      guestListeners: cur.guestVisitors.size,
      authListeners: cur.authVisitors.size,
      totalListenSeconds: makeDelta(cur.listenSeconds, prev.listenSeconds),
      avgListenSecondsPerStart: cur.playbackStarts > 0 ? Math.round(cur.listenSeconds / cur.playbackStarts) : 0,
      completions: makeDelta(cur.completions, prev.completions),
      completionRatePct: pct(cur.completions, cur.playbackStarts),
      playbackErrors: cur.errors,
      searches: makeDelta(cur.searches, prev.searches),
      zeroResultSearches: cur.zeroResultSearches,
      registrations: makeDelta(cur.registrations, prev.registrations),
      lyricsViews: cur.lyricsViews,
      artistViews: cur.artistViews,
      albumViews: cur.albumViews,
      occasionViews: cur.occasionViews,
    },
    series,
    audience: {
      byUserType: [
        { key: 'guest', visitors: cur.guestVisitors.size, plays: cur.guestPlays, listenSeconds: cur.guestListenSeconds },
        { key: 'auth', visitors: cur.authVisitors.size, plays: cur.authPlays, listenSeconds: cur.authListenSeconds },
      ],
      byVisitorLoyalty: [
        { key: 'new', visitors: cur.newVisitors.size },
        { key: 'returning', visitors: cur.returningVisitors.size },
      ],
      byDevice: deviceKeys
        .map((key) => ({ key, visitors: cur.byDeviceVisitors[key] || 0, plays: cur.byDevicePlays[key] || 0 }))
        .sort((a, b) => b.visitors + b.plays - (a.visitors + a.plays)),
      byBrowser: Object.entries(cur.byBrowser)
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count),
      byTrafficSource: sourceOrder
        .map((key) => ({ key, count: cur.bySource[key] || 0 }))
        .filter((x) => x.count > 0 || x.key === 'google' || x.key === 'direct'),
      byCountry: Object.entries(cur.byCountry)
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
      byLanguage: Object.entries(cur.byLanguage)
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
      topReferrers: Object.entries(cur.referrers)
        .map(([host, count]) => ({ host, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
      entryPages: Object.entries(cur.entryPages)
        .map(([path, v]) => ({ path, count: v.views, playConversions: v.plays }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 15),
    },
    listening: {
      playRequests: cur.playRequests,
      playbackStarts: cur.playbackStarts,
      startSuccessRatePct: cur.playRequests > 0 ? pct(Math.min(cur.playbackStarts, cur.playRequests), cur.playRequests) : 0,
      completions: cur.completions,
      completionRatePct: pct(cur.completions, cur.playbackStarts),
      errors: cur.errors,
      errorBreakdown: Object.entries(cur.errorCodes)
        .map(([code, count]) => ({ code, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 12),
      topTracks: Object.entries(cur.tracks)
        .map(([path, tb]) => ({
          path,
          title: tb.title,
          artist: tb.artist || '',
          starts: tb.starts,
          completions: tb.completions,
          listenSeconds: tb.listenSeconds,
          errors: tb.errors,
          pageViews: tb.views,
        }))
        .sort((a, b) => b.starts - a.starts || b.listenSeconds - a.listenSeconds)
        .slice(0, 25),
      topArtists: Object.entries(cur.artists)
        .map(([key, ab]) => ({ key, name: ab.name, views: ab.views, plays: ab.plays }))
        .sort((a, b) => b.plays + b.views - (a.plays + a.views))
        .slice(0, 20),
      topAlbums: Object.entries(cur.albums)
        .map(([key, ab]) => ({ key, name: ab.name, views: ab.views, plays: ab.plays }))
        .sort((a, b) => b.plays + b.views - (a.plays + a.views))
        .slice(0, 20),
    },
    conversions: {
      organicToListenerPct: pct(cur.organicListeners, cur.organicVisitors),
      organicVisitors: cur.organicVisitors,
      organicListeners: cur.organicListeners,
      landingToPlayPct: pct(cur.landingPlayConversions, cur.landingViews),
      landingSessions: cur.landingViews,
      landingPlayConversions: cur.landingPlayConversions,
      searchToPlayPct: pct(cur.searchToPlays, cur.searches),
      searchCount: cur.searches,
      searchToPlayCount: cur.searchToPlays,
      guestToRegisteredPct: pct(cur.registrations, cur.guestVisitors.size),
      guestVisitors: cur.guestVisitors.size,
      registrations: cur.registrations,
      returningVisitorRatePct: pct(cur.returningVisitors.size, cur.visitors.size),
    },
    dataAvailability: {
      hasAnyEvents,
      earliestDate: hasAnyEvents ? allDayKeys[0] : null,
      retentionDays: RETENTION_DAYS,
      notes: [
        'شناسه‌ها با هش یک‌طرفه SHA-256 و نمک اختصاصی سرور ذخیره می‌شوند؛ هیچ آدرس IP خام نگهداری نمی‌شود.',
        'رویدادهای تکراری در پنجره‌های کوتاه (جستجو، پخش، خطا، مشاهده صفحه) حذف می‌شوند تا شمارنده‌ها متورم نشوند.',
        'آمار مهمان و کاربر واردشده به‌صورت جداگانه و بدون هیچ محدودیت پخش برای مهمان ثبت می‌شود.',
      ],
    },
  };
}

export async function buildSearchAnalyticsReport(
  store: MontiboxDataStore,
  query: { from?: string; to?: string; preset?: string; q?: string; zeroOnly?: boolean; page?: number; limit?: number },
) {
  const doc = await getDoc(store);
  const range = resolveRange(query);
  const dates = listDatesInclusive(range.from, range.to);
  const agg = new Map<string, QueryBucket>();
  let totalSearches = 0;
  let totalZero = 0;
  let totalResultPlays = 0;

  for (const d of dates) {
    const day = doc.days[d];
    if (!day) continue;
    totalSearches += day.searches || 0;
    totalZero += day.zeroResultSearches || 0;
    totalResultPlays += day.searchToPlays || 0;
    for (const [k, qb] of Object.entries(day.queries || {})) {
      const cur = agg.get(k) || { q: qb.q || k, count: 0, zeroResults: 0, resultPlays: 0 };
      cur.count += qb.count || 0;
      cur.zeroResults += qb.zeroResults || 0;
      cur.resultPlays += qb.resultPlays || 0;
      agg.set(k, cur);
    }
  }

  const filterText = normalizeQuery(query.q);
  const itemsAll = Array.from(agg.values())
    .filter((item) => (!filterText || item.q.includes(filterText)) && (!query.zeroOnly || item.zeroResults > 0))
    .map((item) => ({
      ...item,
      zeroRatePct: pct(item.zeroResults, item.count),
      conversionPct: pct(item.resultPlays, item.count),
      abandonmentPct: item.count > 0 ? Math.max(0, Math.round((1 - Math.min(item.resultPlays, item.count) / item.count) * 1000) / 10) : 0,
    }))
    .sort((a, b) => (query.zeroOnly ? b.zeroResults - a.zeroResults : b.count - a.count));

  const limit = Math.min(100, Math.max(10, Number(query.limit) || 25));
  const page = Math.max(1, Number(query.page) || 1);
  const offset = (page - 1) * limit;

  return {
    range: { from: range.from, to: range.to, days: range.days },
    summary: {
      totalSearches,
      uniqueQueries: agg.size,
      zeroResultSearches: totalZero,
      zeroResultRatePct: pct(totalZero, totalSearches),
      searchToPlays: totalResultPlays,
      conversionPct: pct(totalResultPlays, totalSearches),
      abandonmentPct: totalSearches > 0 ? Math.max(0, Math.round((1 - Math.min(totalResultPlays, totalSearches) / totalSearches) * 1000) / 10) : 0,
    },
    total: itemsAll.length,
    page,
    limit,
    items: itemsAll.slice(offset, offset + limit),
  };
}

export async function buildContentAnalyticsReport(
  store: MontiboxDataStore,
  deps: {
    getMusicIndex: () => AnalyticsTrackLite[];
    loadLyricsDoc: () => Promise<{ entries?: Record<string, { text?: string; updatedAt?: number }> }>;
  },
  query: { from?: string; to?: string; preset?: string; q?: string; filter?: string; page?: number; limit?: number },
) {
  const doc = await getDoc(store);
  const range = resolveRange(query);
  const dates = listDatesInclusive(range.from, range.to);

  const trackEvents = new Map<string, ContentBucket>();
  const occasionsMap = new Map<string, { name: string; views: number }>();

  for (const d of dates) {
    const day = doc.days[d];
    if (!day) continue;
    for (const [p, tb] of Object.entries(day.tracks || {})) {
      const cur = trackEvents.get(p) || { title: tb.title, artist: tb.artist, views: 0, starts: 0, completions: 0, listenSeconds: 0, errors: 0 };
      cur.views += tb.views || 0;
      cur.starts += tb.starts || 0;
      cur.completions += tb.completions || 0;
      cur.listenSeconds += tb.listenSeconds || 0;
      cur.errors += tb.errors || 0;
      trackEvents.set(p, cur);
    }
    for (const [k, ob] of Object.entries(day.occasions || {})) {
      const cur = occasionsMap.get(k) || { name: ob.name, views: 0 };
      cur.views += ob.views || 0;
      occasionsMap.set(k, cur);
    }
  }

  const catalog = deps.getMusicIndex() || [];
  const lyricsDoc = await deps.loadLyricsDoc().catch(() => ({ entries: {} }));
  const lyricsEntries = lyricsDoc?.entries || {};

  let withLyrics = 0;
  let withoutLyrics = 0;
  const artistSet = new Set<string>();
  const albumSet = new Set<string>();
  const genreSet = new Set<string>();
  const recentCutoff = Date.now() - range.days * 86400_000;
  let recentlyPublishedCount = 0;

  const filterText = normalizeQuery(query.q);
  const filterMode = String(query.filter || 'all').toLowerCase();

  const rows = catalog.map((t) => {
    const p = String(t.path || '');
    const title = String(t.title || t.name || p.split('/').pop() || p);
    const artist = Array.isArray(t.artists) && t.artists.length ? t.artists.join('، ') : String(t.artist || '');
    const hasLyrics = Boolean(lyricsEntries[p]?.text && String(lyricsEntries[p]?.text).trim().length > 15);
    if (hasLyrics) withLyrics += 1;
    else withoutLyrics += 1;
    if (artist) artistSet.add(artist.toLowerCase());
    if (t.album) albumSet.add(String(t.album).toLowerCase());
    if (Array.isArray(t.genres)) t.genres.forEach((g) => g && genreSet.add(String(g).toLowerCase()));
    else if (t.genre) genreSet.add(String(t.genre).toLowerCase());
    if (typeof t.createdDate === 'number' && t.createdDate >= recentCutoff) recentlyPublishedCount += 1;

    const ev = trackEvents.get(p);
    return {
      path: p,
      title,
      artist,
      album: String(t.album || ''),
      hasLyrics,
      createdDate: typeof t.createdDate === 'number' ? t.createdDate : null,
      lifetimePlays: Number(t.playCount || 0),
      rangeStarts: ev?.starts || 0,
      rangeViews: ev?.views || 0,
      rangeListenSeconds: ev?.listenSeconds || 0,
      rangeErrors: ev?.errors || 0,
    };
  });

  const filtered = rows.filter((r) => {
    if (filterText) {
      const hay = `${r.title} ${r.artist} ${r.album} ${r.path}`.toLowerCase();
      if (!hay.includes(filterText)) return false;
    }
    if (filterMode === 'with_lyrics') return r.hasLyrics;
    if (filterMode === 'missing_lyrics') return !r.hasLyrics;
    if (filterMode === 'high_traffic_low_play') return r.rangeViews >= 3 && r.rangeStarts < Math.ceil(r.rangeViews * 0.25);
    if (filterMode === 'recent') return r.createdDate != null && r.createdDate >= recentCutoff;
    if (filterMode === 'errors') return r.rangeErrors > 0;
    return true;
  });

  if (filterMode === 'high_traffic_low_play') filtered.sort((a, b) => b.rangeViews - a.rangeViews);
  else if (filterMode === 'recent') filtered.sort((a, b) => (b.createdDate || 0) - (a.createdDate || 0));
  else if (filterMode === 'errors') filtered.sort((a, b) => b.rangeErrors - a.rangeErrors);
  else filtered.sort((a, b) => b.rangeStarts - a.rangeStarts || b.lifetimePlays - a.lifetimePlays);

  const limit = Math.min(100, Math.max(10, Number(query.limit) || 25));
  const page = Math.max(1, Number(query.page) || 1);
  const offset = (page - 1) * limit;

  return {
    range: { from: range.from, to: range.to, days: range.days },
    summary: {
      totalTracks: catalog.length,
      totalArtists: artistSet.size,
      totalAlbums: albumSet.size,
      totalCategories: genreSet.size,
      withLyrics,
      withoutLyrics,
      lyricsCoveragePct: pct(withLyrics, catalog.length),
      recentlyPublishedCount,
      highTrafficLowPlayCount: rows.filter((r) => r.rangeViews >= 3 && r.rangeStarts < Math.ceil(r.rangeViews * 0.25)).length,
      topOccasions: Array.from(occasionsMap.values()).sort((a, b) => b.views - a.views).slice(0, 12),
    },
    total: filtered.length,
    page,
    limit,
    items: filtered.slice(offset, offset + limit),
  };
}
