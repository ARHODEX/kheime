import fs from 'fs';
import path from 'path';
import type { MontiboxDataStore, UserRow } from '../persistence/montiboxDataStore';
import type { UserPlaybackSession } from './userPlaybackSession';
import { removeTrackFromUploadedPlaylist } from '../../src/shared/uploadedPlaylist';
import { containInsideStorage, resolveStorageChild } from '../utils/storagePath';

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac', '.wma', '.opus']);

export type PurgeTrackBreakdown = {
  favorites: number;
  playlists: number;
  favoritePlaylists: number;
  listeningHistory: number;
  recentlyPlayed: number;
  pickedForYou: number;
  playbackSession: boolean;
};

export type PurgeTrackResult = {
  changed: boolean;
  removed: PurgeTrackBreakdown;
};

const emptyBreakdown = (): PurgeTrackBreakdown => ({
  favorites: 0,
  playlists: 0,
  favoritePlaylists: 0,
  listeningHistory: 0,
  recentlyPlayed: 0,
  pickedForYou: 0,
  playbackSession: false,
});

export function normalizeTrackPath(raw: string): string {
  return String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

export function isAudioFileName(name: string): boolean {
  return AUDIO_EXTS.has(path.extname(String(name || '')).toLowerCase());
}

export function trackFileExists(storageDir: string, trackPath: string): boolean {
  const rel = normalizeTrackPath(trackPath);
  if (!rel) return false;
  const full = containInsideStorage(storageDir, rel);
  if (!full) return false;
  try {
    return fs.existsSync(full) && fs.statSync(full).isFile();
  } catch {
    return false;
  }
}

function entryPath(entry: unknown): string {
  if (!entry || typeof entry !== 'object') return '';
  const o = entry as Record<string, unknown>;
  return normalizeTrackPath(String(o.path || o.songId || ''));
}

function mergeBreakdown(a: PurgeTrackBreakdown, b: PurgeTrackBreakdown): PurgeTrackBreakdown {
  return {
    favorites: a.favorites + b.favorites,
    playlists: a.playlists + b.playlists,
    favoritePlaylists: a.favoritePlaylists + b.favoritePlaylists,
    listeningHistory: a.listeningHistory + b.listeningHistory,
    recentlyPlayed: a.recentlyPlayed + b.recentlyPlayed,
    pickedForYou: a.pickedForYou + b.pickedForYou,
    playbackSession: a.playbackSession || b.playbackSession,
  };
}

function purgeTracksFromPlaylistList(
  list: Record<string, unknown>[],
  target: string,
): number {
  let removed = 0;
  for (const pl of list) {
    const tracks = Array.isArray(pl.tracks) ? (pl.tracks as Array<{ path?: unknown }>) : [];
    const before = tracks.length;
    pl.tracks = tracks.filter((t) => entryPath(t) !== target) as typeof pl.tracks;
    removed += before - (Array.isArray(pl.tracks) ? pl.tracks.length : 0);
  }
  return removed;
}

/** Remove one track path from a user row (in-memory). */
export function purgeTrackPathFromUserRow(
  row: UserRow,
  trackPath: string,
  opts?: { clearPlaybackSession?: boolean },
): PurgeTrackResult {
  const target = normalizeTrackPath(trackPath);
  if (!target) return { changed: false, removed: emptyBreakdown() };

  const removed = emptyBreakdown();
  let changed = false;

  const favBefore = Array.isArray(row.favorites) ? row.favorites.length : 0;
  row.favorites = (Array.isArray(row.favorites) ? row.favorites : []).filter(
    (t) => entryPath(t) !== target,
  );
  removed.favorites = favBefore - row.favorites.length;
  if (removed.favorites > 0) changed = true;

  const playlists = Array.isArray(row.playlists) ? (row.playlists as Record<string, unknown>[]) : [];
  const plRemoved = purgeTracksFromPlaylistList(playlists, target);
  if (plRemoved > 0) {
    removed.playlists += plRemoved;
    changed = true;
  }
  row.playlists = playlists;
  removeTrackFromUploadedPlaylist(playlists as never[], target);

  const favPlaylists = Array.isArray(row.favoritePlaylists)
    ? (row.favoritePlaylists as Record<string, unknown>[])
    : [];
  const fpRemoved = purgeTracksFromPlaylistList(favPlaylists, target);
  if (fpRemoved > 0) {
    removed.favoritePlaylists += fpRemoved;
    changed = true;
  }
  row.favoritePlaylists = favPlaylists;

  const histBefore = Array.isArray(row.listeningHistory) ? row.listeningHistory.length : 0;
  row.listeningHistory = (Array.isArray(row.listeningHistory) ? row.listeningHistory : []).filter(
    (h) => {
      const o = h as Record<string, unknown>;
      return normalizeTrackPath(String(o.songId || '')) !== target;
    },
  );
  removed.listeningHistory = histBefore - row.listeningHistory.length;
  if (removed.listeningHistory > 0) changed = true;

  const recentBefore = Array.isArray(row.recentlyPlayed) ? row.recentlyPlayed.length : 0;
  row.recentlyPlayed = (Array.isArray(row.recentlyPlayed) ? row.recentlyPlayed : []).filter((r) => {
    const o = r as Record<string, unknown>;
    const type = String(o.type || '').toLowerCase();
    if (type !== 'track') return true;
    const id = normalizeTrackPath(String(o.id || o.path || ''));
    return id !== target;
  });
  removed.recentlyPlayed = recentBefore - row.recentlyPlayed.length;
  if (removed.recentlyPlayed > 0) changed = true;

  const pf = row.pickedForYou as { playlist?: { tracks?: unknown[] } } | null | undefined;
  if (pf?.playlist && Array.isArray(pf.playlist.tracks)) {
    const before = pf.playlist.tracks.length;
    pf.playlist.tracks = pf.playlist.tracks.filter((t) => entryPath(t) !== target);
    removed.pickedForYou = before - pf.playlist.tracks.length;
    if (removed.pickedForYou > 0) changed = true;
  }

  if (opts?.clearPlaybackSession !== false) {
    const session = (row as { playbackSession?: UserPlaybackSession }).playbackSession;
    if (session?.track?.path && normalizeTrackPath(session.track.path) === target) {
      delete (row as { playbackSession?: UserPlaybackSession }).playbackSession;
      removed.playbackSession = true;
      changed = true;
    }
  }

  return { changed, removed };
}

/** Drop playlist/favorites entries whose files are missing on disk; optionally purge other refs too. */
export function pruneUserRowMissingTracks(row: UserRow, storageDir: string): PurgeTrackResult {
  const paths = new Set<string>();
  for (const t of Array.isArray(row.favorites) ? row.favorites : []) {
    const p = entryPath(t);
    if (p) paths.add(p);
  }
  const collectFromPlaylists = (list: unknown[]) => {
    for (const pl of list) {
      const tracks = (pl as { tracks?: unknown[] })?.tracks;
      if (!Array.isArray(tracks)) continue;
      for (const t of tracks) {
        const p = entryPath(t);
        if (p) paths.add(p);
      }
    }
  };
  collectFromPlaylists(Array.isArray(row.playlists) ? row.playlists : []);
  collectFromPlaylists(Array.isArray(row.favoritePlaylists) ? row.favoritePlaylists : []);

  for (const r of Array.isArray(row.recentlyPlayed) ? row.recentlyPlayed : []) {
    const o = r as Record<string, unknown>;
    if (String(o.type || '').toLowerCase() !== 'track') continue;
    const p = normalizeTrackPath(String(o.id || o.path || ''));
    if (p) paths.add(p);
  }

  let total = emptyBreakdown();
  let changed = false;
  for (const p of paths) {
    if (trackFileExists(storageDir, p)) continue;
    const r = purgeTrackPathFromUserRow(row, p);
    if (r.changed) {
      changed = true;
      total = mergeBreakdown(total, r.removed);
    }
  }

  const histPaths = (Array.isArray(row.listeningHistory) ? row.listeningHistory : [])
    .map((h) => normalizeTrackPath(String((h as { songId?: string }).songId || '')))
    .filter(Boolean);
  for (const p of histPaths) {
    if (trackFileExists(storageDir, p)) continue;
    const r = purgeTrackPathFromUserRow(row, p, { clearPlaybackSession: false });
    if (r.changed) {
      changed = true;
      total = mergeBreakdown(total, r.removed);
    }
  }

  const session = (row as { playbackSession?: UserPlaybackSession }).playbackSession;
  if (session?.track?.path && !trackFileExists(storageDir, session.track.path)) {
    delete (row as { playbackSession?: UserPlaybackSession }).playbackSession;
    changed = true;
    total.playbackSession = true;
  }

  return { changed, removed: total };
}

export async function purgeTrackReferencesForUser(
  store: MontiboxDataStore,
  username: string,
  trackPath: string,
): Promise<PurgeTrackResult | null> {
  const row = await store.getUserRow(username);
  if (!row) return null;
  const result = purgeTrackPathFromUserRow(row, trackPath);
  if (result.changed) await store.saveUserRow(row);
  return result;
}

export async function purgeTrackReferencesAllUsers(
  store: MontiboxDataStore,
  trackPath: string,
): Promise<{ usersUpdated: number; removed: PurgeTrackBreakdown }> {
  const names = (await store.listUsernames()).filter(Boolean);
  let usersUpdated = 0;
  let removed = emptyBreakdown();
  for (const username of names) {
    const row = await store.getUserRow(username);
    if (!row) continue;
    const result = purgeTrackPathFromUserRow(row, trackPath);
    if (!result.changed) continue;
    await store.saveUserRow(row);
    usersUpdated += 1;
    removed = mergeBreakdown(removed, result.removed);
  }
  return { usersUpdated, removed };
}

/** Collect relative audio paths under a file or directory before deletion. */
export function collectAudioPathsUnder(
  storageDir: string,
  relDir: string,
  name: string,
): string[] {
  const full = resolveStorageChild(storageDir, relDir, name);
  if (!full) return [];
  const out: string[] = [];
  const root = path.normalize(storageDir);

  const walk = (abs: string) => {
    if (!fs.existsSync(abs)) return;
    const st = fs.statSync(abs);
    if (st.isFile()) {
      if (!isAudioFileName(abs)) return;
      const rel = normalizeTrackPath(path.relative(root, abs));
      if (rel) out.push(rel);
      return;
    }
    for (const ent of fs.readdirSync(abs)) {
      walk(path.join(abs, ent));
    }
  };

  try {
    walk(full);
  } catch {
    /* ignore */
  }
  return out;
}
