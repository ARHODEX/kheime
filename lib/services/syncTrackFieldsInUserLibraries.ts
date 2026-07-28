import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { normalizeTrackPath } from './trackReferences';

function entryPath(entry: unknown): string {
  if (!entry || typeof entry !== 'object') return '';
  const o = entry as Record<string, unknown>;
  return normalizeTrackPath(String(o.path || o.songId || ''));
}

function applyFieldsToTracks(list: unknown[], trackPath: string, fields: Record<string, unknown>): number {
  let n = 0;
  for (const t of list) {
    if (!t || typeof t !== 'object') continue;
    if (entryPath(t) !== trackPath) continue;
    const o = t as Record<string, unknown>;
    if (fields.title != null) {
      o.title = fields.title;
      o.name = fields.title;
    }
    if (fields.artist != null) o.artist = fields.artist;
    if (fields.artists != null) o.artists = fields.artists;
    if (fields.album != null) o.album = fields.album;
    if (fields.duration != null) o.duration = fields.duration;
    if (fields.hasCover != null) o.hasCover = fields.hasCover;
    n += 1;
  }
  return n;
}

function applyFieldsToPlaylists(playlists: unknown[], trackPath: string, fields: Record<string, unknown>): number {
  let n = 0;
  for (const pl of playlists) {
    const tracks = (pl as { tracks?: unknown[] })?.tracks;
    if (!Array.isArray(tracks)) continue;
    n += applyFieldsToTracks(tracks, trackPath, fields);
  }
  return n;
}

export type SyncTrackFieldsResult = { usersUpdated: number; entriesUpdated: number };

/** After file metadata changes, mirror title/artist into all user libraries. */
export async function syncTrackFieldsInAllUserLibraries(
  store: MontiboxDataStore,
  trackPath: string,
  fields: Record<string, unknown>,
): Promise<SyncTrackFieldsResult> {
  const norm = normalizeTrackPath(trackPath);
  if (!norm || !Object.keys(fields).length) return { usersUpdated: 0, entriesUpdated: 0 };

  const names = (await store.listUsernames()).filter(Boolean);
  let usersUpdated = 0;
  let entriesUpdated = 0;

  for (const username of names) {
    const row = await store.getUserRow(username);
    if (!row) continue;
    let changed = false;
    let count = 0;

    if (Array.isArray(row.favorites)) {
      const c = applyFieldsToTracks(row.favorites as unknown[], norm, fields);
      if (c) changed = true;
      count += c;
    }
    if (Array.isArray(row.playlists)) {
      const c = applyFieldsToPlaylists(row.playlists as unknown[], norm, fields);
      if (c) changed = true;
      count += c;
    }
    if (Array.isArray(row.favoritePlaylists)) {
      const c = applyFieldsToPlaylists(row.favoritePlaylists as unknown[], norm, fields);
      if (c) changed = true;
      count += c;
    }

    const pf = row.pickedForYou as { playlist?: { tracks?: unknown[] } } | null | undefined;
    if (pf?.playlist?.tracks) {
      const c = applyFieldsToTracks(pf.playlist.tracks, norm, fields);
      if (c) changed = true;
      count += c;
    }

    const hist = Array.isArray(row.listeningHistory) ? row.listeningHistory : [];
    for (const h of hist) {
      const o = h as Record<string, unknown>;
      if (normalizeTrackPath(String(o.songId || '')) !== norm) continue;
      if (fields.title != null) {
        o.songName = fields.title;
        o.title = fields.title;
      }
      if (fields.artist != null) o.artist = fields.artist;
      changed = true;
      count += 1;
    }

    if (!changed) continue;
    await store.saveUserRow(row);
    usersUpdated += 1;
    entriesUpdated += count;
  }

  return { usersUpdated, entriesUpdated };
}

/** Sync many tracks (e.g. after full catalog publish). */
export async function syncManyTracksInAllUserLibraries(
  store: MontiboxDataStore,
  tracksByPath: Map<string, Record<string, unknown>>,
): Promise<SyncTrackFieldsResult> {
  let usersUpdated = 0;
  let entriesUpdated = 0;
  const touchedUsers = new Set<string>();
  const names = (await store.listUsernames()).filter(Boolean);

  for (const username of names) {
    const row = await store.getUserRow(username);
    if (!row) continue;
    let changed = false;
    let count = 0;

    for (const [p, fields] of tracksByPath) {
      if (Array.isArray(row.favorites)) count += applyFieldsToTracks(row.favorites as unknown[], p, fields);
      if (Array.isArray(row.playlists)) count += applyFieldsToPlaylists(row.playlists as unknown[], p, fields);
      if (Array.isArray(row.favoritePlaylists)) {
        count += applyFieldsToPlaylists(row.favoritePlaylists as unknown[], p, fields);
      }
      const pf = row.pickedForYou as { playlist?: { tracks?: unknown[] } } | null | undefined;
      if (pf?.playlist?.tracks) count += applyFieldsToTracks(pf.playlist.tracks, p, fields);
    }

    if (count > 0) {
      await store.saveUserRow(row);
      touchedUsers.add(username);
      entriesUpdated += count;
      changed = true;
    }
    void changed;
  }

  usersUpdated = touchedUsers.size;
  return { usersUpdated, entriesUpdated };
}
