import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type TrackMetadataOverride = {
  title?: string;
  artist?: string;
  artists?: string[];
  album?: string;
  category?: string;
  genres?: string[];
  year?: number | null;
  trackNo?: number | null;
  /** ISO date string e.g. "2026-06-01" representing the publication/release date */
  created_date?: string | null;
  /** Unix ms timestamp derived from created_date; falls back to file mtime when absent */
  createdDate?: number | null;
  lyricsSlug?: string;
  hasCover?: boolean;
  coverBust?: number;
  seoDescription?: string;
};

export type MusicMetadataOverridesDoc = {
  version: 1;
  updatedAt: number;
  byPath: Record<string, TrackMetadataOverride>;
};

const DOC_ID = 'music_metadata_overrides';

const emptyDoc = (): MusicMetadataOverridesDoc => ({
  version: 1,
  updatedAt: 0,
  byPath: {},
});

export async function loadMetadataOverrides(store: MontiboxDataStore): Promise<MusicMetadataOverridesDoc> {
  const raw = await store.loadAppDocument<MusicMetadataOverridesDoc | null>(DOC_ID);
  if (!raw || raw.version !== 1 || typeof raw.byPath !== 'object') return emptyDoc();
  return raw;
}

export async function saveMetadataOverrides(
  store: MontiboxDataStore,
  doc: MusicMetadataOverridesDoc,
): Promise<void> {
  doc.updatedAt = Date.now();
  await store.saveAppDocument(DOC_ID, doc);
}

export function applyOverrideToTrack(
  track: Record<string, unknown>,
  override: TrackMetadataOverride | undefined,
): Record<string, unknown> {
  if (!override) return track;
  const next: Record<string, unknown> = { ...track };
  if (override.title != null && String(override.title).trim()) {
    next.title = String(override.title).trim();
    next.name = next.title;
  }
  const overrideArtists = Array.isArray(override.artists)
    ? override.artists.map((a) => String(a || '').trim()).filter(Boolean)
    : [];
  if (overrideArtists.length > 0) {
    next.artists = overrideArtists;
    next.artist = String(override.artist || '').trim() || overrideArtists[0];
  } else if (override.artist != null && String(override.artist).trim()) {
    next.artist = String(override.artist).trim();
    next.artists = [next.artist];
  }
  // An explicit empty-string album override means "album cleared/deleted" — it must be
  // honored (not skipped), otherwise the file's embedded album reappears on every reindex
  // and deleted albums keep coming back.
  if (override.album != null) next.album = String(override.album).trim();
  if (override.category != null && String(override.category).trim()) next.category = String(override.category).trim();
  if (Array.isArray(override.genres)) next.genres = override.genres;
  if (override.year !== undefined) next.year = override.year;
  if (override.trackNo !== undefined) next.trackNo = override.trackNo;
  if (override.created_date !== undefined) {
    next.created_date = override.created_date;
    if (override.created_date) {
      const d = new Date(override.created_date);
      if (!isNaN(d.getTime())) next.createdDate = d.getTime();
    }
  } else if (override.createdDate !== undefined) {
    next.createdDate = override.createdDate;
  }
  if (override.lyricsSlug !== undefined) next.lyricsSlug = override.lyricsSlug;
  if (override.hasCover !== undefined) next.hasCover = Boolean(override.hasCover);
  if (override.coverBust !== undefined) next.coverBust = override.coverBust;
  if (override.seoDescription !== undefined) next.seoDescription = override.seoDescription;
  return next;
}

export async function setTrackOverride(
  store: MontiboxDataStore,
  relativePath: string,
  patch: TrackMetadataOverride,
): Promise<MusicMetadataOverridesDoc> {
  const doc = await loadMetadataOverrides(store);
  const key = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const prev = doc.byPath[key] || {};
  doc.byPath[key] = { ...prev, ...patch };
  await saveMetadataOverrides(store, doc);
  return doc;
}

export async function setManyTrackOverrides(
  store: MontiboxDataStore,
  updates: Map<string, TrackMetadataOverride>,
): Promise<number> {
  if (!updates.size) return 0;
  const doc = await loadMetadataOverrides(store);
  let count = 0;
  for (const [relativePath, patch] of updates.entries()) {
    const key = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!key) continue;
    const prev = doc.byPath[key] || {};
    doc.byPath[key] = { ...prev, ...patch };
    count += 1;
  }
  if (count > 0) await saveMetadataOverrides(store, doc);
  return count;
}

export async function removeTrackOverride(store: MontiboxDataStore, relativePath: string): Promise<void> {
  const doc = await loadMetadataOverrides(store);
  const key = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  delete doc.byPath[key];
  await saveMetadataOverrides(store, doc);
}

/** Remove title/artist/album from server override so embedded file tags are the source of truth. */
export async function stripFileFieldsFromTrackOverride(
  store: MontiboxDataStore,
  relativePath: string,
): Promise<void> {
  const doc = await loadMetadataOverrides(store);
  const key = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  const prev = doc.byPath[key];
  if (!prev) return;
  delete prev.title;
  delete prev.artist;
  delete prev.artists;
  delete prev.album;
  if (!Object.keys(prev).length) delete doc.byPath[key];
  else doc.byPath[key] = prev;
  await saveMetadataOverrides(store, doc);
}

export type CatalogVersionDoc = { version: number; updatedAt: number };

const CATALOG_VERSION_ID = 'catalog_version';

export async function loadCatalogVersion(store: MontiboxDataStore): Promise<number> {
  const raw = await store.loadAppDocument<CatalogVersionDoc | null>(CATALOG_VERSION_ID);
  return Number(raw?.version) || 0;
}

export async function bumpCatalogVersion(store: MontiboxDataStore): Promise<number> {
  const next = (await loadCatalogVersion(store)) + 1;
  await store.saveAppDocument(CATALOG_VERSION_ID, { version: next, updatedAt: Date.now() });
  return next;
}
