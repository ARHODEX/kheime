import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import { removeTrackOverride } from './musicMetadataOverrides';
import { normalizeTrackPath, purgeTrackReferencesAllUsers } from './trackReferences';

export type MusicIndexCacheFile = {
  version: number;
  updatedAt: number;
  tracks: Record<string, { track: Record<string, unknown> }>;
};

export type MusicIndexMutators = {
  getMusicIndex: () => Record<string, unknown>[];
  setMusicIndex: (tracks: Record<string, unknown>[]) => void;
  rebuildMusicIndexPathMap: () => void;
  loadMusicIndexCache: () => Promise<MusicIndexCacheFile>;
  saveMusicIndexCache: (cache: MusicIndexCacheFile) => void;
};

export function removeTrackFromMusicIndex(trackPath: string, deps: MusicIndexMutators): void {
  const norm = normalizeTrackPath(trackPath);
  if (!norm) return;

  const list = deps.getMusicIndex();
  const idx = list.findIndex((t) => normalizeTrackPath(String(t.path || '')) === norm);
  if (idx >= 0) {
    list.splice(idx, 1);
    deps.setMusicIndex(list);
  }

  void (async () => {
    try {
      const cache = await deps.loadMusicIndexCache();
      for (const key of Object.keys(cache.tracks)) {
        if (normalizeTrackPath(key) === norm) {
          delete cache.tracks[key];
        }
      }
      cache.updatedAt = Date.now();
      deps.saveMusicIndexCache(cache);
      deps.rebuildMusicIndexPathMap();
    } catch (err) {
      console.warn('[trackCatalogCleanup] cache update failed', err);
    }
  })();
}

/** After a file is removed from disk: purge user refs, metadata override, and in-memory index. */
export async function purgeDeletedTrackFromSystem(
  store: MontiboxDataStore,
  trackPath: string,
  index?: MusicIndexMutators,
): Promise<{ usersUpdated: number }> {
  const norm = normalizeTrackPath(trackPath);
  if (!norm) return { usersUpdated: 0 };

  const { usersUpdated } = await purgeTrackReferencesAllUsers(store, norm);
  try {
    await removeTrackOverride(store, norm);
  } catch (err) {
    console.warn('[purgeDeletedTrack] override remove failed', err);
  }
  if (index) removeTrackFromMusicIndex(norm, index);
  return { usersUpdated };
}

export async function purgeDeletedTracksFromSystem(
  store: MontiboxDataStore,
  trackPaths: string[],
  index?: MusicIndexMutators,
): Promise<{ usersUpdated: number; paths: number }> {
  const unique = [...new Set(trackPaths.map(normalizeTrackPath).filter(Boolean))];
  let usersUpdated = 0;
  for (const p of unique) {
    const r = await purgeDeletedTrackFromSystem(store, p, index);
    usersUpdated += r.usersUpdated;
  }
  return { usersUpdated, paths: unique.length };
}
