/**
 * Assign trackId and mediaAssetId on the music catalog.
 *
 * Dry-run is the default: it prints the plan and writes nothing.
 * --apply writes the ledger and stamps ids onto existing catalog rows.
 * MongoDB is not written unless --apply and --write-mongo are both present.
 *
 * The script does not delete tracks, media files, songId values, or ledger rows.
 */
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { MontiboxDataStore } from '../lib/persistence/montiboxDataStore.ts';
import {
  hydrateCatalogIdentities,
  migrationPreservesLegacyKeys,
  type TrackIdentityDocument,
} from '../lib/identity/trackIdentity.ts';
import { loadTrackIdentityBook, saveTrackIdentityBook } from '../lib/identity/trackIdentityStore.ts';

dotenv.config();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apply = process.argv.includes('--apply');
const writeMongo = process.argv.includes('--write-mongo');

type CacheFile = {
  version?: number;
  updatedAt?: number;
  tracks?: Record<string, { size?: number; modified?: number; track?: Record<string, unknown> }>;
};

function catalogTracks(cache: CacheFile): Record<string, unknown>[] {
  const rows = cache.tracks || {};
  const tracks: Record<string, unknown>[] = [];
  for (const entry of Object.values(rows)) {
    if (entry?.track && typeof entry.track === 'object') tracks.push(entry.track);
  }
  return tracks;
}

async function main(): Promise<void> {
  const mongo = Boolean(process.env.MONGO_URI?.trim());
  if (apply && mongo && !writeMongo) {
    console.error('Refusing to write MongoDB. Re-run with --apply --write-mongo after the dry-run report.');
    process.exit(2);
  }

  const store = new MontiboxDataStore(root);
  await store.init();
  try {
    const cache = await store.loadMusicIndexCache<CacheFile>({ version: 1, updatedAt: 0, tracks: {} });
    const loaded = await loadTrackIdentityBook(store);
    const before: TrackIdentityDocument = loaded.book.toJSON();
    const hydrated = hydrateCatalogIdentities(catalogTracks(cache), loaded.book, { actor: 'migrate-track-identity' });
    const after = loaded.book.toJSON();
    const preserves = migrationPreservesLegacyKeys(before, after);
    const assigned = after.audit.filter((entry) => entry.kind === 'mapped').length - before.audit.filter((entry) => entry.kind === 'mapped').length;
    const replaced = after.audit.filter((entry) => entry.kind === 'mediaReplaced').length - before.audit.filter((entry) => entry.kind === 'mediaReplaced').length;
    const conflicts = after.audit.filter((entry) => entry.kind === 'conflict').length - before.audit.filter((entry) => entry.kind === 'conflict').length;

    console.log(JSON.stringify({
      mode: apply ? 'apply' : 'dry-run',
      store: mongo ? 'mongodb' : 'files',
      tracks: hydrated.tracks.length,
      linksBefore: before.links.length,
      linksAfter: after.links.length,
      newMappings: assigned,
      mediaReplacements: replaced,
      conflicts,
      preservesLegacyKeys: preserves,
      deletes: 0,
    }, null, 2));

    if (!preserves) {
      console.error('Refusing to write. The plan would drop a songId, path, trackId, or mediaAssetId.');
      process.exit(1);
    }
    if (!apply) return;
    if (!loaded.writable) {
      console.error('Refusing to write. The existing ledger could not be read.');
      process.exit(1);
    }

    const nextTracks: CacheFile['tracks'] = { ...(cache.tracks || {}) };
    for (const track of hydrated.tracks) {
      const rel = String(track.path || '');
      const current = nextTracks[rel];
      if (!current?.track) continue;
      nextTracks[rel] = {
        ...current,
        track: {
          ...current.track,
          trackId: track.trackId,
          mediaAssetId: track.mediaAssetId,
          songId: track.songId,
        },
      };
    }
    await saveTrackIdentityBook(store, loaded.book);
    store.saveMusicIndexCache({ ...cache, tracks: nextTracks, updatedAt: Date.now() });
    console.log('Wrote ledger and stamped catalog rows. No legacy key was deleted.');
  } finally {
    await store.shutdown();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
