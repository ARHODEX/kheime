import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

export type FeaturedArtistRef =
  | { kind: 'username'; username: string }
  | { kind: 'catalog'; name: string };

export type NewReleaseRef =
  | { kind: 'catalog-playlist'; path: string; title?: string }
  | { kind: 'album'; path: string; title?: string }
  | { kind: 'curated-daily'; path: string; title?: string };

export type HomeExploreCurationDoc = {
  version: 1;
  updatedAt: number;
  featuredArtists: FeaturedArtistRef[];
  newReleases: NewReleaseRef[];
  /** Display-name overrides for catalog-only artist strings (normalized key → label). */
  catalogArtistAliases: Record<string, string>;
};

const DOC_ID = 'home_explore_curation';

export const emptyHomeExploreCuration = (): HomeExploreCurationDoc => ({
  version: 1,
  updatedAt: 0,
  featuredArtists: [],
  newReleases: [],
  catalogArtistAliases: {},
});

export async function loadHomeExploreCuration(store: MontiboxDataStore): Promise<HomeExploreCurationDoc> {
  const raw = await store.loadAppDocument<HomeExploreCurationDoc | null>(DOC_ID);
  if (!raw || raw.version !== 1) return emptyHomeExploreCuration();
  return {
    version: 1,
    updatedAt: Number(raw.updatedAt) || 0,
    featuredArtists: Array.isArray(raw.featuredArtists) ? raw.featuredArtists : [],
    newReleases: Array.isArray(raw.newReleases) ? raw.newReleases : [],
    catalogArtistAliases:
      raw.catalogArtistAliases && typeof raw.catalogArtistAliases === 'object'
        ? raw.catalogArtistAliases
        : {},
  };
}

export async function saveHomeExploreCuration(
  store: MontiboxDataStore,
  doc: HomeExploreCurationDoc,
): Promise<HomeExploreCurationDoc> {
  const next: HomeExploreCurationDoc = {
    ...doc,
    version: 1,
    updatedAt: Date.now(),
    featuredArtists: doc.featuredArtists || [],
    newReleases: doc.newReleases || [],
    catalogArtistAliases: doc.catalogArtistAliases || {},
  };
  await store.saveAppDocument(DOC_ID, next);
  return next;
}

export function normalizeCatalogArtistKey(name: string): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function resolveCatalogArtistDisplay(
  name: string,
  aliases: Record<string, string>,
): string {
  const raw = String(name || '').trim();
  if (!raw) return raw;
  const alias = aliases[normalizeCatalogArtistKey(raw)];
  return String(alias || raw).trim() || raw;
}

/** Match browse URL artist param against track metadata (aliases + artists[]). */
export function trackMatchesCatalogArtist(
  artistQuery: string,
  track: { artist?: string; artists?: string[] },
  aliases: Record<string, string>,
): boolean {
  let decoded = String(artistQuery || '').trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    /* ignore */
  }
  const q = normalizeCatalogArtistKey(resolveCatalogArtistDisplay(decoded, aliases));
  if (!q) return false;

  const keys = new Set<string>();
  const add = (raw: string) => {
    const s = String(raw || '').trim();
    if (!s) return;
    keys.add(normalizeCatalogArtistKey(s));
    keys.add(normalizeCatalogArtistKey(resolveCatalogArtistDisplay(s, aliases)));
  };

  add(track.artist || '');
  for (const a of track.artists || []) add(String(a || ''));

  return keys.has(q);
}
