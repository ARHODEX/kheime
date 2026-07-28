import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { isArtistUser, publicStageName } from './namayehStore';

export type ArtistIndexDoc = {
  version: 1;
  updatedAt: number;
  /** normalized display/stage name → username (artist account id) */
  byName: Record<string, string>;
};

const INDEX_ID = 'artist_index';

function normalizeKey(s: string): string {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const emptyIndex = (): ArtistIndexDoc => ({
  version: 1,
  updatedAt: 0,
  byName: {},
});

export async function loadArtistIndex(store: MontiboxDataStore): Promise<ArtistIndexDoc> {
  const raw = await store.loadAppDocument<ArtistIndexDoc | null>(INDEX_ID);
  if (!raw || raw.version !== 1 || typeof raw.byName !== 'object') return emptyIndex();
  return raw;
}

export async function saveArtistIndex(store: MontiboxDataStore, doc: ArtistIndexDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(INDEX_ID, doc);
}

export async function rebuildArtistIndex(store: MontiboxDataStore): Promise<ArtistIndexDoc> {
  const doc = emptyIndex();
  const usernames = await store.listUsernames();
  for (const username of usernames) {
    const row = await store.getUserRow(username);
    if (!row) continue;
    const profile = row.profile as Record<string, unknown>;
    if (!isArtistUser(profile)) continue;
    const stage = normalizeKey(publicStageName(profile, username));
    const display = normalizeKey(String(profile.displayName || ''));
    const userKey = normalizeKey(username);
    if (stage) doc.byName[stage] = username;
    if (display) doc.byName[display] = username;
    if (userKey) doc.byName[userKey] = username;
  }
  await saveArtistIndex(store, doc);
  return doc;
}

export async function upsertArtistIndexEntry(
  store: MontiboxDataStore,
  username: string,
  profile: Record<string, unknown>,
): Promise<void> {
  const doc = await loadArtistIndex(store);
  if (!isArtistUser(profile)) {
    const stage = normalizeKey(publicStageName(profile, username));
    const display = normalizeKey(String(profile.displayName || ''));
    const userKey = normalizeKey(username);
    for (const [k, v] of Object.entries(doc.byName)) {
      if (v === username && (k === stage || k === display || k === userKey)) {
        delete doc.byName[k];
      }
    }
    await saveArtistIndex(store, doc);
    return;
  }
  const stage = normalizeKey(publicStageName(profile, username));
  const display = normalizeKey(String(profile.displayName || ''));
  const userKey = normalizeKey(username);
  if (stage) doc.byName[stage] = username;
  if (display) doc.byName[display] = username;
  if (userKey) doc.byName[userKey] = username;
  await saveArtistIndex(store, doc);
}

/** Resolve artist account id (username) from stage/display name — uses index, not full user scan. */
export async function resolveArtistUsername(
  store: MontiboxDataStore,
  name: string,
): Promise<string | null> {
  const key = normalizeKey(name);
  if (!key) return null;
  let doc = await loadArtistIndex(store);
  if (!doc.byName[key]) {
    doc = await rebuildArtistIndex(store);
  }
  return doc.byName[key] || null;
}

/**
 * Remove entries from the artist index whose names don't appear in any catalog track.
 * This runs after a reindex to prune stale entries. Returns removal count.
 */
export async function cleanupEmptyArtistsFromIndex(
  store: MontiboxDataStore,
  catalogTracks: Array<{ artist?: unknown; artists?: unknown[] }>,
): Promise<number> {
  const present = new Set<string>();
  for (const t of catalogTracks) {
    const names = Array.isArray(t.artists) && t.artists.length ? t.artists : [t.artist];
    for (const n of names) {
      const k = normalizeKey(String(n || ''));
      if (k) present.add(k);
    }
  }
  const doc = await loadArtistIndex(store);
  let removed = 0;
  for (const key of Object.keys(doc.byName)) {
    if (!present.has(key)) {
      delete doc.byName[key];
      removed++;
    }
  }
  if (removed > 0) await saveArtistIndex(store, doc);
  return removed;
}

export function searchArtistIndex(
  doc: ArtistIndexDoc,
  q: string,
  query: { offset: number; limit: number },
): { username: string; stageName: string }[] {
  const low = normalizeKey(q);
  const seen = new Set<string>();
  const matches: { username: string; stageName: string }[] = [];
  for (const [nameKey, username] of Object.entries(doc.byName)) {
    if (seen.has(username)) continue;
    if (low && !nameKey.includes(low) && !username.toLowerCase().includes(low)) continue;
    seen.add(username);
    matches.push({ username, stageName: nameKey });
  }
  return matches.slice(query.offset, query.offset + query.limit);
}
