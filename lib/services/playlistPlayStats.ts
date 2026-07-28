import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'playlist_play_stats';
const COUNT_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 hours per user per playlist

export type PlaylistPlayStatsDoc = {
  version: 1;
  updatedAt: number;
  /** key: `${owner}:${playlistId}` */
  playlists: Record<
    string,
    {
      playCount: number;
      updatedAt: number;
      /** username → last time this user incremented the count */
      userLastCountedAt: Record<string, number>;
    }
  >;
};

export function playlistStatsKey(owner: string, playlistId: string): string {
  return `${String(owner || '').trim()}:${String(playlistId || '').trim()}`;
}

export async function loadPlaylistPlayStats(store: MontiboxDataStore): Promise<PlaylistPlayStatsDoc> {
  const raw = await store.loadAppDocument(DOC_ID);
  if (raw && typeof raw === 'object' && (raw as PlaylistPlayStatsDoc).playlists) {
    return raw as PlaylistPlayStatsDoc;
  }
  return { version: 1, updatedAt: Date.now(), playlists: {} };
}

export async function savePlaylistPlayStats(store: MontiboxDataStore, doc: PlaylistPlayStatsDoc): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(DOC_ID, doc);
}

export async function getPlaylistPlayCount(
  store: MontiboxDataStore,
  owner: string,
  playlistId: string,
): Promise<number> {
  const doc = await loadPlaylistPlayStats(store);
  const row = doc.playlists[playlistStatsKey(owner, playlistId)];
  return row?.playCount ?? 0;
}

export async function tryIncrementPlaylistPlayCount(
  store: MontiboxDataStore,
  owner: string,
  playlistId: string,
  username: string,
): Promise<{ playCount: number; counted: boolean }> {
  const key = playlistStatsKey(owner, playlistId);
  const doc = await loadPlaylistPlayStats(store);
  const now = Date.now();
  let row = doc.playlists[key];
  if (!row) {
    row = { playCount: 0, updatedAt: now, userLastCountedAt: {} };
    doc.playlists[key] = row;
  }

  const last = row.userLastCountedAt[username] || 0;
  if (now - last < COUNT_COOLDOWN_MS) {
    return { playCount: row.playCount, counted: false };
  }

  row.playCount += 1;
  row.updatedAt = now;
  row.userLastCountedAt[username] = now;
  await savePlaylistPlayStats(store, doc);
  return { playCount: row.playCount, counted: true };
}
