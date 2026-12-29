import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export interface LongTrackProgressEntry {
  key: string;
  path: string;
  trackId?: string;
  title?: string;
  artist?: string;
  positionSec: number;
  durationSec: number;
  updatedAt: number;
}

export interface LongTrackProgressDoc {
  version: 1;
  updatedAt: number;
  entries: Record<string, LongTrackProgressEntry>;
}

export const LONG_TRACK_MIN_DURATION_SEC = 180;
export const LONG_TRACK_MIN_POSITION_SEC = 10;
export const LONG_TRACK_END_MARGIN_SEC = 15;
export const LONG_TRACK_MAX_ENTRIES = 50;
export const LONG_TRACK_TTL_MS = 45 * 24 * 60 * 60 * 1000;

function docIdForUser(userKey: string): string {
  const safe = String(userKey || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 80);
  return `long_track_progress_${safe}`;
}

export function normalizeProgressKey(raw: string): string {
  return String(raw || '').trim().slice(0, 240);
}

export function sanitizeProgressEntry(raw: unknown): LongTrackProgressEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const trackPath = String(o.path || '').trim().slice(0, 360);
  if (!trackPath) return null;
  const durationSec = Number(o.durationSec);
  const positionSec = Number(o.positionSec);
  if (!Number.isFinite(durationSec) || durationSec < LONG_TRACK_MIN_DURATION_SEC) return null;
  if (!Number.isFinite(positionSec) || positionSec < LONG_TRACK_MIN_POSITION_SEC) return null;
  if (durationSec - positionSec < LONG_TRACK_END_MARGIN_SEC) return null;
  const trackId = typeof o.trackId === 'string' && o.trackId.trim() ? o.trackId.trim().slice(0, 96) : undefined;
  const key = normalizeProgressKey(typeof o.key === 'string' && o.key.trim() ? o.key : trackId || trackPath);
  const updatedAt = Number.isFinite(Number(o.updatedAt)) && Number(o.updatedAt) > 0 ? Number(o.updatedAt) : Date.now();
  return {
    key,
    path: trackPath,
    ...(trackId ? { trackId } : {}),
    ...(typeof o.title === 'string' && o.title.trim() ? { title: o.title.trim().slice(0, 160) } : {}),
    ...(typeof o.artist === 'string' && o.artist.trim() ? { artist: o.artist.trim().slice(0, 120) } : {}),
    positionSec: Math.round(positionSec * 10) / 10,
    durationSec: Math.round(durationSec * 10) / 10,
    updatedAt,
  };
}

function pruneDoc(doc: LongTrackProgressDoc, now = Date.now()): LongTrackProgressDoc {
  const cutoff = now - LONG_TRACK_TTL_MS;
  const kept = Object.values(doc.entries || {})
    .filter((entry) => entry && entry.updatedAt >= cutoff)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, LONG_TRACK_MAX_ENTRIES);
  const entries: Record<string, LongTrackProgressEntry> = {};
  for (const item of kept) {
    entries[item.key] = item;
  }
  return { version: 1, updatedAt: now, entries };
}

export async function loadLongTrackProgressDoc(
  store: MontiboxDataStore,
  userKey: string,
): Promise<LongTrackProgressDoc> {
  const id = docIdForUser(userKey);
  const raw = await store.loadAppDocument<LongTrackProgressDoc | null>(id).catch(() => null);
  if (!raw || raw.version !== 1 || typeof raw.entries !== 'object' || !raw.entries) {
    return { version: 1, updatedAt: 0, entries: {} };
  }
  return pruneDoc(raw);
}

export async function upsertLongTrackProgress(
  store: MontiboxDataStore,
  userKey: string,
  input: unknown,
): Promise<{ cleared: boolean; entry: LongTrackProgressEntry | null }> {
  const doc = await loadLongTrackProgressDoc(store, userKey);
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const rawKey = normalizeProgressKey(String(o.key || o.trackId || o.path || ''));
  const entry = sanitizeProgressEntry(input);
  if (!entry) {
    if (rawKey && doc.entries[rawKey]) {
      delete doc.entries[rawKey];
      await store.saveAppDocument(docIdForUser(userKey), pruneDoc(doc));
      return { cleared: true, entry: null };
    }
    return { cleared: false, entry: null };
  }
  const existing = doc.entries[entry.key];
  if (existing && existing.updatedAt > entry.updatedAt) {
    return { cleared: false, entry: existing };
  }
  doc.entries[entry.key] = entry;
  await store.saveAppDocument(docIdForUser(userKey), pruneDoc(doc));
  return { cleared: false, entry };
}

export async function deleteLongTrackProgress(
  store: MontiboxDataStore,
  userKey: string,
  rawKey: string,
): Promise<boolean> {
  const key = normalizeProgressKey(rawKey);
  if (!key) return false;
  const doc = await loadLongTrackProgressDoc(store, userKey);
  if (!doc.entries[key]) return false;
  delete doc.entries[key];
  await store.saveAppDocument(docIdForUser(userKey), pruneDoc(doc));
  return true;
}
